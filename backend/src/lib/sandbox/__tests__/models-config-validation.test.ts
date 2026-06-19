import { describe, it, expect } from "vitest";

// Test the validation logic from models-config independently.
// We duplicate the validation function here to avoid importing the route module.

function validateModelsConfig(body: unknown): { valid: boolean; error?: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, error: "Body must be a JSON object" };
  }

  const config = body as Record<string, unknown>;
  const providers = config.providers;

  if (providers !== undefined) {
    if (typeof providers !== "object" || Array.isArray(providers)) {
      return { valid: false, error: "'providers' must be an object" };
    }

    for (const [name, provider] of Object.entries(providers as Record<string, unknown>)) {
      if (!provider || typeof provider !== "object" || Array.isArray(provider)) {
        return { valid: false, error: `Provider '${name}' must be an object` };
      }
      const p = provider as Record<string, unknown>;
      if (p.baseUrl !== undefined) {
        if (typeof p.baseUrl !== "string") {
          return { valid: false, error: `Provider '${name}' baseUrl must be a string` };
        }
        try {
          const url = new URL(p.baseUrl);
          if (url.protocol !== "http:" && url.protocol !== "https:") {
            return { valid: false, error: `Provider '${name}' baseUrl must use http: or https: protocol, got '${url.protocol}'` };
          }
        } catch {
          return { valid: false, error: `Provider '${name}' baseUrl is not a valid URL` };
        }
      }
    }
  }

  return { valid: true };
}

describe("models-config validation", () => {
  it("accepts a valid config with HTTPS provider", () => {
    const result = validateModelsConfig({
      providers: {
        openai: { baseUrl: "https://api.openai.com/v1", apiKey: "sk-xxx" },
      },
    });
    expect(result.valid).toBe(true);
  });

  it("accepts a valid config with HTTP provider (local server)", () => {
    const result = validateModelsConfig({
      providers: {
        ollama: { baseUrl: "http://localhost:11434" },
      },
    });
    expect(result.valid).toBe(true);
  });

  it("accepts a config without providers", () => {
    const result = validateModelsConfig({ someOtherKey: "value" });
    expect(result.valid).toBe(true);
  });

  it("accepts an empty object", () => {
    const result = validateModelsConfig({});
    expect(result.valid).toBe(true);
  });

  it("rejects non-object body (array)", () => {
    const result = validateModelsConfig([{ providers: {} }]);
    expect(result.valid).toBe(false);
    expect(result.error).toContain("JSON object");
  });

  it("rejects non-object body (string)", () => {
    const result = validateModelsConfig("bad");
    expect(result.valid).toBe(false);
  });

  it("rejects providers as an array", () => {
    const result = validateModelsConfig({ providers: [] });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("'providers' must be an object");
  });

  it("rejects a provider that is not an object", () => {
    const result = validateModelsConfig({
      providers: { evil: "not an object" },
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("must be an object");
  });

  it("rejects file:// URLs", () => {
    const result = validateModelsConfig({
      providers: { evil: { baseUrl: "file:///etc/passwd" } },
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("http: or https:");
  });

  it("rejects data: URLs", () => {
    const result = validateModelsConfig({
      providers: { evil: { baseUrl: "data:text/html,<script>alert(1)</script>" } },
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("http: or https:");
  });

  it("rejects javascript: URLs", () => {
    const result = validateModelsConfig({
      providers: { evil: { baseUrl: "javascript:alert(1)" } },
    });
    expect(result.valid).toBe(false);
  });

  it("rejects invalid URL strings", () => {
    const result = validateModelsConfig({
      providers: { bad: { baseUrl: "not a url at all" } },
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("not a valid URL");
  });

  it("rejects non-string baseUrl", () => {
    const result = validateModelsConfig({
      providers: { bad: { baseUrl: 42 } },
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain("must be a string");
  });

  it("accepts provider without baseUrl", () => {
    const result = validateModelsConfig({
      providers: { openai: { apiKey: "sk-xxx" } },
    });
    expect(result.valid).toBe(true);
  });
});
