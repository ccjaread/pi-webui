# Sandbox & Security

> 🌐 Languages: **English** | [简体中文](04-sandbox.zh-CN.md)

## Sandbox Modes

PI WebUI provides four sandbox isolation modes, configured via the `SANDBOX_MODE` environment variable:

| Mode | Description | Use case |
|------|-------------|----------|
| `off` | No sandbox; the agent has full host access | Dev/debug only — **never use in production** |
| `local` | Path validation + command filtering only, no process isolation | Low-security environments |
| `bwrap` | Bubblewrap process isolation only, no path/command checks | Environments that already have external security measures |
| `full` | Path validation + command filtering + Bubblewrap (recommended) | Production |

The default mode is `full`.

---

## Bubblewrap Process Isolation

Uses Linux namespaces for process-level isolation:

- **Mount namespace** — the workspace is mounted read-write; system directories are mounted read-only
- **PID namespace** — processes inside the sandbox cannot see host processes
- **Network namespace** — network access is disabled by default (can be enabled via `SANDBOX_ALLOW_NETWORK`)
- **tmpfs** — `/tmp` uses tmpfs; size controlled by `SANDBOX_BWRAP_TMP_SIZE`

---

## Seccomp BPF

Blocks dangerous syscalls; supports x86_64 and aarch64 architectures.

Blocked syscalls include (but are not limited to):

- `reboot`, `mount`, `umount2` — system operations
- `ptrace` — process debugging
- `keyctl`, `add_key`, `request_key` — keyring operations
- `init_module`, `delete_module` — kernel module operations

---

## cgroup v2 Resource Limits

Controls sandboxed process resource usage via cgroup v2:

| Limit | Environment variable | Default |
|-------|----------------------|---------|
| Memory limit | `SANDBOX_MAX_MEMORY_MB` | `1024` MB |
| CPU quota | `SANDBOX_MAX_CPU_QUOTA` | `50` % |
| PID count | `SANDBOX_MAX_PIDS` | `200` |

Set to `0` to disable a limit. Requires cgroup v2 support on the system.

---

## Command Filtering

A configurable blocklist of dangerous commands prevents the agent from running high-risk commands (e.g. `rm -rf /`, `dd`, `mkfs`).

---

## Path Validation

Ensures the agent's file operations stay within the workspace:

- Write operations are restricted to the workspace directory
- Read operations can access the workspace plus external paths specified by `SANDBOX_ALLOWED_EXTERNAL_PATHS`
- Default readable paths: `/usr`, `/lib`, `/lib64`, `/bin`, `/sbin`, `/opt`

---

## Virtual Path Mapping

What the LLM sees in the system prompt is a **virtual path**, different from the real storage path. This mapping is orthogonal to sandbox mode — it is active even when `SANDBOX_MODE=off`.

### Path Mapping

| LLM perspective (virtual) | Real storage | Where it's handled |
|---------------------------|--------------|--------------------|
| `/mnt/workspace/` | `~/.pi-webui/workspaces/<workspaceId>/` | Core mapping; all tool inputs/outputs translated both ways |
| `~/` | Current user's home directory (e.g. `/Users/<user>/`) | Fallback sanitization, output only |

### Data Flow

```
LLM tool call write("/mnt/workspace/hello.py", content)
        │
        ▼ virtualToReal()
real path ~/.pi-webui/workspaces/<id>/hello.py
        │
        ▼ sandbox validation + file operation
        │
        ▼ sanitizeOutput()
LLM receives output (real paths replaced with /mnt/workspace/...)
        │
        ▼ SSE encode() runs sanitizeOutput() again
Frontend receives events (no real paths leak)
```

### Implementation

| Function | File | Responsibility |
|----------|------|----------------|
| `buildPathMappings(cwd)` | `backend/src/lib/virtual-paths.ts` | Build the mapping table from the workspace cwd |
| `virtualToReal(path, mappings)` | same | Translate tool input parameters |
| `realToVirtual(path, mappings)` | same | Reverse translation (internal use) |
| `sanitizeOutput(text, mappings)` | same | Sanitize output text (paths + home directory) |

### Coverage

- **Built-in tools**: all `create*Ops` in `operations.ts` (read/write/edit/list/glob/grep/bash, etc.) translate inputs in `validatePath()` and sanitize return values via `sanitizeOutput`.
- **SSE event stream**: `encode()` in `agent.ts` uniformly sanitizes all events.
- **HTTP endpoints**: responses from `/api/agent/:id`, `/api/sessions/:id?includeState`, `/api/agent/new` all pass through `sanitizeOutput`.
- **MCP tools**: the output side is auto-sanitized; **input parameters are not translated** (see [06-mcp.md](06-mcp.md#paths--virtualization)).

### bwrap Mode

The workspace mount point inside the bwrap sandbox is also `/mnt/workspace`, matching the virtual path the LLM sees — so even when bwrap transparently rewrites paths, the paths the LLM passes still work.

---

## Audit Log

Sandbox operations produce a full audit log, including command execution and file operations.

---

## Deployment Requirements

- Linux kernel with cgroup v2 support
- `bwrap` (bubblewrap) binary installed
- For `full` mode: root privileges or appropriate capabilities

---

## Security Notes

- **`off` mode** — the agent can run any command and read/write any file; for development only
- **`SANDBOX_ALLOW_NETWORK=true`** — allows the sandboxed process to make outbound network connections, which could be used for data exfiltration
- **MCP stdio command allowlist** — `docker` and `uvx` are excluded by default because they can bypass the sandbox and execute arbitrary code
- **SSRF protection** — Provider baseUrl is not allowed to point to internal/private addresses
