# 配置说明

> 🌐 Languages: [English](02-configuration.md) | **简体中文**

## 一、按存储机制分类

### 1. 环境变量（Vite 构建时注入）

| 变量名 | 文件位置 | 默认值 | 用途 |
|--------|---------|--------|------|
| `VITE_API_BASE` | `frontend/.env.development` | `http://localhost:30222` | 后端 API 地址 |
| `VITE_API_BASE` | `frontend/.env.production` | `""` (同源) | 后端 API 地址 |
| `VITE_APP_NAME` | `frontend/.env.development` | `"Pi-WebUI-dev"` | 应用名称（标题栏） |
| `VITE_APP_NAME` | `frontend/.env.production` | `"Pi-WebUI"` | 应用名称（标题栏） |
| `VITE_DEBUG_CHAT` | `frontend/.env.development` | `"1"` | 聊天调试日志开关 |

**消费者：**

- `frontend/src/lib/api-client.ts` — API 请求基础地址
- `frontend/src/hooks/useAgentSession.ts` — 调试日志开关
- `frontend/src/components/ChatWindow.tsx` — 调试日志开关

**存储机制：** 构建时由 Vite 替换，运行时不可更改。无 UI。

---

### 2. 构建时定义（vite.config.ts）

| 定义 | 来源 | 用途 |
|------|------|------|
| `__APP_VERSION__` | `package.json` version | 聊天欢迎页展示版本号 |
| `__AGENT_VERSION__` | `package.json` version | 聊天欢迎页展示 Agent 版本号 |

---

### 3. localStorage（浏览器本地持久化）

| Key | 值域 | 默认值 | 用途 |
|-----|------|--------|------|
| `pi-webui-theme` | `"light" \| "dark"` | 无（默认 light） | 主题切换 |
| `pi-webui-lang` | `"en" \| "zh-CN" \| "zh-HK"` | 无（降级到浏览器语言→`en`） | 界面语言 |
| `pi-webui-sound-enabled` | `"true" \| "false"` | `"true"` | 通知音效开关 |
| `pi-webui-sidebar-open` | `"true" \| "false"` | `"true"` | 左侧边栏显示 |
| `pi-webui-right-panel-open` | `"true" \| "false"` | `"false"` | 右侧文件面板显示 |
| `pi-webui-explorer-visible` | `"true" \| "false"` | `"true"` | 文件树可见性 |
| `pi-webui-explorer-width` | 数字字符串 | `"240"` | 文件树宽度（180-400px） |

**UI 入口：**

- 主题：侧边栏顶部主题切换按钮
- 语言：设置页 → General → 语言下拉框
- 音效：设置页 → General → Sound 开关
- 布局：侧边栏 / 面板的开关按钮、文件树拖拽调整宽度

---

### 4. 服务端持久化（通过 REST API）

> 服务端数据根目录：`~/.pi-webui/`（可通过环境变量 `PI_WEB_HOME` 覆盖）。
> Agent 子目录：`~/.pi-webui/agent/`（启动时通过 `PI_CODING_AGENT_DIR` 环境变量从 `~/.pi/agent/` 重定向）。

#### 4.1 Agent 设置

| 项目 | 值 |
|------|-----|
| API | `PUT/GET /api/agent-settings` |
| 服务端文件 | `~/.pi-webui/agent/settings.json` |
| 写入模式 | 浅合并（PUT 请求体合并到现有 JSON 上，带进程内写锁） |

**配置字段：**

| 字段 | 类型 | 默认值 | 用途 |
|------|------|--------|------|
| `defaultToolNames` | `string[]` | `["read","bash","edit","write"]` | 默认启用的工具 |
| `defaultProvider` | `string` | — | 默认模型提供商 |
| `defaultModel` | `string` | — | 默认模型 |
| `defaultThinkingLevel` | `string` | `"auto"` | 默认思考级别 |

可选工具：`read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`

#### 4.2 模型配置（Models）

| 项目 | 值 |
|------|-----|
| API | `GET/PUT /api/models-config`、`POST /api/models-config/fetch-models` |
| 服务端文件 | `~/.pi-webui/agent/models.json` |
| 写入模式 | 全量替换 |

**Provider 级配置项：**

- `name` — 供应商标识
- `baseUrl` — API 基础地址
- `apiKey` — API 密钥（支持环境变量名、`!` 前缀 shell 命令、直接密钥）
- `api` — `"openai-completions" | "openai-responses" | "anthropic-messages" | "google-generative-ai"`

**Model 级配置项：**

- `id` / `name` — 模型标识与显示名
- `api` — 单模型 API 类型覆盖
- `reasoning` — 推理/思考模式开关
- `compat.thinkingFormat` — 思考格式（Default / OpenAI / DeepSeek / Qwen 等）
- `thinkingLevelMap` — 思考级别映射
- `input` — 输入类型（如 `["text", "image"]`）
- `contextWindow` — 上下文窗口大小（tokens）
- `maxTokens` — 最大输出 tokens
- `cost` — 费用（input / output / cacheRead / cacheWrite）

**自动获取模型列表：** 对于 OpenAI 兼容 API 的 Provider，填写 baseUrl 和 apiKey 后，可通过 "Fetch Models" 按钮自动拉取可用模型列表。

#### 4.3 MCP 服务器配置

| 项目 | 值 |
|------|-----|
| API | `GET /api/mcp/servers`、`POST /api/mcp/servers`、`PATCH /api/mcp/servers/:name`、`DELETE /api/mcp/servers/:name` |
| 服务端文件 | `~/.pi-webui/mcp-servers.json` |
| 写入模式 | 整体读写 |
| UI 入口 | 设置页 → MCP |

详见 [MCP 工具](06-mcp.zh-CN.md) 章节。

#### 4.4 Skills 配置

Settings 页面管理全局 Skills（搜索、安装、启用/禁用）。工作区 Skills 在侧边栏文件浏览器中管理。

详见 [Skills 系统](07-skills.zh-CN.md) 章节。

---

### 5. 会话级配置（运行时状态）

| 配置项 | 可选值 | 默认值 | UI 入口 |
|--------|--------|--------|---------|
| Thinking Level | `auto / off / minimal / low / medium / high / xhigh` | `auto`（从 settings.json 读取） | ChatInput → 思考级别下拉框 |
| 模型选择 | `GET /api/models` 返回的模型列表 | 服务端默认模型 | ChatInput → 模型下拉框 |
| System Prompt | 服务端下发 | — | 设置页 Workspace Prompts tab（只读展示） |

---

### 6. CSS 变量 / 设计令牌

**文件：** `frontend/src/globals.css`

通过 `<html>` 的 `dark` class 切换 light / dark 模式。主要变量包括背景色（`--bg`）、强调色（`--accent`）、文字色（`--text`）、聊天气泡背景色等。

---

### 7. 内存状态（React useState）

| 状态 | 默认值 | 用途 |
|------|--------|------|
| `openTabs` | `[]` | 打开的会话标签页 |
| `activeFileTabId` | `null` | 当前选中的文件标签页 |
| `fileTabs` | `[]` | 打开的文件标签页 |

纯 React `useState`，页面刷新后重置。会话通过 URL `?session=` 参数恢复。不使用第三方状态管理库。

---

## 二、服务端文件结构总览

```
~/.pi-webui/                              ← PI_WEB_HOME（默认 ~/.pi-webui）
├── agent/                               ← Agent 配置目录
│   ├── settings.json                    ← 用户偏好（工具、思考级别、默认模型）
│   ├── models.json                      ← Provider/模型定义（密钥、API 配置）
│   ├── auth.json                        ← 认证数据（pi-coding-agent 管理）
│   ├── sessions/                        ← 会话日志目录
│   ├── SYSTEM.md                        ← 全局自定义系统提示词（可选）
│   ├── APPEND_SYSTEM.md                 ← 全局追加提示词（可选）
│   └── skills/                          ← 全局 skills 安装目录
├── mcp-servers.json                     ← MCP 服务器注册表
├── mcp-oauth/                           ← MCP OAuth 令牌
│   └── sha256-<hash>/tokens.json        ← 每服务器一个子目录
├── workspaces.json                      ← 工作区注册表
└── workspaces/                          ← 工作区目录
    └── <workspaceId>/                   ← 每工作区一个目录
        └── **/SKILL.md                  ← Skill 定义（含 frontmatter 配置）
```

---

## 三、后端各配置文件的读写模式

| 文件 | 路径 | PUT 模式 |
|------|------|----------|
| `settings.json` | `~/.pi-webui/agent/settings.json` | 浅合并（带进程内写锁） |
| `models.json` | `~/.pi-webui/agent/models.json` | 全量替换 |
| `mcp-servers.json` | `~/.pi-webui/mcp-servers.json` | 整体读写 |
| `workspaces.json` | `~/.pi-webui/workspaces.json` | 整体读写 |
| Global Skills | `~/.pi-webui/agent/skills/<name>/SKILL.md` | 单字段修改 frontmatter |
| Workspace Skills | `~/.pi-webui/workspaces/<workspaceId>/.pi/skills/<name>/SKILL.md` | 单字段修改 frontmatter |

所有 JSON 文件均使用 `JSON.stringify(data, null, 2)` 格式化输出。

---

## 四、存储架构总览图

```
┌──────────────────────────────────────────────────────────────┐
│                         Frontend                             │
│                                                              │
│  ┌──────────────────┐  ┌──────────────┐  ┌──────────────┐   │
│  │   localStorage   │  │ React State  │  │  CSS Vars    │   │
│  │                  │  │  (内存)      │  │  (globals.css│   │
│  │ pi-webui-theme   │  │              │  │              │   │
│  │ pi-webui-lang    │  │ openTabs     │  │ --bg         │   │
│  │ pi-webui-sound   │  │ activeFileTab│  │ --accent     │   │
│  │   -enabled       │  │ fileTabs     │  │ --text       │   │
│  │ pi-webui-sidebar │  └──────────────┘  └──────────────┘   │
│  │   -open          │                                        │
│  │ pi-webui-right   │                                        │
│  │   -panel-open    │                                        │
│  │ pi-webui-explorer│                                        │
│  └──────────────────┘                                        │
│  ┌──────────────────┐                                        │
│  │   .env.*         │                                        │
│  │   (构建时注入)   │                                        │
│  │   VITE_API_BASE  │                                        │
│  │   VITE_DEBUG_CHAT│                                        │
│  └────────┬─────────┘                                        │
└───────────┼──────────────────────────────────────────────────┘
            │
            │  REST API
            ▼
┌──────────────────────────────────────────────────────────────┐
│                    Backend (~/.pi-webui/)                      │
│                                                              │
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
│  │ 写入: 浅合并     │  │ }            │  │ tokens.json  │   │
│  └──────────────────┘  │ 写入: 全量   │  │ 写入: 整体   │   │
│                        └──────────────┘  └──────────────┘   │
│  ┌──────────────────┐                                        │
│  │ workspaces.json  │  agent/skills/<name>/SKILL.md          │
│  │ (工作区注册表)   │  (全局 Skills frontmatter)             │
│  └──────────────────┘                                        │
│                                                              │
│  workspaces/<workspaceId>/.pi/skills/<name>/SKILL.md          │
│  (工作区 Skills frontmatter)                                  │
└──────────────────────────────────────────────────────────────┘
```

---

## 五、环境变量参考

### 后端 — 基础

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `PORT` | 服务端口 | `30222` |
| `HOST` | 监听地址 | `localhost` |
| `CORS_ORIGIN` | CORS 允许的前端地址 | `http://localhost:5173` |
| `PI_WEB_HOME` | 数据根目录 | `~/.pi-webui` |
| `SHOW_DOTFILES` | 文件浏览器显示隐藏文件 | `false` |
| `PI_DEV_MODE` | 开发模式（暴露完整系统提示词） | `false` |
| `LOG_LEVEL` | 日志级别 | `info` |
| `RATE_LIMIT_MAX` | 速率限制最大请求数 | `100` |
| `RATE_LIMIT_WINDOW` | 速率限制时间窗口 | `1 minute` |

### 后端 — 多用户

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `ADMIN_USERNAME` | 管理员用户名（设置后启用多用户模式） | 空（单用户） |
| `ADMIN_PASSWORD` | 管理员密码 | 空 |
| `JWT_SECRET` | JWT 签名密钥 | 自动生成 |
| `MAX_WORKSPACES_PER_USER` | 每用户最大工作区数 | `200` |

### 后端 — 沙箱

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `SANDBOX_MODE` | 沙箱模式：off / local / bwrap / full | `full` |
| `SANDBOX_BASH_TIMEOUT` | 命令超时（毫秒） | `600000`（10 分钟） |
| `SANDBOX_MAX_FILE_SIZE` | 最大写入文件大小（字节） | `10485760`（10MB） |
| `SANDBOX_MAX_OUTPUT_SIZE` | 最大输出大小（字节） | `52428800`（50MB） |
| `SANDBOX_BWRAP_TMP_SIZE` | bwrap 内 /tmp 的 tmpfs 大小 | `512m` |
| `SANDBOX_ALLOW_NETWORK` | 允许沙箱内网络访问 | `false` |
| `SANDBOX_ALLOWED_EXTERNAL_PATHS` | 工作区外可读路径 | `/usr,/lib,/lib64,/bin,/sbin,/opt` |
| `SANDBOX_MAX_MEMORY_MB` | cgroup 内存限制（MB） | `1024` |
| `SANDBOX_MAX_CPU_QUOTA` | cgroup CPU 配额（%） | `50` |
| `SANDBOX_MAX_PIDS` | cgroup PID 限制 | `200` |

### 后端 — OCR / 文档转换

支持将图片、PDF、Office 文档自动转换为 Markdown。

- Office 文档 → 本地转换（`markitdown-node`），无需外部服务
- 图片 / PDF → 调用远程 OCR 服务（需配置 `OCR_SERVICE_URL`）
- PDF 支持失败回退：OCR 不可用时自动尝试 markitdown

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `OCR_ENABLED` | 是否启用 OCR / 文档转换 | `true` |
| `OCR_PROVIDER` | 处理方式：`ocr_service` 或 `markitdown` | `ocr_service` |
| `OCR_SERVICE_URL` | OCR 服务基础地址 | 空 |
| `OCR_API_KEY` | OCR 服务 API 密钥（可选） | 空 |
| `OCR_MODEL` | OCR 模型名称 | `glm-ocr` |
| `OCR_PROMPT` | OCR 处理提示词 | `解释图片内容并转换为markdown格式` |
| `OCR_TIMEOUT` | 请求超时（秒） | `120` |
| `OCR_ALLOW_PRIVATE_URL` | 允许 OCR 服务使用私有/内网地址 | `false` |
| `OCR_FALLBACK_MARKITDOWN` | PDF OCR 失败时回退到 markitdown | `true` |
| `OCR_MAX_CONCURRENCY` | 最大并发处理数 | `5` |

OCR 服务需兼容 OpenAI Chat Completions API（接收 base64 图片，返回 Markdown 文本），例如通过vLLM部署的多模态模型。

### 后端 — ASR / 语音转文字

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `ASR_SERVICE_URL` | ASR 服务地址（OpenAI 兼容 API） | 空 |
| `ASR_MODEL` | 转录模型名称 | 空（使用服务默认） |
| `ASR_ALLOW_PRIVATE_URL` | 允许 ASR 服务使用私有/内网地址 | `false` |

ASR 服务需兼容 OpenAI Chat Completions 音频格式，例如通过vLLM部署的ASR模型。需要系统安装 `ffmpeg` 用于音频格式转换。

### 后端 — MCP

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `MCP_ALLOWED_COMMANDS` | stdio MCP 服务器允许的命令 | `npx,node,python3,python,bun` |

### 后端 — Skills

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `SKILLS_API_URL` | skills.sh 搜索 API 地址 | `https://skills.sh` |
| `SKILLS_PROXY` | npx skills install 代理地址 | 空 |

### 后端 — 会话限制

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `MAX_CONCURRENT_SESSIONS` | 全局最大并发会话数 | `10` |
| `MAX_CONCURRENT_SESSIONS_PER_USER` | 每用户最大并发会话数（多用户模式下） | `5` |
