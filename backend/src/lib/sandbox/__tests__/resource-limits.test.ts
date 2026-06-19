import { describe, it, expect } from "vitest";
import { isCgroupAvailable, createSandboxCgroup } from "../resource-limits.ts";

describe("resource-limits", () => {
  describe("isCgroupAvailable", () => {
    it("returns a boolean", () => {
      const result = isCgroupAvailable();
      expect(typeof result).toBe("boolean");
    });

    it("caches the result (returns same value on second call)", () => {
      const a = isCgroupAvailable();
      const b = isCgroupAvailable();
      expect(a).toBe(b);
    });
  });

  describe("createSandboxCgroup", () => {
    it("returns null when cgroup is not available", () => {
      if (!isCgroupAvailable()) {
        const result = createSandboxCgroup();
        expect(result).toBeNull();
      }
      // If cgroup IS available, this test is a no-op (covered below)
    });

    it("creates a valid cgroup handle when available", () => {
      if (!isCgroupAvailable()) return;

      const handle = createSandboxCgroup();
      expect(handle).not.toBeNull();
      expect(handle!.cgroupPath).toContain("pi-webui-sandbox");

      // Clean up immediately
      handle!.destroy();
    });

    it("handle has addProcess method", () => {
      if (!isCgroupAvailable()) return;

      const handle = createSandboxCgroup();
      expect(handle).not.toBeNull();
      expect(typeof handle!.addProcess).toBe("function");

      // Adding a non-existent PID should not throw
      expect(() => handle!.addProcess(999999999)).not.toThrow();

      handle!.destroy();
    });

    it("handle has thaw method", () => {
      if (!isCgroupAvailable()) return;

      const handle = createSandboxCgroup();
      expect(handle).not.toBeNull();
      expect(typeof handle!.thaw).toBe("function");

      // Thaw should not throw even when no process is in the cgroup
      expect(() => handle!.thaw()).not.toThrow();

      handle!.destroy();
    });

    it("handle has destroy method that cleans up", () => {
      if (!isCgroupAvailable()) return;

      const handle = createSandboxCgroup();
      expect(handle).not.toBeNull();

      // Destroy should not throw
      expect(() => handle!.destroy()).not.toThrow();

      // Second destroy should also not throw (idempotent)
      expect(() => handle!.destroy()).not.toThrow();
    });

    it("full lifecycle: create → addProcess → thaw → destroy", () => {
      if (!isCgroupAvailable()) return;

      const handle = createSandboxCgroup();
      expect(handle).not.toBeNull();

      // Add current process PID (it will be moved back on destroy)
      handle!.addProcess(process.pid);
      handle!.thaw();

      // Destroy should clean up and move process back to root cgroup
      handle!.destroy();
    });
  });
});
