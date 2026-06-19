import { scrypt, randomBytes, timingSafeEqual, createHmac } from "node:crypto";
import type { IDataStore } from "./db/index.js";

const SCRYPT_KEYLEN = 32;
const SCRYPT_COST = 16384;

export function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT_KEYLEN, { cost: SCRYPT_COST }, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${salt}:${derivedKey.toString("hex")}`);
    });
  });
}

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hashHex] = stored.split(":");
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT_KEYLEN, { cost: SCRYPT_COST }, (err, derivedKey) => {
      if (err) return reject(err);
      const derived = Buffer.from(hashHex, "hex");
      resolve(derivedKey.length === derived.length && timingSafeEqual(derivedKey, derived));
    });
  });
}

let _jwtSecret: string | null = null;

function getJwtSecret(): string {
  if (_jwtSecret) return _jwtSecret;
  _jwtSecret = process.env.JWT_SECRET ?? "";
  if (!_jwtSecret) {
    _jwtSecret = randomBytes(32).toString("hex");
    console.warn(
      "[Auth] WARNING: JWT_SECRET is not set — using a random secret. Tokens will not survive server restarts.\n" +
      "[Auth] Set JWT_SECRET environment variable for production use.",
    );
  }
  return _jwtSecret;
}

export interface JwtPayload {
  userId: string;
  username: string;
  role: "admin" | "user";
  iat: number;
  exp: number;
}

function base64UrlEncode(data: string): string {
  return Buffer.from(data).toString("base64url");
}

function base64UrlDecode(str: string): string {
  return Buffer.from(str, "base64url").toString("utf-8");
}

export function createToken(payload: { userId: string; username: string; role: "admin" | "user" }): string {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + 7 * 24 * 60 * 60; // 7 days
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64UrlEncode(JSON.stringify({ ...payload, iat, exp }));
  const signature = createHmac("sha256", getJwtSecret()).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token: string): JwtPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [header, body, signature] = parts;
  const expected = createHmac("sha256", getJwtSecret()).update(`${header}.${body}`).digest("base64url");

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const payload = JSON.parse(base64UrlDecode(body)) as JwtPayload;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function checkAndFreezeExpiredUser(store: IDataStore, userId: string): Promise<boolean> {
  const user = await store.getUserById(userId);
  if (!user) return false;
  if (user.expires_at && new Date(user.expires_at) < new Date()) {
    await store.updateUser(userId, { is_active: 0 });
    return true;
  }
  return false;
}

export async function initializeAdminUser(store: IDataStore): Promise<void> {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) return;

  const existing = await store.getUserByUsername(username);
  if (existing) {
    if (existing.role !== "admin") {
      await store.updateUser(existing.id, { role: "admin" });
      console.log(`[Auth] User '${username}' promoted to admin.`);
    }
    return;
  }

  await store.createUser({ username, password, role: "admin" });
  console.log(`[Auth] Admin user '${username}' created.`);
}

export async function initializeLegacyMigration(store: IDataStore): Promise<void> {
  const username = process.env.ADMIN_USERNAME;
  if (!username) return;

  const admin = await store.getUserByUsername(username);
  if (!admin) return;

  // Migrate existing workspaces from workspaces.json
  try {
    const { getPiWebHome } = await import("./workspace-manager.js");
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const registryPath = join(getPiWebHome(), "workspaces.json");
    let workspaceIds: string[] = [];
    try {
      const raw = readFileSync(registryPath, "utf-8");
      const registry = JSON.parse(raw);
      workspaceIds = (registry.workspaces ?? []).map((w: { workspaceId: string }) => w.workspaceId);
    } catch {
      // No existing workspaces file
    }

    for (const wsId of workspaceIds) {
      await store.addWorkspaceToUser(admin.id, wsId);
    }
    if (workspaceIds.length > 0) {
      console.log(`[Auth] Migrated ${workspaceIds.length} workspace(s) to admin user.`);
    }
  } catch (err) {
    console.error("[Auth] Workspace migration error:", (err as Error).message);
  }
}
