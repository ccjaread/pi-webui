import type { FastifyInstance } from "fastify";
import { randomUUID } from "crypto";
import { AuthStorage, ModelRegistry } from "@earendil-works/pi-coding-agent";
import { requireAdmin } from "../lib/require-admin.js";

// In-memory registry: loginToken -> resolve/reject for the manualCodeInput promise
declare global {
  var __piWebuiLoginCallbacks: Map<string, { resolve: (v: string) => void; reject: (e: Error) => void }> | undefined;
}

function getCallbackRegistry() {
  if (!globalThis.__piWebuiLoginCallbacks) globalThis.__piWebuiLoginCallbacks = new Map();
  return globalThis.__piWebuiLoginCallbacks;
}

export async function authRoutes(fastify: FastifyInstance) {
  // GET /api/auth/providers
  fastify.get("/api/auth/providers", async (_request, reply) => {
    const authStorage = AuthStorage.create();
    const providers = authStorage.getOAuthProviders();

    const EXCLUDED = new Set(["anthropic"]);
    const DISPLAY_NAMES: Record<string, string> = {
      "openai-codex": "ChatGPT Plus/Pro",
      "github-copilot": "GitHub Copilot",
    };

    const result = await Promise.all(
      providers
        .filter((p) => !EXCLUDED.has(p.id))
        .map(async (p) => {
          const loggedIn = authStorage.has(p.id);
          return {
            id: p.id,
            name: DISPLAY_NAMES[p.id] ?? p.name,
            usesCallbackServer: p.usesCallbackServer ?? false,
            loggedIn,
          };
        })
    );

    return reply.send({ providers: result });
  });

  // GET /api/auth/all-providers
  fastify.get("/api/auth/all-providers", async (_request, reply) => {
    const authStorage = AuthStorage.create();
    const registry = ModelRegistry.create(authStorage);
    const all = registry.getAll();

    const OAUTH_PROVIDER_IDS = new Set(["anthropic", "github-copilot", "openai-codex"]);

    const seen = new Set<string>();
    const result: {
      id: string;
      displayName: string;
      configured: boolean;
      source?: string;
      modelCount: number;
    }[] = [];

    for (const m of all) {
      if (seen.has(m.provider)) continue;
      seen.add(m.provider);
      if (OAUTH_PROVIDER_IDS.has(m.provider)) continue;
      const status = registry.getProviderAuthStatus(m.provider);
      if (status.source === "models_json_key") continue;
      const displayName = registry.getProviderDisplayName(m.provider);
      const modelCount = all.filter((x) => x.provider === m.provider).length;
      result.push({
        id: m.provider,
        displayName,
        configured: status.configured,
        source: status.source,
        modelCount,
      });
    }

    return reply.send({ providers: result });
  });

  // POST /api/auth/login/:provider — frontend sends redirect URL or auth code
  fastify.post<{ Params: { provider: string } }>("/api/auth/login/:provider", async (request, reply) => {
    const { provider } = request.params;
    const { token, code } = request.body as { token?: string; code?: string };

    if (!token || !code) {
      return reply.code(400).send({ error: "token and code required" });
    }
    if (token.length > 256 || code.length > 4096) {
      return reply.code(400).send({ error: "Invalid input length" });
    }

    const registry = getCallbackRegistry();
    const callbacks = registry.get(token);
    if (!callbacks) {
      return reply.code(404).send({ error: "No pending login for token" });
    }
    if (!token.startsWith(`${provider}-`)) {
      return reply.code(400).send({ error: "Token does not match provider" });
    }

    callbacks.resolve(code);
    registry.delete(token);
    return reply.send({ ok: true, provider });
  });

  // GET /api/auth/login/:provider — SSE stream for OAuth flow
  fastify.get<{ Params: { provider: string } }>("/api/auth/login/:provider", async (request, reply) => {
    const { provider } = request.params;

    const allowedOrigin = process.env.CORS_ORIGIN ?? "http://localhost:5173";
    const origin = request.headers.origin;
    const allowedSet = new Set(allowedOrigin === "*" ? ["*"] : allowedOrigin.split(",").map((s) => s.trim()));
    const corsOrigin = origin && (allowedOrigin === "*" || allowedSet.has(origin)) ? origin : "";

    reply.hijack();
    const sseHeaders: Record<string, string> = {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    };
    if (corsOrigin) {
      sseHeaders["Access-Control-Allow-Origin"] = corsOrigin;
      sseHeaders["Access-Control-Allow-Credentials"] = "true";
    }
    reply.raw.writeHead(200, sseHeaders);

    const send = (data: unknown) => {
      const json = JSON.stringify(data).replace(/\r/g, "\\r").replace(/\n/g, "\\n");
      reply.raw.write(`data: ${json}\n\n`);
    };

    const abort = new AbortController();
    request.raw.on("close", () => abort.abort());

    const authStorage = AuthStorage.create();
    const providers = authStorage.getOAuthProviders();
    const providerInfo = providers.find((p) => p.id === provider);
    if (!providerInfo) {
      send({ type: "error", message: `Unknown provider: ${provider}` });
      reply.raw.end();
      return;
    }

    const registry = getCallbackRegistry();
    const activeTokens = new Set<string>();
    let pendingManualRequest: { token: string; promise: Promise<string> } | undefined;

    const createClientInputRequest = () => {
      const token = `${provider}-${randomUUID()}`;
      activeTokens.add(token);

      const promise = new Promise<string>((resolve, reject) => {
        registry.set(token, {
          resolve: (value) => {
            activeTokens.delete(token);
            registry.delete(token);
            resolve(value);
          },
          reject: (error) => {
            activeTokens.delete(token);
            registry.delete(token);
            reject(error);
          },
        });
      });

      return { token, promise };
    };

    const getManualInputRequest = () => {
      if (!pendingManualRequest) {
        pendingManualRequest = createClientInputRequest();
        pendingManualRequest.promise
          .finally(() => {
            pendingManualRequest = undefined;
          })
          .catch(() => {});
      }
      return pendingManualRequest;
    };

    const cleanup = () => {
      for (const token of activeTokens) {
        registry.get(token)?.reject(new Error("Login cancelled"));
        registry.delete(token);
      }
      activeTokens.clear();
    };

    abort.signal.addEventListener("abort", cleanup);

    try {
      await authStorage.login(provider, {
        onAuth: (info: { url: string; instructions?: string }) => {
          const request = getManualInputRequest();
          send({
            type: "auth",
            url: info.url,
            instructions: info.instructions ?? null,
            token: request.token,
          });
        },
        onDeviceCode: (info: {
          userCode: string;
          verificationUri: string;
          intervalSeconds?: number;
          expiresInSeconds?: number;
        }) => {
          send({
            type: "device_code",
            userCode: info.userCode,
            verificationUri: info.verificationUri,
            intervalSeconds: info.intervalSeconds ?? null,
            expiresInSeconds: info.expiresInSeconds ?? null,
          });
        },
        onPrompt: async (prompt: { message: string; placeholder?: string }) => {
          const request = getManualInputRequest();
          send({
            type: "prompt_request",
            message: prompt.message,
            placeholder: prompt.placeholder ?? null,
            token: request.token,
          });
          const value = await request.promise;
          return value;
        },
        onProgress: (message: string) => {
          send({ type: "progress", message });
        },
        onSelect: async (prompt: { message: string; options: { id: string; label: string }[] }) => {
          const request = createClientInputRequest();
          send({
            type: "select_request",
            message: prompt.message,
            options: prompt.options,
            token: request.token,
          });
          const value = await request.promise;
          return value || undefined;
        },
        onManualCodeInput: () => getManualInputRequest().promise,
        signal: abort.signal,
      });

      send({ type: "success" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "Login cancelled") {
        send({ type: "cancelled" });
      } else {
        // Sanitize — don't leak internal OAuth library errors to the client
        send({ type: "error", message: "Authentication failed. Please try again." });
      }
    } finally {
      cleanup();
      reply.raw.end();
    }
  });

  // POST /api/auth/logout/:provider
  fastify.post<{ Params: { provider: string } }>("/api/auth/logout/:provider", async (request, reply) => {
    await requireAdmin(request, reply);
    if (reply.sent) return;
    const { provider } = request.params;
    const authStorage = AuthStorage.create();
    const providers = authStorage.getOAuthProviders();
    if (!providers.find((p) => p.id === provider)) {
      return reply.code(400).send({ error: `Unknown provider: ${provider}` });
    }
    authStorage.logout(provider);
    return reply.send({ ok: true });
  });

  // GET /api/auth/api-key/:provider
  fastify.get<{ Params: { provider: string } }>("/api/auth/api-key/:provider", async (request, reply) => {
    const { provider } = request.params;
    const authStorage = AuthStorage.create();
    const registry = ModelRegistry.create(authStorage);
    const status = registry.getProviderAuthStatus(provider);
    const displayName = registry.getProviderDisplayName(provider);
    const models = registry.getAll().filter((m) => m.provider === provider).length;
    return reply.send({ provider, displayName, configured: status.configured, source: status.source, models });
  });

  // POST /api/auth/api-key/:provider
  fastify.post<{ Params: { provider: string } }>("/api/auth/api-key/:provider", async (request, reply) => {
    await requireAdmin(request, reply);
    if (reply.sent) return;
    const { provider } = request.params;
    try {
      const { apiKey } = request.body as { apiKey?: string };
      if (!apiKey || typeof apiKey !== "string" || !apiKey.trim()) {
        return reply.code(400).send({ error: "apiKey is required" });
      }
      if (apiKey.length > 1024) {
        return reply.code(400).send({ error: "apiKey is too long" });
      }
      const authStorage = AuthStorage.create();
      authStorage.set(provider, { type: "api_key", key: apiKey.trim() });
      return reply.send({ success: true });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // DELETE /api/auth/api-key/:provider
  fastify.delete<{ Params: { provider: string } }>("/api/auth/api-key/:provider", async (request, reply) => {
    await requireAdmin(request, reply);
    if (reply.sent) return;
    const { provider } = request.params;
    try {
      const authStorage = AuthStorage.create();
      authStorage.remove(provider);
      return reply.send({ success: true });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });
}
