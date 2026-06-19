/**
 * MCP OAuth Storage Module
 *
 * Handles storage of OAuth credentials, tokens, client information,
 * and PKCE state for MCP servers.
 *
 * Storage location: ~/.pi-webui/mcp-oauth/sha256-<server-hash>/tokens.json
 */

import { createHash, randomUUID } from "crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, openSync, closeSync, constants, renameSync, unlinkSync } from "fs";
import { join } from "path";
import { getPiWebHome } from "./workspace-manager.js";
import { checkPollutionKeys } from "./input-validation.js";

export interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
}

export interface StoredClientInfo {
  clientId: string;
  clientSecret?: string;
  clientIdIssuedAt?: number;
  clientSecretExpiresAt?: number;
  redirectUris?: string[];
}

export interface AuthEntry {
  tokens?: StoredTokens;
  clientInfo?: StoredClientInfo;
  codeVerifier?: string;
  oauthState?: string;
  serverUrl?: string;
}

function getAuthBaseDir(): string {
  return join(getPiWebHome(), "mcp-oauth");
}

function getServerDir(serverName: string): string {
  const storageKey = createHash("sha256").update(serverName, "utf8").digest("hex");
  return join(getAuthBaseDir(), `sha256-${storageKey}`);
}

export function getAuthEntryFilePath(serverName: string): string {
  return join(getServerDir(serverName), "tokens.json");
}

function ensureServerDir(serverName: string): void {
  const dir = getServerDir(serverName);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function readAuthEntry(serverName: string): AuthEntry | undefined {
  const filePath = getAuthEntryFilePath(serverName);
  try {
    if (!existsSync(filePath)) return undefined;
    const data = readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(data) as AuthEntry;
    if (checkPollutionKeys(parsed, "")) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

function writeAuthEntry(serverName: string, entry: AuthEntry): void {
  ensureServerDir(serverName);
  const filePath = getAuthEntryFilePath(serverName);
  const content = JSON.stringify(entry, null, 2);
  // Atomic write: temp file + rename, with O_NOFOLLOW symlink protection
  const dir = getServerDir(serverName);
  const tmpPath = join(dir, `tokens-${randomUUID()}.tmp`);
  const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(fd, content, "utf-8");
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmpPath, filePath);
  } catch {
    try { unlinkSync(tmpPath); } catch { /* ignore */ }
    // Fallback: O_NOFOLLOW-protected direct write
    const fd2 = openSync(filePath, constants.O_WRONLY | constants.O_TRUNC | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
    try {
      writeFileSync(fd2, content, "utf-8");
    } finally {
      closeSync(fd2);
    }
  }
}

export function getAuthEntry(serverName: string): AuthEntry | undefined {
  return readAuthEntry(serverName);
}

export function getAuthForUrl(serverName: string, serverUrl: string): AuthEntry | undefined {
  const entry = getAuthEntry(serverName);
  if (!entry?.serverUrl || entry.serverUrl !== serverUrl) return undefined;
  return entry;
}

export function saveAuthEntry(serverName: string, entry: AuthEntry, serverUrl?: string): void {
  if (serverUrl) entry.serverUrl = serverUrl;
  writeAuthEntry(serverName, entry);
}

export function updateTokens(serverName: string, tokens: StoredTokens, serverUrl?: string): void {
  const entry = getAuthEntry(serverName) ?? {};
  if (serverUrl && entry.serverUrl !== serverUrl) {
    delete entry.clientInfo;
    delete entry.codeVerifier;
    delete entry.oauthState;
  }
  entry.tokens = tokens;
  saveAuthEntry(serverName, entry, serverUrl);
}

export function updateClientInfo(
  serverName: string,
  clientInfo: StoredClientInfo,
  serverUrl?: string,
): void {
  const entry = getAuthEntry(serverName) ?? {};
  if (serverUrl && entry.serverUrl !== serverUrl) {
    delete entry.tokens;
    delete entry.codeVerifier;
    delete entry.oauthState;
  }
  entry.clientInfo = clientInfo;
  saveAuthEntry(serverName, entry, serverUrl);
}

export function updateCodeVerifier(serverName: string, codeVerifier: string, serverUrl?: string): void {
  const entry = getAuthEntry(serverName) ?? {};
  if (serverUrl && entry.serverUrl !== serverUrl) {
    delete entry.tokens;
    delete entry.clientInfo;
    delete entry.oauthState;
  }
  entry.codeVerifier = codeVerifier;
  saveAuthEntry(serverName, entry, serverUrl);
}

export function clearCodeVerifier(serverName: string): void {
  const entry = getAuthEntry(serverName);
  if (entry) {
    delete entry.codeVerifier;
    saveAuthEntry(serverName, entry);
  }
}

export function updateOAuthState(serverName: string, state: string, serverUrl?: string): void {
  const entry = getAuthEntry(serverName) ?? {};
  if (serverUrl && entry.serverUrl !== serverUrl) {
    delete entry.tokens;
    delete entry.clientInfo;
    delete entry.codeVerifier;
  }
  entry.oauthState = state;
  saveAuthEntry(serverName, entry, serverUrl);
}

export function getOAuthState(serverName: string): string | undefined {
  return getAuthEntry(serverName)?.oauthState;
}

export function clearOAuthState(serverName: string): void {
  const entry = getAuthEntry(serverName);
  if (entry) {
    delete entry.oauthState;
    saveAuthEntry(serverName, entry);
  }
}

export function isTokenExpired(serverName: string): boolean | null {
  const entry = getAuthEntry(serverName);
  if (!entry?.tokens) return null;
  if (!entry.tokens.expiresAt) return false;
  return entry.tokens.expiresAt < Date.now() / 1000;
}

export function hasStoredTokens(serverName: string): boolean {
  return !!getAuthEntry(serverName)?.tokens;
}

export function clearAllCredentials(serverName: string): void {
  const filePath = getAuthEntryFilePath(serverName);
  if (existsSync(filePath)) {
    const fd = openSync(filePath, constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW);
    try {
      writeFileSync(fd, "{}", "utf-8");
    } finally {
      closeSync(fd);
    }
  }
  const dir = getServerDir(serverName);
  if (existsSync(dir)) {
    try { rmSync(dir, { recursive: true }); } catch { /* not empty */ }
  }
}

export function clearClientInfo(serverName: string): void {
  const entry = getAuthEntry(serverName);
  if (entry) {
    delete entry.clientInfo;
    saveAuthEntry(serverName, entry);
  }
}

export function clearTokens(serverName: string): void {
  const entry = getAuthEntry(serverName);
  if (entry) {
    delete entry.tokens;
    saveAuthEntry(serverName, entry);
  }
}
