# 多用户系统

> 🌐 Languages: [English](05-multiuser.md) | **简体中文**

## 概述

PI WebUI 支持单用户和多用户两种模式。当设置 `ADMIN_USERNAME` 环境变量时自动启用多用户模式。

---

## 模式切换

| 环境变量 | 单用户模式 | 多用户模式 |
|---------|-----------|-----------|
| `ADMIN_USERNAME` | 未设置 | 已设置 |

单用户模式下无需登录，所有请求直接通过。多用户模式下需要 JWT 认证。

---

## 用户角色

| 角色 | 权限 |
|------|------|
| 管理员（admin） | 用户管理、邀请码生成、系统配置、MCP / 全局技能 / 全局 prompt 的写操作。workspace 访问需逐 workspace 显式授权（与普通用户相同）。 |
| 普通用户（user） | 创建工作区、管理自己的会话和技能 |

---

## 认证机制

- **JWT 认证** — 登录后签发 JWT token，7 天有效期
- **密码存储** — 使用 scrypt 哈希算法

### JWT Secret

通过 `JWT_SECRET` 环境变量配置签名密钥。未设置时自动生成，但重启后 token 失效。生产环境建议设置一个强随机值（>= 32 字符）。

---

## 邀请码注册

管理员通过设置页面生成邀请码，控制用户注册：

1. 管理员在设置页 → 用户管理面板生成邀请码
2. 新用户使用邀请码注册账号
3. 每个邀请码只能使用一次

---

## 用户管理

管理员可执行以下操作：

- 查看所有用户列表
- 启用 / 禁用用户账号
- 设置账号过期时间
- 调整用户工作区配额（`MAX_WORKSPACES_PER_USER`，默认 200）

---

## 会话限制

| 限制 | 环境变量 | 默认值 |
|------|---------|--------|
| 全局最大并发会话 | `MAX_CONCURRENT_SESSIONS` | `10` |
| 每用户最大并发会话 | `MAX_CONCURRENT_SESSIONS_PER_USER` | `5` |

超过限制时会收到错误提示，需要关闭已有会话后才能创建新会话。

---

## 工作区隔离

多用户模式下，workspace 按用户隔离 —— **管理员也不例外**。任何角色都必须先在 `user_workspaces` 表中显式分配，才能访问对应 workspace 的会话、文件、agent 交互、workspace 级 skills / prompts / uploads。

- 任何用户（admin 或普通用户）只能访问在 `user_workspaces` 表中显式分配给自己的 workspace
- 创建 workspace 时会自动分配给创建者
- 每个用户的 workspace 数量受 `MAX_WORKSPACES_PER_USER`（默认 200）限制，管理员同样受限
- 管理员专属路由（用户管理、邀请码、系统配置、全局 prompts / skills、MCP 服务写操作）不受 workspace 隔离影响，仍然仅限管理员

### 给用户（包括管理员）分配 workspace

目前尚无 GUI 用于分配 workspace 归属，请使用 SQLite CLI：

```bash
sqlite3 ~/.pi-webui/multiuser.db
```

查询用户和 workspace ID：

```sql
SELECT id, username, role FROM users;
SELECT workspace_id, display_name FROM workspaces;
```

分配单个 workspace：

```sql
INSERT OR IGNORE INTO user_workspaces (user_id, workspace_id, created_at)
VALUES ('<user-id>', '<workspace-id>', datetime('now'));
```

把所有现有 workspace 批量分配给某位管理员：

```sql
INSERT OR IGNORE INTO user_workspaces (user_id, workspace_id, created_at)
SELECT '<admin-user-id>', workspace_id, datetime('now') FROM workspaces;
```

### 升级流程（现有管理员账号）

升级到对管理员也强制 workspace 隔离的版本后，现有管理员账号会看到空的 workspace 列表。部署方需在升级前后运行上述 SQL，决定授予每位管理员哪些 workspace。注意：若批量授权后某位管理员的 workspace 数量超过 `MAX_WORKSPACES_PER_USER`，该管理员在数量降到配额以下之前将无法新建 workspace。

---

## 数据存储

多用户数据存储在 SQLite 数据库中：

```
~/.pi-webui/multiuser.db
```

包含用户表、邀请码表、工作区权限表等。系统启动时自动初始化和迁移。
