/**
 * cgroup v2 resource limits for sandboxed processes.
 *
 * Creates a dedicated cgroup subtree for each bwrap invocation,
 * applies CPU/memory/PID limits, and cleans up on exit.
 */
import { mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  SANDBOX_MAX_MEMORY_MB,
  SANDBOX_MAX_CPU_QUOTA,
  SANDBOX_MAX_PIDS,
} from "./config.js";

const CGROUP_BASE = "/sys/fs/cgroup";
const SANDBOX_CGROUP_PREFIX = "pi-webui-sandbox";

export interface CgroupHandle {
  cgroupPath: string;
  /** Move a process into this cgroup */
  addProcess(pid: number): void;
  /** Thaw the cgroup so processes can execute */
  thaw(): void;
  /** Clean up the cgroup (move procs out, remove directory) */
  destroy(): void;
}

let cgroupAvailable: boolean | null = null;

/**
 * Check if cgroup v2 delegation is available for our use.
 */
export function isCgroupAvailable(): boolean {
  if (cgroupAvailable !== null) return cgroupAvailable;
  try {
    // Check cgroup v2 is mounted and we can write to it
    const controllers = readFileSync(join(CGROUP_BASE, "cgroup.controllers"), "utf-8");
    const hasMemory = controllers.includes("memory");
    const hasCpu = controllers.includes("cpu");
    const hasPids = controllers.includes("pids");
    cgroupAvailable = hasMemory && hasCpu && hasPids;

    // Also check we can create sub-cgroups
    if (cgroupAvailable) {
      const testPath = join(CGROUP_BASE, `${SANDBOX_CGROUP_PREFIX}-probe-${randomUUID().slice(0, 8)}`);
      try {
        mkdirSync(testPath, { recursive: false });
        rmSync(testPath);
      } catch {
        cgroupAvailable = false;
      }
    }
  } catch {
    cgroupAvailable = false;
  }
  return cgroupAvailable;
}

/**
 * Clean up stale cgroup directories from previous crashes.
 * Called once at startup. Silently ignores errors.
 */
export function cleanupStaleCgroups(): void {
  try {
    const entries = readdirSync(CGROUP_BASE);
    for (const entry of entries) {
      if (entry.startsWith(SANDBOX_CGROUP_PREFIX) && entry !== `${SANDBOX_CGROUP_PREFIX}-probe`) {
        const stalePath = join(CGROUP_BASE, entry);
        try {
          // Kill any remaining processes first
          writeFileSync(join(stalePath, "cgroup.kill"), "1");
        } catch { /* no processes or already empty */ }
        try {
          rmSync(stalePath, { recursive: true, force: true });
        } catch { /* permissions or still in use — skip */ }
      }
    }
  } catch { /* cgroup base not readable */ }
}

/**
 * Create a new cgroup with resource limits applied.
 * Returns a handle for managing the cgroup lifecycle.
 */
export function createSandboxCgroup(): CgroupHandle | null {
  if (!isCgroupAvailable()) return null;
  if (SANDBOX_MAX_MEMORY_MB === 0 && SANDBOX_MAX_CPU_QUOTA === 0 && SANDBOX_MAX_PIDS === 0) {
    return null;
  }

  const cgroupName = `${SANDBOX_CGROUP_PREFIX}-${randomUUID()}`;
  const cgroupPath = join(CGROUP_BASE, cgroupName);

  try {
    mkdirSync(cgroupPath, { recursive: false });

    // Enable controllers in the subtree
    try {
      writeFileSync(join(cgroupPath, "cgroup.subtree_control"), "+cpu +memory +pids");
    } catch {
      // Controllers may already be delegated from parent
    }

    // Memory limit (bytes)
    if (SANDBOX_MAX_MEMORY_MB > 0) {
      writeFileSync(
        join(cgroupPath, "memory.max"),
        String(SANDBOX_MAX_MEMORY_MB * 1024 * 1024),
      );
      // Disable swap to enforce strict memory limit
      try {
        writeFileSync(join(cgroupPath, "memory.swap.max"), "0");
      } catch {
        // swap.max may not be available on all kernels
      }
    }

    // CPU limit (quota_usec period_usec)
    if (SANDBOX_MAX_CPU_QUOTA > 0) {
      const quotaUsec = Math.round(SANDBOX_MAX_CPU_QUOTA * 1000); // 100000 usec = 100%
      writeFileSync(join(cgroupPath, "cpu.max"), `${quotaUsec} 100000`);
    }

    // PID limit
    if (SANDBOX_MAX_PIDS > 0) {
      writeFileSync(join(cgroupPath, "pids.max"), String(SANDBOX_MAX_PIDS));
    }

    // Freeze the cgroup so that any process added to it is suspended
    // until we explicitly thaw it. This closes the race window between
    // spawn() and addProcess() where the process could fork without limits.
    try {
      writeFileSync(join(cgroupPath, "cgroup.freeze"), "1");
    } catch {
      // cgroup.freeze may not be available on older kernels
    }
  } catch (err) {
    // If cgroup creation fails, log and continue without limits
    console.warn(`[Sandbox] Failed to create cgroup: ${err instanceof Error ? err.message : err}`);
    return null;
  }

  return {
    cgroupPath,
    addProcess(pid: number): void {
      try {
        writeFileSync(join(cgroupPath, "cgroup.procs"), String(pid));
      } catch (err) {
        console.warn(`[Sandbox] Failed to add PID ${pid} to cgroup: ${err instanceof Error ? err.message : err}`);
      }
    },
    thaw(): void {
      try {
        writeFileSync(join(cgroupPath, "cgroup.freeze"), "0");
      } catch {
        // cgroup.freeze may not be available on older kernels
      }
    },
    destroy(): void {
      // Fire-and-forget async cleanup to avoid blocking the event loop.
      // Errors are caught internally — callers don't need to await this.
      (async () => {
        // Thaw first — frozen processes may not respond to cgroup.kill
        try {
          writeFileSync(join(cgroupPath, "cgroup.freeze"), "0");
        } catch {
          // ignore
        }
        // Use cgroup.kill (cgroup v2) to forcefully terminate all processes
        try {
          writeFileSync(join(cgroupPath, "cgroup.kill"), "1");
        } catch {
          // cgroup.kill may not be available on older kernels
        }
        // Poll for processes to exit (up to 500ms) using async delays
        // to avoid blocking the Node.js event loop.
        for (let attempt = 0; attempt < 10; attempt++) {
          try {
            const procs = readFileSync(join(cgroupPath, "cgroup.procs"), "utf-8").trim();
            if (!procs) break;
          } catch {
            break;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        try {
          // Move remaining procs to root cgroup
          const procs = readFileSync(join(cgroupPath, "cgroup.procs"), "utf-8").trim();
          if (procs) {
            for (const pid of procs.split("\n")) {
              try {
                writeFileSync(join(CGROUP_BASE, "cgroup.procs"), pid);
              } catch {
                // Process may have already exited
              }
            }
          }
        } catch {
          // Best effort
        }
        try {
          rmSync(cgroupPath, { recursive: false });
        } catch {
          // Cgroup may not be empty yet; will be cleaned up by kernel eventually
        }
      })().catch(() => {});
    },
  };
}
