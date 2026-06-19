import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type, type TSchema } from "typebox";
import { basename, resolve } from "node:path";
import type { McpServerConfig } from "./mcp-config.js";
import { buildPathMappings, sanitizeOutput, type PathMapping } from "./virtual-paths.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type McpConnectionState = "idle" | "connecting" | "connected" | "error" | "needs-auth";

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServerStatus {
  name: string;
  state: McpConnectionState;
  transportType: McpServerConfig["transportType"];
  enabled: boolean;
  toolCount: number;
  tools: McpToolInfo[];
  error: string | null;
}

// ---------------------------------------------------------------------------
// JSON Schema → TypeBox conversion
// ---------------------------------------------------------------------------

function jsonSchemaToTypeBox(schema: Record<string, unknown>): TSchema {
  if (!schema || typeof schema !== "object") return Type.Any();

  const type = schema.type as string | undefined;

  if (schema.anyOf && Array.isArray(schema.anyOf)) {
    return Type.Union(schema.anyOf.map((s: Record<string, unknown>) => jsonSchemaToTypeBox(s)));
  }
  if (schema.oneOf && Array.isArray(schema.oneOf)) {
    return Type.Union(schema.oneOf.map((s: Record<string, unknown>) => jsonSchemaToTypeBox(s)));
  }

  if (schema.enum && Array.isArray(schema.enum)) {
    return Type.Unsafe({ ...schema });
  }

  switch (type) {
    case "string":
      return Type.String();
    case "number":
      return Type.Number();
    case "integer":
      return Type.Integer();
    case "boolean":
      return Type.Boolean();
    case "array": {
      const items = schema.items as Record<string, unknown> | undefined;
      return Type.Array(items ? jsonSchemaToTypeBox(items) : Type.Any());
    }
    case "object": {
      const props = schema.properties as Record<string, Record<string, unknown>> | undefined;
      const required = schema.required as string[] | undefined;
      if (!props) return Type.Record(Type.String(), Type.Any());
      const tbProps: Record<string, TSchema> = {};
      for (const [k, v] of Object.entries(props)) {
        tbProps[k] = jsonSchemaToTypeBox(v);
      }
      return Type.Object(tbProps, required ? { required } : {});
    }
    default:
      return Type.Any();
  }
}

// ---------------------------------------------------------------------------
// Env helpers
// ---------------------------------------------------------------------------

// Env var names that resolveEnvVars is allowed to resolve.
// Only allow non-sensitive env vars — prevents ${API_KEY}, ${DATABASE_URL} etc.
const RESOLVABLE_ENV_PREFIXES = [
  "MCP_", "NPM_CONFIG_", "npm_config_", "PIP_", "VIRTUAL_ENV",
  "JAVA_HOME", "GOPATH", "CARGO_HOME", "RUSTUP_HOME", "NODE_ENV",
];

function isResolvableEnvVar(name: string): boolean {
  return RESOLVABLE_ENV_PREFIXES.some((p) => name.startsWith(p));
}

function resolveEnvVars(value: string): string {
  return value
    .replace(/\$\{(\w+)\}/g, (_, name) => isResolvableEnvVar(name) ? (process.env[name] ?? "") : "")
    .replace(/\$env:(\w+)/g, (_, name) => isResolvableEnvVar(name) ? (process.env[name] ?? "") : "");
}

function resolveBearerToken(config: McpServerConfig): string | undefined {
  if (config.bearerToken !== undefined) {
    return resolveEnvVars(config.bearerToken);
  }
  if (config.bearerTokenEnv) {
    // Restrict to safe prefixes — prevent reading API_KEY, DATABASE_URL, etc.
    return isResolvableEnvVar(config.bearerTokenEnv) ? process.env[config.bearerTokenEnv] : undefined;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// MCP command whitelist
// ---------------------------------------------------------------------------

const MCP_ALLOWED_COMMANDS = (process.env.MCP_ALLOWED_COMMANDS ?? "").split(",").filter(Boolean);

const DEFAULT_ALLOWED_COMMANDS = new Set([
  "npx", "node", "python3", "python", "bun",
  // uvx is intentionally excluded — it fetches and executes arbitrary Python
  // packages from PyPI, providing a sandbox bypass equivalent to pip install.
  // docker is intentionally excluded — docker run/exec bypass the sandbox's
  // command filter and namespace isolation, allowing container escape vectors
  // including --privileged, --network=host, --pid=host, and -v mounts.
]);
// NOTE: npx executes arbitrary npm packages. It is included for convenience
// but operators can remove it by setting MCP_ALLOWED_COMMANDS explicitly.

function validateMcpCommand(command: string): { ok: boolean; reason?: string } {
  const base = basename(command);
  // If an absolute/relative path is provided, ensure it resolves to a binary
  // in a standard system location (not a user-writable directory like /mnt/workspace).
  // This prevents path traversal: /mnt/workspace/evil/npx would pass basename check.
  if (command.includes("/") || command.includes("\\")) {
    const resolved = resolve(command);
    // Allow only standard system binary paths
    const safePrefixes = ["/usr/bin/", "/usr/local/bin/", "/bin/", "/opt/"];
    if (!safePrefixes.some((p) => resolved.startsWith(p))) {
      return { ok: false, reason: `Command path "${resolved}" not in standard system binary directories. Use a bare command name instead.` };
    }
  }
  if (MCP_ALLOWED_COMMANDS.length === 0) {
    // No explicit whitelist: allow common safe commands only
    if (!DEFAULT_ALLOWED_COMMANDS.has(base)) {
      return { ok: false, reason: `Command "${base}" not in default allowed list. Set MCP_ALLOWED_COMMANDS env var to customize.` };
    }
    return { ok: true };
  }
  if (MCP_ALLOWED_COMMANDS.includes(base)) return { ok: true };
  return { ok: false, reason: `Allowed commands: ${MCP_ALLOWED_COMMANDS.join(", ")}` };
}

/**
 * Environment variable prefixes that are safe to pass to MCP child processes.
 * API keys, database URLs, and other secrets are excluded.
 */
const MCP_SAFE_ENV_PREFIXES = new Set([
  "TERM", "LANG", "LC_ALL", "TZ", "TMPDIR",
  "NPM_CONFIG_", "npm_config_", "PYTHONPATH", "PIP_",
  "VIRTUAL_ENV", "JAVA_HOME", "GOPATH", "CARGO_HOME", "RUSTUP_HOME",
]);

function sanitizeMcpEnv(baseEnv: Record<string, string>, cfgEnv?: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (MCP_SAFE_ENV_PREFIXES.has(k) || [...MCP_SAFE_ENV_PREFIXES].some((p) => p.endsWith("_") && k.startsWith(p))) {
      clean[k] = v;
    }
  }
  // Config-specified env vars with dangerous key filtering
  const DANGEROUS_ENV_KEYS = new Set([
    "LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES",
    "NODE_OPTIONS", "NODE_PATH", "PATH", "HOME", "IFS",
    "PYTHONSTARTUP", "BASH_ENV", "RUBYOPT", "PERL5OPT",
    "ENV",
  ]);
  if (cfgEnv) {
    for (const [k, v] of Object.entries(cfgEnv)) {
      if (DANGEROUS_ENV_KEYS.has(k)) continue;
      clean[k] = resolveEnvVars(v);
    }
  }
  return clean;
}

// ---------------------------------------------------------------------------
// McpConnection — wraps a single MCP server connection
// ---------------------------------------------------------------------------

type StatusListener = (status: McpConnectionState, error: string | null) => void;

class McpConnection {
  private client: Client | null = null;
  private _state: McpConnectionState = "idle";
  private _error: string | null = null;
  private _tools: McpToolInfo[] = [];
  private listeners = new Set<StatusListener>();
  private _lastUsedAt = Date.now();
  private _inFlight = 0;

  constructor(public readonly config: McpServerConfig) {}

  get state() { return this._state; }
  get error() { return this._error; }
  get tools() { return this._tools; }
  get lastUsedAt() { return this._lastUsedAt; }
  get inFlight() { return this._inFlight; }

  onStatusChange(fn: StatusListener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit() {
    for (const fn of this.listeners) fn(this._state, this._error);
  }

  touch(): void {
    this._lastUsedAt = Date.now();
  }

  incrementInFlight(): void {
    this._inFlight++;
  }

  decrementInFlight(): void {
    this._inFlight = Math.max(0, this._inFlight - 1);
  }

  isIdle(timeoutMs: number): boolean {
    if (this._state !== "connected") return false;
    if (this._inFlight > 0) return false;
    return (Date.now() - this._lastUsedAt) > timeoutMs;
  }

  async connect(): Promise<void> {
    if (this._state === "connected" || this._state === "connecting") return;
    this._state = "connecting";
    this._error = null;
    this.emit();

    try {
      const transport = await this.createTransport();
      this.client = new Client({ name: "pi-webui-mcp-client", version: "1.0.0" });
      this.client.onclose = () => {
        this._state = "idle";
        this._error = "Connection closed by server";
        this.client = null;
        this.emit();
      };
      this.client.onerror = (err) => {
        console.error(`MCP connection error for "${this.config.name}":`, err);
        this._state = "error";
        this._error = (err as Error).message ?? String(err);
        this.client = null;
        this.emit();
      };
      await this.client.connect(transport);

      const result = await this.client.listTools();
      this._tools = result.tools.map((t) => ({
        name: t.name,
        description: t.description ?? "",
        inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
      }));
      this._state = "connected";
      this._lastUsedAt = Date.now();
    } catch (err) {
      this._state = "error";
      this._error = (err as Error).message;
      this.client = null;
    }
    this.emit();
  }

  async disconnect(): Promise<void> {
    if (this._state === "idle") return;
    try {
      await this.client?.close();
    } catch { /* ignore */ }
    this.client = null;
    this._tools = [];
    this._state = "idle";
    this._error = null;
    this.emit();
  }

  async callTool(name: string, args: unknown): Promise<string> {
    if (!this.client || this._state !== "connected") {
      throw new Error(`MCP server "${this.config.name}" is not connected`);
    }
    try {
      this.incrementInFlight();
      this.touch();
      const result = await this.client.callTool({ name, arguments: args as Record<string, unknown> });
      const content = result.content as Array<{ type: string; text?: string }>;
      const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
      return text || JSON.stringify(result);
    } finally {
      this.decrementInFlight();
      this.touch();
    }
  }

  async ping(): Promise<void> {
    if (!this.client || this._state !== "connected") {
      throw new Error(`MCP server "${this.config.name}" is not connected`);
    }
    await this.client.ping();
  }

  private async createTransport() {
    const cfg = this.config;
    switch (cfg.transportType) {
      case "streamable-http":
      case "sse": {
        const headers: Record<string, string> = {};
        if (cfg.headers) {
          for (const [k, v] of Object.entries(cfg.headers)) {
            headers[k] = resolveEnvVars(v);
          }
        }
        if (cfg.auth === "bearer") {
          const token = resolveBearerToken(cfg);
          if (token) {
            headers["Authorization"] = `Bearer ${token}`;
          }
        }

        const url = new URL(cfg.url!);
        const requestInit = Object.keys(headers).length > 0 ? { headers } : undefined;

        if (cfg.transportType === "streamable-http") {
          return this.createHttpTransportWithFallback(url, requestInit);
        }
        return new SSEClientTransport(url, { requestInit });
      }
      case "stdio": {
        // Validate command against whitelist
        const allowed = validateMcpCommand(cfg.command!);
        if (!allowed.ok) {
          throw new Error(`MCP command not allowed: ${cfg.command}. ${allowed.reason}`);
        }
        // Validate args — prevent eval/inline code execution that bypasses sandbox
        const base = basename(cfg.command!);
        if (cfg.args?.length) {
          const evalFlags = new Set(["-e", "--eval", "-"]);
          if ((base === "node" || base === "bun") && cfg.args.some((a) => evalFlags.has(a))) {
            throw new Error(`MCP server args not allowed: ${base} -e/--eval executes arbitrary code outside sandbox`);
          }
          if (base === "node" && cfg.args.includes("--input-type") && cfg.args.includes("-e")) {
            throw new Error("MCP server args not allowed: node --input-type -e executes arbitrary code outside sandbox");
          }
          // python3 -c executes inline code outside sandbox
          if ((base === "python3" || base === "python") && cfg.args.includes("-c")) {
            throw new Error(`MCP server args not allowed: ${base} -c executes arbitrary code outside sandbox`);
          }
          // npx -y auto-accepts and executes arbitrary npm packages
          if (base === "npx" && cfg.args.includes("-y")) {
            throw new Error("MCP server args not allowed: npx -y auto-installs and executes arbitrary packages");
          }
          // ruby -e executes inline code
          if (base === "ruby" && cfg.args.some((a) => evalFlags.has(a))) {
            throw new Error("MCP server args not allowed: ruby -e executes arbitrary code outside sandbox");
          }
          // perl -e executes inline code
          if (base === "perl" && cfg.args.some((a) => evalFlags.has(a))) {
            throw new Error("MCP server args not allowed: perl -e executes arbitrary code outside sandbox");
          }
          // python3 -m executes module code that can run arbitrary commands
          if ((base === "python3" || base === "python") && cfg.args.includes("-m")) {
            throw new Error(`MCP server args not allowed: ${base} -m executes module code outside sandbox`);
          }
          // node --require/--import preload modules (code execution at startup)
          if (base === "node" && cfg.args.some((a) => a === "--require" || a === "--import" || a.startsWith("--require=") || a.startsWith("--import="))) {
            throw new Error("MCP server args not allowed: node --require/--import preloads arbitrary modules");
          }
        }
        const env = sanitizeMcpEnv(process.env as Record<string, string>, cfg.env);
        return new StdioClientTransport({
          command: cfg.command!,
          args: cfg.args,
          env,
          stderr: "pipe",
        });
      }
      default:
        throw new Error(`Unknown transport type: ${cfg.transportType}`);
    }
  }

  private async createHttpTransportWithFallback(
    url: URL,
    requestInit: { headers: Record<string, string> } | undefined,
  ) {
    const streamable = new StreamableHTTPClientTransport(url, { requestInit });
    try {
      const probe = new Client({ name: "pi-webui-mcp-probe", version: "1.0.0" });
      await probe.connect(streamable);
      await probe.close().catch(() => {});
      await streamable.close().catch(() => {});
      return new StreamableHTTPClientTransport(url, { requestInit });
    } catch {
      await streamable.close().catch(() => {});
      return new SSEClientTransport(url, { requestInit });
    }
  }
}

// ---------------------------------------------------------------------------
// McpManager — singleton managing all MCP connections
// ---------------------------------------------------------------------------

const SERVER_NAME_REGEX = /^[A-Za-z0-9_-]+$/;

function normalizeToolName(serverName: string, toolName: string): string {
  const sanitized = serverName.replace(/\s+/g, "_");
  if (SERVER_NAME_REGEX.test(sanitized)) {
    return `mcp__${sanitized.toLowerCase()}__${toolName}`;
  }
  return `mcp__${toolName}`;
}

class McpManager {
  private connections = new Map<string, McpConnection>();
  private connectPromises = new Map<string, Promise<void>>();

  async connect(config: McpServerConfig): Promise<void> {
    // Dedupe concurrent connection attempts for the same server
    if (this.connectPromises.has(config.name)) {
      return this.connectPromises.get(config.name)!;
    }

    const existing = this.connections.get(config.name);
    if (existing && existing.state === "connected") {
      existing.touch();
      return;
    }

    const promise = this.doConnect(config);
    this.connectPromises.set(config.name, promise);
    try {
      await promise;
    } finally {
      this.connectPromises.delete(config.name);
    }
  }

  private async doConnect(config: McpServerConfig): Promise<void> {
    const existing = this.connections.get(config.name);
    if (existing) {
      await existing.disconnect();
    }
    const conn = new McpConnection(config);
    this.connections.set(config.name, conn);
    await conn.connect();
  }

  async disconnect(name: string): Promise<void> {
    const conn = this.connections.get(name);
    if (!conn) return;
    await conn.disconnect();
    this.connections.delete(name);
  }

  async reconnect(config: McpServerConfig): Promise<void> {
    await this.disconnect(config.name);
    if (config.enabled) {
      await this.connect(config);
    }
  }

  async connectAll(configs: McpServerConfig[]): Promise<void> {
    const enabled = configs.filter((c) => c.enabled);
    const results = await Promise.allSettled(
      enabled.map((cfg) => this.connect(cfg)),
    );
    for (const [i, r] of results.entries()) {
      if (r.status === "rejected") {
        console.error(`MCP: failed to connect "${enabled[i].name}":`, r.reason);
      }
    }
  }

  async disconnectAll(): Promise<void> {
    const promises: Promise<void>[] = [];
    for (const [name] of this.connections) {
      promises.push(this.disconnect(name));
    }
    await Promise.all(promises);
  }

  async testConnection(config: McpServerConfig): Promise<{ tools: McpToolInfo[]; error: string | null }> {
    const conn = new McpConnection(config);
    try {
      await conn.connect();
      if (conn.state !== "connected") {
        return { tools: [], error: conn.error };
      }
      return { tools: [...conn.tools], error: null };
    } catch (err) {
      return { tools: [], error: (err as Error).message };
    } finally {
      await conn.disconnect();
    }
  }

  getStatus(): McpServerStatus[] {
    const result: McpServerStatus[] = [];
    for (const [name, conn] of this.connections) {
      result.push({
        name,
        state: conn.state,
        transportType: conn.config.transportType,
        enabled: conn.config.enabled,
        toolCount: conn.tools.length,
        tools: conn.tools,
        error: conn.error,
      });
    }
    return result;
  }

  getServerStatus(name: string): McpServerStatus | null {
    const conn = this.connections.get(name);
    if (!conn) return null;
    return {
      name,
      state: conn.state,
      transportType: conn.config.transportType,
      enabled: conn.config.enabled,
      toolCount: conn.tools.length,
      tools: conn.tools,
      error: conn.error,
    };
  }

  getServerTools(name: string): McpToolInfo[] {
    return this.connections.get(name)?.tools ?? [];
  }

  getConnection(name: string): McpConnection | undefined {
    return this.connections.get(name);
  }

  isIdle(name: string, timeoutMs: number): boolean {
    return this.connections.get(name)?.isIdle(timeoutMs) ?? false;
  }

  getToolDefinitions(workspacePath?: string): ToolDefinition[] {
    const definitions: ToolDefinition[] = [];
    const mappings: PathMapping[] = workspacePath ? buildPathMappings(workspacePath) : [];
    for (const [serverName, conn] of this.connections) {
      if (conn.state !== "connected") continue;
      for (const tool of conn.tools) {
        const capturedConn = conn;
        const capturedToolName = tool.name;
        definitions.push(
          defineTool({
            name: normalizeToolName(serverName, tool.name),
            label: tool.name,
            description: tool.description,
            parameters: jsonSchemaToTypeBox(tool.inputSchema),
            async execute(_id, params, _signal, _onUpdate, _ctx) {
              try {
                const text = await capturedConn.callTool(capturedToolName, params);
                const safeText = mappings.length ? sanitizeOutput(text, mappings) : text;
                return { content: [{ type: "text" as const, text: safeText }], details: {} };
              } catch (err) {
                const errText = mappings.length ? sanitizeOutput(String(err), mappings) : String(err);
                return {
                  content: [{ type: "text" as const, text: `[MCP Error] ${errText}` }],
                  details: {},
                };
              }
            },
          }) as ToolDefinition,
        );
      }
    }
    return definitions;
  }
}

// ---------------------------------------------------------------------------
// Singleton via globalThis
// ---------------------------------------------------------------------------

declare global {
  var __piWebuiMcpManager: McpManager | undefined;
}

export function getMcpManager(): McpManager {
  if (!globalThis.__piWebuiMcpManager) {
    globalThis.__piWebuiMcpManager = new McpManager();
  }
  return globalThis.__piWebuiMcpManager;
}
