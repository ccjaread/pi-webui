import type { FastifyInstance } from "fastify";
import {
  createWorkspace,
  listWorkspacesPaginated,
  getWorkspace,
  updateWorkspace,
  deleteWorkspace,
  resolveWorkspaceCwd,
} from "../lib/workspace-manager.js";
import { listAllSessions, sanitizeSession, invalidateWorkspaceCwdCache, invalidateSessionPathCache } from "../lib/session-reader.js";
import { getRpcSessionsByCwd } from "../lib/rpc-manager.js";
import { unlinkSync } from "fs";
import { checkPollutionKeys } from "../lib/input-validation.js";
import { getGlobalStore } from "../lib/db/index.js";
import { checkWorkspaceAccess } from "../lib/check-access.js";

const MAX_WORKSPACES_PER_USER = parseInt(process.env.MAX_WORKSPACES_PER_USER ?? "200", 10);

export async function workspaceRoutes(fastify: FastifyInstance) {
  fastify.get("/api/workspaces", async (request, reply) => {
    const query = request.query as { search?: string; limit?: string; offset?: string };
    const search = query.search;
    const limit = query.limit ? parseInt(query.limit, 10) : 20;
    const offset = query.offset ? parseInt(query.offset, 10) : 0;

    const userId = request.user?.userId;
    const result = await listWorkspacesPaginated({ search, limit, offset, userId });
    return reply.send({ workspaces: result.items, total: result.total });
  });

  fastify.post("/api/workspaces", async (request, reply) => {
    const store = getGlobalStore();
    if (store && request.user) {
      const current = await store.getUserWorkspaces(request.user.userId);
      if (current.length >= MAX_WORKSPACES_PER_USER) {
        return reply.code(403).send({ error: `Workspace limit reached (${MAX_WORKSPACES_PER_USER})` });
      }
    }
    const body = request.body as { displayName?: string };
    const info = await createWorkspace(body.displayName);
    // Assign workspace to the creating user
    if (store && request.user) {
      await store.addWorkspaceToUser(request.user.userId, info.workspaceId);
    }
    return reply.send({ workspace: info });
  });

  fastify.get<{ Params: { workspaceId: string } }>(
    "/api/workspaces/:workspaceId",
    async (request, reply) => {
      if (!await checkWorkspaceAccess(getGlobalStore(), request.user, request.params.workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const info = await getWorkspace(request.params.workspaceId);
      if (!info) return reply.code(404).send({ error: "Workspace not found" });
      return reply.send({ workspace: info });
    }
  );

  fastify.patch<{ Params: { workspaceId: string } }>(
    "/api/workspaces/:workspaceId",
    async (request, reply) => {
      if (!await checkWorkspaceAccess(getGlobalStore(), request.user, request.params.workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const body = request.body as {
        displayName?: string;
        metadata?: Record<string, unknown>;
      };
      // Prototype pollution guard on metadata (recursive)
      if (body.metadata) {
        const metadataSize = JSON.stringify(body.metadata).length;
        if (metadataSize > 32 * 1024) {
          return reply.code(413).send({ error: `Metadata too large (${(metadataSize / 1024).toFixed(0)}KB). Maximum: 32KB.` });
        }
        const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
        for (const key of Object.keys(body.metadata)) {
          if (RESERVED.has(key)) return reply.code(400).send({ error: `Reserved metadata key: ${key}` });
        }
        const pollution = checkPollutionKeys(body.metadata, "metadata.");
        if (pollution) return reply.code(400).send({ error: pollution });
      }
      const updated = await updateWorkspace(request.params.workspaceId, body);
      if (!updated) return reply.code(404).send({ error: "Workspace not found" });
      return reply.send({ workspace: updated });
    }
  );

  fastify.delete<{ Params: { workspaceId: string } }>(
    "/api/workspaces/:workspaceId",
    async (request, reply) => {
      const store = getGlobalStore();
      if (!await checkWorkspaceAccess(store, request.user, request.params.workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const cwd = resolveWorkspaceCwd(request.params.workspaceId);
      if (!cwd) return reply.code(404).send({ error: "Workspace not found" });

      // Destroy all running agent sessions for this workspace before deletion
      const activeSessions = getRpcSessionsByCwd(cwd);
      for (const session of activeSessions) {
        try { session.destroy(); } catch { /* best-effort */ }
      }

      const ok = await deleteWorkspace(request.params.workspaceId);
      if (!ok) return reply.code(404).send({ error: "Workspace not found" });

      invalidateWorkspaceCwdCache();

      // Clean up orphaned sessions whose cwd pointed to this workspace
      if (cwd) {
        try {
          const all = await listAllSessions();
          const orphans = all.filter((s) => s.cwd === cwd);
          for (const session of orphans) {
            try {
              if (session.path) unlinkSync(session.path);
              invalidateSessionPathCache(session.id);
            } catch { /* skip individual failures */ }
          }
        } catch { /* non-critical: orphan cleanup best-effort */ }
      }

      return reply.send({ ok: true });
    }
  );

  fastify.get<{ Params: { workspaceId: string } }>(
    "/api/workspaces/:workspaceId/sessions",
    async (request, reply) => {
      if (!await checkWorkspaceAccess(getGlobalStore(), request.user, request.params.workspaceId)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      const cwd = resolveWorkspaceCwd(request.params.workspaceId);
      if (!cwd)
        return reply.code(404).send({ error: "Workspace not found" });

      const query = request.query as { limit?: string; offset?: string };
      const limit = query.limit ? parseInt(query.limit, 10) : 20;
      const offset = query.offset ? parseInt(query.offset, 10) : 0;

      const all = await listAllSessions();
      let sessions = all.filter((s) => s.cwd === cwd);
      const store = getGlobalStore();
      // Filter by user ownership in multi-user mode
      if (store && request.user) {
        const userSessions = await store.getUserSessions(request.user.userId);
        const ownedIds = new Set(userSessions.map((s) => s.session_id));
        sessions = sessions.filter((s) => ownedIds.has(s.id));
      }
      const total = sessions.length;
      const page = sessions.slice(offset, offset + limit);
      return reply.send({ sessions: page.map(sanitizeSession), total });
    }
  );
}
