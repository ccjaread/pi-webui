import type { FastifyRequest, FastifyReply } from "fastify";
import { verifyToken, checkAndFreezeExpiredUser, type JwtPayload } from "./user-auth.js";
import { getGlobalStore } from "./db/index.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: JwtPayload | null;
  }
}

async function checkUserActive(payload: JwtPayload, reply: FastifyReply): Promise<boolean> {
  const store = getGlobalStore();
  if (!store) return true;
  await checkAndFreezeExpiredUser(store, payload.userId);
  const user = await store.getUserById(payload.userId);
  if (!user || !user.is_active) {
    reply.code(401).send({ error: "Account is disabled or expired" });
    return false;
  }
  return true;
}

// Public paths that don't require authentication
const PUBLIC_PATHS = new Set([
  "/api/users/status",
  "/api/users/login",
  "/api/users/register",
]);

export async function authHook(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  // Single-user mode: no auth (dataStore is null when ADMIN_USERNAME is unset)
  if (!getGlobalStore()) return;

  const urlPath = request.url.split("?")[0];
  if (PUBLIC_PATHS.has(urlPath)) return;

  // JWT only — Bearer header
  const authHeader = request.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const payload = verifyToken(authHeader.slice(7));
    if (payload) {
      request.user = payload;
      if (await checkUserActive(payload, reply)) return;
      return;
    }
  }

  // JWT via query param (SSE / EventSource can't set headers)
  const queryToken = (request.query as Record<string, string | undefined>)["token"];
  if (typeof queryToken === "string") {
    const payload = verifyToken(queryToken);
    if (payload) {
      request.user = payload;
      if (await checkUserActive(payload, reply)) return;
      return;
    }
  }

  reply.code(401).send({ error: "Unauthorized" });
}
