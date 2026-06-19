# MCP 工具

> 🌐 Languages: [English](06-mcp.md) | **简体中文**

## 概述

PI WebUI 通过 Model Context Protocol（MCP）动态加载外部工具服务器，扩展智能体的能力。

---

## 传输方式

支持三种传输方式：

| 方式 | 说明 | 适用场景 |
|------|------|---------|
| `streamable-http` | HTTP 流式传输 | 远程 MCP 服务器 |
| `sse` | Server-Sent Events | 远程 MCP 服务器（旧版） |
| `stdio` | 标准输入输出 | 本地 MCP 服务器（通过子进程启动） |

---

## 配置

MCP 服务器配置位于 `~/.pi-webui/mcp-servers.json`，通过设置页 → MCP 进行管理。

### 每服务器配置项

| 字段 | 说明 |
|------|------|
| `name` | 服务器名称 |
| `transport` | 传输方式：`streamable-http` / `sse` / `stdio` |
| `enabled` | 是否启用 |

### HTTP 模式（streamable-http / sse）

- `url` — 服务器地址
- 自定义 headers（KEY=VALUE 格式）

### stdio 模式

- `command` — 启动命令
- `args` — 命令参数（逗号分隔）
- `env` — 环境变量（KEY=VALUE 格式）

### 认证

| 方式 | 说明 |
|------|------|
| `none` | 无认证 |
| `bearer` | Bearer token 认证，需配置 `token` |
| `oauth` | OAuth 2.0 认证，需配置 `clientId`、`clientSecret`、`scope`、`redirectUri` |

### 生命周期

| 模式 | 说明 |
|------|------|
| `lazy` | 懒加载，首次使用时启动 |
| `eager` | 启动时立即连接 |
| `keep-alive` | 保持连接不关闭 |

`idleTimeout` 控制空闲超时时间（分钟）。

---

## OAuth 认证

OAuth 令牌按服务器隔离存储：

```
~/.pi-webui/mcp-oauth/sha256-<hash>/tokens.json
```

每个 MCP 服务器一个子目录，令牌自动刷新。

---

## 命令白名单

stdio 模式的启动命令受白名单限制，通过 `MCP_ALLOWED_COMMANDS` 环境变量配置。

默认允许：`npx`, `node`, `python3`, `python`, `bun`

**安全注意：** `docker` 和 `uvx` 默认被排除，因为它们可绕过沙箱隔离执行任意代码。如需添加，请充分评估安全风险。

---

## 路径与虚拟化

PI WebUI 对 LLM 隐藏了真实的宿主文件系统路径。LLM 在 system prompt 中看到的是虚拟路径（`/mnt/workspace/` 为工作区根，`~/` 为 home 目录），所有内置工具的输入会自动从虚拟路径翻译为真实路径，输出会自动脱敏——这部分由 `backend/src/lib/virtual-paths.ts` 统一处理，无需管理员配置。

**但 MCP 工具的输入参数不在此翻译机制内**。这带来两点需要管理员注意：

### 输入侧：LLM 传给 MCP server 的路径不会被翻译

如果 MCP server 的工具接收路径参数（如 filesystem、git、代码搜索类 server），LLM 会按 system prompt 的指引传入 `/mnt/workspace/foo.py` 这样的虚拟路径，但 MCP server 在宿主上只能看到真实路径 `~/.pi-webui/workspaces/<workspaceId>/foo.py`，于是报 `ENOENT`。

**启用前的评估清单**：

1. 查看该 MCP server 的工具 schema，是否有 `path` / `file` / `cwd` / `dir` / `filePath` 等字段。
2. 若有，选择一种处理方式：
   - **优先方案**：避免启用此类 server，让 LLM 改用内置的 `read_file` / `write_file` / `bash` 等已经支持路径翻译的工具。
   - **进阶方案**：用 wrapper 脚本启动 stdio MCP server，在脚本里把 `/mnt/workspace/` 重写为当前 workspace 的真实路径。注意每个 workspace 路径不同，wrapper 需要从环境变量读取。
3. 已知会接收路径参数的常见 MCP server：`@modelcontextprotocol/server-filesystem`、`@modelcontextprotocol/server-git`、各种本地代码搜索 server。

### 输出侧：MCP server 返回的文本会自动脱敏

PI WebUI 在 MCP 工具结果回传给 LLM 之前，会自动做 `sanitizeOutput` 处理：把真实 workspace 路径替换为 `/mnt/workspace/`，把 home 目录替换为 `~/`。这一层无需管理员配置，主要防止 server 错误消息或返回值意外泄露宿主路径。

### 小结

- 纯 API 类 MCP server（GitHub、Notion、Slack、数据库等）不涉及本地路径，**不受影响**，可正常使用。
- 涉及本地文件系统路径的 MCP server 需要管理员评估，按上述方案处理。

---

## 使用方式

1. 在设置页 → MCP 中添加服务器配置
2. 根据传输方式填写 URL 或命令
3. 启用服务器
4. 新建会话时，MCP 工具会自动加载到智能体可用工具列表中
5. 智能体会根据需要自动调用 MCP 工具

---

## API 端点

| 端点 | 说明 |
|------|------|
| `GET /api/mcp/servers` | 获取所有 MCP 服务器配置 |
| `POST /api/mcp/servers` | 添加新的 MCP 服务器 |
| `PATCH /api/mcp/servers/:name` | 修改指定服务器配置 |
| `DELETE /api/mcp/servers/:name` | 删除指定服务器 |
| `POST /api/mcp/servers/:name/connect` | 手动连接指定服务器 |
| `POST /api/mcp/servers/:name/disconnect` | 断开指定服务器连接 |
| `POST /api/mcp/servers/test` | 测试服务器连接（不保存） |
| `GET /api/mcp/servers/:name/tools` | 获取指定服务器的工具列表 |
| `POST /api/mcp/servers/:name/auth` | 发起 OAuth 认证流程 |
| `POST /api/mcp/servers/:name/logout` | 注销 OAuth 令牌 |
