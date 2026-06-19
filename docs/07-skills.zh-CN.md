# Skills 系统

> 🌐 Languages: [English](07-skills.md) | **简体中文**

## 概述

Skills 是可扩展的智能体能力模块，通过 `SKILL.md` 文件定义。PI WebUI 支持**全局**和**工作区**两级技能管理。

---

## 技能来源

| 来源 | 路径 | 作用范围 |
|------|------|---------|
| 全局技能 | `~/.pi-webui/agent/skills/<skillName>/SKILL.md` | 所有会话 |
| 工作区技能 | `<workspace>/.pi/skills/<skillName>/SKILL.md` | 该工作区的会话 |

SDK 通过 `DefaultResourceLoader` 在会话启动时自动发现并加载技能。

---

## 技能配置

每个技能有一个 `disableModelInvocation` 选项：

- `true` — 在模型提示中隐藏该技能（智能体不会主动调用）
- `false`（默认）— 正常展示给智能体

### 前端管理

设置页 → Skills 展示全局技能列表：

每个技能显示路径和启用/禁用开关，支持编辑 SKILL.md 内容。

---

## 搜索与安装

### 搜索

通过 skills.sh API 或 `npx skills find` 搜索可用技能：

- 前端在搜索框输入关键词
- 后端先尝试 skills.sh API，失败回退到 `npx skills find`
- 结果按安装量排序展示

### 安装

点击安装按钮后：

1. 后端调用 `npx skills add <pkg> -y --agent pi -g` 安装到全局目录
2. 安装前检查目标目录是否已存在同名技能（防止覆盖）
3. 安装后技能立即可用

### 路径查询

`GET /api/skills/paths` 返回全局和工作区的技能安装路径。

---

## 工作区创建时的技能种子

创建新工作区时，系统自动将全局中已启用（`disableModelInvocation` 不为 true）的技能复制到工作区的 `.pi/skills/` 目录：

1. 扫描全局技能目录
2. 检查每个技能的 `disable-model-invocation` frontmatter
3. 跳过已禁用的技能和已存在的技能
4. 递归复制到工作区

这确保新工作区从创建起就拥有可用的技能集。

---

## SKILL.md 格式

SKILL.md 使用 YAML frontmatter + Markdown 格式：

```markdown
---
name: my-skill
description: A useful skill
disable-model-invocation: false
---

Skill content here...
```

`disable-model-invocation` 字段通过正则替换进行修改，不需要重写整个文件。

---

## API 端点

| 端点 | 说明 |
|------|------|
| `GET /api/skills/global` | 获取全局技能列表 |
| `PATCH /api/skills/global` | 修改全局技能配置 |
| `GET /api/skills` | 获取工作区技能列表 |
| `PATCH /api/skills` | 修改工作区技能配置 |
| `GET /api/skills/paths` | 查询安装路径 |
| `POST /api/skills/search` | 搜索技能 |
| `POST /api/skills/install` | 安装技能 |
| `POST /api/skills/create` | 创建技能 |
| `GET /api/skills/read` | 读取技能内容（query: `scope`, `skillName`） |
| `PUT /api/skills/update` | 更新技能内容（body: `scope`, `skillName`, `content`） |
| `DELETE /api/skills/delete` | 删除技能（body: `scope`, `skillName`） |
| `GET /api/skills/proxy` | 获取代理配置 |
| `PUT /api/skills/proxy` | 设置代理配置 |
