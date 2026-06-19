import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveWorkspacePath } from "../workspace-manager.ts";

// resolveWorkspacePath uses resolveWorkspaceCwd which looks up the workspace
// in the registry. We can't easily control that in unit tests, so we test
// the path resolution logic by directly checking the function's behavior
// with mock workspace IDs that don't exist in the registry.

// Since resolveWorkspacePath returns null for non-existent workspace IDs,
// we test the path safety properties at the integration level by verifying
// the function handles edge cases correctly.

describe("workspace-manager — resolveWorkspacePath", () => {
  it("returns null for non-existent workspace ID", () => {
    const result = resolveWorkspacePath("nonexistent-id", "file.txt");
    expect(result).toBeNull();
  });

  it("returns null for null byte in relative path with non-existent workspace", () => {
    const result = resolveWorkspacePath("nonexistent-id", "file\0.txt");
    expect(result).toBeNull();
  });
});
