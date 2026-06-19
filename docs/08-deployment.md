# Deployment Guide

> 🌐 Languages: **English** | [简体中文](08-deployment.zh-CN.md)

## Build Artifacts

```bash
# Frontend build
cd frontend && npm run build    # outputs frontend/dist/

# Backend build
cd backend && npm run build     # outputs backend/dist/
```

---

## Deployment Modes

### Frontend / Backend Separate Deployment

```bash
# Backend
cd backend && node dist/index.js

# Frontend → Nginx / CDN / Vercel, etc.
# Deploy frontend/dist/ to a static-file server
```

Requires:

- Setting `CORS_ORIGIN` to allow the frontend's domain
- Frontend `VITE_API_BASE` pointing at the backend URL

Using Nginx as a reverse proxy for a unified entry point is recommended; see the example config below.

---

## Reverse Proxy Configuration

### Nginx Example

```nginx
server {
    listen 80;
    server_name your-domain.com;

    # Frontend static files
    location / {
        root /path/to/frontend/dist;
        try_files $uri $uri/ /index.html;
    }

    # API proxy
    location /api/ {
        proxy_pass http://127.0.0.1:30222;
        proxy_http_version 1.1;

        # SSE support
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 86400s;

        # Upload size limit
        client_max_body_size 100m;
    }
}
```

### SSE Notes

PI WebUI uses Server-Sent Events for streaming, so the reverse proxy must:

- Disable response buffering (`proxy_buffering off`)
- Set a long read timeout (`proxy_read_timeout`)
- Use HTTP/1.1 (`proxy_http_version 1.1`)
- Remove the `Connection` header (`proxy_set_header Connection ''`)

---

## Environment Variables

Recommended for production:

```bash
# Basics
PORT=30222
HOST=0.0.0.0                    # Allow external access
CORS_ORIGIN=https://your-domain.com

# Authentication
ADMIN_USERNAME=admin             # Enable multi-user mode
ADMIN_PASSWORD=strong-password
JWT_SECRET=your-jwt-secret       # >= 32 characters

# Sandbox
SANDBOX_MODE=full                # full mode recommended

# Data directory
PI_WEB_HOME=/data/pi-webui      # Custom data directory
```

---

## System Requirements

- Node.js >= 18
- Linux (required for sandboxing features)
- cgroup v2 (required for resource limits)
- `bwrap` (bubblewrap) installed (required for full / bwrap modes)
- `ffmpeg` (required for voice input)

---

## Systemd Service

Create `/etc/systemd/system/pi-webui.service`:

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

It is recommended to handle TLS termination at the reverse-proxy layer (Nginx / Caddy / Cloudflare) rather than in Node.js.

---

## Data Backup

Key data directories:

```
~/.pi-webui/
├── agent/settings.json     # User preferences
├── agent/models.json       # Model configuration
├── agent/sessions/         # Session history
├── agent/skills/           # Global skills
├── mcp-servers.json        # MCP configuration
├── workspaces/             # Workspace data
└── multiuser.db            # Multi-user database
```

It is recommended to back up the entire `PI_WEB_HOME` directory regularly.
