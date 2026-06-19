import {
  createLocalBashOperations,
  type BashOperations,
  type EditOperations,
  type FindOperations,
  type GrepOperations,
  type LsOperations,
  type ReadOperations,
  type WriteOperations,
} from "@earendil-works/pi-coding-agent";
import { access as fsAccess, mkdir as fsMkdir, readFile as fsReadFile, stat as fsStat } from "node:fs/promises";
import { closeSync, constants, existsSync, lstatSync, openSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { enforceFileSize, isBwrapMode, sanitizeEnv, SANDBOX_MAX_FILE_SIZE } from "./config.js";
import { validateCommand } from "./command-filter.js";
import { executeInBwrap, isBwrapAvailable } from "./bwrap-executor.js";
import { validateWorkspacePath, type PathValidationMode } from "./path-validator.js";
import * as audit from "./audit-logger.js";
import { virtualToReal, realToVirtual, sanitizeOutput, type PathMapping } from "../virtual-paths.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sandboxError(reason: string): never {
  throw new Error(`[Sandbox] ${reason}`);
}

/**
 * Open a file for writing with sandbox-appropriate flags.
 * Uses O_NOFOLLOW on both new and existing files to prevent
 * writing through symlinks. Eliminates the TOCTOU race between
 * existsSync and openSync by probing with flags directly.
 */
function sandboxOpenWrite(realPath: string): number {
  try {
    // Try existing file first: O_NOFOLLOW blocks symlinks
    return openSync(realPath, constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      // File doesn't exist — create new atomically with O_EXCL | O_NOFOLLOW.
      // O_NOFOLLOW prevents writing through a symlink if one appears between
      // the two open attempts. O_EXCL prevents clobbering a file that appears.
      try {
        return openSync(realPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
      } catch (innerErr: unknown) {
        handleOpenWriteError(innerErr);
      }
    }
    handleOpenWriteError(err);
  }
}

function handleOpenWriteError(err: unknown): never {
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === "EEXIST") {
    sandboxError(`File already exists (concurrent creation). Retry the operation.`);
  }
  if (code === "ELOOP") {
    sandboxError(`Symlink detected. Cannot write through symlinks.`);
  }
  if (code === "EACCES") {
    sandboxError(`Permission denied writing to file.`);
  }
  if (code === "ENOENT") {
    sandboxError(`File does not exist. Ensure the parent directory exists first.`);
  }
  throw err;
}

function sandboxWriteFile(realPath: string, content: string): void {
  const fd = sandboxOpenWrite(realPath);
  try {
    writeFileSync(fd, content, "utf-8");
  } finally {
    closeSync(fd);
  }
}

/**
 * Write a Buffer to a file using O_NOFOLLOW symlink protection.
 * Exported for use by routes that need to write binary data (e.g., uploads)
 * with the same symlink protection as sandboxed write operations.
 */
export function sandboxWriteBuffer(realPath: string, buffer: Buffer): void {
  const fd = sandboxOpenWrite(realPath);
  try {
    writeFileSync(fd, buffer);
  } finally {
    closeSync(fd);
  }
}

function validatePath(
  absPath: string,
  workspace: string,
  mode: PathValidationMode,
  mappings: PathMapping[],
): string {
  const translated = virtualToReal(absPath, mappings);
  const result = validateWorkspacePath(translated, workspace, mode);
  if (!result.ok) {
    audit.auditPathDenied(absPath, workspace, mode, result.reason);
    sandboxError(result.reason);
  }
  return result.realPath;
}

// ---------------------------------------------------------------------------
// BashOperations
// ---------------------------------------------------------------------------

const localBashOps = createLocalBashOperations();

export function createSandboxedBashOps(
  workspace: string,
  mappings: PathMapping[],
): BashOperations {
  // Helper: translate virtual paths in a command string to real paths
  const translateCommand = (cmd: string): string => {
    let result = cmd;
    for (const { virtual: v, real: r } of mappings) {
      if (result.includes(v)) result = result.split(v).join(r);
    }
    return result;
  };

  // Helper: wrap onData to sanitize real paths in output
  const wrapOnData = (onData: (chunk: Buffer) => void): ((chunk: Buffer) => void) => {
    return (chunk: Buffer) => {
      onData(Buffer.from(sanitizeOutput(chunk.toString(), mappings)));
    };
  };

  return {
    async exec(command, cwd, options) {
      // 1. Command filter — filter the original (virtual-path) command so that
      //    /mnt/workspace-aware patterns in command-filter.ts match correctly.
      //    Translating first would replace /mnt/workspace with the real path
      //    and silently disable the workspace-egress detection patterns.
      const validation = validateCommand(command);
      if (!validation.allowed) {
        audit.auditCommandBlocked(command, validation.reason ?? "unknown", undefined, workspace);
        const msg = `Command blocked: ${validation.reason}. Use alternative commands within the workspace directory.\n`;
        options.onData(Buffer.from(msg));
        return { exitCode: 1 };
      }

      // 2. Translate virtual paths to real paths for execution.
      const translatedCommand = translateCommand(command);
      const translatedCwd = virtualToReal(cwd, mappings);

      // 3. Wrap onData for output sanitization
      const sanitizedOptions = {
        ...options,
        onData: wrapOnData(options.onData),
      };

      // 4. Execute via bwrap or locally
      const useBwrap = isBwrapMode() && isBwrapAvailable();
      if (useBwrap) {
        const result = await executeInBwrap({
          workspacePath: workspace,
          command: translatedCommand,
          cwd: translatedCwd,
          env: sanitizedOptions.env as Record<string, string> | undefined,
          timeout: sanitizedOptions.timeout,
          onData: sanitizedOptions.onData,
          signal: sanitizedOptions.signal,
        });
        return { exitCode: result.exitCode };
      }

      // Bwrap unavailable — audit the degradation if bwrap mode was expected
      if (isBwrapMode()) {
        audit.auditSandboxDegraded("bwrap", "bwrap mode configured but binary unavailable — executing without namespace isolation", undefined);
      }

      // Sanitize env even in degraded mode
      const degradedOptions = { ...sanitizedOptions };
      if (degradedOptions.env !== undefined) {
        degradedOptions.env = sanitizeEnv(degradedOptions.env as Record<string, string> | undefined);
      }

      return localBashOps.exec(translatedCommand, translatedCwd, degradedOptions);
    },
  };
}

// ---------------------------------------------------------------------------
// ReadOperations
// ---------------------------------------------------------------------------

export function createSandboxedReadOps(workspace: string, mappings: PathMapping[]): ReadOperations {
  return {
    async readFile(absPath: string): Promise<Buffer> {
      const realPath = validatePath(absPath, workspace, "read", mappings);
      const st = await fsStat(realPath);
      if (st.size > SANDBOX_MAX_FILE_SIZE) {
        audit.auditFileSizeExceeded(realPath, st.size, SANDBOX_MAX_FILE_SIZE);
        throw new Error(
          `[Sandbox] File too large to read: ${(st.size / 1024 / 1024).toFixed(1)}MB ` +
          `exceeds limit of ${(SANDBOX_MAX_FILE_SIZE / 1024 / 1024).toFixed(0)}MB.`,
        );
      }
      return fsReadFile(realPath);
    },
    async access(absPath: string): Promise<void> {
      const realPath = validatePath(absPath, workspace, "read", mappings);
      return fsAccess(realPath);
    },
  };
}

// ---------------------------------------------------------------------------
// WriteOperations
// ---------------------------------------------------------------------------

export function createSandboxedWriteOps(workspace: string, mappings: PathMapping[]): WriteOperations {
  return {
    async writeFile(absPath: string, content: string): Promise<void> {
      const realPath = validatePath(absPath, workspace, "write", mappings);
      enforceFileSize(content, "File write");
      sandboxWriteFile(realPath, content);
    },
    async mkdir(dir: string): Promise<void> {
      const realPath = validatePath(dir, workspace, "write", mappings);
      await fsMkdir(realPath, { recursive: true });
    },
  };
}

// ---------------------------------------------------------------------------
// EditOperations
// ---------------------------------------------------------------------------

export function createSandboxedEditOps(workspace: string, mappings: PathMapping[]): EditOperations {
  return {
    async readFile(absPath: string): Promise<Buffer> {
      const realPath = validatePath(absPath, workspace, "read", mappings);
      const st = await fsStat(realPath);
      if (st.size > SANDBOX_MAX_FILE_SIZE) {
        audit.auditFileSizeExceeded(realPath, st.size, SANDBOX_MAX_FILE_SIZE);
        throw new Error(
          `[Sandbox] File too large to read for edit: ${(st.size / 1024 / 1024).toFixed(1)}MB ` +
          `exceeds limit of ${(SANDBOX_MAX_FILE_SIZE / 1024 / 1024).toFixed(0)}MB.`,
        );
      }
      return fsReadFile(realPath);
    },
    async writeFile(absPath: string, content: string): Promise<void> {
      const realPath = validatePath(absPath, workspace, "write", mappings);
      enforceFileSize(content, "File edit");
      sandboxWriteFile(realPath, content);
    },
    async access(absPath: string): Promise<void> {
      const realPath = validatePath(absPath, workspace, "write", mappings);
      return fsAccess(realPath);
    },
  };
}

// ---------------------------------------------------------------------------
// GrepOperations
// ---------------------------------------------------------------------------

export function createSandboxedGrepOps(workspace: string, mappings: PathMapping[]): GrepOperations {
  return {
    isDirectory(absPath: string): boolean | Promise<boolean> {
      const realPath = validatePath(absPath, workspace, "read", mappings);
      return statSync(realPath).isDirectory();
    },
    readFile(absPath: string): string | Promise<string> {
      const realPath = validatePath(absPath, workspace, "read", mappings);
      const st = statSync(realPath);
      if (st.size > SANDBOX_MAX_FILE_SIZE) {
        throw new Error(
          `[Sandbox] File too large to read for grep: ${(st.size / 1024 / 1024).toFixed(1)}MB ` +
          `exceeds limit of ${(SANDBOX_MAX_FILE_SIZE / 1024 / 1024).toFixed(0)}MB.`,
        );
      }
      return fsReadFile(realPath, "utf-8");
    },
  };
}

// ---------------------------------------------------------------------------
// FindOperations
// ---------------------------------------------------------------------------

export function createSandboxedFindOps(workspace: string, mappings: PathMapping[]): FindOperations {
  return {
    exists(absPath: string): boolean | Promise<boolean> {
      const translated = virtualToReal(absPath, mappings);
      const result = validateWorkspacePath(translated, workspace, "read");
      if (!result.ok) return false;
      return existsSync(result.realPath);
    },
    glob(pattern: string, cwd: string, options: {
      ignore: string[];
      limit: number;
    }): string[] | Promise<string[]> {
      // Validate cwd
      const translatedCwd = virtualToReal(cwd, mappings);
      const cwdResult = validateWorkspacePath(translatedCwd, workspace, "read");
      if (!cwdResult.ok) return [];
      // Delegate to default fs-based glob (simple implementation)
      // The SDK's find tool falls back to fs when fd is not available
      try {
        const realPaths = simpleGlob(pattern, cwdResult.realPath, options.limit);
        return realPaths.map((p) => realToVirtual(p, mappings));
      } catch {
        return [];
      }
    },
  };
}

/**
 * Minimal glob implementation for sandboxed find.
 * Uses lstatSync to detect symlinks and avoid following them outside the workspace.
 *
 * All symlinks are excluded from results (even safe ones like node_modules/.bin/*)
 * because resolving each symlink target to verify it stays within the workspace
 * would be too expensive for a glob operation. This is a deliberate security
 * trade-off: completeness is sacrificed to prevent directory traversal via symlinks.
 */
export function simpleGlob(pattern: string, base: string, limit: number): string[] {
  const results: string[] = [];
  const regex = globToRegex(pattern);

  function walk(dir: string, depth: number) {
    if (results.length >= limit || depth > 10) return;
    try {
      const entries = readdirSync(dir, { withFileTypes: false, encoding: "utf-8" }) as string[];
      for (const name of entries) {
        if (results.length >= limit) break;
        if (name === "." || name === "..") continue;
        const fullPath = resolve(dir, name);
        try {
          const st = lstatSync(fullPath);
          if (st.isDirectory()) {
            walk(fullPath, depth + 1);
          } else if (!st.isSymbolicLink() && regex.test(name)) {
            results.push(fullPath);
          }
        } catch {
          // Skip inaccessible entries
        }
      }
    } catch {
      // Skip inaccessible dirs
    }
  }

  walk(base, 0);
  return results;
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*+/g, ".*")  // collapse consecutive * to prevent ReDoS
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`);
}

// ---------------------------------------------------------------------------
// LsOperations
// ---------------------------------------------------------------------------

export function createSandboxedLsOps(workspace: string, mappings: PathMapping[]): LsOperations {
  return {
    exists(absPath: string): boolean | Promise<boolean> {
      const translated = virtualToReal(absPath, mappings);
      const result = validateWorkspacePath(translated, workspace, "read");
      if (!result.ok) return false;
      return existsSync(result.realPath);
    },
    stat(absPath: string) {
      const realPath = validatePath(absPath, workspace, "read", mappings);
      return fsStat(realPath);
    },
    readdir(absPath: string): string[] | Promise<string[]> {
      const realPath = validatePath(absPath, workspace, "read", mappings);
      return readdirSync(realPath, { encoding: "utf-8" }) as string[];
    },
  };
}
