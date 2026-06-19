import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock stdout.write to capture audit output
const mockWrite = vi.spyOn(process.stdout, "write").mockReturnValue(true);

// Import after mock setup
import { auditCommandBlocked, auditPathDenied, setAuditEnabled, resetRateLimit, auditFileSizeExceeded, auditBwrapSpawn, auditBwrapTimeout, auditSandboxDegraded, auditOutputLimitExceeded, auditSandboxInitialized } from "../audit-logger.ts";

describe("audit-logger", () => {
  beforeEach(() => {
    mockWrite.mockClear();
    setAuditEnabled(true);
    resetRateLimit();
  });

  it("emits command_blocked events as JSON", () => {
    auditCommandBlocked("rm -rf /", "Destructive delete", "session-1", "/mnt/workspace");
    expect(mockWrite).toHaveBeenCalledTimes(1);
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect(parsed.type).toBe("command_blocked");
    expect(parsed.detail).toBe("Destructive delete");
    expect(parsed.sessionId).toBe("session-1");
    expect(parsed.metadata.command).toBe("rm -rf /");
    expect(parsed.timestamp).toBeTruthy();
  });

  it("emits path_denied events as JSON", () => {
    auditPathDenied("/etc/passwd", "/mnt/workspace", "read", "Outside workspace");
    expect(mockWrite).toHaveBeenCalledTimes(1);
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect(parsed.type).toBe("path_denied");
    expect(parsed.metadata.path).toBe("/etc/passwd");
    expect(parsed.metadata.mode).toBe("read");
  });

  it("truncates long commands to 500 characters", () => {
    const longCmd = "a".repeat(1000);
    auditCommandBlocked(longCmd, "test", undefined, undefined);
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect((parsed.metadata.command as string).length).toBe(500);
  });

  it("does not emit when audit is disabled", () => {
    setAuditEnabled(false);
    auditCommandBlocked("rm -rf /", "test");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("rate-limits after 100 events per second", () => {
    // Emit 100 events — all should go through
    for (let i = 0; i < 100; i++) {
      auditCommandBlocked(`cmd-${i}`, "test");
    }
    expect(mockWrite).toHaveBeenCalledTimes(100);

    // 101st event should be dropped
    mockWrite.mockClear();
    auditCommandBlocked("overflow", "test");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("resets rate limit after 1 second window", () => {
    // Fill up the rate limit
    for (let i = 0; i < 100; i++) {
      auditCommandBlocked(`cmd-${i}`, "test");
    }
    expect(mockWrite).toHaveBeenCalledTimes(100);

    // Simulate time passing by resetting
    mockWrite.mockClear();
    resetRateLimit();
    auditCommandBlocked("after-reset", "test");
    expect(mockWrite).toHaveBeenCalledTimes(1);
  });

  it("does not throw when stdout.write fails", () => {
    mockWrite.mockImplementation(() => {
      throw new Error("EPIPE");
    });
    // Should not throw — audit logging is best-effort
    expect(() => auditCommandBlocked("cmd", "test")).not.toThrow();
  });

  it("escapes newlines in output to prevent JSON Lines injection", () => {
    // A command containing literal newlines should not break the one-object-per-line format
    auditCommandBlocked("echo hello\nMALICIOUS_JSON_INJECTION", "test\nreason");
    expect(mockWrite).toHaveBeenCalledTimes(1);
    const output = mockWrite.mock.calls[0][0] as string;
    // Output should be a single line (no literal newlines before the trailing \n)
    const lines = output.split("\n");
    // Should be exactly 2 parts: the JSON object and the empty string after trailing \n
    expect(lines.length).toBe(2);
    expect(lines[0]).not.toContain("\n");
    // Should be parseable as valid JSON
    const parsed = JSON.parse(lines[0]);
    expect(parsed.metadata.command).toContain("echo hello");
  });

  it("emits file_size_exceeded events", () => {
    auditFileSizeExceeded("/mnt/workspace/big.txt", 20 * 1024 * 1024, 10 * 1024 * 1024);
    expect(mockWrite).toHaveBeenCalledTimes(1);
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect(parsed.type).toBe("file_size_exceeded");
    expect(parsed.metadata.size).toBe(20 * 1024 * 1024);
    expect(parsed.detail).toContain("20.0MB");
  });

  it("emits bwrap_spawn events", () => {
    auditBwrapSpawn("ls -la", "/mnt/workspace", "sess-1");
    expect(mockWrite).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(JSON.parse(mockWrite.mock.calls[0][0] as string).metadata.command ? mockWrite.mock.calls[0][0] : "{}");
    // Re-parse properly
    const output = mockWrite.mock.calls[0][0] as string;
    const event = JSON.parse(output);
    expect(event.type).toBe("bwrap_spawn");
    expect(event.sessionId).toBe("sess-1");
    expect(event.workspace).toBe("/mnt/workspace");
    expect(event.metadata.command).toBe("ls -la");
  });

  it("truncates bwrap_spawn command to 200 chars", () => {
    auditBwrapSpawn("x".repeat(300), "/mnt/workspace");
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect((parsed.metadata.command as string).length).toBe(200);
  });

  it("emits bwrap_timeout events", () => {
    auditBwrapTimeout("/mnt/workspace", "sess-2");
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect(parsed.type).toBe("bwrap_timeout");
    expect(parsed.sessionId).toBe("sess-2");
    expect(parsed.detail).toContain("killed due to timeout");
  });

  it("emits sandbox_degraded events", () => {
    auditSandboxDegraded("cgroup", "Permission denied", "sess-3");
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect(parsed.type).toBe("sandbox_degraded");
    expect(parsed.metadata.subsystem).toBe("cgroup");
    expect(parsed.metadata.reason).toBe("Permission denied");
  });

  it("truncates sandbox_degraded reason to 500 chars", () => {
    auditSandboxDegraded("seccomp", "r".repeat(600));
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect((parsed.metadata.reason as string).length).toBe(500);
  });

  it("emits output_limit_exceeded events", () => {
    auditOutputLimitExceeded("/mnt/workspace", 50 * 1024 * 1024);
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect(parsed.type).toBe("output_limit_exceeded");
    expect(parsed.detail).toContain("50MB");
    expect(parsed.metadata.limit).toBe(50 * 1024 * 1024);
  });

  it("emits sandbox_initialized events", () => {
    auditSandboxInitialized("full");
    const output = mockWrite.mock.calls[0][0] as string;
    const parsed = JSON.parse(output);
    expect(parsed.type).toBe("sandbox_initialized");
    expect(parsed.metadata.mode).toBe("full");
    expect(parsed.detail).toContain("full");
  });
});
