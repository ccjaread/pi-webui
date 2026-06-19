import type { FastifyInstance } from "fastify";
import { createWorkspace } from "../lib/workspace-manager.js";
import { getGlobalStore } from "../lib/db/index.js";

export async function defaultCwdRoutes(fastify: FastifyInstance) {
  // POST /api/default-cwd
  // Creates an implicit workspace (with a date-based name) and returns its workspaceId.
  fastify.post("/api/default-cwd", async (request, reply) => {
    try {
      const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const displayName = `Default (${date})`;
      const info = await createWorkspace(displayName);
      // In multi-user mode, assign the workspace to the creating user
      const store = getGlobalStore();
      if (store && request.user) {
        await store.addWorkspaceToUser(request.user.userId, info.workspaceId);
      }
      return reply.send({ workspaceId: info.workspaceId, displayName: info.displayName });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });
}
