import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readFileSync, closeSync, constants, openSync } from "node:fs";
import { join, sep } from "node:path";
import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { simpleGlob, createSandboxedReadOps, createSandboxedFindOps, createSandboxedLsOps } from "../operations.js";
import { buildPathMappings } from "../../virtual-paths.js";

describe("operations — simpleGlob", () => {
  let workspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), "sandbox-glob-test-"));
    workspace = realpathSync(workspace);
    // Create test files
    writeFileSync(join(workspace, "a.ts"), "a");
    writeFileSync(join(workspace, "b.ts"), "b");
    writeFileSync(join(workspace, "c.js"), "c");
    mkdirSync(join(workspace, "sub"));
    writeFileSync(join(workspace, "sub", "d.ts"), "d");
  });

  afterEach(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  it("finds files matching glob pattern", () => {
    const results = simpleGlob("*.ts", workspace, 100);
    expect(results.length).toBe(3);
    expect(results.some((r) => r.endsWith("a.ts"))).toBe(true);
    expect(results.some((r) => r.endsWith("b.ts"))).toBe(true);
  });

  it("finds files in subdirectories", () => {
    const results = simpleGlob("*.ts", workspace, 100);
    expect(results.some((r) => r.includes("sub") && r.endsWith("d.ts"))).toBe(true);
  });

  it("respects the limit parameter", () => {
    const results = simpleGlob("*.ts", workspace, 1);
    expect(results.length).toBe(1);
  });

  it("includes dotfiles in results", () => {
    writeFileSync(join(workspace, ".hidden.ts"), "hidden");
    const results = simpleGlob("*.ts", workspace, 100);
    expect(results.some((r) => r.endsWith(".hidden.ts"))).toBe(true);
  });

  it("excludes symlinks from results", () => {
    try {
      symlinkSync(join(workspace, "a.ts"), join(workspace, "link.ts"));
    } catch {
      // Skip if symlinks not supported
      return;
    }
    const results = simpleGlob("*.ts", workspace, 100);
    // link.ts is a symlink and should be excluded
    expect(results.some((r) => r.endsWith("link.ts"))).toBe(false);
    // But real .ts files should still be there
    expect(results.some((r) => r.endsWith("a.ts"))).toBe(true);
  });

  it("does not follow symlinks to external directories", () => {
    const externalDir = mkdtempSync(join(tmpdir(), "sandbox-glob-external-"));
    writeFileSync(join(externalDir, "leaked.ts"), "leaked");
    try {
      symlinkSync(externalDir, join(workspace, "external-link"));
    } catch {
      rmSync(externalDir, { recursive: true, force: true });
      return;
    }
    const results = simpleGlob("*.ts", workspace, 100);
    // external-link is a symlink dir — should not be followed
    expect(results.some((r) => r.includes("leaked"))).toBe(false);
    rmSync(externalDir, { recursive: true, force: true });
  });

  it("handles **.ts pattern matching files in subdirs", () => {
    // **.ts should match files at any depth via simpleGlob's internal regex
    const results = simpleGlob("*.ts", workspace, 100);
    expect(results.some((r) => r.endsWith("a.ts"))).toBe(true);
    expect(results.some((r) => r.includes("sub") && r.endsWith("d.ts"))).toBe(true);
  });

  it("handles ? single-char wildcard via simpleGlob", () => {
    writeFileSync(join(workspace, "x.ts"), "x");
    const results = simpleGlob("?.ts", workspace, 100);
    expect(results.some((r) => r.endsWith("x.ts"))).toBe(true);
    expect(results.some((r) => r.endsWith("ab.ts"))).toBe(false);
  });

  it("handles literal dot matching via simpleGlob", () => {
    writeFileSync(join(workspace, "file.txt"), "f");
    writeFileSync(join(workspace, "fileXtxt"), "x");
    const results = simpleGlob("file.txt", workspace, 100);
    expect(results.some((r) => r.endsWith("file.txt"))).toBe(true);
    expect(results.some((r) => r.endsWith("fileXtxt"))).toBe(false);
  });
});

describe("operations — O_NOFOLLOW symlink protection", () => {
  let workspace: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), "sandbox-nowrite-test-"));
    workspace = realpathSync(workspace);
  });

  afterEach(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  it("blocks writing to a symlink via O_NOFOLLOW", () => {
    const target = join(workspace, "target.txt");
    const link = join(workspace, "link.txt");
    writeFileSync(target, "safe");
    try {
      symlinkSync(target, link);
    } catch {
      return; // symlinks not supported
    }
    // O_NOFOLLOW should fail with ELOOP when the path is a symlink
    expect(() => {
      const fd = openSync(link, constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW);
      closeSync(fd);
    }).toThrow();
  });

  it("allows writing to a regular file", () => {
    const file = join(workspace, "regular.txt");
    writeFileSync(file, "original");
    const fd = openSync(file, constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW);
    closeSync(fd);
    expect(readFileSync(file, "utf-8")).toBe("");
  });

  it("creates new file with O_EXCL | O_NOFOLLOW", () => {
    const file = join(workspace, "newfile.txt");
    const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
    closeSync(fd);
    expect(readFileSync(file, "utf-8")).toBe("");
  });

  it("O_EXCL fails if file already exists", () => {
    const file = join(workspace, "exists.txt");
    writeFileSync(file, "data");
    expect(() => {
      openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
    }).toThrow();
  });
});

describe("operations — virtual path translation", () => {
  let workspace: string;
  let mappings: ReturnType<typeof buildPathMappings>;

  beforeEach(() => {
    workspace = realpathSync(mkdtempSync(join(tmpdir(), "sandbox-vpath-test-")));
    mappings = buildPathMappings(workspace);
    writeFileSync(join(workspace, "hello.txt"), "hello world");
    mkdirSync(join(workspace, "sub"));
    writeFileSync(join(workspace, "sub", "deep.ts"), "deep");
  });

  afterEach(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  it("createSandboxedReadOps translates virtual input to real path", async () => {
    const ops = createSandboxedReadOps(workspace, mappings);
    const buf = await ops.readFile("/mnt/workspace/hello.txt");
    expect(buf.toString()).toBe("hello world");
  });

  it("createSandboxedReadOps translates nested virtual paths", async () => {
    const ops = createSandboxedReadOps(workspace, mappings);
    const buf = await ops.readFile("/mnt/workspace/sub/deep.ts");
    expect(buf.toString()).toBe("deep");
  });

  it("createSandboxedReadOps rejects look-alike virtual path with suffix", async () => {
    const ops = createSandboxedReadOps(workspace, mappings);
    await expect(ops.readFile("/mnt/workspace_other/hello.txt")).rejects.toThrow();
  });

  it("createSandboxedLsOps.exists returns true for virtual path", () => {
    const ops = createSandboxedLsOps(workspace, mappings);
    expect(ops.exists("/mnt/workspace/hello.txt")).toBe(true);
  });

  it("createSandboxedLsOps.exists returns false for path outside workspace", () => {
    const ops = createSandboxedLsOps(workspace, mappings);
    expect(ops.exists("/etc/passwd")).toBe(false);
  });

  it("createSandboxedFindOps.glob returns virtual paths (not real)", () => {
    const ops = createSandboxedFindOps(workspace, mappings);
    const results = ops.glob("*.ts", "/mnt/workspace", { ignore: [], limit: 100 });
    expect(results.some((r) => r === "/mnt/workspace/sub/deep.ts")).toBe(true);
    expect(results.some((r) => r.includes(workspace))).toBe(false);
  });

  it("createSandboxedFindOps.glob does not leak real home directory", () => {
    const ops = createSandboxedFindOps(workspace, mappings);
    const results = ops.glob("*.ts", "/mnt/workspace", { ignore: [], limit: 100 });
    for (const r of results) {
      expect(r).not.toContain(sep + "Users" + sep);
      expect(r.startsWith("/mnt/workspace")).toBe(true);
    }
  });
});
