import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { SANDBOX_BASH_TIMEOUT, SANDBOX_BWRAP_TMP_SIZE, SANDBOX_ALLOW_NETWORK, SANDBOX_MAX_OUTPUT_SIZE, sanitizeEnv } from "./config.js";
import { createSandboxCgroup, type CgroupHandle } from "./resource-limits.js";
import { writeSeccompBpfToFile, cleanupSeccompFile } from "./seccomp-profile.js";
import * as audit from "./audit-logger.js";
import { resolve, relative, sep } from "node:path";

export interface BwrapExecOptions {
  workspacePath: string;
  command: string;
  cwd: string;
  env?: Record<string, string>;
  timeout?: number;
  onData?: (data: Buffer) => void;
  signal?: AbortSignal;
  sessionId?: string;
}

export interface BwrapExecResult {
  output: string;
  stderr: string;
  exitCode: number | null;
}

/**
 * Absolute path to bwrap binary. Used for both availability check and spawn
 * to prevent PATH lookup substitution attacks (e.g. a malicious binary at
 * /usr/local/bin/bwrap being selected over the verified /usr/bin/bwrap).
 */
const BWRAP_PATH = "/usr/bin/bwrap";

let _bwrapAvailable: boolean | null = null;

export function isBwrapAvailable(): boolean {
  if (_bwrapAvailable === null) {
    _bwrapAvailable = existsSync(BWRAP_PATH);
  }
  return _bwrapAvailable;
}

/**
 * Build bwrap command-line arguments for a sandboxed execution.
 * The workspace is the only writable persistent mount; all system dirs are read-only.
 */
export function buildBwrapArgs(workspacePath: string): string[] {
  const args: string[] = [
    "--unshare-all",
    ...(SANDBOX_ALLOW_NETWORK ? ["--share-net"] : []),
    "--die-with-parent",
    "--new-session",
    // Writable: workspace only
    "--bind", workspacePath, "/mnt/workspace",
    // Read-only system directories
    "--ro-bind", "/usr", "/usr",
    "--ro-bind", "/bin", "/bin",
    "--ro-bind", "/sbin", "/sbin",
    "--ro-bind", "/lib", "/lib",
  ];

  // /lib64 may not exist on all systems
  if (existsSync("/lib64")) {
    args.push("--ro-bind", "/lib64", "/lib64");
  }
  // /lib32 may exist
  if (existsSync("/lib32")) {
    args.push("--ro-bind", "/lib32", "/lib32");
  }

  args.push(
    "--ro-bind", "/etc", "/etc",
    "--ro-bind", "/opt", "/opt",
  );

  // Use tmpfs for /run instead of bind-mounting host /run.
  // Host /run may contain Docker socket (/run/docker.sock), D-Bus sockets,
  // user keyrings, and other privileged endpoints. Unix domain sockets
  // are usable through read-only bind mounts (connect() is not a write),
  // so mounting host /run exposes sandbox escape vectors.
  args.push("--tmpfs", "/run");

  // When network is allowed, fix DNS if /etc/resolv.conf is a symlink
  // pointing into /run (common on systemd-resolved systems). The symlink
  // target doesn't exist inside the sandbox (/run is empty tmpfs), so
  // we bind-mount the real file at /etc/resolv.conf to restore DNS.
  if (SANDBOX_ALLOW_NETWORK) {
    try {
      const realResolv = realpathSync("/etc/resolv.conf");
      if (realResolv !== "/etc/resolv.conf") {
        args.push("--ro-bind", realResolv, "/etc/resolv.conf");
      }
    } catch {
      // resolv.conf may not exist or be inaccessible — DNS won't work but that's acceptable
    }
  }

  args.push(
    "--proc", "/proc",
    "--dev", "/dev",
    // Size-limit /dev/shm separately — --dev creates a devtmpfs without a size
    // limit on /dev/shm, which can be used to exhaust host memory.
    "--tmpfs", "/dev/shm",
    "--size", "134217728",
    "--tmpfs", "/tmp",
    "--size", SANDBOX_BWRAP_TMP_SIZE,
  );

  return args;
}

/**
 * Execute a command inside a bubblewrap sandbox.
 */
/**
 * Resolve opts.cwd to a safe chdir path inside the bwrap sandbox.
 * Returns "/mnt/workspace" if cwd is not provided or falls outside the workspace.
 */
function resolveBwrapCwd(cwd: string | undefined, workspacePath: string): string {
  if (!cwd) return "/mnt/workspace";
  const resolved = resolve(cwd);
  const wsResolved = resolve(workspacePath);
  // Check if cwd is within workspace
  if (resolved === wsResolved || resolved.startsWith(wsResolved + sep)) {
    const rel = relative(wsResolved, resolved);
    return rel ? `/mnt/workspace/${rel}` : "/mnt/workspace";
  }
  return "/mnt/workspace";
}

export async function executeInBwrap(
  opts: BwrapExecOptions,
): Promise<BwrapExecResult> {
  const bwrapArgs = buildBwrapArgs(opts.workspacePath);

  // Sanitize environment: strip secrets, only pass safe dev-related vars
  const cleanEnv = sanitizeEnv(opts.env);

  // Use --clearenv + --setenv to ensure no host env leaks into sandbox
  const envArgs: string[] = ["--clearenv"];
  for (const [k, v] of Object.entries(cleanEnv)) {
    envArgs.push("--setenv", k, v);
  }

  const chdir = resolveBwrapCwd(opts.cwd, opts.workspacePath);

  const fullArgs = [
    ...bwrapArgs,
    ...envArgs,
    "--chdir", chdir,
    "--",
    "/bin/bash",
    "-c",
    opts.command,
  ];

  // Create cgroup for resource limits (best-effort)
  let cgroup: CgroupHandle | null = null;
  try {
    cgroup = createSandboxCgroup();
  } catch (e) {
    audit.auditSandboxDegraded("cgroup", e instanceof Error ? e.message : String(e), opts.sessionId);
  }

  // Prepare seccomp profile (best-effort)
  const seccomp = writeSeccompBpfToFile();
  if (!seccomp) {
    audit.auditSandboxDegraded("seccomp", "Failed to create seccomp BPF profile", opts.sessionId);
  }
  if (seccomp) {
    // Insert --seccomp FD before the "--" separator.
    // The fd is passed to bwrap via stdio[3] (index 3 in the stdio array),
    // so bwrap always sees it as fd 3 regardless of the host fd number.
    const separatorIdx = fullArgs.indexOf("--");
    if (separatorIdx !== -1) {
      fullArgs.splice(separatorIdx, 0, "--seccomp", "3");
    }
  }

  return new Promise<BwrapExecResult>((resolvePromise) => {
    const timeout = opts.timeout ?? SANDBOX_BASH_TIMEOUT;
    let killed = false;
    let outputTruncated = false;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalOutputSize = 0;

    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn(BWRAP_PATH, fullArgs, {
        stdio: seccomp
          ? ["ignore", "pipe", "pipe", seccomp.fd] as const
          : ["ignore", "pipe", "pipe"],
      });
      audit.auditBwrapSpawn(opts.command, opts.workspacePath);
    } catch (err) {
      // Spawn itself failed — clean up seccomp fd to prevent leak
      if (seccomp) cleanupSeccompFile(seccomp.fd, seccomp.path);
      cgroup?.destroy();
      // Invalidate availability cache so next invocation rechecks
      _bwrapAvailable = null;
      // Log detailed error server-side; return generic message to caller
      console.error(`[Sandbox] bwrap spawn failed: ${err instanceof Error ? err.message : String(err)}`);
      resolvePromise({
        output: "",
        stderr: "Sandbox initialization failed. Please try again.",
        exitCode: 1,
      });
      return;
    }

    // Move bwrap process into cgroup immediately after spawn,
    // then thaw so the frozen process can start executing.
    if (cgroup && proc.pid) {
      cgroup.addProcess(proc.pid);
      cgroup.thaw();
    }

    let abortHandler: (() => void) | null = null;

    const cleanup = () => {
      proc.stdout?.removeAllListeners();
      proc.stderr?.removeAllListeners();
      proc.removeAllListeners();
      cgroup?.destroy();
      if (seccomp) cleanupSeccompFile(seccomp.fd, seccomp.path);
      // Remove abort listener to prevent memory leak on long-lived AbortControllers
      if (abortHandler && opts.signal) {
        opts.signal.removeEventListener("abort", abortHandler);
      }
    };

    proc.stdout?.on("data", (chunk: Buffer) => {
      if (!outputTruncated) {
        totalOutputSize += chunk.length;
        if (totalOutputSize > SANDBOX_MAX_OUTPUT_SIZE) {
          outputTruncated = true;
          audit.auditOutputLimitExceeded(opts.workspacePath, SANDBOX_MAX_OUTPUT_SIZE, opts.sessionId);
          proc.kill("SIGKILL");
          killed = true;
          return;
        }
        stdoutChunks.push(chunk);
        opts.onData?.(chunk);
      }
    });

    proc.stderr?.on("data", (chunk: Buffer) => {
      if (!outputTruncated) {
        totalOutputSize += chunk.length;
        if (totalOutputSize > SANDBOX_MAX_OUTPUT_SIZE) {
          outputTruncated = true;
          audit.auditOutputLimitExceeded(opts.workspacePath, SANDBOX_MAX_OUTPUT_SIZE, opts.sessionId);
          proc.kill("SIGKILL");
          killed = true;
          return;
        }
        stderrChunks.push(chunk);
        opts.onData?.(chunk);
      }
    });

    const timer = setTimeout(() => {
      killed = true;
      audit.auditBwrapTimeout(opts.workspacePath);
      proc.kill("SIGKILL");
      // Kill entire process group to prevent orphaned children
      try { process.kill(-proc.pid!, "SIGKILL"); } catch { /* ignore */ }
    }, timeout);

    proc.on("close", (code) => {
      clearTimeout(timer);
      cleanup();
      const output = Buffer.concat(stdoutChunks).toString("utf-8");
      const stderr = Buffer.concat(stderrChunks).toString("utf-8");
      resolvePromise({
        output,
        stderr: outputTruncated
          ? `[Sandbox] Output exceeded ${(SANDBOX_MAX_OUTPUT_SIZE / 1024 / 1024).toFixed(0)}MB limit — process killed.\n${stderr}`
          : stderr,
        exitCode: killed ? null : code,
      });
    });

    proc.on("error", (err) => {
      clearTimeout(timer);
      cleanup();
      // Log detailed error server-side; return generic message to caller
      console.error(`[Sandbox] bwrap execution error: ${err.message}`);
      resolvePromise({
        output: "",
        stderr: "Sandbox execution failed. Please try again.",
        exitCode: 1,
      });
    });

    // Handle abort signal
    if (opts.signal) {
      abortHandler = () => {
        killed = true;
        proc.kill("SIGKILL");
      };
      if (opts.signal.aborted) {
        abortHandler();
      } else {
        opts.signal.addEventListener("abort", abortHandler, { once: true });
      }
    }
  });
}
