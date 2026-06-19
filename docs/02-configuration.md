# Configuration

> 🌐 Languages: **English** | [简体中文](02-configuration.zh-CN.md)

## 1. By Storage Mechanism

### 1.1 Environment Variables (injected at Vite build time)

| Variable | File | Default | Purpose |
|----------|------|---------|---------|
| `VITE_API_BASE` | `frontend/.env.development` | `http://localhost:30222` | Backend API URL |
| `VITE_API_BASE` | `frontend/.env.production` | `""` (same origin) | Backend API URL |
| `VITE_APP_NAME` | `frontend/.env.development` | `"Pi-WebUI-dev"` | Application name (title bar) |
| `VITE_APP_NAME` | `frontend/.env.production` | `"Pi-WebUI"` | Application name (title bar) |
| `VITE_DEBUG_CHAT` | `frontend/.env.development` | `"1"` | Chat debug logging toggle |

**Consumers:**

- `frontend/src/lib/api-client.ts` — API request base URL
- `frontend/src/hooks/useAgentSession.ts` — debug logging toggle
- `frontend/src/components/ChatWindow.tsx` — debug logging toggle

**Storage mechanism:** Replaced by Vite at build time; cannot be changed at runtime. No UI.

---

### 1.2 Build-Time Definitions (vite.config.ts)

| Definition | Source | Purpose |
|------------|--------|---------|
| `__APP_VERSION__` | `package.json` version | Show version on the chat welcome page |
| `__AGENT_VERSION__` | `package.json` version | Show Agent version on the chat welcome page |

---

### 1.3 localStorage (browser-side persistence)

| Key | Values | Default | Purpose |
|-----|--------|---------|---------|
| `pi-webui-theme` | `"light" \| "dark"` | none (defaults to light) | Theme toggle |
| `pi-webui-lang` | `"en" \| "zh-CN" \| "zh-HK"` | none (falls back to browser language → `en`) | UI language |
| `pi-webui-sound-enabled` | `"true" \| "false"` | `"true"` | Notification sound toggle |
| `pi-webui-sidebar-open` | `"true" \| "false"` | `"true"` | Left sidebar visibility |
| `pi-webui-right-panel-open` | `"true" \| "false"` | `"false"` | Right file panel visibility |
| `pi-webui-explorer-visible` | `"true" \| "false"` | `"true"` | File tree visibility |
| `pi-webui-explorer-width` | numeric string | `"240"` | File tree width (180–400px) |

**UI entry points:**

- Theme: theme-toggle button at the top of the sidebar
- Language: Settings → General → language dropdown
- Sound: Settings → General → Sound toggle
- Layout: sidebar / panel toggle buttons; drag to resize the file tree

---

### 1.4 Server-Side Persistence (via REST API)

> Server-side data root: `~/.pi-webui/` (overridable via the `PI_WEB_HOME` environment variable).
> Agent subdirectory: `~/.pi-webui/agent/` (redirected from `~/.pi/agent/` at startup via the `PI_CODING_AGENT_DIR` environment variable).

#### 1.4.1 Agent Settings

| Item | Value |
|------|-------|
| API | `PUT/GET /api/agent-settings` |
| Server file | `~/.pi-webui/agent/settings.json` |
| Write mode | Shallow merge (PUT body merged onto existing JSON, with in-process write lock) |

**Config fields:**

| Field | Type | Default | Purpose |
|-------|------|---------|---------|
| `defaultToolNames` | `string[]` | `["read","bash","edit","write"]` | Tools enabled by default |
| `defaultProvider` | `string` | — | Default model provider |
| `defaultModel` | `string` | — | Default model |
| `defaultThinkingLevel` | `string` | `"auto"` | Default thinking level |

Optional tools: `read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`

#### 1.4.2 Model Configuration (Models)

| Item | Value |
|------|-------|
| API | `GET/PUT /api/models-config`, `POST /api/models-config/fetch-models` |
| Server file | `~/.pi-webui/agent/models.json` |
| Write mode | Full replacement |

**Provider-level fields:**

- `name` — provider identifier
- `baseUrl` — API base URL
- `apiKey` — API key (supports env-var name, `!`-prefixed shell command, or literal key)
- `api` — `"openai-completions" | "openai-responses" | "anthropic-messages" | "google-generative-ai"`

**Model-level fields:**

- `id` / `name` — model identifier and display name
- `api` — per-model API type override
- `reasoning` — reasoning/thinking-mode toggle
- `compat.thinkingFormat` — thinking format (Default / OpenAI / DeepSeek / Qwen, etc.)
- `thinkingLevelMap` — thinking-level mapping
- `input` — input types (e.g. `["text", "image"]`)
- `contextWindow` — context window size (tokens)
- `maxTokens` — max output tokens
- `cost` — cost (input / output / cacheRead / cacheWrite)

**Auto-fetching model lists:** For OpenAI-compatible API providers, after entering baseUrl and apiKey you can click "Fetch Models" to pull the list of available models automatically.

#### 1.4.3 MCP Server Configuration

| Item | Value |
|------|-------|
| API | `GET /api/mcp/servers`, `POST /api/mcp/servers`, `PATCH /api/mcp/servers/:name`, `DELETE /api/mcp/servers/:name` |
| Server file | `~/.pi-webui/mcp-servers.json` |
| Write mode | Read/write whole file |
| UI entry | Settings → MCP |

See the [MCP Tools](06-mcp.md) chapter for details.

#### 1.4.4 Skills Configuration

The Settings page manages global skills (search, install, enable/disable). Workspace skills are managed from the sidebar file browser.

See the [Skills System](07-skills.md) chapter for details.

---

### 1.5 Session-Level Configuration (runtime state)

| Config | Options | Default | UI entry |
|--------|---------|---------|----------|
| Thinking Level | `auto / off / minimal / low / medium / high / xhigh` | `auto` (from settings.json) | ChatInput → thinking-level dropdown |
| Model selection | list returned by `GET /api/models` | server default model | ChatInput → model dropdown |
| System Prompt | sent from server | — | Settings → Workspace Prompts tab (read-only) |

---

### 1.6 CSS Variables / Design Tokens

**File:** `frontend/src/globals.css`

Light / dark mode is toggled via the `dark` class on `<html>`. Key variables include the background (`--bg`), accent (`--accent`), text (`--text`), and chat-bubble background colors.

---

### 1.7 In-Memory State (React useState)

| State | Default | Purpose |
|-------|---------|---------|
| `openTabs` | `[]` | Open session tabs |
| `activeFileTabId` | `null` | Currently selected file tab |
| `fileTabs` | `[]` | Open file tabs |

Pure React `useState`; reset on page refresh. Sessions are restored via the `?session=` URL parameter. No third-party state-management library is used.

---

## 2. Server-Side File Structure Overview

```
~/.pi-webui/                              ← PI_WEB_HOME (default ~/.pi-webui)
├── agent/                               ← Agent config directory
│   ├── settings.json                    ← User preferences (tools, thinking level, default model)
│   ├── models.json                      ← Provider/model definitions (keys, API config)
│   ├── auth.json                        ← Auth data (managed by pi-coding-agent)
│   ├── sessions/                        ← Session log directory
│   ├── SYSTEM.md                        ← Custom global system prompt (optional)
│   ├── APPEND_SYSTEM.md                 ← Global appended prompt (optional)
│   └── skills/                          ← Global skills install directory
├── mcp-servers.json                     ← MCP server registry
├── mcp-oauth/                           ← MCP OAuth tokens
│   └── sha256-<hash>/tokens.json        ← One subdirectory per server
├── workspaces.json                      ← Workspace registry
└── workspaces/                          ← Workspace directories
    └── <workspaceId>/                   ← One directory per workspace
        └── **/SKILL.md                  ← Skill definition (includes frontmatter config)
```

---

## 3. Read/Write Modes per Backend Config File

| File | Path | PUT mode |
|------|------|----------|
| `settings.json` | `~/.pi-webui/agent/settings.json` | Shallow merge (with in-process write lock) |
| `models.json` | `~/.pi-webui/agent/models.json` | Full replacement |
| `mcp-servers.json` | `~/.pi-webui/mcp-servers.json` | Read/write whole file |
| `workspaces.json` | `~/.pi-webui/workspaces.json` | Read/write whole file |
| Global Skills | `~/.pi-webui/agent/skills/<name>/SKILL.md` | Single-field frontmatter edit |
| Workspace Skills | `~/.pi-webui/workspaces/<workspaceId>/.pi/skills/<name>/SKILL.md` | Single-field frontmatter edit |

All JSON files are pretty-printed with `JSON.stringify(data, null, 2)`.

---

## 4. Storage Architecture Diagram

```
┌──────────────────────────────────────────────────────────────┐
│                         Frontend                              │
│                                                               │
│  ┌──────────────────┐  ┌──────────────┐  ┌──────────────┐   │
│  │   localStorage   │  │ React State  │  │  CSS Vars    │   │
│  │                  │  │  (in-memory) │  │  (globals.css│   │
│  │ pi-webui-theme   │  │              │  │              │   │
│  │ pi-webui-lang    │  │ openTabs     │  │ --bg         │   │
│  │ pi-webui-sound   │  │ activeFileTab│  │ --accent     │   │
│  │   -enabled       │  │ fileTabs     │  │ --text       │   │
│  │ pi-webui-sidebar │  └──────────────┘  └──────────────┘   │
│  │   -open          │                                         │
│  │ pi-webui-right   │                                         │
│  │   -panel-open    │                                         │
│  │ pi-webui-explorer│                                         │
│  └──────────────────┘                                         │
│  ┌──────────────────┐                                         │
│  │   .env.*         │                                         │
│  │  (build-time)    │                                         │
│  │   VITE_API_BASE  │                                         │
│  │   VITE_DEBUG_CHAT│                                         │
│  └────────┬─────────┘                                         │
└───────────┼───────────────────────────────────────────────────┘
            │
            │  REST API
            ▼
┌──────────────────────────────────────────────────────────────┐
│                    Backend (~/.pi-webui/)                      │
│                                                               │
│  ┌──────────────────┐  ┌──────────────┐  ┌──────────────┐   │
│  │ agent/           │  │              │  │              │   │
│  │  settings.json   │  │models.json   │  │mcp-servers   │   │
│  │                  │  │              │  │  .json       │   │
│  │ defaultToolNames │  │ providers:   │  │ servers:     │   │
│  │ defaultThinking  │  │   qwen: {    │  │   knowledge: │   │
│  │   Level          │  │     apiKey,  │  │     { url,   │   │
│  │ defaultProvider  │  │     models,  │  │     auth }   │   │
│  │ defaultModel     │  │     baseUrl  │  │              │   │
│  │                  │  │   }          │  │ mcp-oauth/   │   │
│  │ write: shallow   │  │ }            │  │ tokens.json  │   │
│  │      merge       │  │ write: full  │  │ write: whole │   │
│  └──────────────────┘  └──────────────┘  └──────────────┘   │
│  ┌──────────────────┐                                         │
│  │ workspaces.json  │  agent/skills/<name>/SKILL.md           │
│  │ (workspace reg.) │  (global skills frontmatter)            │
│  └──────────────────┘                                         │
│                                                               │
│  workspaces/<workspaceId>/.pi/skills/<name>/SKILL.md          │
│  (workspace skills frontmatter)                               │
└──────────────────────────────────────────────────────────────┘
```

---

## 5. Environment Variable Reference

### Backend — Basics

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | Service port | `30222` |
| `HOST` | Listen address | `localhost` |
| `CORS_ORIGIN` | CORS-allowed frontend URL | `http://localhost:5173` |
| `PI_WEB_HOME` | Data root directory | `~/.pi-webui` |
| `SHOW_DOTFILES` | Show hidden files in the file browser | `false` |
| `PI_DEV_MODE` | Dev mode (exposes the full system prompt) | `false` |
| `LOG_LEVEL` | Log level | `info` |
| `RATE_LIMIT_MAX` | Rate-limit max requests | `100` |
| `RATE_LIMIT_WINDOW` | Rate-limit time window | `1 minute` |

### Backend — Multi-User

| Variable | Description | Default |
|----------|-------------|---------|
| `ADMIN_USERNAME` | Admin username (when set, enables multi-user mode) | empty (single-user) |
| `ADMIN_PASSWORD` | Admin password | empty |
| `JWT_SECRET` | JWT signing secret | auto-generated |
| `MAX_WORKSPACES_PER_USER` | Max workspaces per user | `200` |

### Backend — Sandbox

| Variable | Description | Default |
|----------|-------------|---------|
| `SANDBOX_MODE` | Sandbox mode: off / local / bwrap / full | `full` |
| `SANDBOX_BASH_TIMEOUT` | Command timeout (ms) | `600000` (10 minutes) |
| `SANDBOX_MAX_FILE_SIZE` | Max file write size (bytes) | `10485760` (10MB) |
| `SANDBOX_MAX_OUTPUT_SIZE` | Max output size (bytes) | `52428800` (50MB) |
| `SANDBOX_BWRAP_TMP_SIZE` | tmpfs size for /tmp inside bwrap | `512m` |
| `SANDBOX_ALLOW_NETWORK` | Allow network access from within the sandbox | `false` |
| `SANDBOX_ALLOWED_EXTERNAL_PATHS` | Readable paths outside the workspace | `/usr,/lib,/lib64,/bin,/sbin,/opt` |
| `SANDBOX_MAX_MEMORY_MB` | cgroup memory limit (MB) | `1024` |
| `SANDBOX_MAX_CPU_QUOTA` | cgroup CPU quota (%) | `50` |
| `SANDBOX_MAX_PIDS` | cgroup PID limit | `200` |

### Backend — OCR / Document Conversion

Supports auto-converting images, PDFs, and Office documents to Markdown.

- Office documents → local conversion (`markitdown-node`); no external service needed
- Images / PDFs → calls a remote OCR service (requires `OCR_SERVICE_URL`)
- PDF fallback: if OCR is unavailable, automatically tries markitdown

| Variable | Description | Default |
|----------|-------------|---------|
| `OCR_ENABLED` | Enable OCR / document conversion | `true` |
| `OCR_PROVIDER` | How to process: `ocr_service` or `markitdown` | `ocr_service` |
| `OCR_SERVICE_URL` | OCR service base URL | empty |
| `OCR_API_KEY` | OCR service API key (optional) | empty |
| `OCR_MODEL` | OCR model name | `glm-ocr` |
| `OCR_PROMPT` | OCR processing prompt | `解释图片内容并转换为markdown格式` |
| `OCR_TIMEOUT` | Request timeout (seconds) | `120` |
| `OCR_ALLOW_PRIVATE_URL` | Allow OCR service to use private/internal addresses | `false` |
| `OCR_FALLBACK_MARKITDOWN` | Fall back to markitdown when PDF OCR fails | `true` |
| `OCR_MAX_CONCURRENCY` | Max concurrent processing | `5` |

The OCR service must be OpenAI-Chat-Completions-compatible (accepts a base64 image, returns Markdown text) — e.g. a multimodal model deployed via vLLM.

### Backend — ASR / Speech to Text

| Variable | Description | Default |
|----------|-------------|---------|
| `ASR_SERVICE_URL` | ASR service URL (OpenAI-compatible API) | empty |
| `ASR_MODEL` | Transcription model name | empty (use service default) |
| `ASR_ALLOW_PRIVATE_URL` | Allow ASR service to use private/internal addresses | `false` |

The ASR service must be OpenAI-audio-format-compatible — e.g. an ASR model deployed via vLLM. The system requires `ffmpeg` for audio format conversion.

### Backend — MCP

| Variable | Description | Default |
|----------|-------------|---------|
| `MCP_ALLOWED_COMMANDS` | Allowed commands for stdio MCP servers | `npx,node,python3,python,bun` |

### Backend — Skills

| Variable | Description | Default |
|----------|-------------|---------|
| `SKILLS_API_URL` | skills.sh search API URL | `https://skills.sh` |
| `SKILLS_PROXY` | Proxy for `npx skills install` | empty |

### Backend — Session Limits

| Variable | Description | Default |
|----------|-------------|---------|
| `MAX_CONCURRENT_SESSIONS` | Global max concurrent sessions | `10` |
| `MAX_CONCURRENT_SESSIONS_PER_USER` | Max concurrent sessions per user (multi-user mode) | `5` |
