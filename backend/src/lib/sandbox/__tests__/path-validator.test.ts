import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { join, sep } from "node:path";
import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { validateWorkspacePath, isPathWithinWorkspace } from "../path-validator.ts";

describe("path-validator", () => {
  let workspace: string;
  let realWorkspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), "sandbox-test-"));
    realWorkspace = realpathSync(workspace);
    // Create some test files
    writeFileSync(join(workspace, "file.txt"), "hello");
    mkdirSync(join(workspace, "subdir"), { recursive: true });
    writeFileSync(join(workspace, "subdir", "nested.txt"), "nested");
  });

  afterEach(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  describe("validateWorkspacePath", () => {
    it("allows reading files within workspace", () => {
      const result = validateWorkspacePath(join(workspace, "file.txt"), workspace, "read");
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.realPath).toBe(join(realWorkspace, "file.txt"));
      }
    });

    it("allows writing files within workspace", () => {
      const result = validateWorkspacePath(join(workspace, "new.txt"), workspace, "write");
      expect(result.ok).toBe(true);
    });

    it("allows reading workspace root itself", () => {
      const result = validateWorkspacePath(workspace, workspace, "read");
      expect(result.ok).toBe(true);
    });

    it("rejects reading files outside workspace", () => {
      const result = validateWorkspacePath("/etc/passwd", workspace, "read");
      // Note: /etc is in SANDBOX_ALLOWED_EXTERNAL_PATHS by default, so this may pass
      // Use a path that's definitely not in allowed paths
      const outsideResult = validateWorkspacePath("/root/.ssh/id_rsa", workspace, "read");
      expect(outsideResult.ok).toBe(false);
    });

    it("rejects writing files outside workspace", () => {
      const result = validateWorkspacePath("/tmp/outside.txt", workspace, "write");
      expect(result.ok).toBe(false);
    });

    it("rejects path traversal with ..", () => {
      const result = validateWorkspacePath(join(workspace, "..", "..", "etc", "passwd"), workspace, "write");
      expect(result.ok).toBe(false);
    });

    it("rejects empty path", () => {
      const result = validateWorkspacePath("", workspace, "read");
      expect(result.ok).toBe(false);
    });

    it("rejects empty workspace", () => {
      const result = validateWorkspacePath("/some/path", "", "read");
      expect(result.ok).toBe(false);
    });

    it("handles nested directories", () => {
      const result = validateWorkspacePath(join(workspace, "subdir", "nested.txt"), workspace, "read");
      expect(result.ok).toBe(true);
    });

    it("handles new file in existing directory", () => {
      const result = validateWorkspacePath(join(workspace, "subdir", "new-file.txt"), workspace, "write");
      expect(result.ok).toBe(true);
    });

    it("handles new file in new nested directory", () => {
      const result = validateWorkspacePath(join(workspace, "new-dir", "new-file.txt"), workspace, "write");
      expect(result.ok).toBe(true);
    });

    it("rejects symlink pointing outside workspace", () => {
      const linkPath = join(workspace, "evil-link");
      try {
        symlinkSync("/etc/passwd", linkPath);
      } catch {
        // Skip test if symlink creation fails (e.g., permissions)
        return;
      }
      const result = validateWorkspacePath(linkPath, workspace, "read");
      expect(result.ok).toBe(false);
    });

    it("allows symlink pointing within workspace", () => {
      const linkPath = join(workspace, "good-link");
      const targetPath = join(workspace, "file.txt");
      try {
        symlinkSync(targetPath, linkPath);
      } catch {
        return;
      }
      const result = validateWorkspacePath(linkPath, workspace, "read");
      expect(result.ok).toBe(true);
    });

    it("rejects null bytes in path", () => {
      const result = validateWorkspacePath(join(workspace, "file\0.txt"), workspace, "read");
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toContain("null");
      }
    });

    it("rejects null bytes in workspace", () => {
      const result = validateWorkspacePath("/some/path", "/bad\0dir", "read");
      expect(result.ok).toBe(false);
    });

    it("rejects path traversal via .. in non-existent path", () => {
      // /tmp/ws/newdir/../../etc/passwd → resolve → /tmp/etc/passwd (outside workspace)
      const result = validateWorkspacePath(
        join(workspace, "newdir", "..", "..", "etc", "passwd"),
        workspace,
        "read",
      );
      expect(result.ok).toBe(false);
    });

    it("returns realPath for non-existent file in existing dir", () => {
      const result = validateWorkspacePath(join(workspace, "new-file.txt"), workspace, "write");
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.realPath).toBe(join(realWorkspace, "new-file.txt"));
      }
    });

    it("rejects deeply nested non-existent path escaping workspace", () => {
      const result = validateWorkspacePath(
        join(workspace, "a", "b", "c", "..", "..", "..", "..", "etc", "passwd"),
        workspace,
        "write",
      );
      expect(result.ok).toBe(false);
    });
  });

  describe("isPathWithinWorkspace", () => {
    it("returns true for paths within workspace", () => {
      expect(isPathWithinWorkspace(join(workspace, "file.txt"), workspace)).toBe(true);
    });

    it("returns true for workspace root itself", () => {
      expect(isPathWithinWorkspace(workspace, workspace)).toBe(true);
    });

    it("returns false for paths outside workspace", () => {
      expect(isPathWithinWorkspace("/etc/passwd", workspace)).toBe(false);
    });

    it("returns false for sibling directories", () => {
      // e.g., /tmp/sandbox-test-xxx-sibling should not match /tmp/sandbox-test-xxx
      const sibling = workspace + "-sibling";
      expect(isPathWithinWorkspace(sibling, workspace)).toBe(false);
    });

    it("returns false for prefix match without separator", () => {
      // Workspace /tmp/ws should not match /tmp/ws-backup
      const wsBackup = workspace + "-backup";
      expect(isPathWithinWorkspace(wsBackup, workspace)).toBe(false);
    });
  });
});
