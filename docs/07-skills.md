# Skills System

> 🌐 Languages: **English** | [简体中文](07-skills.zh-CN.md)

## Overview

Skills are extensible agent capability modules defined by `SKILL.md` files. PI WebUI supports skill management at both the **global** and **workspace** levels.

---

## Skill Sources

| Source | Path | Scope |
|--------|------|-------|
| Global skills | `~/.pi-webui/agent/skills/<skillName>/SKILL.md` | All sessions |
| Workspace skills | `<workspace>/.pi/skills/<skillName>/SKILL.md` | Sessions in that workspace |

The SDK's `DefaultResourceLoader` discovers and loads skills automatically when a session starts.

---

## Skill Configuration

Each skill has a `disableModelInvocation` option:

- `true` — hide this skill from the model prompt (the agent will not call it on its own)
- `false` (default) — show it to the agent normally

### Frontend Management

Settings → Skills shows the global skills list.

Each skill displays its path and an enable/disable toggle, and lets you edit the SKILL.md content.

---

## Search & Install

### Search

Search available skills via the skills.sh API or `npx skills find`:

- The frontend takes keywords in the search box
- The backend tries the skills.sh API first, falling back to `npx skills find` on failure
- Results are sorted by install count

### Install

After clicking the install button:

1. The backend calls `npx skills add <pkg> -y --agent pi -g` to install into the global directory
2. Before installing, it checks whether a skill with the same name already exists in the target directory (to prevent overwriting)
3. After install, the skill is immediately available

### Path Query

`GET /api/skills/paths` returns the global and workspace skill install paths.

---

## Skill Seeding on Workspace Creation

When a new workspace is created, the system automatically copies enabled (`disableModelInvocation` not true) global skills into the workspace's `.pi/skills/` directory:

1. Scan the global skills directory
2. Check each skill's `disable-model-invocation` frontmatter
3. Skip disabled skills and skills that already exist
4. Recursively copy into the workspace

This ensures new workspaces have a usable skill set from creation.

---

## SKILL.md Format

SKILL.md uses YAML frontmatter + Markdown:

```markdown
---
name: my-skill
description: A useful skill
disable-model-invocation: false
---

Skill content here...
```

The `disable-model-invocation` field is modified via regex replacement, so the entire file doesn't need to be rewritten.

---

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /api/skills/global` | List global skills |
| `PATCH /api/skills/global` | Modify global skill config |
| `GET /api/skills` | List workspace skills |
| `PATCH /api/skills` | Modify workspace skill config |
| `GET /api/skills/paths` | Query install paths |
| `POST /api/skills/search` | Search skills |
| `POST /api/skills/install` | Install a skill |
| `POST /api/skills/create` | Create a skill |
| `GET /api/skills/read` | Read skill content (query: `scope`, `skillName`) |
| `PUT /api/skills/update` | Update skill content (body: `scope`, `skillName`, `content`) |
| `DELETE /api/skills/delete` | Delete a skill (body: `scope`, `skillName`) |
| `GET /api/skills/proxy` | Get proxy configuration |
| `PUT /api/skills/proxy` | Set proxy configuration |
