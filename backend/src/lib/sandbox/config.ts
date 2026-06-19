import { isBwrapAvailable } from "./bwrap-executor.js";
import { auditFileSizeExceeded } from "./audit-logger.js";

// ---------------------------------------------------------------------------
// Sandbox Mode
// ---------------------------------------------------------------------------

export type SandboxMode = "off" | "local" | "bwrap" | "full";

const rawMode = (process.env.SANDBOX_MODE as SandboxMode) || "full";

const VALID_MODES: SandboxMode[] = ["off", "local", "bwrap", "full"];

if (!VALID_MODES.includes(rawMode)) {
  throw new Error(
    `[Sandbox] Invalid SANDBOX_MODE="${rawMode}". Valid values: ${VALID_MODES.join(", ")}`,
  );
}

/**
 * Effective sandbox mode after validation.
 *
 * Modes that require bwrap ("bwrap", "full") will throw at startup
 * if bwrap is not installed — no silent downgrade.
 */
export const SANDBOX_MODE: SandboxMode = rawMode;

// ---------------------------------------------------------------------------
// Path Configuration
// ---------------------------------------------------------------------------

/** Paths the agent is allowed to read outside the workspace */
export const SANDBOX_ALLOWED_EXTERNAL_PATHS: string[] = (() => {
  const raw = process.env.SANDBOX_ALLOWED_EXTERNAL_PATHS;
  if (!raw) return ["/usr", "/lib", "/lib64", "/bin", "/sbin", "/opt"];
  const paths = raw.split(",").map((p) => p.trim()).filter(Boolean);
  for (const p of paths) {
    if (p === "/") {
      throw new Error(`[Sandbox] SANDBOX_ALLOWED_EXTERNAL_PATHS "/" is not allowed — it would disable read-path restrictions entirely`);
    }
    if (!p.startsWith("/")) {
      throw new Error(`[Sandbox] SANDBOX_ALLOWED_EXTERNAL_PATHS entry "${p}" is not an absolute path`);
    }
    if (p.includes("..")) {
      throw new Error(`[Sandbox] SANDBOX_ALLOWED_EXTERNAL_PATHS entry "${p}" contains ".."`);
    }
  }
  return paths;
})();

// ---------------------------------------------------------------------------
// Execution Limits
// ---------------------------------------------------------------------------

function parseIntEnv(key: string, defaultValue: number, opts?: { min?: number; max?: number }): number {
  const raw = process.env[key];
  if (raw === undefined || raw === "") return defaultValue;
  const val = parseInt(raw, 10);
  if (Number.isNaN(val)) {
    throw new Error(`[Sandbox] ${key}="${raw}" is not a valid number`);
  }
  if (opts?.min !== undefined && val < opts.min) {
    throw new Error(`[Sandbox] ${key}=${val} is below minimum ${opts.min}`);
  }
  if (opts?.max !== undefined && val > opts.max) {
    throw new Error(`[Sandbox] ${key}=${val} is above maximum ${opts.max}`);
  }
  return val;
}

/** Maximum bash execution timeout in ms (default: 10 minutes) */
export const SANDBOX_BASH_TIMEOUT = parseIntEnv("SANDBOX_BASH_TIMEOUT", 600000, { min: 1000, max: 3600000 });

/** Maximum file size for write operations in bytes (default: 10MB) */
export const SANDBOX_MAX_FILE_SIZE = parseIntEnv("SANDBOX_MAX_FILE_SIZE", 10 * 1024 * 1024, { min: 1024, max: 100 * 1024 * 1024 });

/** Maximum combined stdout+stderr output size in bytes (default: 50MB) */
export const SANDBOX_MAX_OUTPUT_SIZE = parseIntEnv("SANDBOX_MAX_OUTPUT_SIZE", 50 * 1024 * 1024, { min: 1024 * 1024, max: 500 * 1024 * 1024 });

/** tmpfs size for /tmp inside bwrap (default: 512m) */
const rawTmpSize = process.env.SANDBOX_BWRAP_TMP_SIZE ?? "512m";
if (!/^\d+[kmg]$/i.test(rawTmpSize)) {
  throw new Error(
    `[Sandbox] SANDBOX_BWRAP_TMP_SIZE="${rawTmpSize}" is invalid. Expected format: <number><k|m|g> (e.g., 512m, 1g)`,
  );
}
const tmpSizeNum = parseInt(rawTmpSize, 10);
const tmpSizeUnit = rawTmpSize.slice(-1).toLowerCase();
const tmpSizeKb = tmpSizeUnit === "g" ? tmpSizeNum * 1024 * 1024 : tmpSizeUnit === "m" ? tmpSizeNum * 1024 : tmpSizeNum;
if (tmpSizeNum < 1) {
  throw new Error(
    `[Sandbox] SANDBOX_BWRAP_TMP_SIZE="${rawTmpSize}" must be at least 1k`,
  );
}
if (tmpSizeKb > 4 * 1024 * 1024) { // 4GB max
  throw new Error(
    `[Sandbox] SANDBOX_BWRAP_TMP_SIZE="${rawTmpSize}" exceeds maximum of 4g`,
  );
}
// bwrap --size requires raw bytes, not human-readable suffixes (e.g. "128m")
const tmpSizeBytes = tmpSizeKb * 1024;
export const SANDBOX_BWRAP_TMP_SIZE = String(tmpSizeBytes);

// ---------------------------------------------------------------------------
// Resource Limits (Phase 1.4 — cgroup v2)
// ---------------------------------------------------------------------------

/** Memory limit in MB for sandboxed processes (0 = unlimited) */
export const SANDBOX_MAX_MEMORY_MB = parseIntEnv("SANDBOX_MAX_MEMORY_MB", 1024, { min: 0, max: 65536 });

/** CPU quota percentage for sandboxed processes (0 = unlimited) */
export const SANDBOX_MAX_CPU_QUOTA = parseIntEnv("SANDBOX_MAX_CPU_QUOTA", 50, { min: 0, max: 100 });

/** Maximum number of processes/PIDs inside sandbox (0 = unlimited) */
export const SANDBOX_MAX_PIDS = parseIntEnv("SANDBOX_MAX_PIDS", 200, { min: 0, max: 10000 });

/** Whether to allow network access inside bwrap (default: false) */
export const SANDBOX_ALLOW_NETWORK =
  process.env.SANDBOX_ALLOW_NETWORK === "true";

// ---------------------------------------------------------------------------
// Environment Variable Sanitization (Phase 1.2)
// ---------------------------------------------------------------------------

/**
 * Environment variable prefixes that are allowed inside the sandbox.
 * All others (API keys, credentials, etc.) are stripped.
 */
const SANDBOX_ALLOWED_ENV_PREFIXES = [
  // PATH is intentionally excluded from caller override — a crafted PATH like
  // /mnt/workspace/malicious-bin: could shadow system commands with trojanized binaries.
  // The hardened default PATH is always used (set in sanitizeEnv).
  "HOME",
  "TERM",
  "LANG",
  "LC_ALL",
  "LC_",
  // NODE_ prefix is intentionally excluded — NODE_OPTIONS can be used for
  // code execution via --require, which is a sandbox escape vector.
  // NODE_PATH is also excluded — it can redirect module resolution.
  // NPM_ prefix is intentionally excluded — NPM_CONFIG_SCRIPT_SHELL can override
  // the shell used by npm lifecycle scripts, providing a sandbox escape vector.
  // Only specific safe npm config vars are allowlisted below.
  "NPM_CONFIG_REGISTRY",
  "NPM_CONFIG_CACHE",
  "npm_config_registry",
  "npm_config_cache",
  "PYTHONPATH",
  // PIP_ prefix is intentionally excluded — PIP_EXECUTABLE can redirect pip
  // to execute arbitrary binaries, and PIP_INDEX_URL/PIP_EXTRA_INDEX_URL can
  // point to malicious package indices serving trojanized packages.
  // Only specific safe pip config vars are allowlisted below.
  "PIP_NO_CACHE_DIR",
  "PIP_DISABLE_PIP_VERSION_CHECK",
  "PIP_NO_BUILD_ISOLATION",
  "PIP_NO_WARN_SCRIPT_LOCATION",
  "VIRTUAL_ENV",
  "JAVA_HOME",
  "GOPATH",
  "CARGO_HOME",
  "RUSTUP_HOME",
  // GOFLAGS is intentionally excluded — the -exec flag can execute arbitrary
  // programs during go build/test, which is a sandbox escape vector.
  "TZ",
  "TMPDIR",
  // LESSOPEN/LESSCLOSE are intentionally excluded — LESSOPEN can execute
  // arbitrary commands via the pipe prefix (LESSOPEN=|/malicious/binary),
  // which is a sandbox escape vector (CVE-2004-0259 class).
];

export function sanitizeEnv(
  env: Record<string, string> | undefined,
): Record<string, string> {
  const clean: Record<string, string> = {
    PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    HOME: "/mnt/workspace",
    TERM: "xterm-256color",
    // Force npm/yarn to skip lifecycle scripts (preinstall/postinstall/etc.)
    // which can execute arbitrary shell commands and bypass the command filter.
    // Developers who need lifecycle scripts can set SANDBOX_ALLOW_NPM_SCRIPTS=true.
    ...(process.env.SANDBOX_ALLOW_NPM_SCRIPTS !== "true" ? {
      npm_config_ignore_scripts: "true",
    } : {}),
  };

  if (env) {
    for (const key of SANDBOX_ALLOWED_ENV_PREFIXES) {
      if (key.endsWith("_")) {
        // Prefix match for patterns like LC_, NODE_
        for (const [k, v] of Object.entries(env)) {
          if (k.startsWith(key)) clean[k] = v;
        }
      } else {
        if (env[key] !== undefined) clean[key] = env[key];
      }
    }
  }

  return clean;
}

// ---------------------------------------------------------------------------
// File Size Enforcement (Phase 1.1)
// ---------------------------------------------------------------------------

/**
 * Enforce that content does not exceed SANDBOX_MAX_FILE_SIZE.
 * Call before any write operation.
 */
export function enforceFileSize(content: string, label: string): void {
  const size = Buffer.byteLength(content, "utf-8");
  if (size > SANDBOX_MAX_FILE_SIZE) {
    auditFileSizeExceeded(label, size, SANDBOX_MAX_FILE_SIZE);
    throw new Error(
      `[Sandbox] ${label} exceeds maximum file size of ${SANDBOX_MAX_FILE_SIZE / 1024 / 1024}MB. ` +
        `Attempted: ${(size / 1024 / 1024).toFixed(1)}MB.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Whether the current mode uses bwrap */
export function isBwrapMode(): boolean {
  return SANDBOX_MODE === "bwrap" || SANDBOX_MODE === "full";
}

/** Whether sandbox is enabled at all */
export function isSandboxEnabled(): boolean {
  return SANDBOX_MODE !== "off";
}

/**
 * Validate that required dependencies are available for the configured mode.
 * Call this at application startup — throws if requirements are not met.
 */
export function validateSandboxRequirements(): void {
  if (SANDBOX_MODE === "off") {
    console.warn(
      `[Sandbox] WARNING: SANDBOX_MODE="off" — the agent has unrestricted host access. ` +
      `This should NEVER be used in production or with untrusted input.`,
    );
    return;
  }
  if (SANDBOX_MODE === "local") {
    console.warn(
      `[Sandbox] SANDBOX_MODE="local" — using path validation + command filtering only. ` +
      `No process isolation. Consider using "full" mode for stronger security.`,
    );
    return;
  }
  if (isBwrapMode() && !isBwrapAvailable()) {
    throw new Error(
      `[Sandbox] SANDBOX_MODE="${SANDBOX_MODE}" requires bubblewrap (bwrap) but it is not installed.\n` +
        `  Options:\n` +
        `  1. Install bwrap:  sudo apt install bubblewrap\n` +
        `  2. Downgrade mode: set SANDBOX_MODE=local in .env (path validation only, weaker isolation)\n` +
        `  3. Disable:        set SANDBOX_MODE=off in .env (NOT recommended)`,
    );
  }
}
