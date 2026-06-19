# 部署指南

> 🌐 Languages: [English](08-deployment.md) | **简体中文**

## 构建产物

```bash
# 前端构建
cd frontend && npm run build    # 产出 frontend/dist/

# 后端构建
cd backend && npm run build     # 产出 backend/dist/
```

---

## 部署方式

### 前后端分离部署

```bash
# 后端
cd backend && node dist/index.js

# 前端 → Nginx / CDN / Vercel 等
# 将 frontend/dist/ 部署到静态文件服务器
```

需要：

- 设置 `CORS_ORIGIN` 允许前端域名
- 前端 `VITE_API_BASE` 指向后端地址

推荐使用 Nginx 反向代理统一入口，参见下方配置示例。

---

## 反向代理配置

### Nginx 示例

```nginx
server {
    listen 80;
    server_name your-domain.com;

    # 前端静态文件
    location / {
        root /path/to/frontend/dist;
        try_files $uri $uri/ /index.html;
    }

    # API 代理
    location /api/ {
        proxy_pass http://127.0.0.1:30222;
        proxy_http_version 1.1;

        # SSE 支持
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 86400s;

        # 上传大小限制
        client_max_body_size 100m;
    }
}
```

### SSE 注意事项

PI WebUI 使用 Server-Sent Events 进行流式输出，反向代理需要：

- 禁用响应缓冲（`proxy_buffering off`）
- 设置较长的读取超时（`proxy_read_timeout`）
- 使用 HTTP/1.1（`proxy_http_version 1.1`）
- 移除 `Connection` 头（`proxy_set_header Connection ''`）

---

## 环境变量配置

生产环境建议配置：

```bash
# 基础
PORT=30222
HOST=0.0.0.0                    # 允许外部访问
CORS_ORIGIN=https://your-domain.com

# 认证
ADMIN_USERNAME=admin             # 启用多用户模式
ADMIN_PASSWORD=strong-password
JWT_SECRET=your-jwt-secret       # >= 32 字符

# 沙箱
SANDBOX_MODE=full                # 推荐使用 full 模式

# 数据目录
PI_WEB_HOME=/data/pi-webui      # 自定义数据目录
```

---

## 系统要求

- Node.js >= 18
- Linux（沙箱功能需要）
- cgroup v2（资源限制功能需要）
- `bwrap`（bubblewrap）已安装（full / bwrap 模式需要）
- `ffmpeg`（语音输入功能需要）

---

## Systemd 服务

创建 `/etc/systemd/system/pi-webui.service`：

```ini
[Unit]
Description=PI WebUI
After=network.target

[Service]
Type=simple
User=pi-webui
WorkingDirectory=/opt/pi-webui/backend
ExecStart=/usr/bin/node dist/index.js
EnvironmentFile=/opt/pi-webui/.env
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable pi-webui
sudo systemctl start pi-webui
```

---

## HTTPS

建议在反向代理层（Nginx / Caddy / Cloudflare）处理 TLS 终止，而非在 Node.js 层面。

---

## 数据备份

关键数据目录：

```
~/.pi-webui/
├── agent/settings.json     # 用户偏好
├── agent/models.json       # 模型配置
├── agent/sessions/         # 会话历史
├── agent/skills/           # 全局技能
├── mcp-servers.json        # MCP 配置
├── workspaces/             # 工作区数据
└── multiuser.db            # 多用户数据库
```

建议定期备份整个 `PI_WEB_HOME` 目录。
