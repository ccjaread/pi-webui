import { randomUUID } from "node:crypto";

interface FileRef {
  workspaceId: string;
  relativePath: string;
  createdAt: number;
}

const TTL_MS = 10 * 60 * 1000;

const globalKey = "__piWebuiFileRefs";

function getStore(): Map<string, FileRef> {
  if (!(globalThis as Record<string, unknown>)[globalKey]) {
    (globalThis as Record<string, unknown>)[globalKey] = new Map<string, FileRef>();
  }
  return (globalThis as Record<string, unknown>)[globalKey] as Map<string, FileRef>;
}

function prune(): void {
  const store = getStore();
  const now = Date.now();
  for (const [token, ref] of store) {
    if (now - ref.createdAt > TTL_MS) {
      store.delete(token);
    }
  }
}

export function createRef(workspaceId: string, relativePath: string): string {
  prune();
  const token = randomUUID();
  getStore().set(token, { workspaceId, relativePath, createdAt: Date.now() });
  return token;
}

export function resolveRef(token: string): { workspaceId: string; relativePath: string } | null {
  const ref = getStore().get(token);
  if (!ref) return null;
  if (Date.now() - ref.createdAt > TTL_MS) {
    getStore().delete(token);
    return null;
  }
  return { workspaceId: ref.workspaceId, relativePath: ref.relativePath };
}
