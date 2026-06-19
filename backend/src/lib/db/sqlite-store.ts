import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type {
  IDataStore, UserRecord, NewUser, UserPreference,
  UserWorkspaceRecord, UserSessionRecord,
  InvitationCodeRecord, NewInvitationCode,
  WorkspaceRecord, WorkspaceListOptions,
} from "./index.js";
import { runMigrations } from "./migrations.js";

export class SqliteStore implements IDataStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    runMigrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  // --- User management ---

  async getUserByUsername(username: string): Promise<UserRecord | null> {
    const row = this.db.prepare("SELECT * FROM users WHERE username = ?").get(username) as UserRecord | undefined;
    return row ?? null;
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const row = this.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRecord | undefined;
    return row ?? null;
  }

  async createUser(user: NewUser): Promise<UserRecord> {
    const { hashPassword } = await import("../user-auth.js");
    const id = randomUUID();
    const now = new Date().toISOString();
    const password_hash = await hashPassword(user.password);
    const expiresAt = user.expires_at ?? null;
    this.db.prepare(
      "INSERT INTO users (id, username, password_hash, role, created_at, updated_at, is_active, expires_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
    ).run(id, user.username, password_hash, user.role, now, now, expiresAt);
    return { id, username: user.username, password_hash, role: user.role, created_at: now, updated_at: now, is_active: 1, expires_at: expiresAt };
  }

  async updateUser(id: string, updates: Partial<Pick<UserRecord, "username" | "role" | "password_hash" | "is_active" | "expires_at">>): Promise<UserRecord> {
    const existing = await this.getUserById(id);
    if (!existing) throw new Error("User not found");

    const fields: string[] = [];
    const values: unknown[] = [];

    if (updates.username !== undefined) { fields.push("username = ?"); values.push(updates.username); }
    if (updates.role !== undefined) { fields.push("role = ?"); values.push(updates.role); }
    if (updates.password_hash !== undefined) { fields.push("password_hash = ?"); values.push(updates.password_hash); }
    if (updates.is_active !== undefined) { fields.push("is_active = ?"); values.push(updates.is_active); }
    if (updates.expires_at !== undefined) { fields.push("expires_at = ?"); values.push(updates.expires_at); }

    if (fields.length > 0) {
      fields.push("updated_at = ?");
      values.push(new Date().toISOString());
      values.push(id);
      this.db.prepare(`UPDATE users SET ${fields.join(", ")} WHERE id = ?`).run(...values);
    }
    return (await this.getUserById(id))!;
  }

  async listUsers(search?: string, limit?: number, offset?: number): Promise<UserRecord[]> {
    const lim = limit ?? 100;
    const off = offset ?? 0;
    if (search) {
      return this.db.prepare(
        "SELECT * FROM users WHERE username LIKE ? ORDER BY created_at ASC LIMIT ? OFFSET ?",
      ).all(`%${search}%`, lim, off) as UserRecord[];
    }
    return this.db.prepare("SELECT * FROM users ORDER BY created_at ASC LIMIT ? OFFSET ?").all(lim, off) as UserRecord[];
  }

  async countUsers(search?: string): Promise<number> {
    if (search) {
      const row = this.db.prepare("SELECT COUNT(*) as c FROM users WHERE username LIKE ?").get(`%${search}%`) as { c: number };
      return row.c;
    }
    const row = this.db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number };
    return row.c;
  }

  async countAdminUsers(): Promise<number> {
    const row = this.db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number };
    return row.c;
  }

  async deleteUser(id: string): Promise<void> {
    this.db.prepare("DELETE FROM users WHERE id = ?").run(id);
  }

  // --- User preferences ---

  async getUserPreference(userId: string, key: string): Promise<string | null> {
    const row = this.db.prepare("SELECT value FROM user_preferences WHERE user_id = ? AND key = ?").get(userId, key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  async setUserPreference(userId: string, key: string, value: string): Promise<void> {
    this.db.prepare(
      "INSERT OR REPLACE INTO user_preferences (user_id, key, value) VALUES (?, ?, ?)",
    ).run(userId, key, value);
  }

  async getAllUserPreferences(userId: string): Promise<UserPreference[]> {
    return this.db.prepare("SELECT * FROM user_preferences WHERE user_id = ?").all(userId) as UserPreference[];
  }

  // --- User-workspace mapping ---

  async addWorkspaceToUser(userId: string, workspaceId: string): Promise<void> {
    this.db.prepare(
      "INSERT OR IGNORE INTO user_workspaces (user_id, workspace_id, created_at) VALUES (?, ?, ?)",
    ).run(userId, workspaceId, new Date().toISOString());
  }

  async removeWorkspaceFromUser(userId: string, workspaceId: string): Promise<void> {
    this.db.prepare("DELETE FROM user_workspaces WHERE user_id = ? AND workspace_id = ?").run(userId, workspaceId);
  }

  async getUserWorkspaces(userId: string): Promise<UserWorkspaceRecord[]> {
    return this.db.prepare("SELECT * FROM user_workspaces WHERE user_id = ? ORDER BY created_at ASC").all(userId) as UserWorkspaceRecord[];
  }

  async getWorkspaceMembers(workspaceId: string): Promise<UserWorkspaceRecord[]> {
    return this.db.prepare("SELECT * FROM user_workspaces WHERE workspace_id = ?").all(workspaceId) as UserWorkspaceRecord[];
  }

  // --- User-session mapping ---

  async assignSessionToUser(userId: string, sessionId: string, workspaceId: string): Promise<void> {
    this.db.prepare(
      "INSERT OR IGNORE INTO user_sessions (user_id, session_id, workspace_id, created_at) VALUES (?, ?, ?, ?)",
    ).run(userId, sessionId, workspaceId, new Date().toISOString());
  }

  async getUserSessions(userId: string): Promise<UserSessionRecord[]> {
    return this.db.prepare("SELECT * FROM user_sessions WHERE user_id = ? ORDER BY created_at DESC").all(userId) as UserSessionRecord[];
  }

  async getSessionOwner(sessionId: string): Promise<UserRecord | null> {
    const row = this.db.prepare(
      "SELECT u.* FROM users u JOIN user_sessions us ON u.id = us.user_id WHERE us.session_id = ?",
    ).get(sessionId) as UserRecord | undefined;
    return row ?? null;
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.db.prepare("DELETE FROM user_sessions WHERE session_id = ?").run(sessionId);
  }

  // --- Invitation codes ---

  async createInvitationCode(inv: NewInvitationCode): Promise<InvitationCodeRecord> {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db.prepare(
      "INSERT INTO invitation_codes (id, code, expires_at, max_uses, used_count, created_at, created_by) VALUES (?, ?, ?, ?, 0, ?, ?)",
    ).run(id, inv.code, inv.expires_at, inv.max_uses, now, inv.created_by);
    return { id, code: inv.code, expires_at: inv.expires_at, max_uses: inv.max_uses, used_count: 0, created_at: now, created_by: inv.created_by };
  }

  async batchCreateInvitationCodes(count: number, expires_at: string | null, max_uses: number, created_by: string): Promise<InvitationCodeRecord[]> {
    const { randomBytes } = await import("node:crypto");
    const codes: InvitationCodeRecord[] = [];
    const stmt = this.db.prepare(
      "INSERT INTO invitation_codes (id, code, expires_at, max_uses, used_count, created_at, created_by) VALUES (?, ?, ?, ?, 0, ?, ?)",
    );
    const now = new Date().toISOString();

    const insertMany = this.db.transaction(() => {
      for (let i = 0; i < count; i++) {
        const id = randomUUID();
        const code = randomBytes(6).toString("base64url").slice(0, 8);
        stmt.run(id, code, expires_at, max_uses, now, created_by);
        codes.push({ id, code, expires_at, max_uses, used_count: 0, created_at: now, created_by });
      }
    });

    insertMany();
    return codes;
  }

  async getInvitationCodeByCode(code: string): Promise<InvitationCodeRecord | null> {
    const row = this.db.prepare("SELECT * FROM invitation_codes WHERE code = ?").get(code) as InvitationCodeRecord | undefined;
    return row ?? null;
  }

  async validateAndUseInvitationCode(code: string): Promise<InvitationCodeRecord> {
    const row = this.db.prepare("SELECT * FROM invitation_codes WHERE code = ?").get(code) as InvitationCodeRecord | undefined;
    if (!row) throw new Error("Invalid invitation code");

    if (row.expires_at && new Date(row.expires_at) < new Date()) {
      throw new Error("Invitation code has expired");
    }
    if (row.max_uses > 0 && row.used_count >= row.max_uses) {
      throw new Error("Invitation code has reached its usage limit");
    }

    this.db.prepare("UPDATE invitation_codes SET used_count = used_count + 1 WHERE id = ?").run(row.id);
    return { ...row, used_count: row.used_count + 1 };
  }

  async listInvitationCodes(search?: string, limit?: number, offset?: number): Promise<InvitationCodeRecord[]> {
    const lim = limit ?? 100;
    const off = offset ?? 0;
    if (search) {
      return this.db.prepare(
        "SELECT * FROM invitation_codes WHERE code LIKE ? ORDER BY created_at DESC LIMIT ? OFFSET ?",
      ).all(`%${search}%`, lim, off) as InvitationCodeRecord[];
    }
    return this.db.prepare("SELECT * FROM invitation_codes ORDER BY created_at DESC LIMIT ? OFFSET ?").all(lim, off) as InvitationCodeRecord[];
  }

  async deleteInvitationCode(id: string): Promise<void> {
    this.db.prepare("DELETE FROM invitation_codes WHERE id = ?").run(id);
  }

  async countInvitationCodes(search?: string): Promise<number> {
    if (search) {
      const row = this.db.prepare("SELECT COUNT(*) as c FROM invitation_codes WHERE code LIKE ?").get(`%${search}%`) as { c: number };
      return row.c;
    }
    const row = this.db.prepare("SELECT COUNT(*) as c FROM invitation_codes").get() as { c: number };
    return row.c;
  }

  // --- Workspace registry ---

  async createWorkspaceRecord(workspaceId: string, displayName: string, metadata?: Record<string, unknown>): Promise<WorkspaceRecord> {
    const now = new Date().toISOString();
    const meta = metadata ? JSON.stringify(metadata) : null;
    this.db.prepare(
      "INSERT INTO workspaces (workspace_id, display_name, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run(workspaceId, displayName, meta, now, now);
    return { workspace_id: workspaceId, display_name: displayName, metadata: meta, created_at: now, updated_at: now };
  }

  async getWorkspaceRecordById(workspaceId: string): Promise<WorkspaceRecord | null> {
    const row = this.db.prepare("SELECT * FROM workspaces WHERE workspace_id = ?").get(workspaceId) as WorkspaceRecord | undefined;
    return row ?? null;
  }

  async listWorkspaceRecords(options?: WorkspaceListOptions): Promise<{ items: WorkspaceRecord[]; total: number }> {
    const search = options?.search;
    const limit = options?.limit ?? 20;
    const offset = options?.offset ?? 0;
    const userId = options?.userId;

    let countSql: string;
    let dataSql: string;
    const params: unknown[] = [];

    if (userId) {
      const whereClause = search
        ? "WHERE uw.user_id = ? AND (w.display_name LIKE ? OR w.workspace_id LIKE ?)"
        : "WHERE uw.user_id = ?";
      countSql = `SELECT COUNT(*) as c FROM workspaces w JOIN user_workspaces uw ON w.workspace_id = uw.workspace_id ${whereClause}`;
      dataSql = `SELECT w.* FROM workspaces w JOIN user_workspaces uw ON w.workspace_id = uw.workspace_id ${whereClause} ORDER BY w.updated_at DESC LIMIT ? OFFSET ?`;
      params.push(userId);
      if (search) {
        params.push(`%${search}%`, `%${search}%`);
      }
    } else {
      const whereClause = search
        ? "WHERE display_name LIKE ? OR workspace_id LIKE ?"
        : "";
      countSql = `SELECT COUNT(*) as c FROM workspaces ${whereClause}`;
      dataSql = `SELECT * FROM workspaces ${whereClause} ORDER BY updated_at DESC LIMIT ? OFFSET ?`;
      if (search) {
        params.push(`%${search}%`, `%${search}%`);
      }
    }

    const countParams = [...params];
    const dataParams = [...params, limit, offset];

    const row = this.db.prepare(countSql).get(...countParams) as { c: number };
    const items = this.db.prepare(dataSql).all(...dataParams) as WorkspaceRecord[];
    return { items, total: row.c };
  }

  async updateWorkspaceRecord(workspaceId: string, updates: { displayName?: string; metadata?: Record<string, unknown> | null }): Promise<WorkspaceRecord | null> {
    const existing = await this.getWorkspaceRecordById(workspaceId);
    if (!existing) return null;

    const fields: string[] = [];
    const values: unknown[] = [];

    if (updates.displayName !== undefined) {
      fields.push("display_name = ?");
      values.push(updates.displayName);
    }
    if (updates.metadata !== undefined) {
      fields.push("metadata = ?");
      values.push(updates.metadata === null ? null : JSON.stringify(updates.metadata));
    }

    if (fields.length > 0) {
      fields.push("updated_at = ?");
      values.push(new Date().toISOString());
      values.push(workspaceId);
      this.db.prepare(`UPDATE workspaces SET ${fields.join(", ")} WHERE workspace_id = ?`).run(...values);
    }
    return (await this.getWorkspaceRecordById(workspaceId))!;
  }

  async deleteWorkspaceRecord(workspaceId: string): Promise<boolean> {
    const result = this.db.prepare("DELETE FROM workspaces WHERE workspace_id = ?").run(workspaceId);
    return result.changes > 0;
  }

  async workspaceRecordCount(): Promise<number> {
    const row = this.db.prepare("SELECT COUNT(*) as c FROM workspaces").get() as { c: number };
    return row.c;
  }

  async importWorkspaceRecords(records: Array<{ workspaceId: string; displayName: string; metadata?: Record<string, unknown>; createdAt: string; updatedAt: string }>): Promise<void> {
    const stmt = this.db.prepare(
      "INSERT OR IGNORE INTO workspaces (workspace_id, display_name, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    );
    const insertMany = this.db.transaction(() => {
      for (const r of records) {
        stmt.run(r.workspaceId, r.displayName, r.metadata ? JSON.stringify(r.metadata) : null, r.createdAt, r.updatedAt);
      }
    });
    insertMany();
  }

  async getWorkspaceIdByPath(cwd: string): Promise<string | null> {
    const parts = cwd.replace(/\/+$/, "").split("/");
    const wsId = parts[parts.length - 1] ?? "";
    const row = await this.getWorkspaceRecordById(wsId);
    return row ? wsId : null;
  }
}
