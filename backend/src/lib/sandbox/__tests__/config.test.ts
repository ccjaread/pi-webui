import { describe, it, expect } from "vitest";
import { sanitizeEnv, enforceFileSize, SANDBOX_MAX_FILE_SIZE } from "../config.js";

describe("sanitizeEnv", () => {
  it("provides safe defaults when no env is given", () => {
    const result = sanitizeEnv(undefined);
    expect(result.PATH).toBe("/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
    expect(result.HOME).toBe("/mnt/workspace");
    expect(result.TERM).toBe("xterm-256color");
  });

  it("provides safe defaults when empty env is given", () => {
    const result = sanitizeEnv({});
    expect(result.PATH).toBe("/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
  });

  it("passes through allowed environment variables", () => {
    const result = sanitizeEnv({
      HOME: "/custom/home",
      TERM: "vt100",
      LANG: "en_US.UTF-8",
      TZ: "UTC",
      TMPDIR: "/custom-tmp",
      PYTHONPATH: "/python/lib",
      VIRTUAL_ENV: "/venv",
      JAVA_HOME: "/java",
      GOPATH: "/go",
      CARGO_HOME: "/cargo",
      RUSTUP_HOME: "/rustup",
    });
    // PATH should always be the hardened default, never overridden by caller
    expect(result.PATH).toBe("/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
    expect(result.HOME).toBe("/custom/home");
    expect(result.TERM).toBe("vt100");
    expect(result.LANG).toBe("en_US.UTF-8");
    expect(result.TZ).toBe("UTC");
    expect(result.PYTHONPATH).toBe("/python/lib");
    expect(result.VIRTUAL_ENV).toBe("/venv");
    expect(result.JAVA_HOME).toBe("/java");
    expect(result.GOPATH).toBe("/go");
  });

  it("strips API keys and secrets", () => {
    const result = sanitizeEnv({
      API_KEY: "secret-key-12345",
      OPENAI_API_KEY: "sk-abc123",
      ANTHROPIC_API_KEY: "sk-ant-xyz",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      DATABASE_URL: "postgres://user:pass@host/db",
      PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----",
      AUTH_TOKEN: "bearer-token-xyz",
    });
    expect(result.API_KEY).toBeUndefined();
    expect(result.OPENAI_API_KEY).toBeUndefined();
    expect(result.ANTHROPIC_API_KEY).toBeUndefined();
    expect(result.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(result.DATABASE_URL).toBeUndefined();
    expect(result.PRIVATE_KEY).toBeUndefined();
    expect(result.AUTH_TOKEN).toBeUndefined();
  });

  it("strips NODE_OPTIONS (sandbox escape via --require)", () => {
    const result = sanitizeEnv({
      NODE_OPTIONS: "--require /malicious/module.js",
    });
    expect(result.NODE_OPTIONS).toBeUndefined();
  });

  it("strips all NODE_ vars including NODE_PATH", () => {
    const result = sanitizeEnv({
      NODE_PATH: "/safe/modules",
      NODE_ENV: "production",
      NODE_OPTIONS: "--require /evil",
      NODE_TLS_REJECT_UNAUTHORIZED: "0",
    });
    expect(result.NODE_PATH).toBeUndefined();
    expect(result.NODE_ENV).toBeUndefined();
    expect(result.NODE_OPTIONS).toBeUndefined();
    expect(result.NODE_TLS_REJECT_UNAUTHORIZED).toBeUndefined();
  });

  it("allows LC_ prefix pattern matching", () => {
    const result = sanitizeEnv({
      LC_ALL: "en_US.UTF-8",
      LC_CTYPE: "UTF-8",
      LC_MESSAGES: "C",
      LC_TIME: "en_US",
    });
    expect(result.LC_ALL).toBe("en_US.UTF-8");
    expect(result.LC_CTYPE).toBe("UTF-8");
    expect(result.LC_MESSAGES).toBe("C");
    expect(result.LC_TIME).toBe("en_US");
  });

  it("allows specific safe NPM config vars", () => {
    const result = sanitizeEnv({
      NPM_CONFIG_REGISTRY: "https://registry.npmjs.org",
      NPM_CONFIG_CACHE: "/tmp/npm-cache",
      npm_config_registry: "https://registry.npmjs.org",
      npm_config_cache: "/tmp/npm-cache",
    });
    expect(result.NPM_CONFIG_REGISTRY).toBe("https://registry.npmjs.org");
    expect(result.NPM_CONFIG_CACHE).toBe("/tmp/npm-cache");
    expect(result.npm_config_registry).toBe("https://registry.npmjs.org");
    expect(result.npm_config_cache).toBe("/tmp/npm-cache");
  });

  it("strips NPM_CONFIG_SCRIPT_SHELL (sandbox escape via shell override)", () => {
    const result = sanitizeEnv({
      NPM_CONFIG_SCRIPT_SHELL: "/malicious/shell",
    });
    expect(result.NPM_CONFIG_SCRIPT_SHELL).toBeUndefined();
  });

  it("strips unsafe npm config vars", () => {
    const result = sanitizeEnv({
      npm_config_user_agent: "npm/10.0.0",
      npm_config_node_gyp: "/evil/gyp",
    });
    expect(result.npm_config_user_agent).toBeUndefined();
    expect(result.npm_config_node_gyp).toBeUndefined();
  });

  it("allows specific safe PIP config vars", () => {
    const result = sanitizeEnv({
      PIP_NO_CACHE_DIR: "1",
      PIP_DISABLE_PIP_VERSION_CHECK: "1",
      PIP_NO_BUILD_ISOLATION: "1",
      PIP_NO_WARN_SCRIPT_LOCATION: "1",
    });
    expect(result.PIP_NO_CACHE_DIR).toBe("1");
    expect(result.PIP_DISABLE_PIP_VERSION_CHECK).toBe("1");
    expect(result.PIP_NO_BUILD_ISOLATION).toBe("1");
    expect(result.PIP_NO_WARN_SCRIPT_LOCATION).toBe("1");
  });

  it("strips PIP_EXECUTABLE (sandbox escape via binary redirect)", () => {
    const result = sanitizeEnv({
      PIP_EXECUTABLE: "/malicious/pip",
    });
    expect(result.PIP_EXECUTABLE).toBeUndefined();
  });

  it("strips PIP_INDEX_URL (supply-chain attack vector)", () => {
    const result = sanitizeEnv({
      PIP_INDEX_URL: "https://evil.com/pypi",
      PIP_EXTRA_INDEX_URL: "https://evil.com/extra",
      PIP_TRUSTED_HOSTS: "evil.com",
    });
    expect(result.PIP_INDEX_URL).toBeUndefined();
    expect(result.PIP_EXTRA_INDEX_URL).toBeUndefined();
    expect(result.PIP_TRUSTED_HOSTS).toBeUndefined();
  });

  it("strips unknown env prefixes completely", () => {
    const result = sanitizeEnv({
      MY_CUSTOM_VAR: "value",
      DEBUG: "true",
      VERBOSE: "1",
      HTTP_PROXY: "http://proxy:8080",
      HTTPS_PROXY: "http://proxy:8080",
    });
    expect(result.MY_CUSTOM_VAR).toBeUndefined();
    expect(result.DEBUG).toBeUndefined();
    expect(result.HTTP_PROXY).toBeUndefined();
    expect(result.HTTPS_PROXY).toBeUndefined();
  });

  it("strips GOFLAGS (sandbox escape via -exec flag)", () => {
    const result = sanitizeEnv({
      GOFLAGS: "-exec=/malicious/binary",
    });
    expect(result.GOFLAGS).toBeUndefined();
  });

  it("strips LESSOPEN (arbitrary command execution via pipe prefix)", () => {
    const result = sanitizeEnv({
      LESSOPEN: "|/malicious/binary %s",
      LESSCLOSE: "/malicious/close %s",
    });
    expect(result.LESSOPEN).toBeUndefined();
    expect(result.LESSCLOSE).toBeUndefined();
  });

  it("ignores caller PATH override (uses hardened default)", () => {
    const result = sanitizeEnv({
      PATH: "/mnt/workspace/malicious-bin:/usr/bin",
    });
    expect(result.PATH).toBe("/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
  });

  it("preserves defaults when env omits safe keys", () => {
    const result = sanitizeEnv({ LANG: "C" });
    expect(result.PATH).toBe("/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
    expect(result.HOME).toBe("/mnt/workspace");
    expect(result.LANG).toBe("C");
  });

  it("never returns more keys than defaults plus matched safe keys", () => {
    const envWith50Secrets: Record<string, string> = {};
    for (let i = 0; i < 50; i++) {
      envWith50Secrets[`SECRET_${i}`] = `secret-value-${i}`;
    }
    envWith50Secrets.PATH = "/malicious/bin";
    const result = sanitizeEnv(envWith50Secrets);
    const keys = Object.keys(result);
    // Should only contain the hardened defaults: PATH, HOME, TERM, npm_config_ignore_scripts
    for (const key of keys) {
      expect(
        key === "PATH" || key === "HOME" || key === "TERM" || key === "npm_config_ignore_scripts",
        `Unexpected key in sanitized env: ${key}`,
      ).toBe(true);
    }
    // npm lifecycle scripts should be disabled by default
    expect(result.npm_config_ignore_scripts).toBe("true");
    // PATH must be the hardened default, not the caller's value
    expect(result.PATH).toBe("/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin");
  });
});

describe("enforceFileSize", () => {
  it("allows content within the size limit", () => {
    // Small content should pass without throwing
    expect(() => enforceFileSize("hello world", "test.txt")).not.toThrow();
  });

  it("rejects content exceeding the size limit", () => {
    // Create content larger than SANDBOX_MAX_FILE_SIZE
    const oversize = "x".repeat(SANDBOX_MAX_FILE_SIZE + 1);
    expect(() => enforceFileSize(oversize, "big.txt")).toThrow(/exceeds maximum file size/);
  });

  it("rejects multi-byte content that exceeds byte limit", () => {
    // Multi-byte characters: each emoji is 4 bytes in UTF-8
    const count = Math.floor(SANDBOX_MAX_FILE_SIZE / 4) + 1;
    const oversize = "😀".repeat(count);
    expect(() => enforceFileSize(oversize, "emoji.txt")).toThrow(/exceeds maximum file size/);
  });

  it("allows content exactly at the size limit", () => {
    const exact = "x".repeat(SANDBOX_MAX_FILE_SIZE);
    expect(() => enforceFileSize(exact, "exact.txt")).not.toThrow();
  });

  it("includes the file label in the error message", () => {
    const oversize = "x".repeat(SANDBOX_MAX_FILE_SIZE + 1);
    try {
      enforceFileSize(oversize, "my-important-file.ts");
      expect.unreachable("Should have thrown");
    } catch (err) {
      expect((err as Error).message).toContain("my-important-file.ts");
    }
  });
});
