import { readFile, unlink, mkdir, readdir } from "node:fs/promises";
import { existsSync, realpathSync, lstatSync, closeSync, constants, openSync, writeFileSync } from "node:fs";
import { join, basename, resolve, sep } from "node:path";
import { checkPollutionKeys } from "./input-validation.js";

export interface ManifestEntry {
  fileName: string;
  mdPath: string;
  status: "processing" | "completed" | "failed";
  error?: string;
  uploadedAt: string;
  fileHash?: string;
}

function manifestPath(workspace: string): string {
  return join(workspace, ".assets", "manifest.json");
}

export async function readManifest(workspace: string): Promise<ManifestEntry[]> {
  const p = manifestPath(workspace);
  if (!existsSync(p)) return [];
  try {
    const raw = await readFile(p, "utf-8");
    const parsed = JSON.parse(raw) as ManifestEntry[];
    if (checkPollutionKeys(parsed, "")) return [];
    return parsed;
  } catch {
    return [];
  }
}

async function writeManifest(workspace: string, entries: ManifestEntry[]): Promise<void> {
  const dir = join(workspace, ".assets");
  await mkdir(dir, { recursive: true });
  const realPath = manifestPath(workspace);
  const content = JSON.stringify(entries, null, 2);
  // Use O_NOFOLLOW to prevent writing through a symlink
  const fd = openSync(realPath, constants.O_WRONLY | constants.O_TRUNC | constants.O_CREAT | constants.O_NOFOLLOW, 0o644);
  try {
    writeFileSync(fd, content, "utf-8");
  } finally {
    closeSync(fd);
  }
}

// ---------------------------------------------------------------------------
// Per-workspace mutex: serializes all manifest read-modify-write operations
// so concurrent uploads cannot clobber each other.
// ---------------------------------------------------------------------------

const manifestLocks = new Map<string, Promise<void>>();

async function withManifestLock<T>(workspace: string, fn: () => Promise<T>): Promise<T> {
  const prev = manifestLocks.get(workspace) ?? Promise.resolve();
  let resolve!: () => void;
  const next = new Promise<void>((r) => { resolve = r; });
  manifestLocks.set(workspace, next);
  await prev;
  try {
    return await fn();
  } finally {
    resolve();
    if (manifestLocks.get(workspace) === next) manifestLocks.delete(workspace);
  }
}

// ---------------------------------------------------------------------------
// Manifest mutations (all guarded by the per-workspace lock)
// ---------------------------------------------------------------------------

export async function addManifestEntry(workspace: string, entry: ManifestEntry): Promise<void> {
  return withManifestLock(workspace, async () => {
    const entries = await readManifest(workspace);
    const idx = entries.findIndex((e) => e.fileName === entry.fileName);
    if (idx >= 0) {
      entries[idx] = entry;
    } else {
      entries.push(entry);
    }
    await writeManifest(workspace, entries);
  });
}

export async function getCompletedUploads(workspace: string): Promise<ManifestEntry[]> {
  const entries = await readManifest(workspace);
  return entries.filter((e) => e.status === "completed");
}

export async function findByHash(workspace: string, hash: string): Promise<ManifestEntry | undefined> {
  const entries = await readManifest(workspace);
  return entries.find((e) => e.fileHash === hash && e.status === "completed");
}

export async function findByName(workspace: string, fileName: string): Promise<ManifestEntry | undefined> {
  const entries = await readManifest(workspace);
  return entries.find((e) => e.fileName === fileName);
}

export async function updateEntryStatus(
  workspace: string,
  fileName: string,
  status: "completed" | "failed",
  error?: string,
): Promise<void> {
  return withManifestLock(workspace, async () => {
    const entries = await readManifest(workspace);
    const entry = entries.find((e) => e.fileName === fileName);
    if (entry) {
      entry.status = status;
      if (error) entry.error = error;
      await writeManifest(workspace, entries);
    }
  });
}

export async function removeManifestEntry(
  workspace: string,
  fileName: string,
): Promise<ManifestEntry[]> {
  return withManifestLock(workspace, async () => {
    const entries = await readManifest(workspace);
    const idx = entries.findIndex((e) => e.fileName === fileName);
    if (idx >= 0) {
      const removed = entries[idx];
      entries.splice(idx, 1);
      await writeManifest(workspace, entries);
      if (removed.mdPath) {
        const mdAbsPath = join(workspace, removed.mdPath);
        if (isSafeWorkspacePath(mdAbsPath, workspace) && existsSync(mdAbsPath)) {
          if (!isSymlink(mdAbsPath)) {
            await unlink(mdAbsPath).catch(() => {});
          }
        }
      }
    }
    return entries;
  });
}

// ---------------------------------------------------------------------------
// Path safety: mdPath comes from the manifest (stored in the workspace),
// which the agent can modify. Prevent path traversal by verifying the
// resolved path stays within the workspace before any deletion.
// ---------------------------------------------------------------------------

function isSafeWorkspacePath(absPath: string, workspace: string): boolean {
  try {
    const realPath = realpathSync(absPath);
    const realWorkspace = realpathSync(workspace);
    return realPath === realWorkspace || realPath.startsWith(realWorkspace + sep);
  } catch {
    return false;
  }
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Self-healing: scan .assets/ for .md files missing from manifest
// ---------------------------------------------------------------------------

export async function reconcileManifest(workspace: string): Promise<void> {
  return withManifestLock(workspace, async () => {
    const assetsDir = join(workspace, ".assets");
    if (!existsSync(assetsDir)) return;

    const files = await readdir(assetsDir);
    const mdFiles = files.filter((f) => f.endsWith(".md") && f !== "manifest.json");

    if (mdFiles.length === 0) return;

    const entries = await readManifest(workspace);
    const knownMdPaths = new Set(entries.map((e) => e.mdPath));

    let changed = false;
    for (const mdFile of mdFiles) {
      const mdPath = `.assets/${mdFile}`;
      if (knownMdPaths.has(mdPath)) continue;

      // Derive original fileName from .md filename: "photo.png.md" → "photo.png"
      const fileName = basename(mdFile, ".md");
      entries.push({
        fileName,
        mdPath,
        status: "completed",
        uploadedAt: new Date().toISOString(),
      });
      changed = true;
    }

    if (changed) {
      await writeManifest(workspace, entries);
    }
  });
}
