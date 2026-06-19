import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { homedir } from "node:os";
import { join, sep } from "node:path";

// Mock workspace-manager so tests don't depend on the real PI_WEB_HOME
// Must be under homedir() so sanitizeOutput() can replace it with ~/
const mockPiWebHome = join(homedir(), ".pi-webui-test-obfuscation");
const mockWorkspacesDir = join(mockPiWebHome, "workspaces");
const mockCwd = join(mockWorkspacesDir, "abc-123");

vi.mock("../workspace-manager.js", () => ({
  getPiWebHome: () => mockPiWebHome,
  getWorkspacesDir: () => mockWorkspacesDir,
}));

// Must import AFTER the mock is set up
import { obfuscatePaths } from "../path-obfuscation-extension.js";

describe("obfuscatePaths", () => {
  it("replaces workspace cwd path", () => {
    const prompt = `Current working directory: ${mockCwd}`;
    const result = obfuscatePaths(prompt, mockCwd);
    expect(result).toBe("Current working directory: /mnt/workspace");
  });

  it("replaces workspace cwd with trailing separator", () => {
    const prompt = `<location>${mockCwd}${sep}.pi${sep}skills${sep}foo${sep}SKILL.md</location>`;
    const result = obfuscatePaths(prompt, mockCwd);
    expect(result).toBe("<location>/mnt/workspace/.pi/skills/foo/SKILL.md</location>");
  });

  it("replaces cross-workspace references with ~/ path", () => {
    const otherWs = join(mockWorkspacesDir, "other-uuid");
    const prompt = `<path>${otherWs}${sep}CLAUDE.md</path>`;
    const result = obfuscatePaths(prompt, mockCwd);
    // Cross-workspace paths now use ~/ instead of /workspaces/
    expect(result).toContain("~/");
    expect(result).not.toContain(mockPiWebHome);
  });

  it("replaces pi-web-home paths with ~/ path", () => {
    const prompt = `Config at ${mockPiWebHome}${sep}agent${sep}SYSTEM.md`;
    const result = obfuscatePaths(prompt, mockCwd);
    // pi-web-home paths now use ~/ instead of /pi-web-home/
    expect(result).toContain("~/");
    expect(result).not.toContain(mockPiWebHome);
  });

  it("replaces user home directory", () => {
    const home = require("os").homedir();
    const testPrompt = `Path: ${home}${sep}some${sep}file.txt`;
    const result = obfuscatePaths(testPrompt, mockCwd);
    expect(result).toBe("Path: ~/some/file.txt");
  });

  it("handles combined replacements in a realistic prompt", () => {
    const prompt = [
      `Current working directory: ${mockCwd}`,
      `<project_instructions path="${mockCwd}${sep}CLAUDE.md">`,
      `  Some instructions`,
      `</project_instructions>`,
      `<available_skills>`,
      `  <skill>`,
      `    <location>${mockCwd}${sep}.pi${sep}skills${sep}x${sep}SKILL.md</location>`,
      `  </skill>`,
      `</available_skills>`,
    ].join("\n");

    const result = obfuscatePaths(prompt, mockCwd);

    expect(result).toContain("Current working directory: /mnt/workspace");
    expect(result).toContain('path="/mnt/workspace/CLAUDE.md"');
    expect(result).toContain("<location>/mnt/workspace/.pi/skills/x/SKILL.md</location>");
    expect(result).not.toContain(mockPiWebHome);
  });

  it("returns unchanged prompt when no paths match", () => {
    const prompt = "Hello world, no paths here";
    const result = obfuscatePaths(prompt, mockCwd);
    expect(result).toBe(prompt);
  });

  it("handles paths in XML attributes correctly", () => {
    const prompt = `<project_instructions path="${mockCwd}${sep}src${sep}index.ts">content</project_instructions>`;
    const result = obfuscatePaths(prompt, mockCwd);
    expect(result).toBe('<project_instructions path="/mnt/workspace/src/index.ts">content</project_instructions>');
  });
});
