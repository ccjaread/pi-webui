# System Prompt Architecture

> 🌐 Languages: **English** | [简体中文](03-system-prompt.zh-CN.md)

## Overview

The System Prompt is not stored in a database; it is built dynamically by the `@earendil-works/pi-coding-agent` SDK on every conversation turn. PI WebUI injects workspace-related uploaded-file context on top of this.

---

## 1. Global Initial System Prompt Template

### Sources: SDK built-in default + file overrides

| Source | Path | Description |
|--------|------|-------------|
| SDK built-in default | `pi-coding-agent/dist/core/system-prompt.js` | "You are an expert coding assistant..." hardcoded in the SDK |
| Global custom override | `~/.pi-webui/agent/SYSTEM.md` | Overrides the entire base prompt (takes precedence over the SDK default) |
| Workspace-level override | `<workspace>/.pi/SYSTEM.md` | Overrides the entire base prompt (highest priority) |
| Global append | `~/.pi-webui/agent/APPEND_SYSTEM.md` | Appended to the end of the base prompt |
| Workspace-level append | `<workspace>/.pi/APPEND_SYSTEM.md` | Appended to the end of the base prompt |

Priority: `workspace SYSTEM.md` > `global SYSTEM.md` > `SDK default`

`PI_CODING_AGENT_DIR` is set to `~/.pi-webui/agent` in `backend/src/index.ts`.

---

## 2. Workspace-Level System Prompt Storage

There is no separate "workspace prompt" storage. Each workspace corresponds to an independent agent session, and the session's system prompt is generated in memory at runtime. Workspaces are linked to prompts by path:

```
workspace → workspaceId → workspacePath (~/.pi-webui/workspaces/<workspaceId>/)
                          ↓
                used as the agent session's cwd
                          ↓
    the SDK discovers .pi/SYSTEM.md, AGENTS.md, etc. in this directory
```

Key files:

- Workspace registry: `~/.pi-webui/workspaces.json` (`backend/src/lib/workspace-manager.ts`)
- Workspace directory: `~/.pi-webui/workspaces/<workspaceId>/`
- `resolveWorkspaceCwd(workspaceId)` → returns the workspace path

---

## 3. System Prompt Assembly Flow

```
┌─────────────────────────────────────────────────────────────┐
│ 1. File discovery phase (Resource Loader)                    │
│    SDK: resource-loader.js:reload()                         │
│    ├─ discoverSystemPromptFile() → SYSTEM.md                │
│    ├─ discoverAppendSystemPromptFile() → APPEND_SYSTEM.md   │
│    ├─ loadProjectContextFiles() → AGENTS.md / CLAUDE.md     │
│    └─ loadSkills() → skills/*/SKILL.md                      │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ 2. Base prompt construction (inside the SDK)                 │
│    SDK: agent-session.js:_rebuildSystemPrompt()              │
│    SDK: system-prompt.js:buildSystemPrompt()                 │
│    ├─ Base template (SDK default or SYSTEM.md override)      │
│    ├─ + APPEND_SYSTEM.md appended content                    │
│    ├─ + <project_context> block (AGENTS.md/CLAUDE.md)        │
│    ├─ + <available_skills> block (skills list)               │
│    ├─ + Current date + working directory                     │
│    └─ → produces _baseSystemPrompt (in memory)               │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ 3. PI WebUI workspace-level context injection                │
│    backend/src/lib/upload-context-extension.ts               │
│    buildExtensionFactories()                                 │
│    ├─ Registers a before_agent_start event hook              │
│    ├─ Reads <workspace>/.assets/manifest.json (uploads done) │
│    ├─ Builds the <uploaded_files> block (uploaded file list) │
│    └─ Returns the modified systemPrompt via the hook         │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ 4. Per-turn prompt application                               │
│    SDK: agent-session.js:prompt()                            │
│    ├─ Extension before_agent_start hook may modify the prompt│
│    ├─ If extension did not modify → reset to _baseSystemPrompt│
│    └─ → sent to the LLM API                                  │
└─────────────────────────────────────────────────────────────┘
```

---

## 4. When Workspace-Level Injection Triggers

Upload context is injected via the `before_agent_start` extension hook, which fires automatically before each conversation turn.

Registration site: when `rpc-manager.ts` creates an agent session, it registers the hook via `buildExtensionFactories(workspacePath)`.

De-duplication: it checks whether `event.systemPrompt` already contains `<uploaded_files>`.

---

## 5. Path Obfuscation (virtual path replacement)

After the system prompt is assembled and before it is sent to the LLM, it passes through a layer of **path obfuscation** — real host paths are replaced with virtual paths from the LLM's perspective.

| LLM perspective | Real path |
|-----------------|-----------|
| `/mnt/workspace/` | `~/.pi-webui/workspaces/<workspaceId>/` |
| `~/` | `/Users/<user>/` (or the platform-equivalent home) |

Implementation: `backend/src/lib/path-obfuscation-extension.ts` (registered as an SDK extension; calls `sanitizeOutput()` on the system prompt). The core mapping functions live in `backend/src/lib/virtual-paths.ts`.

Effects:

- The "Current working directory" the LLM sees is `/mnt/workspace`; when it references workspace files it uses `/mnt/workspace/foo.py`.
- When the LLM calls tools with these virtual paths, `validatePath()` in `operations.ts` translates them back to real paths via `virtualToReal()`.
- If tool results contain real paths, `sanitizeOutput()` replaces them with virtual paths.

See [04-sandbox.md → "Virtual Path Mapping"](04-sandbox.md#virtual-path-mapping) for details.

---

## 6. Frontend Fetch & Display Flow

```
backend agent.state.systemPrompt
        │
        │ GET /api/sessions/{id}?includeState  (when loading a session)
        │ GET /api/agent/{id}                   (after agent_end event)
        ▼
useAgentSession hook
  systemPrompt state
        │
        │ onSystemPromptChange callback
        ▼
AppShell component
  systemPrompt state
        │
        │ passed to SettingsPage as prop
        ▼
SettingsPage
  workspace-prompts tab → read-only display (pre-wrap)
  three states: has content / empty string / null (not loaded)
```

The system prompt shown on the frontend is read-only and cannot be edited.

---

## 7. Custom System Prompts

### Overriding the Base Prompt

Create `~/.pi-webui/agent/SYSTEM.md` (global) or `<workspace>/.pi/SYSTEM.md` (workspace); its contents will fully replace the SDK's default "You are an expert coding assistant..." prompt.

### Appending Content

Create `~/.pi-webui/agent/APPEND_SYSTEM.md` (global) or `<workspace>/.pi/APPEND_SYSTEM.md` (workspace); its contents will be appended to the end of the base prompt without overwriting the original.

### Project Context

Place an `AGENTS.md` or `CLAUDE.md` in the workspace directory; the SDK will auto-load it and inject it as a `<project_context>` block in the system prompt.

---

## 8. Key File Index

| Role | File path |
|------|-----------|
| Workspace registry & management | `backend/src/lib/workspace-manager.ts` |
| Agent routes (session creation) | `backend/src/routes/agent.ts` |
| RPC session management + extension registration | `backend/src/lib/rpc-manager.ts` |
| Upload-context extension | `backend/src/lib/upload-context-extension.ts` |
| Upload manifest management | `backend/src/lib/upload-manifest.ts` |
| Virtual-path core mapping | `backend/src/lib/virtual-paths.ts` |
| System-prompt path-obfuscation extension | `backend/src/lib/path-obfuscation-extension.ts` |
| Setting PI_CODING_AGENT_DIR at startup | `backend/src/index.ts` |
| Frontend agent-session hook | `frontend/src/hooks/useAgentSession.ts` |
| Frontend system-prompt display | `frontend/src/components/SettingsPage.tsx` |
| Frontend state lifting | `frontend/src/components/AppShell.tsx` |
