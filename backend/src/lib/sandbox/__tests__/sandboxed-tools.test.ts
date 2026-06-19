import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConfig = {
  SANDBOX_MODE: "full" as string,
};

vi.mock("../config.js", () => ({
  get SANDBOX_MODE() { return mockConfig.SANDBOX_MODE; },
}));

vi.mock("../operations.js", () => ({
  createSandboxedBashOps: () => ({}),
  createSandboxedReadOps: () => ({}),
  createSandboxedWriteOps: () => ({}),
  createSandboxedEditOps: () => ({}),
  createSandboxedGrepOps: () => ({}),
  createSandboxedFindOps: () => ({}),
  createSandboxedLsOps: () => ({}),
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
  createBashToolDefinition: (wp: string, opts: Record<string, unknown>) => ({ name: "Bash", workspacePath: wp, ...opts }),
  createReadToolDefinition: (wp: string) => ({ name: "Read", workspacePath: wp }),
  createWriteToolDefinition: (wp: string) => ({ name: "Write", workspacePath: wp }),
  createEditToolDefinition: (wp: string) => ({ name: "Edit", workspacePath: wp }),
  createGrepToolDefinition: (wp: string) => ({ name: "Grep", workspacePath: wp }),
  createFindToolDefinition: (wp: string) => ({ name: "Find", workspacePath: wp }),
  createLsToolDefinition: (wp: string) => ({ name: "Ls", workspacePath: wp }),
  createLocalBashOperations: () => ({ exec: vi.fn() }),
}));

import { createSandboxedToolDefinitions } from "../sandboxed-tools.js";

describe("sandboxed-tools", () => {
  beforeEach(() => {
    mockConfig.SANDBOX_MODE = "full";
  });

  it("returns translation-only tools when SANDBOX_MODE is off", () => {
    mockConfig.SANDBOX_MODE = "off";
    const tools = createSandboxedToolDefinitions("/mnt/workspace");
    expect(tools.length).toBeGreaterThan(0);
    const names = tools.map((t) => (t as { name: string }).name);
    expect(names).toContain("Bash");
  });

  it("returns 7 tool definitions in full mode", () => {
    const tools = createSandboxedToolDefinitions("/mnt/workspace");
    expect(tools).toHaveLength(7);
  });

  it("returns 7 tool definitions in local mode", () => {
    mockConfig.SANDBOX_MODE = "local";
    const tools = createSandboxedToolDefinitions("/mnt/workspace");
    expect(tools).toHaveLength(7);
  });

  it("includes all expected tool names", () => {
    const tools = createSandboxedToolDefinitions("/mnt/workspace");
    const names = tools.map((t) => (t as { name: string }).name);
    expect(names).toContain("Bash");
    expect(names).toContain("Read");
    expect(names).toContain("Write");
    expect(names).toContain("Edit");
    expect(names).toContain("Grep");
    expect(names).toContain("Find");
    expect(names).toContain("Ls");
  });

  it("passes workspacePath to each tool definition", () => {
    const tools = createSandboxedToolDefinitions("/my-workspace");
    for (const tool of tools) {
      const t = tool as { workspacePath: string };
      expect(t.workspacePath).toBe("/my-workspace");
    }
  });

  it("Bash tool gets sandboxed operations", () => {
    const tools = createSandboxedToolDefinitions("/mnt/workspace");
    const bash = tools.find((t) => (t as { name: string }).name === "Bash") as Record<string, unknown>;
    expect(bash.operations).toBeDefined();
  });
});
