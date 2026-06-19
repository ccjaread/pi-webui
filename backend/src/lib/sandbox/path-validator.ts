import { realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { SANDBOX_ALLOWED_EXTERNAL_PATHS } from "./config.js";

export type PathValidationMode = "read" | "write";

export interface PathValidationOK {
  ok: true;
  realPath: string;
}

export interface PathValidationFail {
  ok: false;
  reason: string;
}

export type PathValidationResult = PathValidationOK | PathValidationFail;

/**
 * Validate that an absolute path is within the workspace boundary.
 * Uses realpathSync to resolve symlinks before checking.
 *
 * - write mode: strictly within workspace
 * - read mode:  workspace + SANDBOX_ALLOWED_EXTERNAL_PATHS
 */
export function validateWorkspacePath(
  absPath: string,
  workspace: string,
  mode: PathValidationMode,
): PathValidationResult {
  if (!absPath || !workspace) {
    return { ok: false, reason: "Path or workspace is empty" };
  }

  // Reject null bytes — realpathSync would throw EINVAL but explicit is clearer
  if (absPath.includes("\0") || workspace.includes("\0")) {
    return { ok: false, reason: "Path contains null bytes" };
  }

  let realAbs: string;
  let realWorkspace: string;
  try {
    realAbs = realpathSync(absPath);
    realWorkspace = realpathSync(workspace);
  } catch {
    // Path doesn't exist yet (e.g. write to new file)
    return validateNonExistentPath(absPath, workspace, mode);
  }

  // Check if within workspace
  if (
    realAbs === realWorkspace ||
    realAbs.startsWith(realWorkspace + sep)
  ) {
    return { ok: true, realPath: realAbs };
  }

  // For read mode, check allowed external paths
  if (mode === "read") {
    for (const allowed of SANDBOX_ALLOWED_EXTERNAL_PATHS) {
      if (realAbs === allowed || realAbs.startsWith(allowed + sep)) {
        return { ok: true, realPath: realAbs };
      }
    }
  }

  return {
    ok: false,
    reason: buildDenialMessage(absPath, workspace, mode),
  };
}

/**
 * Validate a path that doesn't exist yet (e.g. writing a new file).
 *
 * Walks up the path to find the nearest existing ancestor, resolves it
 * via realpathSync to foil symlink tricks, then reconstructs the full path
 * and verifies it stays within the workspace.
 */
function validateNonExistentPath(
  absPath: string,
  workspace: string,
  mode: PathValidationMode,
): PathValidationResult {
  const resolved = resolve(absPath);
  const parts = resolved.split(sep);

  // Prevent excessive realpathSync calls on deeply nested non-existent paths
  if (parts.length > 64) {
    return { ok: false, reason: "Path too deeply nested (max 64 components)" };
  }

  // Walk up to find the nearest existing ancestor
  let realAncestor = "";
  let suffixParts: string[] = [];
  for (let i = parts.length; i >= 1; i--) {
    const candidate = parts.slice(0, i).join(sep) || "/";
    try {
      realAncestor = realpathSync(candidate);
      suffixParts = parts.slice(i);
      break;
    } catch {
      continue;
    }
  }

  if (!realAncestor) {
    return { ok: false, reason: "Cannot validate path: no existing ancestor found" };
  }

  // Validate ancestor is within workspace (or allowed external paths)
  let realWorkspace: string;
  try {
    realWorkspace = realpathSync(workspace);
  } catch {
    return { ok: false, reason: "Workspace directory does not exist" };
  }
  const inWorkspace =
    realAncestor === realWorkspace ||
    realAncestor.startsWith(realWorkspace + sep);

  let inAllowed = false;
  if (!inWorkspace && mode === "read") {
    for (const allowed of SANDBOX_ALLOWED_EXTERNAL_PATHS) {
      if (realAncestor === allowed || realAncestor.startsWith(allowed + sep)) {
        inAllowed = true;
        break;
      }
    }
  }

  if (!inWorkspace && !inAllowed) {
    return { ok: false, reason: buildDenialMessage(absPath, workspace, mode) };
  }

  // Reconstruct the full real path and verify it stays within boundaries
  const realPath = suffixParts.length > 0
    ? join(realAncestor, ...suffixParts)
    : realAncestor;

  // Final boundary check on the reconstructed path
  const finalInWorkspace =
    realPath === realWorkspace ||
    realPath.startsWith(realWorkspace + sep);

  let finalInAllowed = false;
  if (!finalInWorkspace && mode === "read") {
    for (const allowed of SANDBOX_ALLOWED_EXTERNAL_PATHS) {
      if (realPath === allowed || realPath.startsWith(allowed + sep)) {
        finalInAllowed = true;
        break;
      }
    }
  }

  if (!finalInWorkspace && !finalInAllowed) {
    return { ok: false, reason: buildDenialMessage(absPath, workspace, mode) };
  }

  // For write mode, strictly workspace only
  if (mode === "write" && !finalInWorkspace) {
    return { ok: false, reason: buildDenialMessage(absPath, workspace, mode) };
  }

  return { ok: true, realPath };
}

/**
 * Quick check if a path is within the workspace (no symlink resolution).
 */
export function isPathWithinWorkspace(
  path: string,
  workspace: string,
): boolean {
  const resolved = resolve(path);
  return resolved === workspace || resolved.startsWith(workspace + sep);
}

function buildDenialMessage(
  _path: string,
  _workspace: string,
  mode: PathValidationMode,
): string {
  const action = mode === "write" ? "write to" : "read from";
  return (
    `Access denied: cannot ${action} the specified path. ` +
    `Only files within the current workspace are accessible. ` +
    `Use a relative path or a path under the workspace directory.`
  );
}
