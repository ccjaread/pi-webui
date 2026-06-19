import type { FastifyInstance } from "fastify";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync, openSync, closeSync, constants } from "fs";
import { join, dirname } from "path";
import { randomUUID } from "crypto";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { checkPollutionKeys } from "../lib/input-validation.js";

const MAX_SETTINGS_SIZE = 50 * 1024; // 50KB
const MAX_SETTING_KEY_LENGTH = 64;
const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function getSettingsPath(): string {
  return join(getAgentDir(), "settings.json");
}

function readSettings(): Record<string, unknown> {
  const path = getSettingsPath();
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (checkPollutionKeys(parsed, "")) return {};
    return parsed;
  } catch {
    return {};
  }
}

function writeSettings(data: Record<string, unknown>): void {
  const configPath = getSettingsPath();
  const dir = dirname(configPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const content = JSON.stringify(data, null, 2);
  const tmpPath = join(dir, `settings-${randomUUID()}.tmp`);
  const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
  try {
    writeFileSync(fd, content, "utf8");
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmpPath, configPath);
  } catch {
    try { unlinkSync(tmpPath); } catch { /* ignore */ }
    const fd2 = openSync(configPath, constants.O_WRONLY | constants.O_TRUNC | constants.O_CREAT | constants.O_NOFOLLOW, 0o644);
    try {
      writeFileSync(fd2, content, "utf8");
    } finally {
      closeSync(fd2);
    }
  }
}

// Simple in-process write lock to serialize read-modify-write cycles
let _writeLock: Promise<void> = Promise.resolve();

function withWriteLock<T>(fn: () => T): Promise<T> {
  let release: () => void;
  const prev = _writeLock;
  _writeLock = new Promise<void>((r) => { release = r; });
  return prev.then(() => fn()).finally(() => release!());
}

export function getDefaultToolNames(): string[] | undefined {
  const settings = readSettings();
  const names = settings.defaultToolNames;
  return Array.isArray(names) ? names : undefined;
}

export async function agentSettingsRoutes(fastify: FastifyInstance) {
  // GET /api/agent-settings
  fastify.get("/api/agent-settings", async (_request, reply) => {
    return reply.send(readSettings());
  });

  // PUT /api/agent-settings — merge with existing settings (write-locked)
  fastify.put("/api/agent-settings", async (request, reply) => {
    try {
      const body = request.body as Record<string, unknown>;

      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return reply.code(400).send({ error: "Body must be a JSON object" });
      }

      // Size guard
      const serialized = JSON.stringify(body);
      if (serialized.length > MAX_SETTINGS_SIZE) {
        return reply.code(413).send({ error: `Settings too large (${(serialized.length / 1024).toFixed(0)}KB). Maximum: ${MAX_SETTINGS_SIZE / 1024}KB.` });
      }

      // Validate key names: reject keys with special characters or excessive length
      for (const key of Object.keys(body)) {
        if (RESERVED_KEYS.has(key)) {
          return reply.code(400).send({ error: `Reserved key name: '${key}'` });
        }
        if (key.length > MAX_SETTING_KEY_LENGTH) {
          return reply.code(400).send({ error: `Setting key too long: '${key.slice(0, 20)}...'` });
        }
        if (!/^[a-zA-Z_][a-zA-Z0-9_.-]*$/.test(key)) {
          return reply.code(400).send({ error: `Invalid setting key: '${key}'` });
        }
      }

      // Recursive prototype pollution check for nested values
      const pollution = checkPollutionKeys(body, "");
      if (pollution) return reply.code(400).send({ error: pollution });

      return withWriteLock(() => {
        const current = readSettings();
        const merged = { ...current, ...body };
        writeSettings(merged);
        return reply.send({ success: true });
      });
    } catch (error) {
      request.log.error(error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });
}
