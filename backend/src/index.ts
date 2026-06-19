import "dotenv/config";
import { mkdirSync } from "fs";
import { join } from "path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { getPiWebHome } from "./lib/workspace-manager.js";
import { agentRoutes } from "./routes/agent.js";
import { sessionRoutes } from "./routes/sessions.js";
import { workspaceFileRoutes } from "./routes/files.js";
import { modelRoutes } from "./routes/models.js";
import { modelsConfigRoutes } from "./routes/models-config.js";
import { skillsRoutes } from "./routes/skills.js";
import { authRoutes } from "./routes/auth.js";
import { homeRoutes } from "./routes/home.js";
import { defaultCwdRoutes } from "./routes/default-cwd.js";
import { workspaceRoutes } from "./routes/workspaces.js";
import { mcpRoutes } from "./routes/mcp.js";
import { voiceRoutes } from "./routes/voice.js";
import { uploadRoutes } from "./routes/uploads.js";
import { agentSettingsRoutes } from "./routes/agent-settings.js";
import { systemPromptRoutes } from "./routes/system-prompts.js";
import { validateSandboxRequirements, SANDBOX_MODE, cleanupStaleCgroups, auditLogger } from "./lib/sandbox/index.js";
import { cleanupStaleSeccompFiles } from "./lib/sandbox/seccomp-profile.js";
import { authHook } from "./lib/auth.js";
import { getMcpManager } from "./lib/mcp-manager.js";
import { loadMcpServers } from "./lib/mcp-config.js";
import { McpLifecycleManager } from "./lib/mcp-lifecycle.js";
import { SqliteStore } from "./lib/db/sqlite-store.js";
import { setGlobalStore } from "./lib/db/index.js";
import { initializeAdminUser } from "./lib/user-auth.js";
import { migrateJsonToSqlite } from "./lib/workspace-manager.js";
import { userRoutes } from "./routes/users.js";
import { requireAdmin } from "./lib/require-admin.js";

const port = parseInt(process.env.PORT ?? "30222", 10);
const host = process.env.HOST ?? "localhost";

// Set PI_CODING_AGENT_DIR before any pi-coding-agent imports
const piWebHome = getPiWebHome();
process.env.PI_CODING_AGENT_DIR = join(piWebHome, "agent");
mkdirSync(join(piWebHome, "workspaces"), { recursive: true });

// Initialize user database (only when multi-user mode is enabled via ADMIN_USERNAME)
let dataStore: SqliteStore | null = null;
if (process.env.ADMIN_USERNAME) {
  const dbPath = join(piWebHome, "multiuser.db");
  dataStore = new SqliteStore(dbPath);
  setGlobalStore(dataStore);
  await initializeAdminUser(dataStore);
  await migrateJsonToSqlite();
}

async function main() {
  // Validate sandbox requirements and clean up stale resources
  validateSandboxRequirements();
  cleanupStaleCgroups();
  cleanupStaleSeccompFiles();
  auditLogger.auditSandboxInitialized(SANDBOX_MODE);

  const fastify = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      serializers: {
        req(request) {
          const url = request.url.replace(/([?&])token=[^&]*/g, "$1token=[REDACTED]");
          return {
            method: request.method,
            url,
            remoteAddress: request.ip,
          };
        },
      },
    },
    bodyLimit: 10 * 1024 * 1024, // 10MB
    requestTimeout: 30000,        // 30s
  });

  const corsOrigin = process.env.CORS_ORIGIN;
  if (corsOrigin === "*" && !dataStore) {
    console.warn(
      "[CORS] Wildcard origin in single-user mode — anyone on your network can access this instance.\n" +
      "[CORS] Bind to localhost or set CORS_ORIGIN explicitly.",
    );
  }
  await fastify.register(cors, {
    origin: corsOrigin
      ? corsOrigin === "*"
        ? true
        : corsOrigin.includes(",")
          ? corsOrigin.split(",").map((s) => s.trim())
          : corsOrigin
      : "http://localhost:5173",
    credentials: true,
  });

  // Rate limiting — protects against brute-force and abuse
  await fastify.register(rateLimit, {
    max: parseInt(process.env.RATE_LIMIT_MAX ?? "100", 10),
    timeWindow: process.env.RATE_LIMIT_WINDOW ?? "1 minute",
    // Exempt health-check and static asset routes if needed
    keyGenerator: (request) => request.ip,
  });

  // API authentication — JWT-only in multi-user mode; authHook returns immediately in single-user mode
  fastify.addHook("onRequest", authHook);

  // Security headers on all responses
  fastify.addHook("onSend", async (_request, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  });

  fastify.register(workspaceRoutes);
  fastify.register(agentRoutes);
  fastify.register(sessionRoutes);
  fastify.register(workspaceFileRoutes);
  fastify.register(modelRoutes);
  fastify.register(modelsConfigRoutes);
  fastify.register(skillsRoutes);
  fastify.register(authRoutes);
  fastify.register(homeRoutes);
  fastify.register(defaultCwdRoutes);
  fastify.register(mcpRoutes);
  fastify.register(voiceRoutes);
  fastify.register(uploadRoutes);
  fastify.register(agentSettingsRoutes);
  fastify.register(systemPromptRoutes);
  fastify.register(userRoutes);

  // Admin-only guards on config modification routes (only in multi-user mode)
  if (dataStore) {
    const adminRoutes = [
      "/api/agent-settings",
      "/api/models-config",
      "/api/system-prompts/global",
      "/api/system-prompts/global-append",
    ];
    fastify.addHook("preHandler", async (request, reply) => {
      const url = request.url.split("?")[0];
      const method = request.method;
      // Protect write methods on config routes
      if (["PUT", "POST", "PATCH", "DELETE"].includes(method)) {
        // MCP server mutations
        if (url.startsWith("/api/mcp/servers")) {
          return requireAdmin(request, reply);
        }
        // Skills global mutations
        if (url === "/api/skills/create" || url === "/api/skills/update" || url === "/api/skills/delete") {
          // Check if it's a global skill operation — allow workspace-scoped for all users
          const body = request.body as Record<string, unknown> | undefined;
          if (body?.scope === "global") {
            return requireAdmin(request, reply);
          }
        }
        if (url === "/api/skills/global" && (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE")) {
          return requireAdmin(request, reply);
        }
        // Config file routes
        for (const prefix of adminRoutes) {
          if (url === prefix || url.startsWith(prefix + "/")) {
            return requireAdmin(request, reply);
          }
        }
      }
    });
  }

  await fastify.listen({ port, host });
  console.log(`PI WebUI Backend listening on http://${host}:${port}`);
  console.log(`[Sandbox] Mode: ${SANDBOX_MODE}`);

  // Bootstrap MCP connections
  const mcpManager = getMcpManager();
  const allMcpConfigs = loadMcpServers();
  await mcpManager.connectAll(allMcpConfigs);

  // Start lifecycle manager for health checks and idle timeouts
  const mcpLifecycle = new McpLifecycleManager();
  for (const cfg of allMcpConfigs) {
    mcpLifecycle.registerServer(cfg);
  }
  mcpLifecycle.startHealthChecks();

  // Graceful shutdown
  const shutdown = async () => {
    await mcpLifecycle.gracefulShutdown();
    await mcpManager.disconnectAll();
    await fastify.close();
    dataStore?.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("SIGHUP", shutdown);
}

process.on("unhandledRejection", (reason) => {
  console.error("[Fatal] Unhandled promise rejection:", reason);
  process.exit(1);
});
process.on("uncaughtException", (err) => {
  console.error("[Fatal] Uncaught exception:", err.message);
  process.exit(1);
});

main().catch((err) => {
  console.error("[Fatal] Startup failed:", err.message);
  process.exit(1);
});
