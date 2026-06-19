# 系统提示词架构

> 🌐 Languages: [English](03-system-prompt.md) | **简体中文**

## 概述

System Prompt 不存储在数据库中，而是由 `@earendil-works/pi-coding-agent` SDK 在每次对话轮次动态构建。PI WebUI 在此基础上注入 workspace 相关的上传文件上下文。

---

## 1. 全局初始 System Prompt 模板

### 来源：SDK 内置默认 + 文件覆盖

| 来源 | 路径 | 说明 |
|------|------|------|
| SDK 内置默认 | `pi-coding-agent/dist/core/system-prompt.js` | "You are an expert coding assistant..." 硬编码在 SDK 中 |
| 全局自定义覆盖 | `~/.pi-webui/agent/SYSTEM.md` | 覆盖整个基础 prompt（优先级高于 SDK 默认） |
| 工作区级自定义覆盖 | `<workspace>/.pi/SYSTEM.md` | 覆盖整个基础 prompt（最高优先级） |
| 全局追加内容 | `~/.pi-webui/agent/APPEND_SYSTEM.md` | 追加到基础 prompt 末尾 |
| 工作区级追加内容 | `<workspace>/.pi/APPEND_SYSTEM.md` | 追加到基础 prompt 末尾 |

优先级：`工作区 SYSTEM.md` > `全局 SYSTEM.md` > `SDK 默认`

`PI_CODING_AGENT_DIR` 在 `backend/src/index.ts` 被设为 `~/.pi-webui/agent`。

---

## 2. Workspace 级 System Prompt 的存储

没有独立的 "workspace prompt" 存储。每个 workspace 对应一个独立的 agent session，session 的 system prompt 在内存中动态生成。Workspace 通过路径与 prompt 关联：

```
workspace → workspaceId → workspacePath (~/.pi-webui/workspaces/<workspaceId>/)
                          ↓
                作为 agent session 的 cwd
                          ↓
    SDK 在此目录下发现 .pi/SYSTEM.md、AGENTS.md 等文件
```

关键文件：

- Workspace 注册表：`~/.pi-webui/workspaces.json`（`backend/src/lib/workspace-manager.ts`）
- Workspace 目录：`~/.pi-webui/workspaces/<workspaceId>/`
- `resolveWorkspaceCwd(workspaceId)` → 返回 workspace 路径

---

## 3. System Prompt 组装流程

```
┌─────────────────────────────────────────────────────────────┐
│ 1. 文件发现阶段（Resource Loader）                           │
│    SDK: resource-loader.js:reload()                         │
│    ├─ discoverSystemPromptFile() → SYSTEM.md               │
│    ├─ discoverAppendSystemPromptFile() → APPEND_SYSTEM.md  │
│    ├─ loadProjectContextFiles() → AGENTS.md / CLAUDE.md    │
│    └─ loadSkills() → skills/*/SKILL.md                     │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ 2. 基础 Prompt 构建（SDK 内部）                              │
│    SDK: agent-session.js:_rebuildSystemPrompt()             │
│    SDK: system-prompt.js:buildSystemPrompt()                │
│    ├─ 基础模板（SDK默认 或 SYSTEM.md 覆盖）                  │
│    ├─ + APPEND_SYSTEM.md 追加内容                           │
│    ├─ + <project_context> 块（AGENTS.md/CLAUDE.md 内容）    │
│    ├─ + <available_skills> 块（Skills 列表）                │
│    ├─ + Current date + working directory                    │
│    └─ → 生成 _baseSystemPrompt（内存）                      │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ 3. PI WebUI Workspace 级上下文注入                            │
│    backend/src/lib/upload-context-extension.ts              │
│    buildExtensionFactories()                                │
│    ├─ 注册 before_agent_start 事件钩子                      │
│    ├─ 读取 <workspace>/.assets/manifest.json（已完成上传）   │
│    ├─ 构建 <uploaded_files> 块（已上传文件列表）             │
│    └─ 通过 extension 钩子返回修改后的 systemPrompt           │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ 4. 每轮对话 Prompt 应用                                      │
│    SDK: agent-session.js:prompt()                           │
│    ├─ Extension before_agent_start 钩子可修改 prompt        │
│    ├─ 若 extension 未修改 → 重置为 _baseSystemPrompt       │
│    └─ → 发送到 LLM API                                     │
└─────────────────────────────────────────────────────────────┘
```

---

## 4. Workspace 级内容注入的触发时机

上传上下文通过 `before_agent_start` Extension 钩子注入，在每轮对话开始前自动触发。

注册位置：`rpc-manager.ts` 创建 agent session 时通过 `buildExtensionFactories(workspacePath)` 注册。

防重复机制：检查 `event.systemPrompt` 中是否已包含 `<uploaded_files>`。

---

## 5. 路径混淆（虚拟路径替换）

system prompt 在组装完成后、发送到 LLM 之前，会经过一层**路径混淆**——把真实宿主路径替换为 LLM 视角的虚拟路径。

| LLM 视角 | 真实路径 |
|----------|---------|
| `/mnt/workspace/` | `~/.pi-webui/workspaces/<workspaceId>/` |
| `~/` | `/Users/<user>/`（或对应平台的 home） |

实现位置：`backend/src/lib/path-obfuscation-extension.ts`（注册为 SDK extension，在 system prompt 上调用 `sanitizeOutput()`）。核心映射函数在 `backend/src/lib/virtual-paths.ts`。

效果：
- LLM 看到的"Current working directory"是 `/mnt/workspace`，提到 workspace 文件时用 `/mnt/workspace/foo.py`。
- 当 LLM 用这些虚拟路径调用工具时，`operations.ts` 的 `validatePath()` 会用 `virtualToReal()` 翻译回真实路径。
- 工具返回结果中若包含真实路径，会被 `sanitizeOutput()` 替换回虚拟路径。

详见 [04-sandbox.md 的"虚拟路径映射"小节](04-sandbox.zh-CN.md#虚拟路径映射)。

---

## 6. 前端获取与展示流程

```
后端 agent.state.systemPrompt
        │
        │ GET /api/sessions/{id}?includeState  (加载 session 时)
        │ GET /api/agent/{id}                   (agent_end 事件后)
        ▼
useAgentSession hook
  systemPrompt state
        │
        │ onSystemPromptChange 回调
        ▼
AppShell component
  systemPrompt state
        │
        │ 传递给 SettingsPage 作为 prop
        ▼
SettingsPage
  workspace-prompts tab → 只读展示（pre-wrap 格式）
  三种状态：有内容 / 空字符串 / null（未加载）
```

前端展示的 system prompt 是只读的，不可编辑。

---

## 7. 自定义系统提示词

### 覆盖基础 Prompt

创建 `~/.pi-webui/agent/SYSTEM.md`（全局）或 `<workspace>/.pi/SYSTEM.md`（工作区），内容将完全替代 SDK 默认的 "You are an expert coding assistant..." 提示词。

### 追加内容

创建 `~/.pi-webui/agent/APPEND_SYSTEM.md`（全局）或 `<workspace>/.pi/APPEND_SYSTEM.md`（工作区），内容将追加到基础 prompt 末尾，不会覆盖原有内容。

### 项目上下文

在工作区目录下放置 `AGENTS.md` 或 `CLAUDE.md`，SDK 会自动加载为 `<project_context>` 块注入到系统提示词中。

---

## 8. 关键文件索引

| 角色 | 文件路径 |
|------|----------|
| Workspace 注册与管理 | `backend/src/lib/workspace-manager.ts` |
| Agent 路由（session 创建） | `backend/src/routes/agent.ts` |
| RPC session 管理 + extension 注册 | `backend/src/lib/rpc-manager.ts` |
| 上传上下文 Extension | `backend/src/lib/upload-context-extension.ts` |
| 上传清单管理 | `backend/src/lib/upload-manifest.ts` |
| 虚拟路径核心映射 | `backend/src/lib/virtual-paths.ts` |
| System prompt 路径混淆 Extension | `backend/src/lib/path-obfuscation-extension.ts` |
| 启动时设置 PI_CODING_AGENT_DIR | `backend/src/index.ts` |
| 前端 agent session hook | `frontend/src/hooks/useAgentSession.ts` |
| 前端 system prompt 展示 | `frontend/src/components/SettingsPage.tsx` |
| 前端 state 提升 | `frontend/src/components/AppShell.tsx` |
