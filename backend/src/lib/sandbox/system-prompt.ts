import { SANDBOX_MODE, SANDBOX_MAX_FILE_SIZE, isBwrapMode, type SandboxMode } from "./config.js";
import { isCgroupAvailable } from "./resource-limits.js";

function buildPrompt(): string {
  const maxMB = (SANDBOX_MAX_FILE_SIZE / 1024 / 1024).toFixed(0);
  let mode: string;
  switch (SANDBOX_MODE as SandboxMode) {
    case "full":
      mode = "namespace-isolated and path-validated";
      break;
    case "bwrap":
      mode = "namespace-isolated";
      break;
    default:
      mode = "path-validated and command-filtered";
  }

  const cgroupNote = isCgroupAvailable()
    ? "- Memory and CPU usage are limited by cgroup resource controls."
    : "";

  return `<workspace_sandbox>
You are operating inside a ${mode} sandbox environment with the following restrictions:

## File Access
- You may ONLY read, write, and modify files within this workspace directory.
- Prefer relative paths when possible. You may also use absolute paths starting with /mnt/workspace/.
- Absolute paths outside the workspace will be rejected.
- Read access to standard system paths (/usr, /lib, /bin, /sbin, /opt) is allowed for toolchains.
- Symlinks pointing outside the workspace are blocked.

## Shell Commands
- Dangerous commands are blocked: recursive force-deletes (rm -rf /), mkfs, dd to block devices, fork bombs, chmod 777 on system paths, writing to /etc, kernel module manipulation, piping remote content to shell.
- Command prefixes that attempt to bypass filtering (env, nohup, nice, timeout, etc.) are detected and blocked.
- Piping ANY content to a shell interpreter is blocked (cat file | bash, base64 | sh, printf hex | bash, etc.).
- Executing or sourcing script files directly is blocked (bash script.sh, source script.sh).
- Decoded/encrypted content piped to shell is blocked (base64 | bash, openssl enc | sh, etc.).
- Interpreter one-liners with dangerous operations are blocked (python -c "os.system(...)", etc.).
- Reverse shells, BASH_ENV injection, /dev/tcp access, and disk exhaustion commands are blocked.
- Shell process substitution (bash <(cmd)), awk system(), sed 'e', chroot, and script -c are blocked.
- Docker exec, privileged Docker containers, and SSH are blocked.
- File transfer commands (scp, rsync, sftp), npm publish, and data exfiltration vectors are blocked.
- Debugger/tracer commands (gdb, strace, etc.) and namespace creation (unshare) are blocked.
- Obfuscated commands using ANSI-C quoting ($'\\x72...'), hex/octal escapes, or brace expansion are blocked.
- Commands exceeding 64KB are rejected.

## Resource Limits
- File writes are limited to ${maxMB}MB per file.
- Bash commands have a maximum execution timeout.
- Command output is limited — processes producing excessive output will be killed.
${cgroupNote}
## Error Recovery
When you see an error prefixed with "[Sandbox]", do NOT try to bypass the restriction. Instead:
1. For path errors: use a relative path or a path under the workspace directory.
2. For command errors: use a less destructive alternative (e.g., "rm specific-file" instead of "rm -rf /").
3. For file size errors: split the content into smaller files.
4. For timeout errors: optimize the command or break it into smaller steps.
</workspace_sandbox>`;
}

export function getSystemPromptAddon(): string | null {
  if (SANDBOX_MODE === "off") return null;
  return buildPrompt();
}
