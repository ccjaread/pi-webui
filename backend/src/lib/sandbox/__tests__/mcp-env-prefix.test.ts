import { describe, it, expect } from "vitest";

// Test the MCP_SAFE_ENV_PREFIXES matching logic
// This validates that prefix entries end with _ to correctly match env vars.

const MCP_SAFE_ENV_PREFIXES = new Set([
  "TERM", "LANG", "LC_ALL", "TZ", "TMPDIR",
  "NPM_CONFIG_", "npm_config_", "PYTHONPATH", "PIP_",
  "VIRTUAL_ENV", "JAVA_HOME", "GOPATH", "CARGO_HOME", "RUSTUP_HOME",
]);

function isSafeEnvVar(name: string): boolean {
  return MCP_SAFE_ENV_PREFIXES.has(name) ||
    [...MCP_SAFE_ENV_PREFIXES].some((p) => p.endsWith("_") && name.startsWith(p));
}

describe("MCP env prefix matching", () => {
  it("matches exact env var names", () => {
    expect(isSafeEnvVar("TERM")).toBe(true);
    expect(isSafeEnvVar("LANG")).toBe(true);
    expect(isSafeEnvVar("LC_ALL")).toBe(true);
    expect(isSafeEnvVar("TZ")).toBe(true);
    expect(isSafeEnvVar("TMPDIR")).toBe(true);
    expect(isSafeEnvVar("PYTHONPATH")).toBe(true);
    expect(isSafeEnvVar("VIRTUAL_ENV")).toBe(true);
    expect(isSafeEnvVar("JAVA_HOME")).toBe(true);
    expect(isSafeEnvVar("GOPATH")).toBe(true);
    expect(isSafeEnvVar("CARGO_HOME")).toBe(true);
    expect(isSafeEnvVar("RUSTUP_HOME")).toBe(true);
  });

  it("matches NPM_CONFIG_ prefix", () => {
    expect(isSafeEnvVar("NPM_CONFIG_REGISTRY")).toBe(true);
    expect(isSafeEnvVar("NPM_CONFIG_CACHE")).toBe(true);
    expect(isSafeEnvVar("NPM_CONFIG_SCRIPT_SHELL")).toBe(true);
    expect(isSafeEnvVar("NPM_CONFIG_LOGLEVEL")).toBe(true);
  });

  it("matches npm_config_ prefix (lowercase)", () => {
    expect(isSafeEnvVar("npm_config_registry")).toBe(true);
    expect(isSafeEnvVar("npm_config_cache")).toBe(true);
    expect(isSafeEnvVar("npm_config_ignore_scripts")).toBe(true);
  });

  it("matches PIP_ prefix", () => {
    expect(isSafeEnvVar("PIP_NO_CACHE_DIR")).toBe(true);
    expect(isSafeEnvVar("PIP_DISABLE_PIP_VERSION_CHECK")).toBe(true);
    expect(isSafeEnvVar("PIP_INDEX_URL")).toBe(true);
  });

  it("rejects secrets and dangerous env vars", () => {
    expect(isSafeEnvVar("API_KEY")).toBe(false);
    expect(isSafeEnvVar("OPENAI_API_KEY")).toBe(false);
    expect(isSafeEnvVar("ANTHROPIC_API_KEY")).toBe(false);
    expect(isSafeEnvVar("DATABASE_URL")).toBe(false);
    expect(isSafeEnvVar("AWS_SECRET_ACCESS_KEY")).toBe(false);
    expect(isSafeEnvVar("PRIVATE_KEY")).toBe(false);
    expect(isSafeEnvVar("NODE_OPTIONS")).toBe(false);
    expect(isSafeEnvVar("NODE_PATH")).toBe(false);
    expect(isSafeEnvVar("PATH")).toBe(false);
    expect(isSafeEnvVar("HOME")).toBe(false);
    expect(isSafeEnvVar("LD_PRELOAD")).toBe(false);
    expect(isSafeEnvVar("LD_LIBRARY_PATH")).toBe(false);
  });

  it("rejects bare NPM_CONFIG without trailing var name", () => {
    // The prefix is NPM_CONFIG_ (with underscore), so bare "NPM_CONFIG"
    // won't match either exact or prefix check
    expect(isSafeEnvVar("NPM_CONFIG")).toBe(false);
  });
});
