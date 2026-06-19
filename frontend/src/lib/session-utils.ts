import type { SessionInfo } from "./types";

/**
 * Compute a hierarchical fork path for a session, e.g. "f1", "f1.2", "f2.1.3".
 * Returns "" for root sessions (no parent).
 *
 * Builds a tree from the flat session list, sorts children by modified date
 * (newest first, matching sidebar order), then walks from root to the target
 * session collecting 1-based child indices at each level.
 */
export function computeForkPath(
  sessionId: string,
  sessions: SessionInfo[]
): string {
  const byId = new Map<string, SessionInfo>();
  for (const s of sessions) byId.set(s.id, s);

  // Walk up to build ancestor chain (root first)
  const ancestors: string[] = [];
  let curId: string | undefined = sessionId;
  while (curId) {
    ancestors.unshift(curId);
    const session = byId.get(curId);
    curId = session?.parentSessionId;
  }

  // No parent means root session — no prefix
  if (ancestors.length <= 1) return "";

  // Build sorted children map (same order as sidebar tree)
  const childrenMap = new Map<string, SessionInfo[]>();
  for (const s of sessions) {
    if (s.parentSessionId) {
      const children = childrenMap.get(s.parentSessionId) ?? [];
      children.push(s);
      childrenMap.set(s.parentSessionId, children);
    }
  }
  for (const children of childrenMap.values()) {
    children.sort((a, b) => b.modified.localeCompare(a.modified));
  }

  // Collect 1-based child index at each level
  const segments: number[] = [];
  for (let i = 1; i < ancestors.length; i++) {
    const parentId = ancestors[i - 1];
    const childId = ancestors[i];
    const siblings = childrenMap.get(parentId) ?? [];
    const idx = siblings.findIndex((s) => s.id === childId);
    segments.push(idx >= 0 ? idx + 1 : 1);
  }

  return "f" + segments.join(".");
}
