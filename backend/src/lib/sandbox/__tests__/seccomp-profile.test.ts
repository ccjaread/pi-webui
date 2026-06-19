import { describe, it, expect } from "vitest";
import { buildSeccompBpf } from "../seccomp-profile.ts";

describe("seccomp-profile", () => {
  it("produces a valid BPF program", () => {
    const bpf = buildSeccompBpf();
    // BPF program size must be a multiple of 8 bytes (sizeof sock_filter)
    expect(bpf.length % 8).toBe(0);
    // Must have at least 4 instructions: arch load, arch check, kill, syscall load
    expect(bpf.length / 8).toBeGreaterThanOrEqual(4);
  });

  it("starts with BPF_LD instruction to load arch field", () => {
    const bpf = buildSeccompBpf();
    // BPF_LD | BPF_W | BPF_ABS = 0x20, offset 4 (arch field)
    expect(bpf.readUInt16LE(0)).toBe(0x0020);
    expect(bpf.readUInt32LE(4)).toBe(4); // offsetof(seccomp_data, arch)
  });

  it("caches the BPF program", () => {
    const a = buildSeccompBpf();
    const b = buildSeccompBpf();
    // Same Buffer reference (cached)
    expect(a).toBe(b);
  });

  it("has correct structure: load arch → check arch → kill → load syscall → checks → allow → errno", () => {
    const bpf = buildSeccompBpf();
    const numInstructions = bpf.length / 8;

    // Read instruction codes
    const codes: number[] = [];
    for (let i = 0; i < numInstructions; i++) {
      codes.push(bpf.readUInt16LE(i * 8));
    }

    // [0] BPF_LD (load arch)
    expect(codes[0] & 0x07).toBe(0x00); // BPF_LD
    // [1] BPF_JMP | BPF_JEQ (arch check)
    expect(codes[1] & 0x07).toBe(0x05); // BPF_JMP
    // [2] BPF_RET (kill on arch mismatch) — must be KILL_THREAD, not ERRNO
    expect(codes[2] & 0x07).toBe(0x06); // BPF_RET
    // [3] BPF_LD (load syscall number)
    expect(codes[3] & 0x07).toBe(0x00); // BPF_LD
    // Last two: BPF_RET (allow) and BPF_RET (errno)
    expect(codes[numInstructions - 2] & 0x07).toBe(0x06); // BPF_RET (allow)
    expect(codes[numInstructions - 1] & 0x07).toBe(0x06); // BPF_RET (errno)
  });

  it("kills thread on architecture mismatch (not ERRNO)", () => {
    const bpf = buildSeccompBpf();
    // Instruction [2] should be SECCOMP_RET_KILL_THREAD = 0x00000000
    const killK = bpf.readUInt32LE(2 * 8 + 4);
    expect(killK).toBe(0x00000000); // SECCOMP_RET_KILL_THREAD
  });

  it("all JEQ jump targets stay within program bounds", () => {
    const bpf = buildSeccompBpf();
    const numInstructions = bpf.length / 8;

    // Instructions [4] to [N-3] are JEQ checks
    for (let i = 4; i < numInstructions - 2; i++) {
      const code = bpf.readUInt16LE(i * 8);
      // Must be BPF_JMP | BPF_JEQ | BPF_K = 0x15
      expect(code).toBe(0x15);
      const jt = bpf.readUInt8(i * 8 + 2);
      // jt + current + 1 should land on the ERRNO return instruction (last instruction)
      const target = i + jt + 1;
      expect(target).toBe(numInstructions - 1);
    }
  });

  it("last instruction is ERRNO(EPERM)", () => {
    const bpf = buildSeccompBpf();
    const numInstructions = bpf.length / 8;
    const lastK = bpf.readUInt32LE((numInstructions - 1) * 8 + 4);
    // SECCOMP_RET_ERRNO | EPERM = 0x00050000 | 1 = 0x00050001
    expect(lastK).toBe(0x00050001);
  });

  it("second-to-last instruction is ALLOW", () => {
    const bpf = buildSeccompBpf();
    const numInstructions = bpf.length / 8;
    const allowK = bpf.readUInt32LE((numInstructions - 2) * 8 + 4);
    // SECCOMP_RET_ALLOW = 0x7FFF0000
    expect(allowK).toBe(0x7FFF0000);
  });

  it("all jt values are within u8 range (0-255)", () => {
    const bpf = buildSeccompBpf();
    const numInstructions = bpf.length / 8;
    for (let i = 4; i < numInstructions - 2; i++) {
      const jt = bpf.readUInt8(i * 8 + 2);
      expect(jt).toBeGreaterThan(0);
      expect(jt).toBeLessThanOrEqual(255);
    }
  });
});
