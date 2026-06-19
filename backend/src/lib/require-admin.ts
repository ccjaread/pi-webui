import type { FastifyRequest, FastifyReply } from "fastify";
import { getGlobalStore } from "./db/index.js";

export async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  // Single-user mode: no admin/user distinction — any caller may configure
  if (!getGlobalStore()) return;

  if (!request.user) {
    reply.code(401).send({ error: "Unauthorized" });
    return;
  }
  if (request.user.role !== "admin") {
    reply.code(403).send({ error: "Forbidden: admin access required" });
  }
}
