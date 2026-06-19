# Multi-User System

> 🌐 Languages: **English** | [简体中文](05-multiuser.zh-CN.md)

## Overview

PI WebUI supports both single-user and multi-user modes. Setting the `ADMIN_USERNAME` environment variable automatically enables multi-user mode.

---

## Mode Switching

| Environment variable | Single-user mode | Multi-user mode |
|----------------------|------------------|-----------------|
| `ADMIN_USERNAME` | unset | set |

In single-user mode, no login is required and all requests pass through. In multi-user mode, JWT authentication is required.

---

## User Roles

| Role | Permissions |
|------|-------------|
| Admin | User management, invite-code generation, system configuration, MCP / global-skills / global-prompt mutations. Workspace access must be granted explicitly per workspace (same rule as regular users). |
| Regular user | Create workspaces, manage their own sessions and skills |

---

## Authentication

- **JWT authentication** — a JWT token is issued on login, valid for 7 days
- **Password storage** — uses the scrypt hashing algorithm

### JWT Secret

Configure the signing secret via the `JWT_SECRET` environment variable. If unset, one is auto-generated, but tokens become invalid on restart. For production, set a strong random value (>= 32 characters).

---

## Invite-Code Registration

Admins generate invite codes via the settings page to control user registration:

1. The admin generates invite codes in Settings → User Management
2. New users register accounts using an invite code
3. Each invite code can only be used once

---

## User Management

Admins can:

- View the full user list
- Enable / disable user accounts
- Set account expiration times
- Adjust per-user workspace quota (`MAX_WORKSPACES_PER_USER`, default 200)

---

## Session Limits

| Limit | Environment variable | Default |
|-------|----------------------|---------|
| Global max concurrent sessions | `MAX_CONCURRENT_SESSIONS` | `10` |
| Max concurrent sessions per user | `MAX_CONCURRENT_SESSIONS_PER_USER` | `5` |

When a limit is exceeded, you'll see an error and need to close existing sessions before creating a new one.

---

## Workspace Isolation

In multi-user mode, workspaces are isolated per user — **including admins**. No role can read or modify workspace data (sessions, files, agent interactions, workspace-scoped skills/prompts/uploads) without explicit assignment.

- Any user (admin or regular) can only access workspaces they have been explicitly assigned to in the `user_workspaces` table
- Creating a workspace auto-assigns it to the creator
- Each user's workspace count is constrained by `MAX_WORKSPACES_PER_USER` (default 200), including admins
- Admin-only routes (user management, invitation codes, system configuration, global prompts/skills, MCP server mutations) are not affected by workspace isolation — they remain admin-only

### Granting a workspace to a user (including admins)

There is no UI yet for granting workspace membership. Use the SQLite CLI:

```bash
sqlite3 ~/.pi-webui/multiuser.db
```

Find the user and workspace IDs:

```sql
SELECT id, username, role FROM users;
SELECT workspace_id, display_name FROM workspaces;
```

Grant a single workspace:

```sql
INSERT OR IGNORE INTO user_workspaces (user_id, workspace_id, created_at)
VALUES ('<user-id>', '<workspace-id>', datetime('now'));
```

Bulk-grant every existing workspace to an admin:

```sql
INSERT OR IGNORE INTO user_workspaces (user_id, workspace_id, created_at)
SELECT '<admin-user-id>', workspace_id, datetime('now') FROM workspaces;
```

### Upgrade procedure (existing admins)

After upgrading to a version that enforces workspace isolation for admins, existing admin accounts will see an empty workspace list. The deployment operator must decide which workspaces to grant each admin and run the SQL above before (or shortly after) deploy. Note that if the bulk grant pushes an admin above `MAX_WORKSPACES_PER_USER`, the admin will be unable to create new workspaces until their count drops back below the quota.

---

## Data Storage

Multi-user data is stored in a SQLite database:

```
~/.pi-webui/multiuser.db
```

It contains the users table, invite-codes table, workspace-permissions table, and more. It is auto-initialized and migrated on system startup.
