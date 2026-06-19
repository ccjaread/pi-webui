import type Database from "better-sqlite3";

const SCHEMA_VERSION = 4;

export function runMigrations(db: Database.Database): void {
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");

  const row = db.prepare("SELECT MAX(version) as v FROM _migrations").get() as { v: number | null };
  const currentVersion = row?.v ?? 0;

  if (currentVersion < 1) {
    db.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin','user')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE user_preferences (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (user_id, key)
      );

      CREATE TABLE user_workspaces (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, workspace_id)
      );

      CREATE TABLE user_sessions (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL UNIQUE,
        workspace_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, session_id)
      );

      CREATE INDEX idx_user_workspaces_user ON user_workspaces(user_id);
      CREATE INDEX idx_user_workspaces_workspace ON user_workspaces(workspace_id);
      CREATE INDEX idx_user_sessions_user ON user_sessions(user_id);
      CREATE INDEX idx_user_sessions_session ON user_sessions(session_id);
    `);
  }

  if (currentVersion < 2) {
    // Add is_active and expires_at columns to users
    const userCols = db.prepare("PRAGMA table_info(users)").all() as { name: string }[];
    const colNames = new Set(userCols.map((c) => c.name));
    if (!colNames.has("is_active")) {
      db.exec("ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1");
    }
    if (!colNames.has("expires_at")) {
      db.exec("ALTER TABLE users ADD COLUMN expires_at TEXT");
    }

    // Create invitation_codes table
    db.exec(`
      CREATE TABLE IF NOT EXISTS invitation_codes (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        expires_at TEXT,
        max_uses INTEGER NOT NULL DEFAULT 1,
        used_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id)
      );

      CREATE INDEX IF NOT EXISTS idx_invitation_codes_code ON invitation_codes(code);
    `);
  }

  if (currentVersion < 3) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        workspace_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL DEFAULT '',
        metadata TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workspaces_updated_at ON workspaces(updated_at);
    `);
  }

  if (currentVersion < 4) {
    // Add FK from user_workspaces / user_sessions to workspaces with cascade.
    // SQLite cannot ALTER TABLE ADD CONSTRAINT — drop & recreate.
    // DATA LOSS: existing user_workspaces / user_sessions rows are wiped.
    // Re-grant via SQL or delete ~/.pi-webui/multiuser.db for a clean slate.
    db.exec(`
      DROP TABLE IF EXISTS user_workspaces;
      DROP TABLE IF EXISTS user_sessions;

      CREATE TABLE user_workspaces (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, workspace_id)
      );

      CREATE TABLE user_sessions (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL UNIQUE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, session_id)
      );

      CREATE INDEX idx_user_workspaces_user ON user_workspaces(user_id);
      CREATE INDEX idx_user_workspaces_workspace ON user_workspaces(workspace_id);
      CREATE INDEX idx_user_sessions_user ON user_sessions(user_id);
      CREATE INDEX idx_user_sessions_session ON user_sessions(session_id);
    `);
  }

  // Always ensure workspaces table exists (defensive: handles case where
  // _migrations recorded v3 but CREATE TABLE didn't actually succeed)
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      workspace_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL DEFAULT '',
      metadata TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workspaces_updated_at ON workspaces(updated_at);
  `);

  db.prepare("INSERT OR REPLACE INTO _migrations (version, applied_at) VALUES (?, ?)")
    .run(SCHEMA_VERSION, new Date().toISOString());
}
