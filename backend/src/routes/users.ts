import type { FastifyInstance } from "fastify";
import type { IDataStore } from "../lib/db/index.js";
import { getGlobalStore } from "../lib/db/index.js";
import { hashPassword, verifyPassword, createToken, checkAndFreezeExpiredUser } from "../lib/user-auth.js";

function getStore(): IDataStore {
  const store = getGlobalStore();
  if (!store) throw new Error("User store not initialized");
  return store;
}

export async function userRoutes(fastify: FastifyInstance): Promise<void> {
  // Auth status — lets the frontend know if multi-user mode is active
  fastify.get("/api/users/status", async (_request, _reply) => {
    const store = getGlobalStore();
    return { multiUser: !!store };
  });

  // Login
  fastify.post("/api/users/login", async (request, reply) => {
    const body = request.body as { username?: string; password?: string };
    if (!body?.username || !body?.password) {
      return reply.code(400).send({ error: "Username and password required" });
    }

    const store = getStore();
    const user = await store.getUserByUsername(body.username);
    if (!user) {
      return reply.code(401).send({ error: "Invalid credentials" });
    }

    // Auto-freeze expired users
    await checkAndFreezeExpiredUser(store, user.id);
    const refreshed = await store.getUserById(user.id);
    if (!refreshed) {
      return reply.code(401).send({ error: "Invalid credentials" });
    }

    if (!refreshed.is_active) {
      return reply.code(403).send({ error: "Account is disabled or expired" });
    }

    const valid = await verifyPassword(body.password, refreshed.password_hash);
    if (!valid) {
      return reply.code(401).send({ error: "Invalid credentials" });
    }

    const token = createToken({ userId: refreshed.id, username: refreshed.username, role: refreshed.role });
    return {
      token,
      user: { id: refreshed.id, username: refreshed.username, role: refreshed.role },
    };
  });

  // Register with invitation code
  fastify.post("/api/users/register", async (request, reply) => {
    const body = request.body as { username?: string; password?: string; invitation_code?: string };
    if (!body?.username || !body?.password || !body?.invitation_code) {
      return reply.code(400).send({ error: "Username, password, and invitation code required" });
    }
    if (body.password.length < 6) {
      return reply.code(400).send({ error: "Password must be at least 6 characters" });
    }

    const store = getStore();

    // Validate and consume invitation code
    let invitationExpiresAt: string | null = null;
    try {
      const codeRecord = await store.validateAndUseInvitationCode(body.invitation_code);
      invitationExpiresAt = codeRecord.expires_at;
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message });
    }

    // Check if username exists
    const existing = await store.getUserByUsername(body.username);
    if (existing) {
      return reply.code(409).send({ error: "Username already exists" });
    }

    const user = await store.createUser({
      username: body.username,
      password: body.password,
      role: "user",
      expires_at: invitationExpiresAt,
    });

    const token = createToken({ userId: user.id, username: user.username, role: user.role });
    return {
      token,
      user: { id: user.id, username: user.username, role: user.role },
    };
  });

  // Get current user info
  fastify.get("/api/users/me", async (request, reply) => {
    if (!request.user) {
      return reply.code(401).send({ error: "Not authenticated" });
    }
    const store = getStore();
    const user = await store.getUserById(request.user.userId);
    if (!user) {
      return reply.code(401).send({ error: "User not found" });
    }
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      is_active: user.is_active,
      expires_at: user.expires_at,
    };
  });

  // Get current user preferences
  fastify.get("/api/users/me/preferences", async (request, reply) => {
    if (!request.user) {
      return reply.code(401).send({ error: "Not authenticated" });
    }
    const store = getStore();
    const prefs = await store.getAllUserPreferences(request.user.userId);
    const result: Record<string, string> = {};
    for (const p of prefs) result[p.key] = p.value;
    return { preferences: result };
  });

  // Update current user preferences
  fastify.put("/api/users/me/preferences", async (request, reply) => {
    if (!request.user) {
      return reply.code(401).send({ error: "Not authenticated" });
    }
    const body = request.body as Record<string, string>;
    if (!body || typeof body !== "object") {
      return reply.code(400).send({ error: "Invalid preferences" });
    }
    const store = getStore();
    for (const [key, value] of Object.entries(body)) {
      if (typeof value !== "string") continue;
      await store.setUserPreference(request.user.userId, key, value);
    }
    return { success: true };
  });

  // Change own password
  fastify.put("/api/users/me/password", async (request, reply) => {
    if (!request.user) {
      return reply.code(401).send({ error: "Not authenticated" });
    }
    const body = request.body as { new_password?: string };
    if (!body?.new_password || body.new_password.length < 6) {
      return reply.code(400).send({ error: "Password must be at least 6 characters" });
    }
    const store = getStore();
    const password_hash = await hashPassword(body.new_password);
    await store.updateUser(request.user.userId, { password_hash });
    return { success: true };
  });

  // Get current user's sessions
  fastify.get("/api/users/me/sessions", async (request, reply) => {
    if (!request.user) {
      return reply.code(401).send({ error: "Not authenticated" });
    }
    const store = getStore();
    const sessions = await store.getUserSessions(request.user.userId);
    return { sessions };
  });

  // --- Admin-only routes ---

  // List all users
  fastify.get("/api/users", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const query = request.query as { search?: string; limit?: string; offset?: string };
    const store = getStore();
    const [users, total] = await Promise.all([
      store.listUsers(
        query.search,
        query.limit ? parseInt(query.limit, 10) : undefined,
        query.offset ? parseInt(query.offset, 10) : undefined,
      ),
      store.countUsers(query.search),
    ]);
    return {
      total,
      users: users.map((u) => ({
        id: u.id,
        username: u.username,
        role: u.role,
        is_active: u.is_active,
        expires_at: u.expires_at,
        created_at: u.created_at,
        updated_at: u.updated_at,
      })),
    };
  });

  // Create user (admin)
  fastify.post("/api/users", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const body = request.body as { username?: string; password?: string; role?: string };
    if (!body?.username || !body?.password) {
      return reply.code(400).send({ error: "Username and password required" });
    }
    const role = body.role === "admin" ? "admin" as const : "user" as const;
    const store = getStore();

    const existing = await store.getUserByUsername(body.username);
    if (existing) {
      return reply.code(409).send({ error: "Username already exists" });
    }

    const user = await store.createUser({ username: body.username, password: body.password, role });
    return {
      user: { id: user.id, username: user.username, role: user.role, created_at: user.created_at },
    };
  });

  // Update user (admin)
  fastify.put("/api/users/:id", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const { id } = request.params as { id: string };
    const body = request.body as { username?: string; password?: string; role?: string };
    const store = getStore();

    const existing = await store.getUserById(id);
    if (!existing) {
      return reply.code(404).send({ error: "User not found" });
    }

    const updates: Partial<{ username: string; role: "admin" | "user"; password_hash: string }> = {};
    if (body.username) updates.username = body.username;
    if (body.role === "admin" || body.role === "user") updates.role = body.role;
    if (body.password) {
      updates.password_hash = await hashPassword(body.password);
    }

    await store.updateUser(id, updates);
    const updated = await store.getUserById(id);
    return {
      user: {
        id: updated!.id,
        username: updated!.username,
        role: updated!.role,
        is_active: updated!.is_active,
        expires_at: updated!.expires_at,
        updated_at: updated!.updated_at,
      },
    };
  });

  // Reset user password (admin)
  fastify.put("/api/users/:id/password", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const { id } = request.params as { id: string };
    const body = request.body as { new_password?: string };
    if (!body?.new_password || body.new_password.length < 6) {
      return reply.code(400).send({ error: "Password must be at least 6 characters" });
    }

    const store = getStore();
    const existing = await store.getUserById(id);
    if (!existing) {
      return reply.code(404).send({ error: "User not found" });
    }

    const password_hash = await hashPassword(body.new_password);
    await store.updateUser(id, { password_hash });
    return { success: true };
  });

  // Toggle user active status (admin)
  fastify.put("/api/users/:id/active", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const { id } = request.params as { id: string };
    const body = request.body as { is_active?: boolean };

    if (id === request.user.userId) {
      return reply.code(400).send({ error: "Cannot change your own active status" });
    }

    const store = getStore();
    const existing = await store.getUserById(id);
    if (!existing) {
      return reply.code(404).send({ error: "User not found" });
    }
    if (existing.role === "admin") {
      return reply.code(400).send({ error: "Cannot change active status of admin users" });
    }

    const is_active = body.is_active ? 1 : 0;
    await store.updateUser(id, { is_active: is_active as 0 | 1 });
    return { success: true };
  });

  // Update user expiration (admin)
  fastify.put("/api/users/:id/expires", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const { id } = request.params as { id: string };
    const body = request.body as { expires_at?: string | null };

    if (id === request.user.userId) {
      return reply.code(400).send({ error: "Cannot change your own expiration" });
    }

    const store = getStore();
    const existing = await store.getUserById(id);
    if (!existing) {
      return reply.code(404).send({ error: "User not found" });
    }
    if (existing.role === "admin") {
      return reply.code(400).send({ error: "Cannot change expiration of admin users" });
    }

    await store.updateUser(id, { expires_at: body.expires_at ?? null });
    return { success: true };
  });

  // Delete user (admin)
  fastify.delete("/api/users/:id", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const { id } = request.params as { id: string };
    if (id === request.user.userId) {
      return reply.code(400).send({ error: "Cannot delete your own account" });
    }

    const store = getStore();
    const existing = await store.getUserById(id);
    if (!existing) {
      return reply.code(404).send({ error: "User not found" });
    }
    if (existing.role === "admin") {
      const adminCount = await store.countAdminUsers();
      if (adminCount <= 1) {
        return reply.code(400).send({ error: "Cannot delete the last admin user" });
      }
    }

    await store.deleteUser(id);
    return { success: true };
  });

  // Get user's workspace assignments (admin)
  fastify.get("/api/users/:id/workspaces", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const { id } = request.params as { id: string };
    const store = getStore();
    const workspaces = await store.getUserWorkspaces(id);
    return { workspaces };
  });

  // Assign workspace to user (admin)
  fastify.put("/api/users/:id/workspaces", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const { id } = request.params as { id: string };
    const body = request.body as { workspaceIds?: string[] };
    if (!Array.isArray(body?.workspaceIds)) {
      return reply.code(400).send({ error: "workspaceIds array required" });
    }
    const store = getStore();
    const existing = await store.getUserWorkspaces(id);
    const existingIds = new Set(existing.map((w) => w.workspace_id));
    const newIds = new Set(body.workspaceIds);

    for (const ws of existing) {
      if (!newIds.has(ws.workspace_id)) {
        await store.removeWorkspaceFromUser(id, ws.workspace_id);
      }
    }
    for (const wsId of body.workspaceIds) {
      if (!existingIds.has(wsId)) {
        await store.addWorkspaceToUser(id, wsId);
      }
    }
    return { success: true };
  });

  // --- Invitation code routes (admin-only) ---

  // Generate invitation codes
  fastify.post("/api/invitation-codes", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const body = request.body as { count?: number; expires_days?: number; max_uses?: number };
    const count = Math.min(Math.max(body?.count ?? 1, 1), 100);
    const maxUses = body?.max_uses === 0 ? 0 : Math.max(body?.max_uses ?? 1, 1);

    let expiresAt: string | null = null;
    if (body?.expires_days !== undefined && body.expires_days > 0) {
      const d = new Date();
      d.setDate(d.getDate() + body.expires_days);
      expiresAt = d.toISOString();
    }

    const store = getStore();
    const codes = await store.batchCreateInvitationCodes(count, expiresAt, maxUses, request.user.userId);
    return {
      codes: codes.map((c) => ({
        id: c.id,
        code: c.code,
        expires_at: c.expires_at,
        max_uses: c.max_uses,
        used_count: c.used_count,
        created_at: c.created_at,
      })),
    };
  });

  // List invitation codes
  fastify.get("/api/invitation-codes", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const query = request.query as { search?: string; limit?: string; offset?: string };
    const store = getStore();
    const [codes, total] = await Promise.all([
      store.listInvitationCodes(
        query.search,
        query.limit ? parseInt(query.limit, 10) : undefined,
        query.offset ? parseInt(query.offset, 10) : undefined,
      ),
      store.countInvitationCodes(query.search),
    ]);
    return {
      total,
      codes: codes.map((c) => ({
        id: c.id,
        code: c.code,
        expires_at: c.expires_at,
        max_uses: c.max_uses,
        used_count: c.used_count,
        created_at: c.created_at,
        created_by: c.created_by,
      })),
    };
  });

  // Delete invitation code
  fastify.delete("/api/invitation-codes/:id", async (request, reply) => {
    if (!request.user || request.user.role !== "admin") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const { id } = request.params as { id: string };
    const store = getStore();
    await store.deleteInvitationCode(id);
    return { success: true };
  });
}
