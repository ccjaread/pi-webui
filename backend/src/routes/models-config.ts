import type { FastifyInstance } from "fastify";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync, openSync, closeSync, constants } from "fs";
import { join, dirname } from "path";
import { randomUUID } from "crypto";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { checkPollutionKeys } from "../lib/input-validation.js";

// Reusable SSRF hostname check
function isPrivateHostname(host: string): boolean {
  return (
    host === "localhost" || host === "127.0.0.1" || host === "::1" ||
    host === "0.0.0.0" ||
    host.startsWith("169.254.") || host.startsWith("10.") ||
    host.startsWith("192.168.") || host.startsWith("100.") ||
    host.endsWith(".internal") || host.endsWith(".local") ||
    host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^(2130706433|0x7f|0177|0[0-7]*\.)/.test(host)
  );
}

function getModelsPath(): string {
  return join(getAgentDir(), "models.json");
}

function readModelsJson(): Record<string, unknown> {
  const path = getModelsPath();
  if (!existsSync(path)) return { providers: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (checkPollutionKeys(parsed, "")) return { providers: {} };
    return parsed;
  } catch {
    return { providers: {} };
  }
}

function writeModelsJson(data: Record<string, unknown>): void {
  const configPath = getModelsPath();
  const dir = dirname(configPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const content = JSON.stringify(data, null, 2);
  const tmpPath = join(dir, `models-${randomUUID()}.tmp`);
  const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
  try {
    writeFileSync(fd, content, "utf8");
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmpPath, configPath);
  } catch {
    try { unlinkSync(tmpPath); } catch { /* ignore */ }
    const fd2 = openSync(configPath, constants.O_WRONLY | constants.O_TRUNC | constants.O_CREAT | constants.O_NOFOLLOW, 0o644);
    try {
      writeFileSync(fd2, content, "utf8");
    } finally {
      closeSync(fd2);
    }
  }
}

/**
 * Validate models config structure and provider URLs.
 * Prevents injection of non-HTTP URLs that could be used for SSRF
 * (e.g. file://, data:, gopher://) and ensures the top-level structure
 * is a valid models config object.
 */
function validateModelsConfig(body: unknown): { valid: boolean; error?: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, error: "Body must be a JSON object" };
  }

  const config = body as Record<string, unknown>;
  const providers = config.providers;

  if (providers !== undefined) {
    if (typeof providers !== "object" || Array.isArray(providers)) {
      return { valid: false, error: "'providers' must be an object" };
    }

    for (const [name, provider] of Object.entries(providers as Record<string, unknown>)) {
      if (!provider || typeof provider !== "object" || Array.isArray(provider)) {
        return { valid: false, error: `Provider '${name}' must be an object` };
      }
      const p = provider as Record<string, unknown>;
      if (p.baseUrl !== undefined) {
        if (typeof p.baseUrl !== "string") {
          return { valid: false, error: `Provider '${name}' baseUrl must be a string` };
        }
        try {
          const url = new URL(p.baseUrl);
          if (url.protocol !== "http:" && url.protocol !== "https:") {
            return { valid: false, error: `Provider '${name}' baseUrl must use http: or https: protocol, got '${url.protocol}'` };
          }
          // SSRF protection: block internal/private IP ranges
          if (isPrivateHostname(url.hostname.toLowerCase())) {
            return { valid: false, error: `Provider '${name}' baseUrl points to internal/private address` };
          }
        } catch {
          return { valid: false, error: `Provider '${name}' baseUrl is not a valid URL` };
        }
      }
    }
  }

  return { valid: true };
}

const MAX_CONFIG_SIZE = 100 * 1024; // 100KB

export async function modelsConfigRoutes(fastify: FastifyInstance) {
  fastify.get("/api/models-config", async (_request, reply) => {
    return reply.send(readModelsJson());
  });

  fastify.put("/api/models-config", async (request, reply) => {
    try {
      const body = request.body as Record<string, unknown>;

      // Prototype pollution guard (recursive)
      const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
      for (const key of Object.keys(body)) {
        if (RESERVED_KEYS.has(key)) return reply.code(400).send({ error: `Reserved key: ${key}` });
      }
      const pollution = checkPollutionKeys(body, "");
      if (pollution) return reply.code(400).send({ error: pollution });

      // Size guard: prevent enormous config blobs
      const serialized = JSON.stringify(body);
      if (serialized.length > MAX_CONFIG_SIZE) {
        return reply.code(413).send({ error: `Config too large (${(serialized.length / 1024).toFixed(0)}KB). Maximum: ${MAX_CONFIG_SIZE / 1024}KB.` });
      }

      const validation = validateModelsConfig(body);
      if (!validation.valid) {
        return reply.code(400).send({ error: validation.error });
      }

      writeModelsJson(body);
      return reply.send({ success: true });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // POST /api/models-config/fetch-models — proxy model list request to OpenAI-compatible providers
  fastify.post("/api/models-config/fetch-models", async (request, reply) => {
    const body = request.body as { baseUrl?: string; apiKey?: string };
    const { baseUrl, apiKey } = body;

    if (!baseUrl || typeof baseUrl !== "string") {
      return reply.code(400).send({ error: "baseUrl is required" });
    }
    if (!apiKey || typeof apiKey !== "string") {
      return reply.code(400).send({ error: "apiKey is required" });
    }
    if (apiKey.length > 1024) {
      return reply.code(400).send({ error: "apiKey too long" });
    }

    // Validate baseUrl (same SSRF check as models config)
    let url: URL;
    try {
      url = new URL(baseUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        return reply.code(400).send({ error: "baseUrl must use http: or https: protocol" });
      }
      if (isPrivateHostname(url.hostname.toLowerCase())) {
        return reply.code(400).send({ error: "baseUrl points to internal/private address" });
      }
    } catch {
      return reply.code(400).send({ error: "baseUrl is not a valid URL" });
    }

    // Build the models endpoint URL
    const modelsUrl = `${baseUrl.replace(/\/+$/, "")}/models`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    try {
      const res = await fetch(modelsUrl, {
        headers: { "Authorization": `Bearer ${apiKey}`, "Accept": "application/json" },
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return reply.code(502).send({ error: `Provider returned ${res.status}: ${text.slice(0, 200)}` });
      }

      const data = await res.json() as { data?: Array<{ id: string; object?: string; owned_by?: string }> };

      // OpenAI-format response: { data: [{ id, object: "model", ... }] }
      const models = (data.data ?? [])
        .filter((m) => m.id && (!m.object || m.object === "model"))
        .map((m) => ({ id: m.id, owned_by: m.owned_by }));

      return reply.send({ models });
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        return reply.code(504).send({ error: "Request to provider timed out (10s)" });
      }
      request.log.error(err);
      return reply.code(502).send({ error: `Failed to fetch models: ${(err as Error).message}` });
    } finally {
      clearTimeout(timeout);
    }
  });
}
