import { execFile } from "child_process";
import { promisify } from "util";
import { existsSync } from "fs";
import { delimiter, dirname, join } from "path";
import { execPath } from "process";

const execFileAsync = promisify(execFile);

/**
 * Locate `npx-cli.js` shipped with the running Node.js installation.
 *
 * On Windows the `npx` on PATH is actually `npx.cmd`, which Node.js (since
 * 20.12 due to CVE-2024-27980) refuses to spawn from `execFile`/`spawn`
 * without `shell: true`. Going through a shell reintroduces quoting bugs for
 * user-supplied args. Instead we find the real `npx-cli.js` and invoke it
 * directly via the current `node` binary, which works identically on every
 * platform and needs no shell.
 */
function findNpxCli(): string | null {
  const nodeDir = dirname(execPath);
  const candidates = [
    // Windows MSI installer layout: node.exe and node_modules share a dir
    join(nodeDir, "node_modules", "npm", "bin", "npx-cli.js"),
    // Unix layout: .../bin/node + .../lib/node_modules/npm/bin/npx-cli.js
    join(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npx-cli.js"),
  ];
  for (const p of candidates) {
    try {
      if (existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

export interface RunNpxOptions {
  timeout?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export interface RunNpxResult {
  stdout: string;
  stderr: string;
}

/**
 * Cross-platform wrapper for invoking `npx <args>` without ever using a
 * shell, so user-controlled arguments are never interpreted as shell syntax.
 */
export async function runNpx(args: string[], opts: RunNpxOptions = {}): Promise<RunNpxResult> {
  const npxCli = findNpxCli();
  const { command, commandArgs } = npxCli
    ? { command: execPath, commandArgs: [npxCli, ...args] }
    : { command: "npx", commandArgs: args };

  // npm spawn 出来的子进程(如 npx 下载的包的 bin/cli.mjs,shebang 是 `#!/usr/bin/env node`)
  // 需要在 PATH 里能找到 node。macOS 上 brew/nvm 装的 node 不在 sanitizeEnv 写死的 PATH 里,
  // 这里把当前 node 的目录前置进去。来源是 process.execPath(系统启动 backend 时确定),
  // 非 caller 可控,无投毒面。
  const nodeDir = dirname(execPath);
  const baseEnv = opts.env ?? process.env;
  const pathValue = (baseEnv.PATH as string | undefined) ?? "";
  const env = pathValue.includes(nodeDir)
    ? baseEnv
    : { ...baseEnv, PATH: `${nodeDir}${delimiter}${pathValue}` };

  return execFileAsync(command, commandArgs, {
    timeout: opts.timeout,
    cwd: opts.cwd,
    env,
  });
}
