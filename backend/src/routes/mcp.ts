import type { FastifyInstance } from "fastify";
import { loadMcpServers, upsertMcpServer, deleteMcpServer, getMcpServer } from "../lib/mcp-config.js";
import { getMcpManager } from "../lib/mcp-manager.js";
import type { McpServerConfig } from "../lib/mcp-config.js";
import { startAuth, getAuthStatus, removeAuth } from "../lib/mcp-oauth-flow.js";
import { checkPollutionKeys } from "../lib/input-validation.js";
import { requireAdmin } from "../lib/require-admin.js";

// Sensitive fields that must never be returned in API responses
const SENSITIVE_FIELDS = new Set(["bearerToken", "bearerTokenEnv", "env"]);

function sanitizeMcpConfig(cfg: McpServerConfig): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (SENSITIVE_FIELDS.has(k)) continue;
    if (k === "oauth" && v && typeof v === "object") {
      const { clientSecret, ...rest } = v as Record<string, unknown>;
      safe[k] = rest;
    } else {
      safe[k] = v;
    }
  }
  return safe;
}

// SSRF protection: block internal/cloud-metadata IP ranges
function isSsrfSafeUrl(urlStr: string): { ok: boolean; reason?: string } {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return { ok: false, reason: "Only http: and https: URLs are allowed" };
    }
    const host = u.hostname.toLowerCase();
    // Block obvious internal/metadata hosts
    if (
      host === "localhost" || host === "127.0.0.1" || host === "::1" ||
      host === "0.0.0.0" || host === "[::1]" ||
      host.startsWith("169.254.") || host.startsWith("10.") ||
      host.startsWith("192.168.") || host.endsWith(".internal") || host.endsWith(".local") ||
      host === "metadata.google.internal" || host === "metadata.internal"
    ) {
      return { ok: false, reason: "URL points to internal/private address" };
    }
    // IPv6 link-local, loopback, and mapped IPv4
    if (
      host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd") ||
      host.startsWith("::ffff:") || host.startsWith("[::ffff:") ||
      host === "::" || host.startsWith("100.") ||
      host.includes("::")
    ) {
      return { ok: false, reason: "URL points to internal/private address" };
    }
    // 172.16.0.0/12 range
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) {
      return { ok: false, reason: "URL points to internal/private address" };
    }
    // Block decimal/octal/hex IP representations of loopback
    // 127.0.0.1 = 2130706433, 0x7f000001, 017700000001
    if (/^(2130706433|0x7f|0177|0[0-7]*\.)/.test(host)) {
      return { ok: false, reason: "URL points to internal/private address" };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "Invalid URL format" };
  }
}

function validateIdleTimeout(val: unknown): string | null {
  if (val === undefined) return null;
  if (typeof val !== "number" || !Number.isInteger(val)) return "idleTimeout must be an integer";
  if (val < 1 || val > 10080) return "idleTimeout must be between 1 and 10080 minutes";
  return null;
}

export async function mcpRoutes(fastify: FastifyInstance) {
  const manager = getMcpManager();

  // GET /api/mcp/servers — list all servers with status
  fastify.get("/api/mcp/servers", async (_request, reply) => {
    const configs = loadMcpServers();
    const statuses = manager.getStatus();
    const statusMap = new Map(statuses.map((s) => [s.name, s]));

    const result = await Promise.all(configs.map(async (cfg) => {
      const status = statusMap.get(cfg.name);
      let authStatus: string | null = null;
      if (cfg.auth === "oauth" && cfg.url) {
        try {
          authStatus = await getAuthStatus(cfg.name);
        } catch { /* ignore */ }
      }
      return {
        ...sanitizeMcpConfig(cfg),
        state: status?.state ?? "idle",
        toolCount: status?.toolCount ?? 0,
        tools: status?.tools ?? [],
        error: status?.error ?? null,
        authStatus,
      };
    }));

    return reply.send(result);
  });

  // POST /api/mcp/servers — add a new server
  fastify.post("/api/mcp/servers", async (request, reply) => {
    const body = request.body as Partial<McpServerConfig>;

    // Prototype pollution guard
    const pollution = checkPollutionKeys(body, "");
    if (pollution) return reply.code(400).send({ error: pollution });

    if (!body.name) {
      return reply.code(400).send({ error: "name is required" });
    }
    if (body.name.length > 128 || !/^[A-Za-z0-9_-]+$/.test(body.name)) {
      return reply.code(400).send({ error: "name must match ^[A-Za-z0-9_-]+$ and be at most 128 characters" });
    }

    const existing = getMcpServer(body.name);
    if (existing) {
      return reply.code(409).send({ error: `Server "${body.name}" already exists` });
    }

    // Validate URL to prevent SSRF
    if (body.url) {
      const urlCheck = isSsrfSafeUrl(body.url);
      if (!urlCheck.ok) {
        return reply.code(400).send({ error: urlCheck.reason });
      }
    }

    const idleErr = validateIdleTimeout(body.idleTimeout);
    if (idleErr) return reply.code(400).send({ error: idleErr });

    const config: McpServerConfig = {
      name: body.name,
      transportType: body.transportType ?? "streamable-http",
      command: body.command,
      args: body.args,
      env: body.env,
      url: body.url,
      headers: body.headers,
      enabled: body.enabled ?? true,
      lifecycle: body.lifecycle,
      idleTimeout: body.idleTimeout,
      exposeResources: body.exposeResources,
      auth: body.auth,
      bearerToken: body.bearerToken,
      bearerTokenEnv: body.bearerTokenEnv,
      oauth: body.oauth,
    };

    await upsertMcpServer(config);

    if (config.enabled) {
      try {
        await manager.connect(config);
      } catch (err) {
        console.error(`MCP: auto-connect "${config.name}" failed:`, err);
      }
    }

    return reply.send({ success: true, config: sanitizeMcpConfig(config) });
  });

  // PATCH /api/mcp/servers/:name — update server config
  fastify.patch<{ Params: { name: string } }>("/api/mcp/servers/:name", async (request, reply) => {
    const { name } = request.params;
    const existing = getMcpServer(name);
    if (!existing) {
      return reply.code(404).send({ error: `Server "${name}" not found` });
    }

    const body = request.body as Partial<McpServerConfig>;

    // Prototype pollution guard
    const pollution = checkPollutionKeys(body, "");
    if (pollution) return reply.code(400).send({ error: pollution });

    // Validate URL to prevent SSRF — check both new URL and merged result
    if (body.url) {
      const urlCheck = isSsrfSafeUrl(body.url);
      if (!urlCheck.ok) {
        return reply.code(400).send({ error: urlCheck.reason });
      }
    }

    const idleErr = validateIdleTimeout(body.idleTimeout);
    if (idleErr) return reply.code(400).send({ error: idleErr });

    const updated: McpServerConfig = {
      ...existing,
      ...(body.transportType !== undefined && { transportType: body.transportType }),
      ...(body.command !== undefined && { command: body.command }),
      ...(body.args !== undefined && { args: body.args }),
      ...(body.env !== undefined && { env: body.env }),
      ...(body.url !== undefined && { url: body.url }),
      ...(body.headers !== undefined && { headers: body.headers }),
      ...(body.enabled !== undefined && { enabled: body.enabled }),
      ...(body.lifecycle !== undefined && { lifecycle: body.lifecycle }),
      ...(body.idleTimeout !== undefined && { idleTimeout: body.idleTimeout }),
      ...(body.exposeResources !== undefined && { exposeResources: body.exposeResources }),
      ...(body.auth !== undefined && { auth: body.auth }),
      ...(body.bearerToken !== undefined && { bearerToken: body.bearerToken }),
      ...(body.bearerTokenEnv !== undefined && { bearerTokenEnv: body.bearerTokenEnv }),
      ...(body.oauth !== undefined && { oauth: body.oauth }),
    };

    if (body.name && body.name !== name) {
      await deleteMcpServer(name);
      await manager.disconnect(name);
      updated.name = body.name;
    }

    await upsertMcpServer(updated);
    await manager.reconnect(updated);

    return reply.send({ success: true, config: sanitizeMcpConfig(updated) });
  });

  // DELETE /api/mcp/servers/:name
  fastify.delete<{ Params: { name: string } }>("/api/mcp/servers/:name", async (request, reply) => {
    const { name } = request.params;
    const existing = getMcpServer(name);
    if (!existing) {
      return reply.code(404).send({ error: `Server "${name}" not found` });
    }

    await manager.disconnect(name);
    await deleteMcpServer(name);
    return reply.send({ success: true });
  });

  // POST /api/mcp/servers/:name/connect
  fastify.post<{ Params: { name: string } }>("/api/mcp/servers/:name/connect", async (request, reply) => {
    await requireAdmin(request, reply);
    if (reply.sent) return;
    const { name } = request.params;
    const config = getMcpServer(name);
    if (!config) {
      return reply.code(404).send({ error: `Server "${name}" not found` });
    }

    try {
      await manager.connect(config);
      const status = manager.getServerStatus(name);
      return reply.send({ success: true, status });
    } catch (err) {
      request.log.error(err);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // POST /api/mcp/servers/:name/disconnect
  fastify.post<{ Params: { name: string } }>("/api/mcp/servers/:name/disconnect", async (request, reply) => {
    await requireAdmin(request, reply);
    if (reply.sent) return;
    const { name } = request.params;
    await manager.disconnect(name);
    return reply.send({ success: true });
  });

  // POST /api/mcp/servers/test — test connection without persisting
  fastify.post("/api/mcp/servers/test", async (request, reply) => {
    await requireAdmin(request, reply);
    if (reply.sent) return;
    const body = request.body as Partial<McpServerConfig>;
    if (!body.transportType) {
      return reply.code(400).send({ error: "transportType is required" });
    }

    // Prototype pollution guard
    const pollution = checkPollutionKeys(body, "");
    if (pollution) return reply.code(400).send({ error: pollution });

    // Validate URL to prevent SSRF
    if (body.url) {
      const urlCheck = isSsrfSafeUrl(body.url);
      if (!urlCheck.ok) {
        return reply.code(400).send({ error: urlCheck.reason });
      }
    }

    const config: McpServerConfig = {
      name: body.name ?? "__test__",
      transportType: body.transportType,
      command: body.command,
      args: body.args,
      env: body.env,
      url: body.url,
      headers: body.headers,
      enabled: true,
    };

    try {
      const result = await manager.testConnection(config);
      return reply.send(result);
    } catch (err) {
      request.log.error(err);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // GET /api/mcp/servers/:name/tools
  fastify.get<{ Params: { name: string } }>("/api/mcp/servers/:name/tools", async (request, reply) => {
    const { name } = request.params;
    const tools = manager.getServerTools(name);
    return reply.send(tools);
  });

  // POST /api/mcp/servers/:name/auth — start OAuth flow
  fastify.post<{ Params: { name: string } }>("/api/mcp/servers/:name/auth", async (request, reply) => {
    await requireAdmin(request, reply);
    if (reply.sent) return;
    const { name } = request.params;
    const config = getMcpServer(name);
    if (!config) {
      return reply.code(404).send({ error: `Server "${name}" not found` });
    }
    if (!config.url) {
      return reply.code(400).send({ error: "Server has no URL — OAuth requires an HTTP server" });
    }

    try {
      const result = await startAuth(name, config.url, config);
      return reply.send({ success: true, authorizationUrl: result.authorizationUrl });
    } catch (err) {
      request.log.error(err);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // POST /api/mcp/servers/:name/logout — clear OAuth credentials
  fastify.post<{ Params: { name: string } }>("/api/mcp/servers/:name/logout", async (request, reply) => {
    await requireAdmin(request, reply);
    if (reply.sent) return;
    const { name } = request.params;
    try {
      await removeAuth(name);
      return reply.send({ success: true });
    } catch (err) {
      request.log.error(err);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });
}
