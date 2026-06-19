import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync, openSync, closeSync, constants } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import { getPiWebHome } from "./workspace-manager.js";
import { checkPollutionKeys } from "./input-validation.js";

export type McpTransportType = "stdio" | "sse" | "streamable-http";

export interface McpOAuthSettings {
  grantType?: "authorization_code" | "client_credentials";
  clientId?: string;
  clientSecret?: string;
  scope?: string;
  redirectUri?: string;
  clientName?: string;
  clientUri?: string;
}

export interface McpServerConfig {
  name: string;
  transportType: McpTransportType;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled: boolean;
  lifecycle?: "keep-alive" | "lazy" | "eager";
  idleTimeout?: number;
  exposeResources?: boolean;
  auth?: "oauth" | "bearer" | false;
  bearerToken?: string;
  bearerTokenEnv?: string;
  oauth?: McpOAuthSettings;
}

interface McpServersRegistry {
  version: number;
  servers: McpServerConfig[];
}

function getMcpConfigPath(): string {
  return join(getPiWebHome(), "mcp-servers.json");
}

function ensureDir(): void {
  mkdirSync(getPiWebHome(), { recursive: true });
}

export function loadMcpServers(): McpServerConfig[] {
  const filePath = getMcpConfigPath();
  if (!existsSync(filePath)) {
    return [];
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf-8")) as McpServersRegistry;
    if (checkPollutionKeys(raw, "")) return [];
    return Array.isArray(raw.servers) ? raw.servers : [];
  } catch {
    return [];
  }
}

function safeWriteFileSync(filePath: string, content: string): void {
  const fd = openSync(filePath, constants.O_WRONLY | constants.O_TRUNC | constants.O_CREAT | constants.O_NOFOLLOW, 0o644);
  try {
    writeFileSync(fd, content, "utf-8");
  } finally {
    closeSync(fd);
  }
}

export function saveMcpServers(servers: McpServerConfig[]): void {
  ensureDir();
  const registry: McpServersRegistry = { version: 1, servers };
  const configPath = getMcpConfigPath();
  const content = JSON.stringify(registry, null, 2);
  // Atomic write: write to temp file then rename to prevent corruption on crash
  const tmpPath = join(getPiWebHome(), `mcp-servers-${randomUUID()}.tmp`);
  const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
  try {
    writeFileSync(fd, content, "utf-8");
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmpPath, configPath);
  } catch {
    // renameSync may fail across devices; fall back to direct write
    try { unlinkSync(tmpPath); } catch { /* ignore */ }
    safeWriteFileSync(configPath, content);
  }
}

export function getMcpServer(name: string): McpServerConfig | null {
  return loadMcpServers().find((s) => s.name === name) ?? null;
}

// ---------------------------------------------------------------------------
// Config mutex: prevents concurrent read-modify-write from clobbering
// ---------------------------------------------------------------------------

let configLock: Promise<void> = Promise.resolve();

function withConfigLock<T>(fn: () => T): Promise<T> {
  const prev = configLock;
  let release!: () => void;
  const next = new Promise<void>((r) => { release = r; });
  configLock = next;
  return prev.then(() => {
    try {
      return fn();
    } finally {
      release();
      if (configLock === next) configLock = Promise.resolve();
    }
  });
}

export async function upsertMcpServer(config: McpServerConfig): Promise<void> {
  return withConfigLock(() => {
    const servers = loadMcpServers();
    const idx = servers.findIndex((s) => s.name === config.name);
    if (idx >= 0) {
      servers[idx] = config;
    } else {
      servers.push(config);
    }
    saveMcpServers(servers);
  });
}

export async function deleteMcpServer(name: string): Promise<boolean> {
  return withConfigLock(() => {
    const servers = loadMcpServers();
    const idx = servers.findIndex((s) => s.name === name);
    if (idx === -1) return false;
    servers.splice(idx, 1);
    saveMcpServers(servers);
    return true;
  });
}
