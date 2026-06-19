import type { FastifyInstance } from "fastify";
import { existsSync } from "fs";
import * as path from "path";
import { randomUUID } from "crypto";
import { startRpcSession, getRpcSession, type AgentSessionWrapper } from "../lib/rpc-manager.js";
import { resolveSessionPath } from "../lib/session-reader.js";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { resolveWorkspaceCwd, listWorkspaces, getWorkspace, getPiWebHome, getWorkspacePath, getWorkspacesDir } from "../lib/workspace-manager.js";
import { resolveRef } from "../lib/file-ref-store.js";
import { getDefaultToolNames } from "./agent-settings.js";
import { getGlobalStore } from "../lib/db/index.js";
import { checkSessionOwner } from "../lib/check-access.js";
import { buildPathMappings, sanitizeOutput } from "../lib/virtual-paths.js";

function resolveFileReferences(
  message: string,
  fileReferences: Record<string, string> | undefined,
): string {
  if (!fileReferences || Object.keys(fileReferences).length === 0) return message;
  let result = message;
  const appended: Array<{ displayName: string; path: string }> = [];
  for (const [displayName, token] of Object.entries(fileReferences)) {
    if (!displayName || displayName.includes("/") || displayName.includes("\\")) continue;
    const ref = resolveRef(token);
    if (!ref) continue;
    const before = result;
    result = result.replaceAll("@" + displayName, "`" + ref.relativePath + "`");
    if (result === before) {
      appended.push({ displayName, path: ref.relativePath });
    }
  }
  if (appended.length > 0) {
    result += "\n\n📎 附件文件：\n" + appended.map((r) => `- ${r.displayName}: \`${r.path}\``).join("\n");
  }
  return result;
}

async function findWorkspaceByCwd(cwd: string): Promise<{ workspaceId: string } | undefined> {
  // cwd format: <getWorkspacesDir()>/<workspaceId>
  const wsDir = getWorkspacesDir();
  if (cwd.startsWith(wsDir + "/")) {
    const workspaceId = cwd.slice(wsDir.length + 1).split("/")[0];
    const store = getGlobalStore();
    if (store) {
      const r = await store.getWorkspaceRecordById(workspaceId);
      return r ? { workspaceId } : undefined;
    }
    // Fallback for single-user mode
    const workspaces = await listWorkspaces();
    const found = workspaces.find((w) => w.workspaceId === workspaceId);
    return found ? { workspaceId: found.workspaceId } : undefined;
  }
  return undefined;
}

export async function agentRoutes(fastify: FastifyInstance) {
  // POST /api/agent/new
  fastify.post("/api/agent/new", async (request, reply) => {
    try {
      const body = request.body as { workspaceId?: string; cwd?: string; [key: string]: unknown };
      const { workspaceId, ...command } = body;

      // Resolve cwd from workspaceId (preferred) or direct cwd (backward compat)
      let cwd: string | undefined;
      let workspacePath: string | undefined;
      if (workspaceId && typeof workspaceId === "string") {
        cwd = resolveWorkspaceCwd(workspaceId) ?? undefined;
        if (!cwd) {
          return reply.code(400).send({ error: "Invalid workspaceId" });
        }
        workspacePath = cwd;
      } else if (body.cwd && typeof body.cwd === "string") {
        cwd = path.resolve(body.cwd);
        delete (command as Record<string, unknown>).cwd;
        // Verify cwd maps to a registered workspace
        const ws = await findWorkspaceByCwd(cwd);
        if (ws) {
          workspacePath = cwd;
        } else {
          return reply.code(400).send({ error: "cwd does not correspond to a registered workspace, use workspaceId instead" });
        }
      }

      if (!cwd) {
        return reply.code(400).send({ error: "workspaceId or cwd is required" });
      }
      if (!existsSync(cwd)) {
        return reply.code(400).send({ error: "Working directory not found" });
      }
      // Validate cwd is within PI WebUI workspace structure
      const piWebHome = getPiWebHome();
      const resolvedCwd = path.resolve(cwd);
      if (!resolvedCwd.startsWith(piWebHome + path.sep) && resolvedCwd !== piWebHome) {
        return reply.code(403).send({ error: "cwd must be within PI WebUI workspace" });
      }

      // In multi-user mode, only allow creating sessions in owned workspaces
      if (workspaceId && typeof workspaceId === "string") {
        const store = getGlobalStore();
        if (store && request.user) {
          const userWss = await store.getUserWorkspaces(request.user.userId);
          const owns = userWss.some(w => w.workspace_id === workspaceId);
          if (!owns) return reply.code(403).send({ error: "You can only create sessions in your own workspaces" });
        }
      }

      const { provider, modelId, toolNames, thinkingLevel, fileReferences, ...promptCommand } = command as { provider?: string; modelId?: string; toolNames?: string[]; thinkingLevel?: string; fileReferences?: Record<string, string>; [key: string]: unknown };

      // Resolve @displayName references to actual file paths
      if (promptCommand.message && typeof promptCommand.message === "string") {
        promptCommand.message = resolveFileReferences(promptCommand.message, fileReferences);
      }

      const tempKey = `__new__${randomUUID()}`;
      const { session, realSessionId } = await startRpcSession(tempKey, "", cwd, toolNames, workspacePath ?? cwd, request.user?.userId);

      // Apply pre-selected model before sending the prompt
      if (provider && modelId) {
        await session.send({ type: "set_model", provider, modelId });
      }

      // Apply pre-selected thinking level before sending the prompt
      if (thinkingLevel) {
        const validLevels = ["off", "low", "medium", "high", "xhigh"];
        if (!validLevels.includes(thinkingLevel)) {
          return reply.code(400).send({ error: `Invalid thinkingLevel. Must be one of: ${validLevels.join(", ")}` });
        }
        await session.send({ type: "set_thinking_level", level: thinkingLevel });
      }

      const result = await session.send(promptCommand);

      // Record session ownership in multi-user mode
      const store = getGlobalStore();
      if (store && request.user && workspaceId) {
        await store.assignSessionToUser(request.user.userId, realSessionId, workspaceId);
      }

      const newMappings = buildPathMappings(cwd);
      const sanitized = JSON.parse(sanitizeOutput(JSON.stringify(result), newMappings));
      return reply.send({ success: true, sessionId: realSessionId, data: sanitized });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // GET /api/agent/:id - Get current agent state
  fastify.get<{ Params: { id: string } }>("/api/agent/:id", async (request, reply) => {
    const { id } = request.params;
    if (!await checkSessionOwner(getGlobalStore(), request.user, id)) {
      return reply.code(403).send({ error: "Forbidden" });
    }

    try {
      const session = getRpcSession(id);
      if (!session || !session.isAlive()) {
        return reply.send({ running: false });
      }

      const state = await session.send({ type: "get_state" });
      const cwd = session.inner.sessionManager?.getCwd?.() ?? "";
      const mappings = buildPathMappings(cwd);
      const sanitizedState = JSON.parse(sanitizeOutput(JSON.stringify(state), mappings));
      return reply.send({ running: true, state: sanitizedState });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // POST /api/agent/:id - Send a command to an existing session
  fastify.post<{ Params: { id: string } }>("/api/agent/:id", async (request, reply) => {
    const { id } = request.params;
    if (!await checkSessionOwner(getGlobalStore(), request.user, id)) {
      return reply.code(403).send({ error: "Forbidden" });
    }

    try {
      const body = request.body as { type: string; [key: string]: unknown };

      // Resolve @displayName file references for prompt commands
      if (body.type === "prompt" && body.fileReferences && body.message && typeof body.message === "string") {
        const session = getRpcSession(id);
        const cwd = session?.inner.sessionManager?.getCwd?.();
        if (cwd) {
          body.message = resolveFileReferences(body.message, body.fileReferences as Record<string, string>);
        }
        delete body.fileReferences;
      }

      // Fast path: already-running session
      const existing = getRpcSession(id);
      if (existing?.isAlive()) {
        const result = await existing.send(body);
        const cwd = existing.inner.sessionManager?.getCwd?.() ?? "";
        const mappings = buildPathMappings(cwd);
        const sanitized = JSON.parse(sanitizeOutput(JSON.stringify(result), mappings));
        return reply.send({ success: true, data: sanitized });
      }

      const filePath = await resolveSessionPath(id);
      if (!filePath) {
        return reply.code(404).send({ error: "Session not found" });
      }

      const cwd = SessionManager.open(filePath).getHeader()?.cwd ?? process.cwd();

      const { session } = await startRpcSession(id, filePath, cwd, getDefaultToolNames(), cwd, request.user?.userId);

      const result = await session.send(body);
      const mappings2 = buildPathMappings(cwd);
      const sanitized = JSON.parse(sanitizeOutput(JSON.stringify(result), mappings2));
      return reply.send({ success: true, data: sanitized });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // GET /api/agent/:id/events - SSE stream of agent events
  fastify.get<{ Params: { id: string } }>("/api/agent/:id/events", async (request, reply) => {
    const { id } = request.params;
    if (!await checkSessionOwner(getGlobalStore(), request.user, id)) {
      return reply.code(403).send({ error: "Forbidden" });
    }

    // Fast path: already-running session
    let session = getRpcSession(id);
    if (!session || !session.isAlive()) {
      const filePath = await resolveSessionPath(id);
      if (!filePath) {
        return reply.code(404).send("Session not found");
      }
      const cwd = SessionManager.open(filePath).getHeader()?.cwd ?? process.cwd();
      try {
        ({ session } = await startRpcSession(id, filePath, cwd, getDefaultToolNames(), undefined, request.user?.userId));
      } catch (error) {
        console.error("[Agent] Failed to start agent session:", error);
        return reply.code(500).send({ error: "Failed to start agent session" });
      }
    }

    const allowedOrigin = process.env.CORS_ORIGIN ?? "http://localhost:5173";
    const origin = request.headers.origin;
    const allowedSet = new Set(allowedOrigin === "*" ? ["*"] : allowedOrigin.split(",").map((s) => s.trim()));
    const corsOrigin =
      origin && (allowedOrigin === "*" || allowedSet.has(origin))
        ? origin
        : "";

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      ...(corsOrigin && {
        "Access-Control-Allow-Origin": corsOrigin,
        "Access-Control-Allow-Credentials": "true",
      }),
    });

    const cwd = session.inner.sessionManager?.getCwd?.() ?? "";
    const mappings = buildPathMappings(cwd);

    const encode = (data: unknown) => {
      const json = JSON.stringify(data);
      let sanitized = sanitizeOutput(json, mappings);
      // Strip literal CR/LF to prevent CRLF injection in SSE protocol
      sanitized = sanitized.replace(/\r/g, "\\r").replace(/\n/g, "\\n");
      reply.raw.write(`data: ${sanitized}\n\n`);
    };

    // Send initial connected event
    encode({ type: "connected", sessionId: id });

    const unsubscribe = session.onEvent((event) => {
      encode(event);
    });

    // Heartbeat every 30s
    const heartbeat = setInterval(() => {
      try {
        if (!session.isAlive()) {
          clearInterval(heartbeat);
          unsubscribe();
          try { reply.raw.end(); } catch { /* ignore */ }
          return;
        }
        reply.raw.write(":\n\n");
      } catch {
        clearInterval(heartbeat);
        unsubscribe();
      }
    }, 30_000);

    // Cleanup when client disconnects or session is destroyed
    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    request.raw.on("close", cleanup);
    session.onDestroy(cleanup);
  });
}
