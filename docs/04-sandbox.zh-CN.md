# 沙箱与安全

> 🌐 Languages: [English](04-sandbox.md) | **简体中文**

## 沙箱模式

PI WebUI 提供四种沙箱隔离模式，通过 `SANDBOX_MODE` 环境变量配置：

| 模式 | 说明 | 适用场景 |
|------|------|---------|
| `off` | 无沙箱，智能体拥有完整主机访问权限 | 仅限开发调试，**绝对不要用于生产** |
| `local` | 仅路径验证 + 命令过滤，无进程隔离 | 低安全需求环境 |
| `bwrap` | 仅 Bubblewrap 进程隔离，无路径/命令检查 | 已有外部安全措施的环境 |
| `full` | 路径验证 + 命令过滤 + Bubblewrap（推荐） | 生产环境 |

默认模式为 `full`。

---

## Bubblewrap 进程隔离

使用 Linux namespace 技术实现进程级隔离：

- **Mount namespace** — 工作区以读写方式挂载，系统目录以只读方式挂载
- **PID namespace** — 沙箱内进程无法看到宿主进程
- **Network namespace** — 默认禁用网络访问（可通过 `SANDBOX_ALLOW_NETWORK` 开启）
- **tmpfs** — `/tmp` 使用 tmpfs，大小可通过 `SANDBOX_BWRAP_TMP_SIZE` 控制

---

## Seccomp BPF

阻止危险系统调用，支持 x86_64 和 aarch64 架构：

被阻止的系统调用包括但不限于：

- `reboot`, `mount`, `umount2` — 系统操作
- `ptrace` — 进程调试
- `keyctl`, `add_key`, `request_key` — 密钥环操作
- `init_module`, `delete_module` — 内核模块操作

---

## cgroup v2 资源限制

通过 cgroup v2 控制沙箱进程的资源使用：

| 限制 | 环境变量 | 默认值 |
|------|---------|--------|
| 内存限制 | `SANDBOX_MAX_MEMORY_MB` | `1024` MB |
| CPU 配额 | `SANDBOX_MAX_CPU_QUOTA` | `50` % |
| PID 数量 | `SANDBOX_MAX_PIDS` | `200` |

设为 `0` 表示不限制。需要系统支持 cgroup v2。

---

## 命令过滤

可配置的危险命令黑名单，阻止智能体执行高风险命令（如 `rm -rf /`、`dd`、`mkfs` 等）。

---

## 路径验证

确保智能体的文件操作限制在工作区内：

- 写操作仅限工作区目录
- 读操作可访问工作区及 `SANDBOX_ALLOWED_EXTERNAL_PATHS` 指定的外部路径
- 默认允许读取：`/usr`, `/lib`, `/lib64`, `/bin`, `/sbin`, `/opt`

---

## 虚拟路径映射

LLM 在 system prompt 中看到的是**虚拟路径**，与真实存储路径不同。这层映射与 sandbox 模式正交——即使 `SANDBOX_MODE=off` 也启用。

### 路径对照

| LLM 视角（虚拟） | 真实存储 | 处理位置 |
|------------------|---------|---------|
| `/mnt/workspace/` | `~/.pi-webui/workspaces/<workspaceId>/` | 核心映射，所有工具输入输出双向翻译 |
| `~/` | 当前用户的 home 目录（如 `/Users/<user>/`） | 兜底脱敏，仅用于输出 |

### 数据流

```
LLM 工具调用 write("/mnt/workspace/hello.py", content)
        │
        ▼ virtualToReal()
真实路径 ~/.pi-webui/workspaces/<id>/hello.py
        │
        ▼ 沙箱验证 + 文件操作
        │
        ▼ sanitizeOutput()
LLM 收到的输出（真实路径已替换为 /mnt/workspace/...）
        │
        ▼ SSE encode() 再次 sanitizeOutput()
前端收到的事件（不含真实路径）
```

### 实现位置

| 函数 | 文件 | 职责 |
|------|------|------|
| `buildPathMappings(cwd)` | `backend/src/lib/virtual-paths.ts` | 根据 workspace cwd 构建映射表 |
| `virtualToReal(path, mappings)` | 同上 | 工具输入参数翻译 |
| `realToVirtual(path, mappings)` | 同上 | 反向翻译（内部使用） |
| `sanitizeOutput(text, mappings)` | 同上 | 输出文本脱敏（路径 + home 目录） |

### 覆盖范围

- **内置工具**：`operations.ts` 的所有 `create*Ops`（read/write/edit/list/glob/grep/bash 等）在 `validatePath()` 中翻译输入，返回值经 `sanitizeOutput` 脱敏。
- **SSE 事件流**：`agent.ts` 的 `encode()` 对所有事件做统一脱敏。
- **HTTP 接口**：`/api/agent/:id`、`/api/sessions/:id?includeState`、`/api/agent/new` 的响应均经过 `sanitizeOutput`。
- **MCP 工具**：输出侧自动脱敏；**输入参数不翻译**（详见 [06-mcp.zh-CN.md](06-mcp.zh-CN.md#路径与虚拟化)）。

### bwrap 模式

bwrap 沙箱内的工作区挂载点也是 `/mnt/workspace`，与 LLM 看到的虚拟路径一致——这样即使 bwrap 透明重写了路径，LLM 传入的路径仍然可用。

---

## 审计日志

沙箱操作记录完整的审计日志，包括命令执行、文件操作等。

---

## 部署要求

- Linux 内核支持 cgroup v2
- 安装 `bwrap`（bubblewrap）可执行文件
- 对于 `full` 模式，需要 root 权限或适当的 capabilities

---

## 安全注意事项

- **`off` 模式** — 智能体可执行任意命令、读写任意文件，仅用于开发
- **`SANDBOX_ALLOW_NETWORK=true`** — 允许沙箱内进程建立出站网络连接，可能被用于数据泄露
- **MCP stdio 命令白名单** — `docker` 和 `uvx` 默认被排除，因为它们可绕过沙箱隔离执行任意代码
- **SSRF 防护** — Provider baseUrl 不允许指向内网/私有地址
