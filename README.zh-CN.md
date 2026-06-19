# PI WebUI

> 🌐 Languages: [English](README.md) | **简体中文**

AI 智能体的团队工作平台。基于 [`@earendil-works/pi-coding-agent`](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)（PI Agent）构建，在智能体能力之上增加了多用户管理、安全沙箱和工作区隔离。管理员配置模型与工具，团队成员登录即用——既支持个人独立使用，也支持组织级管控部署。适用于非技术人员的日常 AI 辅助工作。

> **与同类项目的区别**：pi-web、OpenClaw 等均为个人工具，无用户系统和安全隔离。PI WebUI 支持 **管理员/普通用户角色分离 + 多层沙箱隔离 + 工作区配额管控**，适合小团队和组织部署。[详细对比 →](docs/01-features.zh-CN.md)

## 界面预览

![PI WebUI 界面示意图](docs/demo_page.jpeg)

## 特色功能

- **工作区隔离** — 每个项目一个独立工作区，会话、文件、Skills 各自隔离
- **会话分叉** — 从任意消息创建独立新会话，支持嵌套分叉（f1、f1.2、f2.1.3…）
- **分支导航** — 回退到对话树中的任意节点继续对话，同一会话内多分支切换
- **@ 文件引用** — 输入 `@` 快速搜索并引用工作区文件，自动注入上下文
- **文件上传** — 拖拽上传 PDF、Office、图片，自动转 Markdown
- **多模型支持** — OpenAI / Anthropic / Google 兼容 API，对话中随时切换
- **推理控制** — thinking level 调节（auto / off / minimal ~ xhigh）
- **Skills 系统** — 全局与工作区级技能管理，支持搜索安装
- **MCP 工具** — 通过 Model Context Protocol 动态加载外部工具
- **沙箱隔离** — Bubblewrap + Seccomp + cgroup v2 多层安全隔离
- **多用户系统** — 管理员 / 普通用户角色，邀请码注册，JWT 认证
- **多语言** — 英语、简体中文、繁体中文

## 快速开始

分别启动前后端：

```bash
# 终端 1 — 后端
cd backend
npm install
npm run dev          # http://localhost:30222

# 终端 2 — 前端
cd frontend
npm install
npm run dev          # http://localhost:5173
```

前端开发模式下会自动代理 API 请求到后端 `localhost:30222`。

## 生产部署

```bash
# 构建
cd frontend && npm run build    # 产出 frontend/dist/
cd backend && npm run build     # 产出 backend/dist/

# 方式一：后端同时服务前端静态文件
cd backend && SERVE_FRONTEND=true node dist/index.js

# 方式二：前后端分别部署
# 前端 → CDN / Nginx / Vercel
# 后端 → Node.js 服务器
# 设置 CORS_ORIGIN 环境变量允许前端域名
```

## 项目结构

```
Pi-WebUI/
├── frontend/          # Vite 6 + React 19 + Tailwind CSS v4 + TypeScript
├── backend/           # Fastify 5 + TypeScript + SQLite
│   └── src/
│       ├── lib/       # 核心库（沙箱、MCP、OCR、ASR、认证、数据库等）
│       ├── routes/    # API 路由
│       └── index.ts   # 入口
└── docs/              # 详细文档
```
### 核心概念：Workspace / Session / Fork / 用户隔离

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              PI WebUI 系统架构                               │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   ┌──────────┐   ┌──────────┐                ┌──────────┐                  │
│   │  Admin   │   │  User A  │                │  User B  │                  │
│   │ (管理员) │   │ (普通用户)│                │ (普通用户)│                  │
│   └────┬─────┘   └────┬─────┘                └────┬─────┘                  │
│        │              │                           │                        │
│        │  可访问全部   │  仅可访问自己拥有的         │                        │
│        ▼              ▼                           ▼                        │
│   ┌──────────────────────────┐         ┌──────────────────────────┐        │
│   │   Workspace "项目 Alpha"  │         │   Workspace "项目 Beta"   │        │
│   │  ~/.pi-webui/workspaces/ │         │  ~/.pi-webui/workspaces/ │        │
│   │       └── ws-abc123/     │         │       └── ws-def456/     │        │
│   │           ├── .pi/       │         │           ├── .pi/       │        │
│   │           ├── src/       │         │           ├── docs/      │        │
│   │           └── ...        │         │           └── ...        │        │
│   └───────────┬──────────────┘         └───────────┬──────────────┘        │
│               │                                    │                       │
│               │ 该工作区下的会话                       │                      │
│               ▼                                    ▼                       │
│   ┌───────────────────────────────────────────────────────────┐             │
│   │              Sessions (会话树 — fork 分叉示意)               │             │
│   │                                                           │             │
│   │   Session S1 (原始会话)                                    │             │
│   │   │                                                       │             │
│   │   ├── msg-1 "你好"                                        │             │
│   │   ├── msg-2 "写一个函数"                                   │             │
│   │   │       │                                               │             │
│   │   │       ├── fork ──► S2 (f1)  "改用 Python 重写"          │             │
│   │   │       │           │                                   │             │
│   │   │       │           ├── fork ──► S4 (f1.1) "加上类型注解"  │             │
│   │   │       │           └── fork ──► S5 (f1.2) "加单元测试"    │             │
│   │   │       │                                               │             │
│   │   │       └── fork ──► S3 (f2)  "用 TypeScript 重写"        │             │
│   │   │                   │                                   │             │
│   │   │                   └── fork ──► S6 (f2.1) "导出为模块"    │             │
│   │   │                                                       │             │
│   │   ├── msg-3 "添加注释"                                    │             │
│   │   └── ...                                                 │             │
│   └───────────────────────────────────────────────────────────┘             │
│                                                                             │
│   存储位置: ~/.pi-webui/agent/sessions/                                      │
│       ├── s1.jsonl   (header.parentSession = null)                          │
│       ├── s2.jsonl   (header.parentSession = "s1.jsonl")                    │
│       ├── s3.jsonl   (header.parentSession = "s1.jsonl")                    │
│       ├── s4.jsonl   (header.parentSession = "s2.jsonl")                    │
│       ├── s5.jsonl   (header.parentSession = "s2.jsonl")                    │
│       └── s6.jsonl   (header.parentSession = "s3.jsonl")                    │
│                                                                             │
├─────────────────────────────────────────────────────────────────────────────┤
│  用户隔离层 (multi-user.db)                                                  │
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
│  ┌─ 隔离规则 ──────────────────────────────────────────────────────────┐    │
│  │  • 管理员: 可访问所有工作区和会话，可修改全局配置（模型/系统提示词/MCP） │    │
│  │  • 普通用户: 仅可访问 user_workspaces 中映射的工作区                   │    │
│  │  • 会话隔离: 非管理员只能查看/操作 user_sessions 中属于自己的会话       │    │
│  │  • 并发限制: 每用户最多 5 个活跃会话，全局最多 10 个                    │    │
│  │  • 工作区配额: 每用户最多创建 200 个工作区                              │    │
│  │  • 单用户模式: 未设置 ADMIN_USERNAME 时无隔离，无需登录                  │    │
│  └──────────────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────────────┘
```


### Skills 与 MCP 管理示意图

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         Skills 管理 (管理员 + 用户)                          │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  全局 Skills                        仅管理员可增删改               │       │
│  │  ~/.pi-webui/agent/skills/                                         │       │
│  │      ├── python-expert/SKILL.md                                    │       │
│  │      ├── code-review/SKILL.md                                      │       │
│  │      └── ...                                                       │       │
│  └──────────────┬───────────────────────────────────────────────────┘       │
│                 │                                                           │
│                 │  创建工作区时自动种子 (seed)                                 │
│                 │  enabled 的全局 skill 复制到工作区 .pi/skills/               │
│                 ▼                                                           │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  Workspace Skills                  工作区成员可增删改               │       │
│  │  <workspace>/.pi/skills/                                           │       │
│  │      ├── python-expert/SKILL.md   ← 从全局种子继承                   │
│  │      ├── custom-tool/SKILL.md     ← 用户在工作区内自建               │
│  │      └── ...                                                       │
│  └──────────────────────────────────────────────────────────────────┘       │
│                                                                             │
│  ┌─ 权限矩阵 ─────────────────────────────────────────────────────────┐    │
│  │                                                                     │    │
│  │                全局 Skills         Workspace Skills                  │    │
│  │  ─────────────────────────────────────────────────                  │    │
│  │  管理员      增删改查 + 搜索安装    增删改查                          │    │
│  │  普通用户    只读列表               增删改查（需有工作区权限）            │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                                                             │
│  Skills 搜索与安装流程:                                                      │
│  ┌──────────┐    GET /api/skills/global     ┌──────────────┐                │
│  │  Admin   │ ────────────────────────────► │ 全局 Skills   │                │
│  │  前端     │ ◄────────────────────────── │ 列表          │                │
│  │          │                               └──────────────┘                │
│  │          │    POST /api/skills/search                                    │
│  │          │ ────────────────────────────► skills.sh API                   │
│  │          │    POST /api/skills/install                                   │
│  │          │ ────────────────────────────► npx skills add                  │
│  │          │                               ┌──────────────┐                │
│  │          │                               │ ~/.pi-webui/ │                │
│  │          │    新 skill 自动可用于          │ agent/skills/ │                │
│  │          │    未来创建的工作区             └──────────────┘                │
│  └──────────┘                                                               │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│                         MCP 服务器管理 (仅管理员)                             │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  MCP 配置 (全局唯一)                 仅管理员可增删改               │       │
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
│                 │  启动时自动连接 enabled 的服务器                              │
│                 │  McpManager (单例) 管理连接池                                │
│                 ▼                                                           │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  连接管理                                                          │       │
│  │                                                                    │       │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐                        │       │
│  │  │ github   │  │ notion   │  │ postgres │ (disabled,             │       │
│  │  │ ● 已连接  │  │ ● 已连接  │  │ ○ 未连接  │  不启动)               │       │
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
│                 │  工具以 mcp__<server>__<tool> 格式                          │
│                 │  注入到所有 Agent Session                                   │
│                 ▼                                                           │
│  ┌──────────────────────────────────────────────────────────────────┐       │
│  │  Agent Session 工具注入                                            │       │
│  │                                                                    │       │
│  │  Session S1 (User A, Workspace Alpha)                              │       │
│  │  ├── 内置工具: read, write, bash, search ...                       │       │
│  │  ├── MCP 工具:                                                     │       │
│  │  │   ├── mcp__github__create_issue                                 │       │
│  │  │   ├── mcp__github__list_prs                                     │       │
│  │  │   ├── mcp__notion__search_pages                                 │       │
│  │  │   └── mcp__notion__create_database                              │       │
│  │  └── 沙箱工具: sandboxed_read, sandboxed_write ...                  │       │
│  │                                                                    │       │
│  │  Session S7 (User B, Workspace Beta)                               │       │
│  │  ├── 内置工具: read, write, bash, search ...                       │       │
│  │  ├── MCP 工具: (与 S1 相同，MCP 工具全局共享)                        │       │
│  │  │   ├── mcp__github__create_issue                                 │       │
│  │  │   ├── mcp__github__list_prs                                     │       │
│  │  │   ├── mcp__notion__search_pages                                 │       │
│  │  │   └── mcp__notion__create_database                              │       │
│  │  └── 沙箱工具: sandboxed_read, sandboxed_write ...                  │       │
│  └──────────────────────────────────────────────────────────────────┘       │
│                                                                             │
│  ┌─ 权限与安全 ────────────────────────────────────────────────────────┐    │
│  │                                                                     │    │
│  │  权限:                                                              │    │
│  │    • 管理员: 增删改 MCP 服务器配置、连接/断开、OAuth 授权              │    │
│  │    • 普通用户: 只读 — 可查看服务器列表和工具列表                        │    │
│  │    • MCP 工具对所有用户的所有会话可见可用                               │    │
│  │                                                                     │    │
│  │  安全:                                                              │    │
│  │    • stdio 命令白名单: npx, node, python3, python (可扩展)            │    │
│  │    • 禁止 -e/--eval/-c 等内联代码执行参数                             │    │
│  │    • SSRF 防护: URL 字段禁止内网/私有 IP 地址                         │    │
│  │    • 环境变量过滤: 仅传递安全前缀 (TERM, LANG, NPM_CONFIG_...)        │    │
│  │    • 生命周期: keep-alive (自动重连) / lazy / eager + 空闲超时        │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────────────┘
```


## 技术栈

**前端**：Vite 6、React 19、Tailwind CSS v4、TypeScript、i18next

**后端**：Fastify 5、TypeScript、better-sqlite3、SSE 流式推送

**核心依赖**：`@earendil-works/pi-coding-agent`（智能体 SDK）

## 数据目录

默认数据根目录为 `~/.pi-webui/`（可通过 `PI_WEB_HOME` 覆盖）：

```
~/.pi-webui/
├── agent/
│   ├── sessions/          # 会话文件（JSONL）
│   ├── settings.json      # 智能体设置
│   ├── models.json        # 模型配置
│   ├── SYSTEM.md          # 全局自定义系统提示词（可选）
│   ├── APPEND_SYSTEM.md   # 全局追加提示词（可选）
│   └── skills/            # 全局技能
├── workspaces/            # 工作区目录
├── mcp-servers.json       # MCP 服务器配置
├── mcp-oauth/             # MCP OAuth 令牌
└── multiuser.db           # 多用户数据库（启用后）
```

## 详细文档

完整使用指南和配置说明请参阅 [docs/](docs/README.zh-CN.md) 目录（共 8 章）。

## 环境变量

### 前端

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `VITE_API_BASE` | 后端 API 地址 | `http://localhost:30222`（dev）/ 空（prod，同源） |
| `VITE_APP_NAME` | 应用显示名称 | `Pi-WebUI`（prod）/ `Pi-WebUI-dev`（dev） |
| `VITE_DEBUG_CHAT` | 启用聊天调试日志（`"1"` 开启） | 未设置（关闭） |

### 后端

完整环境变量列表见 [docs/02-configuration.zh-CN.md](docs/02-configuration.zh-CN.md)。

## 模型配置注意事项

模型配置文件位于 `~/.pi-webui/agent/models.json`。使用 OpenAI 兼容 API（如 Dashscope/Qwen）的推理模型时，需要手动设置 `compat` 字段：

```jsonc
{
  "id": "qwen3.6-plus",
  "reasoning": true,
  "compat": {
    "supportsDeveloperRole": false,  // 禁用 "developer" 角色，改用 "system"
    "thinkingFormat": "qwen"          // 使用 Qwen 的推理参数格式
  }
}
```

## MCP 工具与虚拟路径

PI WebUI 对 LLM 隐藏真实文件系统路径——LLM 看到 `/mnt/workspace/` 和 `~/`，真实存储在 `~/.pi-webui/workspaces/<workspaceId>/`。内置工具的输入输出会自动翻译/脱敏，**但 MCP 工具的输入参数不会被翻译**：如果 MCP server 需要接收路径参数（如 filesystem、git 类 server），LLM 传入的虚拟路径会导致 server 找不到文件。

启用涉及本地文件系统路径的 MCP server 前，请在 server 配置层（如 wrapper 脚本）自行做路径重写，或避免启用。详见 [docs/06-mcp.zh-CN.md](docs/06-mcp.zh-CN.md#路径与虚拟化)。

## About

本项目通过 Vibe Coding 方式开发。

## Acknowledgements

This project is inspired by the excellent work of the following projects:

- [pi-web](https://github.com/agegr/pi-web) — 前端架构与 UI 参考自该项目
- [DeerFlow](https://github.com/bytedance/deer-flow) — virtual path 双向映射（`PathMapping` + `LocalSandbox` 架构）参考自该项目

## License

[MIT](LICENSE)
