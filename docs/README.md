# PI WebUI Documentation

> 🌐 Languages: **English** | [简体中文](README.zh-CN.md)

## Table of Contents

1. [Features Guide](01-features.md) — Project positioning & comparison with similar tools, sessions, workspaces, @ references, session forking, branch navigation, file uploads, models & tools, voice input
2. [Configuration](02-configuration.md) — Frontend/backend config, storage architecture (env vars / localStorage / server persistence), full environment variable reference
3. [System Prompt Architecture](03-system-prompt.md) — Multi-layer system prompt assembly flow, how to customize prompts
4. [Sandbox & Security](04-sandbox.md) — Four sandbox modes, Bubblewrap process isolation, Seccomp BPF, cgroup v2 resource limits
5. [Multi-User System](05-multiuser.md) — User roles, JWT authentication, invite-code registration, session & workspace quotas
6. [MCP Tools](06-mcp.md) — MCP transports, OAuth authentication, command allowlist
7. [Skills System](07-skills.md) — Global / workspace skill management, search & install, skill seeding
8. [Deployment Guide](08-deployment.md) — Build & deploy, Nginx reverse proxy, Systemd service, data backup
