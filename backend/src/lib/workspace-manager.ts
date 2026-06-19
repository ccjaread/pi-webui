import { existsSync, mkdirSync, readdirSync, realpathSync, cpSync, renameSync, readFileSync } from "fs";
import { join, resolve, sep } from "path";
import { homedir } from "os";
import { randomUUID } from "crypto";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import type { WorkspaceInfo } from "./types.js";
import { getGlobalStore } from "./db/index.js";
import type { WorkspaceRecord } from "./db/index.js";

// ---------------------------------------------------------------------------
// Path utilities (unchanged)
// ---------------------------------------------------------------------------

export function getPiWebHome(): string {
  const env = process.env.PI_WEB_HOME;
  let raw: string;
  if (env) {
    raw = env.startsWith("~") ? join(homedir(), env.slice(1)) : resolve(env);
  } else {
    raw = join(homedir(), ".pi-webui");
  }
  const resolved = resolve(raw);
  const home = homedir();
  if (!resolved.startsWith(home + sep) && resolved !== home) {
    throw new Error(
      `[Config] PI_WEB_HOME="${env}" resolves to "${resolved}" which is outside ` +
      `the home directory "${home}". Set PI_WEB_HOME to a path within your home directory.`,
    );
  }
  return resolved;
}

export function getWorkspacesDir(): string {
  return join(getPiWebHome(), "workspaces");
}

export function getWorkspacePath(workspaceId: string): string {
  return join(getWorkspacesDir(), workspaceId);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function ensureDirs(): void {
  mkdirSync(join(getPiWebHome(), "workspaces"), { recursive: true });
}

const MAX_DISPLAY_NAME_LENGTH = 256;

function validateDisplayName(name: string | undefined): string {
  if (!name) return "";
  const trimmed = name.trim();
  if (trimmed.length > MAX_DISPLAY_NAME_LENGTH) {
    throw new Error(`displayName exceeds maximum length of ${MAX_DISPLAY_NAME_LENGTH}`);
  }
  return trimmed;
}

function seedWorkspaceSkills(workspacePath: string): void {
  const skillsDir = join(getPiWebHome(), "agent", "skills");
  if (!existsSync(skillsDir)) return;

  const wsSkillsDir = join(workspacePath, ".pi", "skills");
  mkdirSync(wsSkillsDir, { recursive: true });

  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const src = join(skillsDir, entry.name);
    const dest = join(wsSkillsDir, entry.name);
    if (existsSync(dest)) continue;
    const mdPath = join(src, "SKILL.md");
    if (existsSync(mdPath)) {
      try {
        const content = readFileSync(mdPath, "utf8");
        const { frontmatter } = parseFrontmatter<Record<string, unknown>>(content);
        if (frontmatter["disable-model-invocation"]) continue;
      } catch { /* parse failure — copy anyway */ }
    }
    cpSync(src, dest, { recursive: true });
  }
}

function recordToInfo(r: WorkspaceRecord): WorkspaceInfo {
  return {
    workspaceId: r.workspace_id,
    displayName: r.display_name,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    ...(r.metadata ? { metadata: JSON.parse(r.metadata) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Fallback JSON registry for single-user mode (no ADMIN_USERNAME)
// ---------------------------------------------------------------------------

interface WorkspacesRegistry {
  version: number;
  workspaces: WorkspaceInfo[];
}

function getWorkspacesJsonPath(): string {
  return join(getPiWebHome(), "workspaces.json");
}

function loadRegistry(): WorkspacesRegistry {
  const filePath = getWorkspacesJsonPath();
  if (!existsSync(filePath)) return { version: 1, workspaces: [] };
  try {
    return JSON.parse(readFileSync(filePath, "utf-8")) as WorkspacesRegistry;
  } catch {
    return { version: 1, workspaces: [] };
  }
}

// ---------------------------------------------------------------------------
// CRUD: dispatch between SQLite and JSON fallback
// ---------------------------------------------------------------------------

export async function createWorkspace(displayName?: string): Promise<WorkspaceInfo> {
  ensureDirs();
  const workspaceId = randomUUID();
  const workspacePath = getWorkspacePath(workspaceId);
  mkdirSync(workspacePath, { recursive: true });
  seedWorkspaceSkills(workspacePath);

  const validatedName = validateDisplayName(displayName);
  const now = new Date().toISOString();
  const info: WorkspaceInfo = {
    workspaceId,
    displayName: validatedName || workspaceId.slice(0, 8),
    createdAt: now,
    updatedAt: now,
  };

  const store = getGlobalStore();
  if (store) {
    await store.createWorkspaceRecord(info.workspaceId, info.displayName, info.metadata);
  } else {
    // Fallback: write to JSON registry
    const { writeFileSync: ws, openSync, closeSync, constants, unlinkSync } = await import("fs");
    const registry = loadRegistry();
    registry.workspaces.push(info);
    const configPath = getWorkspacesJsonPath();
    const content = JSON.stringify(registry, null, 2);
    const tmpPath = join(getPiWebHome(), `workspaces-${randomUUID()}.tmp`);
    const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o644);
    try { ws(fd, content, "utf-8"); } finally { closeSync(fd); }
    try { renameSync(tmpPath, configPath); } catch { try { unlinkSync(tmpPath); } catch { /* ignore */ } }
  }

  return info;
}

export async function getWorkspace(workspaceId: string): Promise<WorkspaceInfo | null> {
  const store = getGlobalStore();
  if (store) {
    const r = await store.getWorkspaceRecordById(workspaceId);
    return r ? recordToInfo(r) : null;
  }
  return loadRegistry().workspaces.find((w) => w.workspaceId === workspaceId) ?? null;
}

export async function listWorkspaces(): Promise<WorkspaceInfo[]> {
  const store = getGlobalStore();
  if (store) {
    const { items } = await store.listWorkspaceRecords({ limit: 100000 });
    return items.map(recordToInfo).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
  }
  return loadRegistry().workspaces.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
}

export async function listWorkspacesPaginated(options: {
  search?: string;
  limit?: number;
  offset?: number;
  userId?: string;
}): Promise<PaginatedResult<WorkspaceInfo>> {
  const store = getGlobalStore();
  if (store) {
    const result = await store.listWorkspaceRecords({
      search: options.search,
      limit: options.limit ?? 20,
      offset: options.offset ?? 0,
      userId: options.userId,
    });
    return { items: result.items.map(recordToInfo), total: result.total };
  }
  // Fallback for single-user mode
  let workspaces = loadRegistry().workspaces.slice();
  workspaces.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  if (options.search) {
    const q = options.search.toLowerCase();
    workspaces = workspaces.filter(
      (w) => w.displayName.toLowerCase().includes(q) || w.workspaceId.toLowerCase().includes(q),
    );
  }
  const total = workspaces.length;
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 20;
  return { items: workspaces.slice(offset, offset + limit), total };
}

export async function updateWorkspace(
  workspaceId: string,
  updates: Partial<Pick<WorkspaceInfo, "displayName" | "metadata">>
): Promise<WorkspaceInfo | null> {
  const store = getGlobalStore();
  if (store) {
    const r = await store.updateWorkspaceRecord(workspaceId, {
      displayName: updates.displayName,
      metadata: updates.metadata !== undefined ? updates.metadata ?? null : undefined,
    });
    return r ? recordToInfo(r) : null;
  }
  // Fallback JSON
  const { writeFileSync: ws, openSync, closeSync, constants, unlinkSync } = await import("fs");
  const registry = loadRegistry();
  const info = registry.workspaces.find((w) => w.workspaceId === workspaceId);
  if (!info) return null;
  if (updates.displayName !== undefined) {
    const validatedName = validateDisplayName(updates.displayName);
    info.displayName = validatedName || info.workspaceId.slice(0, 8);
  }
  if (updates.metadata !== undefined) info.metadata = updates.metadata;
  info.updatedAt = new Date().toISOString();
  const configPath = getWorkspacesJsonPath();
  const content = JSON.stringify(registry, null, 2);
  const tmpPath = join(getPiWebHome(), `workspaces-${randomUUID()}.tmp`);
  const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o644);
  try { ws(fd, content, "utf-8"); } finally { closeSync(fd); }
  try { renameSync(tmpPath, configPath); } catch { try { unlinkSync(tmpPath); } catch { /* ignore */ } }
  return info;
}

export async function deleteWorkspace(workspaceId: string): Promise<boolean> {
  const store = getGlobalStore();
  if (store) {
    const ok = await store.deleteWorkspaceRecord(workspaceId);
    if (!ok) return false;
  } else {
    const { writeFileSync: ws, openSync, closeSync, constants, unlinkSync, rmSync } = await import("fs");
    const registry = loadRegistry();
    const idx = registry.workspaces.findIndex((w) => w.workspaceId === workspaceId);
    if (idx === -1) return false;
    registry.workspaces.splice(idx, 1);
    const configPath = getWorkspacesJsonPath();
    const content = JSON.stringify(registry, null, 2);
    const tmpPath = join(getPiWebHome(), `workspaces-${randomUUID()}.tmp`);
    const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o644);
    try { ws(fd, content, "utf-8"); } finally { closeSync(fd); }
    try { renameSync(tmpPath, configPath); } catch { try { unlinkSync(tmpPath); } catch { /* ignore */ } }
  }

  const workspacePath = getWorkspacePath(workspaceId);
  if (existsSync(workspacePath)) {
    const { rmSync } = await import("fs");
    rmSync(workspacePath, { recursive: true, force: true });
  }
  return true;
}

// ---------------------------------------------------------------------------
// Path resolution (unchanged logic)
// ---------------------------------------------------------------------------

export function resolveWorkspaceCwd(workspaceId: string): string | null {
  return getWorkspacePath(workspaceId);
}

export function resolveWorkspacePath(workspaceId: string, relativePath: string): { absolute: string } | null {
  const workspacePath = resolveWorkspaceCwd(workspaceId);
  if (!workspacePath) return null;
  if (relativePath.includes("\0")) return null;
  const absolute = resolve(workspacePath, relativePath);
  try {
    const realAbsolute = realpathSync(absolute);
    const realWorkspace = realpathSync(workspacePath);
    if (realAbsolute !== realWorkspace && !realAbsolute.startsWith(realWorkspace + sep)) {
      return null;
    }
    return { absolute: realAbsolute };
  } catch {
    const parts = absolute.split(sep);
    for (let i = parts.length; i >= 1; i--) {
      const candidate = parts.slice(0, i).join(sep) || "/";
      try {
        const realAncestor = realpathSync(candidate);
        const realWorkspace = realpathSync(workspacePath);
        if (realAncestor === realWorkspace || realAncestor.startsWith(realWorkspace + sep)) {
          const suffix = parts.slice(i);
          const fullPath = suffix.length > 0 ? join(realAncestor, ...suffix) : realAncestor;
          if (fullPath === realWorkspace || fullPath.startsWith(realWorkspace + sep)) {
            return { absolute: fullPath };
          }
        }
        return null;
      } catch {
        continue;
      }
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// JSON → SQLite one-time migration
// ---------------------------------------------------------------------------

export async function migrateJsonToSqlite(): Promise<void> {
  const store = getGlobalStore();
  if (!store) return; // single-user mode, no SQLite

  const jsonPath = getWorkspacesJsonPath();
  if (!existsSync(jsonPath)) return;

  const registry = loadRegistry();
  if (registry.workspaces.length === 0) return;

  // Import workspace records into SQLite workspaces table
  const count = await store.workspaceRecordCount();
  if (count === 0) {
    await store.importWorkspaceRecords(registry.workspaces);
    console.log(`[Migration] Imported ${registry.workspaces.length} workspace(s) from workspaces.json into SQLite.`);
  }

  // Assign all workspaces to admin user (handles both fresh import and existing data)
  const username = process.env.ADMIN_USERNAME;
  if (username) {
    const admin = await store.getUserByUsername(username);
    if (admin) {
      for (const ws of registry.workspaces) {
        await store.addWorkspaceToUser(admin.id, ws.workspaceId);
      }
      console.log(`[Migration] Associated ${registry.workspaces.length} workspace(s) with admin user.`);
    }
  }

  // Rename the old file if we imported records
  if (count === 0) {
    const migratedPath = jsonPath + ".migrated";
    try {
      renameSync(jsonPath, migratedPath);
      console.log(`[Migration] Renamed workspaces.json → workspaces.json.migrated`);
    } catch {
      // Non-critical
    }
  }
}
