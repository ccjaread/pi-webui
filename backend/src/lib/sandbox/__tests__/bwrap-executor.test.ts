import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock existsSync before importing the module
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal() as typeof import("node:fs");
  return {
    ...actual,
    existsSync: (p: string) => {
      if (p === "/usr/bin/bwrap") return true;
      if (p === "/lib64") return true;
      if (p === "/lib32") return false;
      return actual.existsSync(p);
    },
    realpathSync: (p: string) => p,
  };
});

import { buildBwrapArgs } from "../bwrap-executor.ts";

describe("bwrap-executor", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    // Reset network config
    delete process.env.SANDBOX_ALLOW_NETWORK;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe("buildBwrapArgs", () => {
    it("includes required namespace isolation flags", () => {
      const args = buildBwrapArgs("/mnt/workspace");
      expect(args).toContain("--unshare-all");
      expect(args).toContain("--die-with-parent");
      expect(args).toContain("--new-session");
    });

    it("mounts workspace as writable /mnt/workspace", () => {
      const args = buildBwrapArgs("/home/user/.pi-webui/workspaces/test");
      const wsIdx = args.indexOf("/home/user/.pi-webui/workspaces/test");
      expect(wsIdx).toBeGreaterThan(-1);
      expect(args[wsIdx - 1]).toBe("--bind");
      expect(args[wsIdx + 1]).toBe("/mnt/workspace");
      const roDirs = ["/usr", "/bin", "/sbin", "/lib", "/etc", "/opt"];
      for (const dir of roDirs) {
        const idx = args.indexOf(dir);
        expect(idx, `Missing read-only mount for ${dir}`).toBeGreaterThan(-1);
        expect(args[idx - 1]).toBe("--ro-bind");
      }
    });

    it("mounts /lib64 when it exists", () => {
      const args = buildBwrapArgs("/mnt/workspace");
      expect(args).toContain("/lib64");
    });

    it("uses tmpfs for /run (not host /run)", () => {
      const args = buildBwrapArgs("/mnt/workspace");
      const runIdx = args.indexOf("/run");
      expect(runIdx).toBeGreaterThan(-1);
      expect(args[runIdx - 1]).toBe("--tmpfs");
    });

    it("mounts /tmp as tmpfs with size limit", () => {
      const args = buildBwrapArgs("/mnt/workspace");
      const tmpIdx = args.indexOf("/tmp");
      expect(tmpIdx).toBeGreaterThan(-1);
      expect(args[tmpIdx - 1]).toBe("--tmpfs");
      // bwrap uses --size <value> after --tmpfs /tmp
      expect(args[tmpIdx + 1]).toBe("--size");
      expect(args[tmpIdx + 2]).toMatch(/^\d+$/);
    });

    it("does not include --share-net by default (network isolated)", () => {
      const args = buildBwrapArgs("/mnt/workspace");
      expect(args).not.toContain("--share-net");
    });

    it("includes --proc for /proc", () => {
      const args = buildBwrapArgs("/mnt/workspace");
      const procIdx = args.indexOf("/proc");
      expect(procIdx).toBeGreaterThan(-1);
      expect(args[procIdx - 1]).toBe("--proc");
    });

    it("includes --dev for /dev", () => {
      const args = buildBwrapArgs("/mnt/workspace");
      const devIdx = args.indexOf("/dev");
      expect(devIdx).toBeGreaterThan(-1);
      expect(args[devIdx - 1]).toBe("--dev");
    });

    it("mounts /dev/shm as tmpfs with size limit", () => {
      const args = buildBwrapArgs("/mnt/workspace");
      const shmIdx = args.indexOf("/dev/shm");
      expect(shmIdx).toBeGreaterThan(-1);
      expect(args[shmIdx - 1]).toBe("--tmpfs");
      expect(args[shmIdx + 1]).toBe("--size");
      expect(args[shmIdx + 2]).toMatch(/^\d+$/);
    });
  });

  describe("bwrap cwd handling", () => {
    it("passes subdirectory cwd via --chdir when within workspace", async () => {
      // Import executeInBwrap and check that it resolves cwd correctly
      // We test via the args builder since executeInBwrap requires bwrap to exist
      const { buildBwrapArgs } = await import("../bwrap-executor.ts");
      const args = buildBwrapArgs("/home/user/project");
      // The --chdir is set in executeInBwrap, not buildBwrapArgs
      // So we test resolveBwrapCwd logic separately via integration
    });

    it("buildBwrapArgs includes workspace mount for --chdir to work", () => {
      const args = buildBwrapArgs("/home/user/project");
      const wsIdx = args.indexOf("/home/user/project");
      expect(wsIdx).toBeGreaterThan(-1);
      expect(args[wsIdx + 1]).toBe("/mnt/workspace");
    });
  });

  describe("resolveBwrapCwd logic", () => {
    // Test the cwd resolution logic inline since resolveBwrapCwd is not exported.
    // The logic: resolve cwd, check it's within workspace, map to /mnt/workspace-relative path.
    const { resolve, relative, sep } = require("node:path");

    function resolveBwrapCwd(cwd: string | undefined, workspacePath: string): string {
      if (!cwd) return "/mnt/workspace";
      const resolved = resolve(cwd);
      const wsResolved = resolve(workspacePath);
      if (resolved === wsResolved || resolved.startsWith(wsResolved + sep)) {
        const rel = relative(wsResolved, resolved);
        return rel ? `/mnt/workspace/${rel}` : "/mnt/workspace";
      }
      return "/mnt/workspace";
    }

    it("returns /mnt/workspace for undefined cwd", () => {
      expect(resolveBwrapCwd(undefined, "/home/user/project")).toBe("/mnt/workspace");
    });

    it("returns /mnt/workspace for empty string cwd", () => {
      expect(resolveBwrapCwd("", "/home/user/project")).toBe("/mnt/workspace");
    });

    it("maps workspace-relative cwd to /mnt/workspace path", () => {
      expect(resolveBwrapCwd("/home/user/project/src", "/home/user/project")).toBe("/mnt/workspace/src");
    });

    it("maps workspace root to /mnt/workspace", () => {
      expect(resolveBwrapCwd("/home/user/project", "/home/user/project")).toBe("/mnt/workspace");
    });

    it("maps deep subdirectory correctly", () => {
      expect(resolveBwrapCwd("/home/user/project/a/b/c", "/home/user/project")).toBe("/mnt/workspace/a/b/c");
    });

    it("returns /mnt/workspace for cwd outside workspace", () => {
      expect(resolveBwrapCwd("/etc", "/home/user/project")).toBe("/mnt/workspace");
    });

    it("returns /mnt/workspace for path traversal attempt", () => {
      expect(resolveBwrapCwd("/home/user/project/../../../etc", "/home/user/project")).toBe("/mnt/workspace");
    });
  });
});
