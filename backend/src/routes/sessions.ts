import type { FastifyInstance } from "fastify";
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync, openSync, closeSync, constants } from "fs";
import { join } from "path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  resolveSessionPath,
  invalidateSessionPathCache,
  buildSessionContext,
  listAllSessions,
  sanitizeSession,
} from "../lib/session-reader.js";
import { getRpcSession } from "../lib/rpc-manager.js";
import { buildPathMappings, sanitizeOutput } from "../lib/virtual-paths.js";
import { getGlobalStore } from "../lib/db/index.js";
import { checkSessionOwner } from "../lib/check-access.js";

export async function sessionRoutes(fastify: FastifyInstance) {
  function validateId(id: string | undefined): string | null {
    if (!id || id.length > 128 || !/^[a-zA-Z0-9_.-]+$/.test(id)) return null;
    return id;
  }

  // GET /api/sessions
  fastify.get("/api/sessions", async (request, reply) => {
    try {
      let sessions = await listAllSessions();
      const store = getGlobalStore();
      // Filter by user ownership in multi-user mode
      if (store && request.user) {
        const userSessions = await store.getUserSessions(request.user.userId);
        const ownedIds = new Set(userSessions.map((s) => s.session_id));
        sessions = sessions.filter((s) => ownedIds.has(s.id));
      }
      return reply.send({ sessions: sessions.map(sanitizeSession) });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // POST /api/sessions/new (deprecated - returns 410)
  fastify.post("/api/sessions/new", async (_request, reply) => {
    return reply.code(410).send("Not used");
  });

  // GET /api/sessions/:id
  fastify.get<{ Params: { id: string } }>("/api/sessions/:id", async (request, reply) => {
    const { id } = request.params;
    if (!validateId(id)) return reply.code(400).send({ error: "Invalid session ID" });
    if (!await checkSessionOwner(getGlobalStore(), request.user, id)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    try {
      const filePath = await resolveSessionPath(id);
      if (!filePath) {
        return reply.code(404).send({ error: "Session not found" });
      }

      const sm = SessionManager.open(filePath);
      const entries = sm.getEntries() as never;
      const tree = sm.getTree();
      const leafId = sm.getLeafId();
      const context = buildSessionContext(entries, leafId);

      const header = sm.getHeader();
      let modified = header?.timestamp ?? new Date().toISOString();
      try { modified = statSync(filePath).mtime.toISOString(); } catch { /* use header timestamp */ }
      const allSessions = await listAllSessions();
      const parentSessionId = allSessions.find((s) => s.id === id)?.parentSessionId;
      const { listWorkspaces, getWorkspacePath } = await import("../lib/workspace-manager.js");
      const allWorkspaces = await listWorkspaces();
      const info = header ? {
        id: header.id,
        workspaceId: allWorkspaces.find(w => getWorkspacePath(w.workspaceId) === (header.cwd ?? ""))?.workspaceId ?? undefined,
        name: sm.getSessionName(),
        created: header.timestamp,
        modified,
        messageCount: context.messages.length,
        firstMessage: context.messages.find((m) => m.role === "user")
          ? (() => {
              const msg = context.messages.find((m) => m.role === "user")!;
              const c = (msg as { content: unknown }).content;
              return typeof c === "string" ? c : (Array.isArray(c) ? (c.find((b: { type: string }) => b.type === "text") as { text: string } | undefined)?.text ?? "" : "") || "(no messages)";
            })()
          : "(no messages)",
        parentSessionId,
      } : null;

      let agentState: { running: boolean; state?: unknown } | undefined;
      if ((request.query as { includeState?: string }).includeState !== undefined) {
        const rpc = getRpcSession(id);
        if (rpc?.isAlive()) {
          const state = await rpc.send({ type: "get_state" });
          agentState = { running: true, state };
        } else {
          agentState = { running: false };
        }
      }

      const cwd = header?.cwd ?? "";
      const mappings = buildPathMappings(cwd);
      const safeContext = JSON.parse(sanitizeOutput(JSON.stringify(context), mappings));
      const safeTree = JSON.parse(sanitizeOutput(JSON.stringify(tree), mappings));

      return reply.send({
        sessionId: id,
        info,
        tree: safeTree,
        leafId,
        context: safeContext,
        ...(agentState !== undefined ? { agentState } : {}),
      });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // GET /api/sessions/:id/context
  fastify.get<{ Params: { id: string } }>("/api/sessions/:id/context", async (request, reply) => {
    const { id } = request.params;
    if (!validateId(id)) return reply.code(400).send({ error: "Invalid session ID" });
    if (!await checkSessionOwner(getGlobalStore(), request.user, id)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const leafId = (request.query as { leafId?: string }).leafId ?? undefined;
    if (leafId !== undefined && (leafId.length > 128 || !/^[a-zA-Z0-9_.-]+$/.test(leafId))) {
      return reply.code(400).send({ error: "Invalid leafId" });
    }

    try {
      const filePath = await resolveSessionPath(id);
      if (!filePath) {
        return reply.code(404).send({ error: "Session not found" });
      }

      const sm = SessionManager.open(filePath);
      const context = buildSessionContext(sm.getEntries() as never, leafId);

      const cwd = sm.getHeader()?.cwd ?? "";
      const mappings = buildPathMappings(cwd);
      const safeContext = JSON.parse(sanitizeOutput(JSON.stringify(context), mappings));

      return reply.send({ context: safeContext });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // PATCH /api/sessions/:id
  fastify.patch<{ Params: { id: string } }>("/api/sessions/:id", async (request, reply) => {
    const { id } = request.params;
    if (!validateId(id)) return reply.code(400).send({ error: "Invalid session ID" });
    if (!await checkSessionOwner(getGlobalStore(), request.user, id)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    try {
      const { name } = request.body as { name?: string };
      if (typeof name !== "string") {
        return reply.code(400).send({ error: "name is required" });
      }
      if (name.trim().length === 0 || name.length > 256) {
        return reply.code(400).send({ error: "name must be 1-256 characters" });
      }
      const filePath = await resolveSessionPath(id);
      if (!filePath) {
        return reply.code(404).send({ error: "Session not found" });
      }
      const sm = SessionManager.open(filePath);
      sm.appendSessionInfo(name.trim());
      return reply.send({ ok: true });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  // DELETE /api/sessions/:id
  fastify.delete<{ Params: { id: string } }>("/api/sessions/:id", async (request, reply) => {
    const { id } = request.params;
    if (!validateId(id)) return reply.code(400).send({ error: "Invalid session ID" });
    if (!await checkSessionOwner(getGlobalStore(), request.user, id)) {
      return reply.code(403).send({ error: "Forbidden" });
    }
    try {
      const filePath = await resolveSessionPath(id);
      if (!filePath) {
        return reply.code(404).send({ error: "Session not found" });
      }

      // Read header before deleting to get parentSession path
      const firstLine = readFileSync(filePath, "utf8").split("\n")[0];
      let parentSessionPath: string | undefined;
      try {
        const header = JSON.parse(firstLine) as { type?: string; parentSession?: string };
        if (header.type === "session") parentSessionPath = header.parentSession;
      } catch { /* ignore */ }

      // Re-attach all direct children to this session's parent (cascade re-parent)
      const dir = filePath.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
      try {
        const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl") && join(dir, f) !== filePath);
        for (const file of files) {
          const childPath = join(dir, file);
          try {
            const content = readFileSync(childPath, "utf8");
            const lines = content.split("\n");
            const header = JSON.parse(lines[0]) as { type?: string; parentSession?: string; sessionId?: string };
            if (header.type === "session" && header.parentSession === filePath) {
              // Skip re-parenting if this child has an active agent session (data race)
              if (header.sessionId && getRpcSession(header.sessionId)?.isAlive()) continue;
              header.parentSession = parentSessionPath;
              lines[0] = JSON.stringify(header);
              const content = lines.join("\n");
              const fd = openSync(childPath, constants.O_WRONLY | constants.O_TRUNC | constants.O_CREAT | constants.O_NOFOLLOW, 0o644);
              try { writeFileSync(fd, content, "utf-8"); } finally { closeSync(fd); }
            }
          } catch { /* skip malformed */ }
        }
      } catch { /* skip if dir unreadable */ }

      getRpcSession(id)?.destroy();
      unlinkSync(filePath);
      invalidateSessionPathCache(id);
      const store = getGlobalStore();
      if (store) { await store.deleteSession(id); }
      return reply.send({ ok: true });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });
}
