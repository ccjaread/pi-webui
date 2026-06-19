import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the config module to control SANDBOX_MODE
const mockConfig = {
  SANDBOX_MODE: "full" as string,
  SANDBOX_MAX_FILE_SIZE: 10 * 1024 * 1024,
  isBwrapMode: () => true,
};

vi.mock("../config.js", () => ({
  get SANDBOX_MODE() { return mockConfig.SANDBOX_MODE; },
  get SANDBOX_MAX_FILE_SIZE() { return mockConfig.SANDBOX_MAX_FILE_SIZE; },
  isBwrapMode: () => mockConfig.isBwrapMode(),
}));

vi.mock("../resource-limits.js", () => ({
  isCgroupAvailable: () => true,
}));

import { getSystemPromptAddon } from "../system-prompt.js";

describe("system-prompt", () => {
  const originalMode = mockConfig.SANDBOX_MODE;
  const originalIsBwrap = mockConfig.isBwrapMode;

  afterEach(() => {
    mockConfig.SANDBOX_MODE = originalMode;
    mockConfig.isBwrapMode = originalIsBwrap;
  });

  describe("getSystemPromptAddon", () => {
    it("returns null for mode 'off'", () => {
      mockConfig.SANDBOX_MODE = "off";
      expect(getSystemPromptAddon()).toBeNull();
    });

    it("returns non-null string for mode 'full'", () => {
      mockConfig.SANDBOX_MODE = "full";
      mockConfig.isBwrapMode = () => true;
      const prompt = getSystemPromptAddon();
      expect(prompt).not.toBeNull();
      expect(typeof prompt).toBe("string");
    });

    it("returns non-null string for mode 'local'", () => {
      mockConfig.SANDBOX_MODE = "local";
      mockConfig.isBwrapMode = () => false;
      const prompt = getSystemPromptAddon();
      expect(prompt).not.toBeNull();
    });

    it("describes 'full' mode as namespace-isolated and path-validated", () => {
      mockConfig.SANDBOX_MODE = "full";
      mockConfig.isBwrapMode = () => true;
      const prompt = getSystemPromptAddon()!;
      expect(prompt).toContain("namespace-isolated and path-validated");
    });

    it("describes 'local' mode as path-validated and command-filtered", () => {
      mockConfig.SANDBOX_MODE = "local";
      mockConfig.isBwrapMode = () => false;
      const prompt = getSystemPromptAddon()!;
      expect(prompt).toContain("path-validated and command-filtered");
    });

    it("includes file size limit in MB", () => {
      mockConfig.SANDBOX_MODE = "full";
      mockConfig.SANDBOX_MAX_FILE_SIZE = 10 * 1024 * 1024;
      const prompt = getSystemPromptAddon()!;
      expect(prompt).toContain("10MB per file");
    });

    it("includes workspace_sandbox tags", () => {
      mockConfig.SANDBOX_MODE = "full";
      const prompt = getSystemPromptAddon()!;
      expect(prompt).toContain("<workspace_sandbox>");
      expect(prompt).toContain("</workspace_sandbox>");
    });

    it("includes error recovery section", () => {
      mockConfig.SANDBOX_MODE = "full";
      const prompt = getSystemPromptAddon()!;
      expect(prompt).toContain("## Error Recovery");
      expect(prompt).toContain("[Sandbox]");
    });
  });
});
