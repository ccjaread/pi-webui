import type { FastifyInstance } from "fastify";

export async function homeRoutes(_fastify: FastifyInstance) {
  // Previously exposed raw server home directory (information disclosure).
  // Removed: frontend does not reference this endpoint.
}
