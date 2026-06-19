# Features Guide

> 🌐 Languages: **English** | [简体中文](01-features.zh-CN.md)

## Project Positioning

PI WebUI is not limited to coding scenarios. Its core goal is to safely deliver AI capabilities to non-technical team members — admins configure models, tools, and permissions, then team members log in and start working. It also fully supports individual use.

Unlike single-user tools like pi-web or OpenClaw, PI WebUI supports **admin/user role separation + multi-layer sandbox isolation + workspace quota controls**, making it suitable for team and organizational deployments.

| | PI WebUI | pi-web | OpenClaw |
|---|---|---|---|
| **User model** | Single-user + multi-user / team | Single-user | Single-user |
| **Auth & permissions** | JWT + invite codes + role tiers | None | None |
| **Sandbox isolation** | Bubblewrap + Seccomp + cgroup v2 | None | None |
| **Workspace isolation** | Independent workspace per user | Grouped by directory | None |
| **Model management** | Backend-configured, admin-controlled | Frontend-configured | Multi-provider |

Deployment modes are also flexible:

```
Personal use: single-user mode — no login required (local only)
Team use:     set ADMIN_USERNAME → invite-code registration → role separation
```

---

## Sessions & Conversations

### Session Browser

The left sidebar lists all agent sessions grouped by workspace. Click a session to open the conversation; multiple tabs can be open at once.

### Real-time Conversation

Streamed via SSE (Server-Sent Events) for real-time interaction with the agent. You can abort a running agent or append messages after completion.

### Compress Session

Summarize and compress long sessions to save context window space.

---

## Workspaces

Each project corresponds to an independent workspace. Workspaces are fully isolated from each other:

- Independent file directory (`~/.pi-webui/workspaces/<workspaceId>/`)
- Independent skills configuration
- Independent system prompts (`.pi/SYSTEM.md`, `.pi/AGENTS.md`)
- Independent session list

The in-workspace file browser lets you browse, search, and view files in the workspace.

---

## @ File References

Type `@` in the chat input to trigger file search:

1. **Trigger** — type the `@` character (it won't trigger inside a word, so email addresses are safe)
2. **Search** — type filename keywords; the dropdown shows matching workspace files (300ms debounce)
3. **Select** — use arrow keys to navigate, Enter / Tab to confirm, Escape to cancel
4. **Reference** — once selected, `@keyword` is replaced with `@filename ` and the file is injected as context

In historical messages, `@filename` is rendered as a highlighted tag.

---

## Session Forking

Create an independent new session branch from any assistant message:

1. Every assistant message has a **Fork** button on the right (shown only when there is a user message below it)
2. Clicking it creates a new session that retains the full conversation history up to that point
3. The new session automatically replaces the current tab; the URL is updated accordingly
4. Forking supports nesting — forked sessions can be forked again

### Fork Path Display

The system automatically computes the fork hierarchy and shows path labels in tabs and the sidebar:

- `f1` — first fork
- `f1.2` — the second child fork of the first fork
- `f2.1.3` — the third child fork of the first child fork of the second fork

---

## Branch Navigation

Within the same session, you can jump back to any historical node and continue the conversation:

1. Every user message has an **Edit from here** button on the right
2. Clicking it navigates the conversation tree to that branch point and prefills the original message into the input box
3. Edit the message and send to create a new branch within the same session
4. You can switch freely between branches

### Conversation Tree Model

Internally the session uses a tree structure; every message has a `parentId` pointing to its parent. `activeLeafId` marks the currently active leaf node. Switching branches repositions to the target node via the `navigate_tree` command.

---

## File Uploads

Drag-and-drop is supported for the following formats, automatically converted to Markdown and injected as context:

- **PDF** — via OCR service or markitdown
- **Office documents** — .docx / .pptx / .xlsx (local conversion, no external service required)
- **Images** — content recognized via OCR service
- **Other files** — plain text is read directly

Uploaded file info is recorded in the workspace's `.assets/manifest.json`.

---

## Models & Tools

### Multi-Model Support

Compatible with OpenAI, Anthropic, Google Generative AI, and other API formats:

- **OpenAI Completions** — standard Chat Completions API
- **OpenAI Responses** — Responses API
- **Anthropic Messages** — Claude Messages API
- **Google Generative AI** — Gemini API

### Switching Models

You can switch models at any point mid-conversation; each provider can be configured with multiple models.

### Reasoning Control

Supports thinking level adjustment to control how deeply the model reasons:

| Level | Description |
|-------|-------------|
| `auto` | Decide automatically (default) |
| `off` | Disable reasoning |
| `minimal` | Minimal reasoning |
| `low` | Low reasoning |
| `medium` | Medium reasoning |
| `high` | High reasoning |
| `xhigh` | Extra-high reasoning |

### Tool Panel

Controls which tools the agent can use:

- `read` — read files
- `bash` — run commands
- `edit` — edit files
- `write` — write files
- `grep` — search file contents
- `find` — find files
- `ls` — list directories

### Cost Tracking

Tracks token usage and cost per model; supports configuring input / output / cacheRead / cacheWrite prices for each model.

---

## Voice Input

In-browser recording-to-text via an OpenAI-compatible ASR endpoint. Requires `ffmpeg` installed on the system for audio format conversion.

---

## Multi-Language Interface

Supports English, Simplified Chinese, and Traditional Chinese. The language setting is persisted in the browser's localStorage.
