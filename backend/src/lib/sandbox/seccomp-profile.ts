/**
 * Seccomp BPF profile for sandboxed processes.
 *
 * Generates a deny-list BPF program that blocks dangerous syscalls
 * while allowing normal application behavior.
 *
 * The BPF program uses the kernel's struct sock_fprog format:
 *   struct sock_filter { u16 code; u8 jt; u8 jf; u32 k; }
 *   (8 bytes per instruction)
 *
 * bwrap's --seccomp FD expects raw BPF instructions (no sock_fprog header).
 * It calculates instruction count from file_size / sizeof(sock_filter).
 *
 * Supports both x86_64 and aarch64 architectures.
 */
import { writeSync, closeSync, openSync, unlinkSync, constants, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { isBwrapAvailable } from "./bwrap-executor.js";

// ---------------------------------------------------------------------------
// Architecture-specific syscall number tables
// ---------------------------------------------------------------------------

/**
 * Syscall numbers for dangerous syscalls on x86_64.
 * Source: arch/x86/entry/syscalls/syscall_64.tbl
 */
const BLOCKED_SYSCALLS_X86_64 = new Set([
  0x69,  // ptrace
  0x11,  // perf_event_open
  // Key management
  0xFA,  // keyctl
  0xF9,  // add_key
  0xF8,  // request_key
  // BPF / eBPF
  0x141, // bpf
  // Mount/filesystem
  0xA5,  // mount
  0xA6,  // umount2
  0xA7,  // pivot_root
  0xA1,  // chroot
  // Power management
  0xA9,  // reboot
  0xD6,  // kexec_load
  0x142, // kexec_file_load
  // Kernel modules
  0xAF,  // init_module
  0xB0,  // delete_module
  // I/O
  0x6E,  // iopl
  0x6F,  // ioperm
  // Process VM
  0x13E, // process_vm_readv
  0x13F, // process_vm_writev
  // Other dangerous
  0x11F, // userfaultfd
  0x33,  // acct
  0xA4,  // swapon
  0xA8,  // swapoff
  0x72,  // vhangup
  // Namespace escape
  0x12F, // unshare
  0x134, // setns — join existing namespace (unshare counterpart)
  // Execution domain switch (enables 32-bit compat syscall bypass)
  0x87,  // personality
  // New mount API (Linux 5.1+) — bypass traditional mount blocking
  0x1AC, // open_tree (428)
  0x1AD, // move_mount (429)
  0x1AE, // fsopen (430)
  0x1AF, // fsconfig (431)
  0x1B0, // fsmount (432)
  0x1B1, // fspick (433)
  // io_uring (Linux 5.1+) — async I/O framework that can bypass syscall filtering
  0x1A9, // io_uring_setup (425)
  0x1AA, // io_uring_enter (426)
  0x1AB, // io_uring_register (427)
  // Seccomp override — a sandboxed process could attempt to install its own filter
  0x13D, // seccomp (317)
  // Process descriptor operations
  0x1B8, // process_madvise (440)
  // Landlock (Linux 5.13+) — could interfere with access control policies
  0x1BC, // landlock_create_ruleset (444)
  0x1BD, // landlock_add_rule (445)
  0x1BE, // landlock_restrict_self (446)
  // vmsplice — maps pages into kernel pipe buffers, historically a privesc vector
  0x116, // vmsplice (278)
]);

/**
 * Syscall numbers for dangerous syscalls on aarch64 (ARM64).
 * Source: include/uapi/asm-generic/unistd.h
 */
const BLOCKED_SYSCALLS_AARCH64 = new Set([
  117,   // ptrace
  241,   // perf_event_open
  // Key management
  219,   // add_key
  218,   // request_key
  220,   // keyctl
  // BPF / eBPF
  280,   // bpf
  // Mount/filesystem
  40,    // mount
  39,    // umount2
  41,    // pivot_root
  51,    // chroot
  // Power management
  142,   // reboot
  104,   // kexec_load (not always available on aarch64)
  294,   // kexec_file_load
  // Kernel modules
  105,   // init_module
  106,   // delete_module
  // I/O — iopl/ioperm do not exist on aarch64 (no direct x86 I/O port access)
  // Process VM
  270,   // process_vm_readv
  271,   // process_vm_writev
  // Other dangerous
  282,   // userfaultfd
  89,    // acct
  224,   // swapon
  225,   // swapoff
  58,    // vhangup
  // Namespace escape
  97,    // unshare
  268,   // setns — join existing namespace (unshare counterpart)
  // Execution domain switch
  136,   // personality (aarch64: __NR_personality)
  // New mount API (Linux 5.1+) — bypass traditional mount blocking
  428,   // open_tree
  429,   // move_mount
  430,   // fsopen
  431,   // fsconfig
  432,   // fsmount
  433,   // fspick
  // io_uring (Linux 5.1+) — async I/O framework that can bypass syscall filtering
  425,   // io_uring_setup
  426,   // io_uring_enter
  427,   // io_uring_register
  // Seccomp override — a sandboxed process could attempt to install its own filter
  277,   // seccomp
  // Process descriptor operations
  440,   // process_madvise
  // Landlock (Linux 5.13+) — could interfere with access control policies
  444,   // landlock_create_ruleset
  445,   // landlock_add_rule
  446,   // landlock_restrict_self
  // vmsplice — maps pages into kernel pipe buffers, historically a privesc vector
  75,    // vmsplice
]);

function getBlockedSyscalls(): Set<number> {
  switch (process.arch) {
    case "x64":
      return BLOCKED_SYSCALLS_X86_64;
    case "arm64":
      return BLOCKED_SYSCALLS_AARCH64;
    default:
      console.warn(
        `[Sandbox] CRITICAL: Unsupported architecture '${process.arch}' for seccomp BPF. ` +
        `Seccomp filtering is NON-FUNCTIONAL — the BPF arch check will kill all syscalls. ` +
        `Either use x86_64 or aarch64, or set SANDBOX_MODE=local to disable bwrap/seccomp.`,
      );
      return BLOCKED_SYSCALLS_X86_64;
  }
}

// ---------------------------------------------------------------------------
// Architecture constant for seccomp_data.arch validation
// ---------------------------------------------------------------------------

// AUDIT_ARCH_X86_64 = 0xC000003E (EM_X86_64 << 0 | __AUDIT_ARCH_64BIT | __AUDIT_ARCH_LE)
// AUDIT_ARCH_AARCH64 = 0xC00000B7
const AUDIT_ARCH = new Map<string, number>([
  ["x64", 0xC000003E],
  ["arm64", 0xC00000B7],
]);

function getAuditArch(): number {
  return AUDIT_ARCH.get(process.arch) ?? 0xC000003E;
}

// ---------------------------------------------------------------------------
// BPF instruction helpers
// ---------------------------------------------------------------------------

// BPF instruction constants
const BPF_LD = 0x00;
const BPF_W = 0x00;
const BPF_ABS = 0x20;
const BPF_JMP = 0x05;
const BPF_JEQ = 0x10;
const BPF_K = 0x00;
const BPF_RET = 0x06;
const SECCOMP_RET_ALLOW = 0x7FFF0000;
const SECCOMP_RET_KILL_THREAD = 0x00000000;
const SECCOMP_RET_ERRNO = 0x00050000; // ERRNO(EPERM=1)

const EPERM = 1;

// struct sock_filter: u16 code, u8 jt, u8 jf, u32 k = 8 bytes
function bpfInsn(code: number, jt: number, jf: number, k: number): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeUInt16LE(code, 0);
  buf.writeUInt8(jt, 2);
  buf.writeUInt8(jf, 3);
  buf.writeUInt32LE(k, 4);
  return buf;
}

// offsetof(struct seccomp_data, arch) = 4
// offsetof(struct seccomp_data, nr) = 0
const SECCOMP_DATA_NR_OFFSET = 0;
const SECCOMP_DATA_ARCH_OFFSET = 4;

let cachedBpf: Buffer | null = null;

/**
 * Build the seccomp BPF deny-list program.
 *
 * Logic:
 * 1. Load arch field, verify it matches the native architecture → kill on mismatch
 * 2. Load syscall number, check against deny list → ERRNO(EPERM)
 * 3. Default → ALLOW
 *
 * The arch check prevents compat-syscall attacks where a 32-bit syscall
 * number has different semantics than the 64-bit entry with the same number.
 */
export function buildSeccompBpf(): Buffer {
  if (cachedBpf) return cachedBpf;

  const syscalls = Array.from(getBlockedSyscalls()).sort((a, b) => a - b);
  const nativeArch = getAuditArch();
  const instructions: Buffer[] = [];

  // [0] Load arch field from seccomp_data
  instructions.push(bpfInsn(BPF_LD | BPF_W | BPF_ABS, 0, 0, SECCOMP_DATA_ARCH_OFFSET));

  // [1] If arch matches native → skip 1 instruction (proceed to syscall checks)
  //     If arch does NOT match → fall through to KILL_THREAD
  //     After this instruction: jt=1 means "match → skip 1 (go to [3])"
  //                              jf=0 means "no match → go to [2] (KILL)"
  instructions.push(bpfInsn(BPF_JMP | BPF_JEQ | BPF_K, 1, 0, nativeArch));

  // [2] Kill thread on architecture mismatch (prevents compat syscall bypass).
  // Using KILL_THREAD instead of ERRNO: a compat-syscall attacker could retry
  // with different approaches after ERRNO, but KILL is irreversible.
  instructions.push(bpfInsn(BPF_RET | BPF_K, 0, 0, SECCOMP_RET_KILL_THREAD));

  // [3] Load syscall number from seccomp_data
  instructions.push(bpfInsn(BPF_LD | BPF_W | BPF_ABS, 0, 0, SECCOMP_DATA_NR_OFFSET));

  // For each blocked syscall: JEQ → ERRNO on match, fall through on no match.
  // BPF jt field is u8 (max 255). If syscalls exceed 254, the linear scan approach
  // won't fit — throw rather than silently truncating the jump offset.
  if (syscalls.length > 254) {
    throw new Error(
      `[Sandbox] Seccomp deny-list has ${syscalls.length} entries — exceeds BPF jt max (254). ` +
      `Split into multiple BPF programs or reduce the deny-list.`,
    );
  }
  const syscallStartIdx = instructions.length; // = 4
  for (let i = 0; i < syscalls.length; i++) {
    const remaining = syscalls.length - i; // remaining JEQ checks + 1 ALLOW
    instructions.push(bpfInsn(BPF_JMP | BPF_JEQ | BPF_K, remaining, 0, syscalls[i]));
  }

  // Default: ALLOW (reached if no syscall matched)
  instructions.push(bpfInsn(BPF_RET | BPF_K, 0, 0, SECCOMP_RET_ALLOW));

  // Error path: ERRNO(EPERM) (jumped to on any match)
  instructions.push(bpfInsn(BPF_RET | BPF_K, 0, 0, SECCOMP_RET_ERRNO | EPERM));

  // bwrap's --seccomp FD expects raw sock_filter instructions only.
  cachedBpf = Buffer.concat(instructions);
  return cachedBpf;
}

/**
 * Write the seccomp BPF to a temporary file and return the file descriptor.
 *
 * Uses O_CREAT | O_EXCL to prevent TOCTOU attacks on the temp file,
 * and mode 0600 to prevent world-readable BPF profile leakage.
 */
export function writeSeccompBpfToFile(): { fd: number; path: string } | null {
  if (!isBwrapAvailable()) return null;

  try {
    const bpf = buildSeccompBpf();
    const tmpPath = join(tmpdir(), `seccomp-${randomUUID()}.bpf`);
    // Phase 1: Write BPF data to temp file with O_EXCL (no TOCTOU), 0600 permissions.
    // Must close and reopen O_RDONLY because:
    //   a) bwrap needs to read from the fd (O_WRONLY = EBADF on read)
    //   b) file position is at EOF after writeSync (bwrap would read 0 bytes)
    const writeFd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    try {
      writeSync(writeFd, bpf);
    } finally {
      closeSync(writeFd);
    }
    // Phase 2: Reopen read-only. Position starts at 0. bwrap reads BPF from here.
    // TOCTOU between close/reopen is mitigated by: random UUID path, 0600 perms, /tmp sticky bit.
    const fd = openSync(tmpPath, constants.O_RDONLY);
    return { fd, path: tmpPath };
  } catch (err) {
    console.warn(`[Sandbox] Failed to create seccomp profile: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/**
 * Clean up a seccomp temp file after bwrap has started.
 */
export function cleanupSeccompFile(fd: number, path: string): void {
  try { closeSync(fd); } catch { /* ignore */ }
  try { unlinkSync(path); } catch { /* ignore */ }
}

/** Clean up stale seccomp temp files from previous crashes. */
export function cleanupStaleSeccompFiles(): void {
  const tmp = tmpdir();
  try {
    const entries = readdirSync(tmp);
    for (const entry of entries) {
      if (/^seccomp-[0-9a-f-]+\.bpf$/.test(entry)) {
        try { unlinkSync(join(tmp, entry)); } catch { /* in use */ }
      }
    }
  } catch { /* tmpdir not readable */ }
}
