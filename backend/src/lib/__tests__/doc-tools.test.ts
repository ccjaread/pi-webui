import { describe, it, expect, vi, beforeEach } from "vitest";
import { homedir } from "node:os";
import { join, sep } from "node:path";

const mockProcessFileFromPath = vi.fn();
vi.mock("../ocr-service.js", () => ({
  processFileFromPath: (...args: unknown[]) => mockProcessFileFromPath(...args),
}));

const mockValidateWorkspacePath = vi.fn();
vi.mock("../sandbox/path-validator.js", () => ({
  validateWorkspacePath: (...args: unknown[]) => mockValidateWorkspacePath(...args),
}));

const mockIsSandboxEnabled = vi.fn();
vi.mock("../sandbox/config.js", () => ({
  isSandboxEnabled: () => mockIsSandboxEnabled(),
}));

import { getDocToolDefinitions } from "../doc-tools.js";

const workspacePath = join(homedir(), ".pi-webui", "workspaces", "abc-123");

async function callOcr(params: { path: string }, workspace?: string) {
  const tools = getDocToolDefinitions(workspace);
  const tool = tools[0]!;
  const result = await tool.execute("id" as never, params, undefined as never, undefined as never, undefined as never);
  return result;
}

beforeEach(() => {
  mockProcessFileFromPath.mockReset();
  mockValidateWorkspacePath.mockReset();
  mockIsSandboxEnabled.mockReset();
  mockIsSandboxEnabled.mockReturnValue(false);
});

describe("ocr_file", () => {
  it("returns OCR markdown on success when validation passes", async () => {
    mockValidateWorkspacePath.mockReturnValue({ ok: true, realPath: `${workspacePath}${sep}a.png` });
    mockProcessFileFromPath.mockResolvedValue("# hello world");

    const result = await callOcr({ path: "/mnt/workspace/a.png" }, workspacePath);

    expect(result.content[0]!.text).toBe("# hello world");
    expect(mockProcessFileFromPath).toHaveBeenCalledWith(`${workspacePath}${sep}a.png`);
  });

  it("returns sandbox denial message when validation fails", async () => {
    mockValidateWorkspacePath.mockReturnValue({ ok: false, reason: "outside workspace" });

    const result = await callOcr({ path: "/etc/passwd" }, workspacePath);

    expect(result.content[0]!.text).toBe("[Sandbox] outside workspace");
    expect(mockProcessFileFromPath).not.toHaveBeenCalled();
  });

  it("sanitizes real paths in error message when workspacePath is provided", async () => {
    mockValidateWorkspacePath.mockReturnValue({ ok: true, realPath: `${workspacePath}${sep}a.png` });
    mockProcessFileFromPath.mockRejectedValue(new Error(`failed to read ${workspacePath}${sep}a.png`));

    const result = await callOcr({ path: "/mnt/workspace/a.png" }, workspacePath);

    const text = result.content[0]!.text as string;
    expect(text.startsWith("[Error]")).toBe(true);
    expect(text).not.toContain(workspacePath);
    expect(text).not.toContain(homedir());
    expect(text).toContain("/mnt/workspace/a.png");
  });

  it("replaces paths with [path] placeholder when workspacePath is absent and sandbox disabled", async () => {
    mockProcessFileFromPath.mockRejectedValue(new Error("failed to read /etc/passwd"));

    const result = await callOcr({ path: "/etc/passwd" }, undefined);

    const text = result.content[0]!.text as string;
    expect(text.startsWith("[Error]")).toBe(true);
    expect(text).not.toContain("/etc/passwd");
    expect(text).toContain("[path]");
  });

  it("returns sandbox-required message when sandbox is enabled but workspacePath is missing", async () => {
    mockIsSandboxEnabled.mockReturnValue(true);

    const result = await callOcr({ path: "/etc/passwd" }, undefined);

    expect(result.content[0]!.text).toBe("[Sandbox] ocr_file requires workspace path");
    expect(mockProcessFileFromPath).not.toHaveBeenCalled();
  });
});
