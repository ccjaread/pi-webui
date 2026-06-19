import { describe, it, expect } from "vitest";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import {
  buildPathMappings,
  virtualToReal,
  realToVirtual,
  sanitizeOutput,
} from "../virtual-paths.js";

const cwd = join(homedir(), ".pi-webui", "workspaces", "abc-123");
const mappings = buildPathMappings(cwd);

describe("buildPathMappings", () => {
  it("returns empty array for empty cwd", () => {
    expect(buildPathMappings("")).toEqual([]);
  });

  it("returns single mapping without trailing separator", () => {
    const m = buildPathMappings(cwd);
    expect(m).toEqual([{ virtual: "/mnt/workspace", real: cwd }]);
  });
});

describe("virtualToReal", () => {
  it("translates virtual path with subpath", () => {
    expect(virtualToReal("/mnt/workspace/foo.py", mappings)).toBe(`${cwd}${sep}foo.py`);
  });

  it("translates virtual root without trailing slash", () => {
    expect(virtualToReal("/mnt/workspace", mappings)).toBe(cwd);
  });

  it("translates virtual root with trailing slash", () => {
    expect(virtualToReal("/mnt/workspace/", mappings)).toBe(cwd + sep);
  });

  it("returns path unchanged when no mapping matches", () => {
    expect(virtualToReal("/etc/passwd", mappings)).toBe("/etc/passwd");
  });

  it("returns path unchanged for empty mappings", () => {
    expect(virtualToReal("/mnt/workspace/foo", [])).toBe("/mnt/workspace/foo");
  });

  it("does not match a look-alike virtual path with suffix", () => {
    expect(virtualToReal("/mnt/workspace_other/x", mappings)).toBe("/mnt/workspace_other/x");
  });
});

describe("realToVirtual", () => {
  it("translates real path with subpath", () => {
    expect(realToVirtual(`${cwd}${sep}foo.py`, mappings)).toBe("/mnt/workspace/foo.py");
  });

  it("translates real root exactly", () => {
    expect(realToVirtual(cwd, mappings)).toBe("/mnt/workspace");
  });

  it("returns path unchanged when no mapping matches", () => {
    expect(realToVirtual("/etc/passwd", mappings)).toBe("/etc/passwd");
  });

  it("returns path unchanged for empty mappings", () => {
    expect(realToVirtual(`${cwd}${sep}foo`, [])).toBe(`${cwd}${sep}foo`);
  });

  it("does not match a sibling workspace that shares the cwd prefix", () => {
    const sibling = `${cwd}-sibling${sep}file`;
    expect(realToVirtual(sibling, mappings)).toBe(sibling);
  });
});

describe("sanitizeOutput", () => {
  it("replaces real workspace path in text", () => {
    const text = `Reading ${cwd}${sep}src${sep}index.ts`;
    expect(sanitizeOutput(text, mappings)).toBe("Reading /mnt/workspace/src/index.ts");
  });

  it("replaces bare cwd in text", () => {
    const text = `cwd is ${cwd}`;
    expect(sanitizeOutput(text, mappings)).toBe("cwd is /mnt/workspace");
  });

  it("replaces user home directory with ~/", () => {
    const text = `Config at ${homedir()}${sep}.config${sep}foo`;
    expect(sanitizeOutput(text, mappings)).toBe("Config at ~/.config/foo");
  });

  it("replaces home even when mappings is empty", () => {
    const text = `log: ${homedir()}${sep}file`;
    expect(sanitizeOutput(text, [])).toBe("log: ~/file");
  });

  it("replaces home when it appears at end of string", () => {
    const text = `path: ${homedir()}`;
    expect(sanitizeOutput(text, mappings)).toBe("path: ~");
  });

  it("handles mixed cwd and home replacements", () => {
    const text = `From ${cwd}${sep}src to ${homedir()}${sep}docs`;
    const result = sanitizeOutput(text, mappings);
    expect(result).toBe("From /mnt/workspace/src to ~/docs");
  });

  it("returns text unchanged when nothing matches", () => {
    const text = "just a regular message";
    expect(sanitizeOutput(text, mappings)).toBe(text);
  });

  it("does not mangle a sibling workspace that shares the cwd prefix", () => {
    const sibling = `${cwd}-sibling${sep}file`;
    const text = `saw ${sibling} and ${cwd}${sep}foo`;
    const result = sanitizeOutput(text, mappings);
    // cwd/foo should be replaced
    expect(result).toContain("/mnt/workspace/foo");
    // sibling should NOT be replaced with /mnt/workspace-sibling
    expect(result).not.toContain("/mnt/workspace-sibling");
    // cwd itself should not appear anywhere
    expect(result).not.toContain(cwd);
  });
});
