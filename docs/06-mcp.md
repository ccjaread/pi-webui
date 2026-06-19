# MCP Tools

> 🌐 Languages: **English** | [简体中文](06-mcp.zh-CN.md)

## Overview

PI WebUI dynamically loads external tool servers via the Model Context Protocol (MCP), extending the agent's capabilities.

---

## Transports

Three transports are supported:

| Transport | Description | Use case |
|-----------|-------------|----------|
| `streamable-http` | HTTP streaming | Remote MCP servers |
| `sse` | Server-Sent Events | Remote MCP servers (legacy) |
| `stdio` | Standard I/O | Local MCP servers (launched as subprocesses) |

---

## Configuration

MCP server configuration lives at `~/.pi-webui/mcp-servers.json` and is managed via Settings → MCP.

### Per-server fields

| Field | Description |
|-------|-------------|
| `name` | Server name |
| `transport` | Transport: `streamable-http` / `sse` / `stdio` |
| `enabled` | Whether the server is enabled |

### HTTP mode (streamable-http / sse)

- `url` — server URL
- Custom headers (KEY=VALUE format)

### stdio mode

- `command` — launch command
- `args` — command arguments (comma-separated)
- `env` — environment variables (KEY=VALUE format)

### Authentication

| Method | Description |
|--------|-------------|
| `none` | No authentication |
| `bearer` | Bearer-token authentication; requires `token` |
| `oauth` | OAuth 2.0; requires `clientId`, `clientSecret`, `scope`, `redirectUri` |

### Lifecycle

| Mode | Description |
|------|-------------|
| `lazy` | Lazy-load; started on first use |
| `eager` | Connect immediately on startup |
| `keep-alive` | Keep the connection alive |

`idleTimeout` controls the idle timeout (in minutes).

---

## OAuth Authentication

OAuth tokens are stored per-server in isolation:

```
~/.pi-webui/mcp-oauth/sha256-<hash>/tokens.json
```

Each MCP server gets its own subdirectory; tokens are auto-refreshed.

---

## Command Allowlist

Launch commands in stdio mode are restricted by an allowlist, configured via the `MCP_ALLOWED_COMMANDS` environment variable.

Defaults: `npx`, `node`, `python3`, `python`, `bun`

**Security note:** `docker` and `uvx` are excluded by default because they can bypass sandbox isolation and execute arbitrary code. Carefully evaluate the security risk before adding them.

---

## Paths & Virtualization

PI WebUI hides the real host filesystem path from the LLM. The LLM sees virtual paths in the system prompt (`/mnt/workspace/` for the workspace root, `~/` for home); all built-in tools' inputs are automatically translated from virtual to real paths, and outputs are automatically sanitized — this is handled centrally by `backend/src/lib/virtual-paths.ts`, with no admin configuration required.

**However, MCP tool input parameters are not covered by this translation.** Two implications for admins:

### Input side: paths the LLM passes to MCP servers are not translated

If an MCP server's tools accept path arguments (e.g. filesystem, git, or code-search servers), the LLM passes a virtual path like `/mnt/workspace/foo.py` per the system-prompt guidance, but the MCP server only sees the real path `~/.pi-webui/workspaces/<workspaceId>/foo.py` on the host, so it returns `ENOENT`.

**Pre-enable checklist**:

1. Inspect the MCP server's tool schema for fields like `path` / `file` / `cwd` / `dir` / `filePath`.
2. If present, choose one of:
   - **Preferred**: do not enable such servers; let the LLM use the built-in `read_file` / `write_file` / `bash` tools that already support path translation.
   - **Advanced**: launch the stdio MCP server via a wrapper script that rewrites `/mnt/workspace/` to the current workspace's real path. Note that each workspace has a different path, so the wrapper needs to read it from an environment variable.
3. Known MCP servers that accept path arguments: `@modelcontextprotocol/server-filesystem`, `@modelcontextprotocol/server-git`, and various local code-search servers.

### Output side: text returned by MCP servers is auto-sanitized

Before MCP tool results are returned to the LLM, PI WebUI runs `sanitizeOutput` automatically: real workspace paths are replaced with `/mnt/workspace/`, and the home directory is replaced with `~/`. This layer requires no admin configuration; its main purpose is to prevent server error messages or return values from accidentally leaking host paths.

### Summary

- Pure-API MCP servers (GitHub, Notion, Slack, databases, etc.) don't touch local paths and are **unaffected** — they work as expected.
- MCP servers that touch local filesystem paths require admin evaluation and one of the approaches above.

---

## Usage

1. Add a server configuration in Settings → MCP
2. Fill in the URL or command depending on the transport
3. Enable the server
4. When a new session is created, MCP tools are automatically loaded into the agent's available toolset
5. The agent calls MCP tools automatically as needed

---

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /api/mcp/servers` | List all MCP server configurations |
| `POST /api/mcp/servers` | Add a new MCP server |
| `PATCH /api/mcp/servers/:name` | Modify a specific server configuration |
| `DELETE /api/mcp/servers/:name` | Delete a specific server |
| `POST /api/mcp/servers/:name/connect` | Manually connect a specific server |
| `POST /api/mcp/servers/:name/disconnect` | Disconnect a specific server |
| `POST /api/mcp/servers/test` | Test a server connection (without saving) |
| `GET /api/mcp/servers/:name/tools` | List the tools of a specific server |
| `POST /api/mcp/servers/:name/auth` | Initiate the OAuth flow |
| `POST /api/mcp/servers/:name/logout` | Revoke OAuth tokens |
