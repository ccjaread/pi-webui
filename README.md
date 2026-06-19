# PI WebUI

> 🌐 Languages: **English** | [简体中文](README.zh-CN.md)

A team workspace for AI agents. Built on [`@earendil-works/pi-coding-agent`](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) (PI Agent), it adds multi-user management, a security sandbox, and workspace isolation on top of the agent's capabilities. Admins configure models and tools; team members log in and start using it — equally suited for individual use or organization-managed deployments. Designed for non-technical users doing everyday AI-assisted work.

> **What sets it apart**: pi-web, OpenClaw, and similar projects are single-user tools with no user system or security isolation. PI WebUI supports **admin/user role separation + multi-layer sandbox isolation + workspace quota controls**, making it suitable for small teams and organizational deployments. [Detailed comparison →](docs/01-features.md)

## Interface Preview

![PI WebUI interface](docs/demo_page.jpeg)

## Features

- **Workspace isolation** — One independent workspace per project; sessions, files, and skills are all isolated
- **Session forking** — Create independent new sessions from any message, with nested forking (f1, f1.2, f2.1.3…)
- **Branch navigation** — Jump back to any node in the conversation tree to continue; switch freely between branches within the same session
- **@ file references** — Type `@` to search and reference workspace files; context is injected automatically
- **File uploads** — Drag-and-drop PDF, Office, and image files; auto-converted to Markdown
- **Multi-model support** — OpenAI / Anthropic / Google-compatible APIs; switch models mid-conversation
- **Reasoning control** — Thinking level adjustment (auto / off / minimal ~ xhigh)
- **Skills system** — Global and workspace-level skill management with search and install
- **MCP tools** — Dynamically load external tools via the Model Context Protocol
- **Sandbox isolation** — Multi-layer security with Bubblewrap + Seccomp + cgroup v2
- **Multi-user system** — Admin / user roles, invite-code registration, JWT authentication
- **Multi-language** — English, Simplified Chinese, Traditional Chinese

## Quick Start

Start the frontend and backend separately:

```bash
# Terminal 1 — backend
cd backend
npm install
npm run dev          # http://localhost:30222

# Terminal 2 — frontend
cd frontend
npm install
npm run dev          # http://localhost:5173
```

In frontend dev mode, API requests are automatically proxied to the backend at `localhost:30222`.

## Production Deployment

```bash
# Build
cd frontend && npm run build    # outputs frontend/dist/
cd backend && npm run build     # outputs backend/dist/

# Option 1: backend also serves the frontend static files
cd backend && SERVE_FRONTEND=true node dist/index.js

# Option 2: deploy frontend and backend separately
# Frontend → CDN / Nginx / Vercel
# Backend → Node.js server
# Set CORS_ORIGIN to allow the frontend's domain
```

## Project Structure

```
Pi-WebUI/
├── frontend/          # Vite 6 + React 19 + Tailwind CSS v4 + TypeScript
├── backend/           # Fastify 5 + TypeScript + SQLite
│   └── src/
│       ├── lib/       # Core libraries (sandbox, MCP, OCR, ASR, auth, database, etc.)
│       ├── routes/    # API routes
│       └── index.ts   # Entry point
└── docs/              # Detailed documentation
```

### Core concepts: Workspace / Session / Fork / user isolation

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            PI WebUI Architecture                            │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   ┌──────────┐   ┌──────────┐                ┌──────────┐                  │
│   │  Admin   │   │  User A  │                │  User B  │                  │
│   │          │   │ (regular)│                │ (regular)│                  │
│   └────┬─────┘   └────┬─────┘                └────┬─────┘                  │
│        │              │                           │                        │
│        │ Full access  │ Owns only these           │                        │
│        ▼              ▼                           ▼                        │
│   ┌──────────────────────────┐         ┌──────────────────────────┐        │
│   │  Workspace "Project Alpha"│         │   Workspace "Project Beta"│       │
│   │  ~/.pi-webui/workspaces/ │         │  ~/.pi-webui/workspaces/ │        │
│   │       └── ws-abc123/     │         │       └── ws-def456/     │        │
│   │           ├── .pi/       │         │           ├── .pi/       │        │
│   │           ├── src/       │         │           ├── docs/      │        │
│   │           └── ...        │         │           └── ...        │        │
│   └───────────┬──────────────┘         └───────────┬──────────────┘        │
│               │                                    │                       │
│               │ Sessions in this workspace          │                      │
│               ▼                                    ▼                       │
│   ┌───────────────────────────────────────────────────────────┐             │
│   │            Sessions (conversation tree — fork example)     │             │
│   │                                                           │             │
│   │   Session S1 (original session)                            │             │
│   │   │                                                       │             │
│   │   ├── msg-1 "hello"                                       │             │
│   │   ├── msg-2 "write a function"                            │             │
│   │   │       │                                               │             │
│   │   │       ├── fork ──► S2 (f1)  "rewrite in Python"        │             │
│   │   │       │           │                                   │             │
│   │   │       │           ├── fork ──► S4 (f1.1) "add types"   │             │
│   │   │       │           └── fork ──► S5 (f1.2) "add tests"   │             │
│   │   │       │                                               │             │
│   │   │       └── fork ──► S3 (f2)  "rewrite in TypeScript"    │             │
│   │   │                   │                                   │             │
│   │   │                   └── fork ──► S6 (f2.1) "export as module"│        │
│   │   │                                                       │             │
│   │   ├── msg-3 "add comments"                                │             │
│   │   └── ...                                                 │             │
│   └───────────────────────────────────────────────────────────┘             │
│                                                                             │
│   Storage: ~/.pi-webui/agent/sessions/                                      │
│       ├── s1.jsonl   (header.parentSession = null)                          │
│       ├── s2.jsonl   (header.parentSession = "s1.jsonl")                    │
│       ├── s3.jsonl   (header.parentSession = "s1.jsonl")                    │
│       ├── s4.jsonl   (header.parentSession = "s2.jsonl")                    │
│       ├── s5.jsonl   (header.parentSession = "s2.jsonl")                    │
│       └── s6.jsonl   (header.parentSession = "s3.jsonl")                    │
│                                                                             │
├─────────────────────────────────────────────────────────────────────────────┤
│  User isolation layer (multi-user.db)                                       │
│                                                                             │
│  ┌────────────────────┐  ┌─────────────────────┐  ┌────────────────────┐   │
│  │ user_workspaces    │  │ user_sessions        │  │ users              │   │
│  │ ─────────────────  │  │ ──────────────────  │  │ ─────────────────  │   │
│  │ user_id | ws_id    │  │ user_id | session_id │  │ id | role | ...    │   │
│  │ ─────────────────  │  │ ──────────────────  │  │ ─────────────────  │   │
│  │ User A | ws-abc123 │  │ User A | s1         │  │ A  | user  | ...   │   │
│  │ User A | ws-def456 │  │ User A | s2         │  │ B  | user  | ...   │   │
│  │ User B | ws-def456 │  │ User B | s7         │  │ .. | admin | ...   │   │
│  └────────────────────┘  └─────────────────────┘  └────────────────────┘   │
│                                                                             │
│  ┌─ Isolation rules ───────────────────────────────────────────────────┐    │
│  │  • Admin: can access all workspaces and sessions; can edit global   │    │
│  │    configuration (models / system prompts / MCP)                    │    │
│  │  • Regular user: can only access workspaces mapped in user_workspaces│   │
│  │  • Session isolation: non-admins can only view/operate on sessions   │    │
│  │    that belong to them in user_sessions                             │    │
│  │  • Concurrency limits: max 5 active sessions per user, 10 globally   │    │
│  │  • Workspace quota: max 200 workspaces per user                     │    │
│  │  • Single-user mode: no isolation, no login required when           │    │
│  │    ADMIN_USERNAME is not set                                        │    │
│  └──────────────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────────────┘
```


### Skills & MCP management diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                       Skills management (admin + users)                     │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  Global Skills                       Admin-only CRUD              │       │
│  │  ~/.pi-webui/agent/skills/                                         │       │
│  │      ├── python-expert/SKILL.md                                    │       │
│  │      ├── code-review/SKILL.md                                      │       │
│  │      └── ...                                                       │       │
│  └──────────────┬───────────────────────────────────────────────────┘       │
│                 │                                                           │
│                 │  Auto-seeded on workspace creation                          │
│                 │  enabled global skills are copied to workspace .pi/skills/  │
│                 ▼                                                           │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  Workspace Skills                   Workspace members can CRUD   │       │
│  │  <workspace>/.pi/skills/                                           │       │
│  │      ├── python-expert/SKILL.md   ← seeded from global             │       │
│  │      ├── custom-tool/SKILL.md     ← created inside the workspace   │       │
│  │      └── ...                                                       │       │
│  └──────────────────────────────────────────────────────────────────┘       │
│                                                                             │
│  ┌─ Permission matrix ────────────────────────────────────────────────┐    │
│  │                                                                     │    │
│  │                Global Skills         Workspace Skills                │    │
│  │  ─────────────────────────────────────────────────                  │    │
│  │  Admin        CRUD + search/install  CRUD                            │    │
│  │  Regular user Read-only list         CRUD (requires workspace access)│   │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                                                             │
│  Skills search & install flow:                                              │
│  ┌──────────┐    GET /api/skills/global     ┌──────────────┐                │
│  │  Admin   │ ────────────────────────────► │ Global Skills│                │
│  │  frontend│ ◄────────────────────────── │ list          │                │
│  │          │                               └──────────────┘                │
│  │          │    POST /api/skills/search                                    │
│  │          │ ────────────────────────────► skills.sh API                   │
│  │          │    POST /api/skills/install                                   │
│  │          │ ────────────────────────────► npx skills add                  │
│  │          │                               ┌──────────────┐                │
│  │          │                               │ ~/.pi-webui/ │                │
│  │          │   new skill is auto-available │ agent/skills/ │                │
│  │          │   for future workspaces       └──────────────┘                │
│  └──────────┘                                                               │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│                       MCP server management (admin only)                    │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  MCP config (globally unique)        Admin-only CRUD              │       │
│  │  ~/.pi-webui/mcp-servers.json                                      │       │
│  │                                                                    │       │
│  │  { "servers": [                                                    │       │
│  │      { "name": "github",    "transportType": "stdio",              │       │
│  │        "command": "npx", "args": [...], "enabled": true },         │       │
│  │      { "name": "notion",    "transportType": "streamable-http",    │       │
│  │        "url": "https://...", "auth": "oauth", "enabled": true },   │       │
│  │      { "name": "postgres",  "transportType": "stdio",              │       │
│  │        "command": "npx", "args": [...], "enabled": false }         │       │
│  │  ] }                                                               │       │
│  └──────────────┬───────────────────────────────────────────────────┘       │
│                 │                                                           │
│                 │  Connects to enabled servers at startup                    │
│                 │  McpManager (singleton) manages the connection pool        │
│                 ▼                                                           │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  Connection management                                            │       │
│  │                                                                    │       │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐                        │       │
│  │  │ github   │  │ notion   │  │ postgres │ (disabled,             │       │
│  │  │ ● online │  │ ● online │  │ ○ offline│  not started)          │       │
│  │  └────┬─────┘  └────┬─────┘  └──────────┘                        │       │
│  │       │              │                                            │       │
│  │       │  tools:      │  tools:                                    │       │
│  │       │  - create_   │  - search_                                 │       │
│  │       │    issue     │    pages                                   │       │
│  │       │  - list_prs  │  - create_                                 │       │
│  │       │  - ...       │    database                                │       │
│  │       └──────────────┘                                            │       │
│  └──────────────┬───────────────────────────────────────────────────┘       │
│                 │                                                           │
│                 │  Tools are injected as mcp__<server>__<tool>               │
│                 │  into every agent session                                  │
│                 ▼                                                           │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  Agent Session tool injection                                     │       │
│  │                                                                    │       │
│  │  Session S1 (User A, Workspace Alpha)                              │       │
│  │  ├── Built-in tools: read, write, bash, search ...                 │       │
│  │  ├── MCP tools:                                                    │       │
│  │  │   ├── mcp__github__create_issue                                 │       │
│  │  │   ├── mcp__github__list_prs                                     │       │
│  │  │   ├── mcp__notion__search_pages                                 │       │
│  │  │   └── mcp__notion__create_database                              │       │
│  │  └── Sandbox tools: sandboxed_read, sandboxed_write ...            │       │
│  │                                                                    │       │
│  │  Session S7 (User B, Workspace Beta)                               │       │
│  │  ├── Built-in tools: read, write, bash, search ...                 │       │
│  │  ├── MCP tools: (same as S1; MCP tools are shared globally)        │       │
│  │  │   ├── mcp__github__create_issue                                 │       │
│  │  │   ├── mcp__github__list_prs                                     │       │
│  │  │   ├── mcp__notion__search_pages                                 │       │
│  │  │   └── mcp__notion__create_database                              │       │
│  │  └── Sandbox tools: sandboxed_read, sandboxed_write ...            │       │
│  └──────────────────────────────────────────────────────────────────┘       │
│                                                                             │
│  ┌─ Permissions & security ───────────────────────────────────────────┐    │
│  │                                                                     │    │
│  │  Permissions:                                                       │    │
│  │    • Admin: CRUD on MCP server configs, connect/disconnect, OAuth   │    │
│  │    • Regular user: read-only — can view server and tool lists       │    │
│  │    • MCP tools are visible and usable across all users' sessions    │    │
│  │                                                                     │    │
│  │  Security:                                                          │    │
│  │    • stdio command allowlist: npx, node, python3, python (extensible)│   │
│  │    • Inline code execution flags like -e/--eval/-c are blocked      │    │
│  │    • SSRF protection: URL fields reject internal/private IPs        │    │
│  │    • Environment filtering: only safe prefixes are passed           │    │
│  │      (TERM, LANG, NPM_CONFIG_...)                                   │    │
│  │    • Lifecycle: keep-alive (auto-reconnect) / lazy / eager + idle   │    │
│  │      timeout                                                        │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────────────┘
```


## Tech Stack

**Frontend**: Vite 6, React 19, Tailwind CSS v4, TypeScript, i18next

**Backend**: Fastify 5, TypeScript, better-sqlite3, SSE streaming

**Core dependency**: `@earendil-works/pi-coding-agent` (the agent SDK)

## Data Directory

The default data root is `~/.pi-webui/` (overridable via `PI_WEB_HOME`):

```
~/.pi-webui/
├── agent/
│   ├── sessions/          # Session files (JSONL)
│   ├── settings.json      # Agent settings
│   ├── models.json        # Model configuration
│   ├── SYSTEM.md          # Custom global system prompt (optional)
│   ├── APPEND_SYSTEM.md   # Global appended prompt (optional)
│   └── skills/            # Global skills
├── workspaces/            # Workspace directories
├── mcp-servers.json       # MCP server configuration
├── mcp-oauth/             # MCP OAuth tokens
└── multiuser.db           # Multi-user database (when enabled)
```

## Detailed Documentation

For the full usage guide and configuration reference, see the [docs/](docs/README.md) directory (8 chapters).

## Environment Variables

### Frontend

| Variable | Description | Default |
|----------|-------------|---------|
| `VITE_API_BASE` | Backend API URL | `http://localhost:30222` (dev) / empty (prod, same origin) |
| `VITE_APP_NAME` | Application display name | `Pi-WebUI` (prod) / `Pi-WebUI-dev` (dev) |
| `VITE_DEBUG_CHAT` | Enable chat debug logging (`"1"` to enable) | unset (off) |

### Backend

See [docs/02-configuration.md](docs/02-configuration.md) for the full environment variable list.

## Model Configuration Notes

The model configuration file lives at `~/.pi-webui/agent/models.json`. When using OpenAI-compatible APIs (e.g. Dashscope/Qwen) with reasoning models, you need to manually set the `compat` field:

```jsonc
{
  "id": "qwen3.6-plus",
  "reasoning": true,
  "compat": {
    "supportsDeveloperRole": false,  // disable "developer" role, use "system" instead
    "thinkingFormat": "qwen"          // use Qwen's reasoning parameter format
  }
}
```

## MCP Tools & Virtual Paths

PI WebUI hides the real filesystem path from the LLM — the LLM sees `/mnt/workspace/` and `~/`, while the real storage lives at `~/.pi-webui/workspaces/<workspaceId>/`. Inputs and outputs of built-in tools are translated/sanitized automatically, **but MCP tool input parameters are not translated**: if an MCP server expects a path argument (e.g. filesystem or git-style servers), the virtual path the LLM passes will cause the server to fail to find the file.

Before enabling an MCP server that touches local filesystem paths, perform path rewriting at the server-config layer (e.g. via a wrapper script), or avoid enabling it. See [docs/06-mcp.md](docs/06-mcp.md#paths--virtualization) for details.

## About

This project was built via Vibe Coding.

## Acknowledgements

This project is inspired by the excellent work of the following projects:

- [pi-web](https://github.com/agegr/pi-web) — frontend architecture and UI reference
- [DeerFlow](https://github.com/bytedance/deer-flow) — virtual path bidirectional mapping (`PathMapping` + `LocalSandbox` architecture) reference

## License

[MIT](LICENSE)
