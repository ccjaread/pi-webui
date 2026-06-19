import { createAgentSession, SessionManager, DefaultResourceLoader } from "@earendil-works/pi-coding-agent";
import { cacheSessionPath } from "./session-reader.js";
import { getMcpManager } from "./mcp-manager.js";
import { getDocToolDefinitions } from "./doc-tools.js";
import { buildExtensionFactories } from "./upload-context-extension.js";
import { buildPathObfuscationFactories } from "./path-obfuscation-extension.js";
import { createSandboxedToolDefinitions, getSystemPromptAddon } from "./sandbox/index.js";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { AgentSessionLike, ToolInfo } from "./agent-types.js";

const isDevMode = (): boolean =>
  process.env.NODE_ENV === "development" || process.env.PI_DEV_MODE === "true";

// ============================================================================
// Types
// ============================================================================

export interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

type EventListener = (event: AgentEvent) => void;

// ============================================================================
// AgentSessionWrapper
// Wraps AgentSession with the same interface the rest of the app expects
// ============================================================================

export class AgentSessionWrapper {
  private listeners: EventListener[] = [];
  private unsubscribe: (() => void) | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private onDestroyCallback: (() => void) | null = null;
  private _alive = true;
  private _streaming = false;
  private eventBuffer: AgentEvent[] = [];
  readonly userId?: string;

  constructor(public readonly inner: AgentSessionLike, userId?: string) {
    this.userId = userId;
  }

  get sessionId(): string {
    return this.inner.sessionId;
  }

  get sessionFile(): string {
    return this.inner.sessionFile ?? "";
  }

  isAlive(): boolean {
    return this._alive;
  }

  start(): void {
    this.unsubscribe = this.inner.subscribe((event: AgentEvent) => {
      this.resetIdleTimer();
      if (event.type === "agent_end") this._streaming = false;
      if (this.listeners.length > 0) {
        for (const l of this.listeners) l(event);
      } else {
        this.eventBuffer.push(event);
      }
    });
    this.resetIdleTimer();
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.destroy(), 10 * 60 * 1000);
  }

  onEvent(listener: EventListener): () => void {
    this.listeners.push(listener);
    if (this.eventBuffer.length > 0) {
      const buffer = this.eventBuffer.splice(0);
      for (const event of buffer) {
        listener(event);
      }
    }
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i !== -1) this.listeners.splice(i, 1);
    };
  }

  onDestroy(cb: () => void): void {
    this.onDestroyCallback = cb;
  }

  async send(command: Record<string, unknown>): Promise<unknown> {
    this.resetIdleTimer();
    const type = command.type as string;

    switch (type) {
      case "prompt": {
        if (this._streaming) {
          throw new Error("Agent is currently running. Wait for it to finish or abort first.");
        }
        this._streaming = true;
        // Fire and forget — events come via subscribe
        const promptImages = command.images as Array<{ type: "image"; data: string; mimeType: string }> | undefined;
        this.inner.prompt(command.message as string, promptImages?.length ? { images: promptImages } : undefined).catch((e) => {
          this._streaming = false;
          console.error("Agent prompt error:", e);
          for (const l of this.listeners) l({ type: "agent_end", error: String(e) });
        });
        return null;
      }

      case "abort":
        await this.inner.abort();
        return null;

      case "get_state": {
        const model = this.inner.model;
        const contextUsage = this.inner.getContextUsage();
        return {
          sessionId: this.inner.sessionId,
          isStreaming: this.inner.isStreaming,
          isCompacting: this.inner.isCompacting,
          autoCompactionEnabled: this.inner.autoCompactionEnabled,
          autoRetryEnabled: this.inner.autoRetryEnabled,
          model: model ? { id: model.id, provider: model.provider } : undefined,
          messageCount: 0,
          pendingMessageCount: 0,
          contextUsage: contextUsage
            ? { percent: contextUsage.percent, contextWindow: contextUsage.contextWindow, tokens: contextUsage.tokens }
            : null,
          systemPrompt: isDevMode() ? (this.inner.agent.state?.systemPrompt ?? "") : undefined,
          thinkingLevel: this.inner.agent.state?.thinkingLevel ?? "off",
        };
      }

      case "set_model": {
        const { provider, modelId } = command as { provider: string; modelId: string };
        const registry = this.inner.modelRegistry;
        const model = registry.find(provider, modelId);
        if (!model) throw new Error(`Model not found: ${provider}/${modelId}`);
        await this.inner.setModel(model);
        return { id: model.id, provider: model.provider };
      }

      case "fork": {
        const entryId = command.entryId as string;
        const sessionManager = this.inner.sessionManager;
        const currentSessionFile = this.inner.sessionFile;

        if (!sessionManager.isPersisted()) return { cancelled: true };
        if (!currentSessionFile) throw new Error("Persisted session is missing a session file");

        const entry = sessionManager.getEntry(entryId);
        if (!entry) throw new Error("Invalid entry ID for forking");

        const sessionDir = sessionManager.getSessionDir();
        let newSessionFile: string;

        if (!entry.parentId) {
          // Fork before the first message: create an empty session linked to this one
          const newManager = SessionManager.create(sessionManager.getCwd(), sessionDir);
          newManager.newSession({ parentSession: currentSessionFile });
          newSessionFile = newManager.getSessionFile() as string;
        } else {
          // Fork after some history: copy path up to (but not including) the fork point
          const sourceManager = SessionManager.open(currentSessionFile, sessionDir);
          const forkedPath = sourceManager.createBranchedSession(entry.parentId);
          if (!forkedPath) throw new Error("Failed to create forked session");
          newSessionFile = forkedPath;
        }

        const newSessionId = SessionManager.open(newSessionFile, sessionDir).getSessionId();
        cacheSessionPath(newSessionId, newSessionFile);
        this.destroy();
        return { cancelled: false, newSessionId };
      }

      case "navigate_tree": {
        const result = await this.inner.navigateTree(command.targetId as string, {});
        return { cancelled: result.cancelled };
      }

      case "set_thinking_level": {
        const level = command.level as string;
        this.inner.setThinkingLevel(level);
        // setThinkingLevel clamps xhigh→high for models where supportsXhigh()===false.
        // If the model has DeepSeek thinking compat (reasoningEffortMap maps xhigh→max),
        // force the state back so the compat layer can use it correctly.
        if (level === "xhigh" && (this.inner.model as { compat?: { thinkingFormat?: string } } | null)?.compat?.thinkingFormat === "deepseek" && this.inner.agent?.state) {
          this.inner.agent.state.thinkingLevel = "xhigh";
        }
        return null;
      }

      case "compact": {
        // pi's compact() does not guard against empty messagesToSummarize — use findCutPoint
        // to pre-check and throw a clean error instead of generating a useless empty summary.
        const { findCutPoint, DEFAULT_COMPACTION_SETTINGS } = await import("@earendil-works/pi-coding-agent");
        const pathEntries = this.inner.sessionManager.getBranch() as Array<{ type: string }>;
        const settings = { ...DEFAULT_COMPACTION_SETTINGS, ...this.inner.settingsManager.getCompactionSettings() };
        let prevCompactionIndex = -1;
        for (let i = pathEntries.length - 1; i >= 0; i--) {
          if (pathEntries[i].type === "compaction") { prevCompactionIndex = i; break; }
        }
        const boundaryStart = prevCompactionIndex + 1;
        const cutPoint = findCutPoint(pathEntries as never, boundaryStart, pathEntries.length, settings.keepRecentTokens);
        const historyEnd = cutPoint.isSplitTurn ? cutPoint.turnStartIndex : cutPoint.firstKeptEntryIndex;
        if (historyEnd <= boundaryStart) {
          throw new Error("Conversation too short to compact");
        }
        const result = await this.inner.compact(command.customInstructions as string | undefined);
        return result;
      }

      case "set_auto_compaction": {
        this.inner.setAutoCompactionEnabled(command.enabled as boolean);
        return null;
      }

      case "steer": {
        const steerImages = command.images as Array<{ type: "image"; data: string; mimeType: string }> | undefined;
        await this.inner.steer(command.message as string, steerImages?.length ? steerImages : undefined);
        return null;
      }

      case "follow_up": {
        const followImages = command.images as Array<{ type: "image"; data: string; mimeType: string }> | undefined;
        await this.inner.followUp(command.message as string, followImages?.length ? followImages : undefined);
        return null;
      }

      case "get_tools": {
        const all: ToolInfo[] = this.inner.getAllTools();
        const active = new Set<string>(this.inner.getActiveToolNames());
        return all.map((t) => ({
          name: t.name,
          description: t.description,
          active: active.has(t.name),
        }));
      }

      case "set_tools": {
        this.inner.setActiveToolsByName(command.toolNames as string[]);
        return null;
      }

      case "abort_compaction": {
        this.inner.abortCompaction();
        return null;
      }

      case "set_auto_retry": {
        this.inner.setAutoRetryEnabled(command.enabled as boolean);
        return null;
      }

      default:
        throw new Error(`Unsupported command: ${type}`);
    }
  }

  destroy(): void {
    if (!this._alive) return;
    this._alive = false;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.unsubscribe?.();
    this.onDestroyCallback?.();
  }
}

// ============================================================================
// Session registry
// ============================================================================

declare global {
  var __piWebuiSessions: Map<string, AgentSessionWrapper> | undefined;
  var __piWebuiStartLocks: Map<string, Promise<{ session: AgentSessionWrapper; realSessionId: string }>> | undefined;
}

const MAX_CONCURRENT_SESSIONS = (() => {
  const raw = process.env.MAX_CONCURRENT_SESSIONS;
  if (!raw) return 10;
  const val = parseInt(raw, 10);
  if (Number.isNaN(val) || val < 1) return 10;
  return val;
})();

const MAX_CONCURRENT_SESSIONS_PER_USER = (() => {
  const raw = process.env.MAX_CONCURRENT_SESSIONS_PER_USER;
  if (!raw) return 5;
  const val = parseInt(raw, 10);
  if (Number.isNaN(val) || val < 1) return 5;
  return val;
})();

function getRegistry(): Map<string, AgentSessionWrapper> {
  if (!globalThis.__piWebuiSessions) {
    globalThis.__piWebuiSessions = new Map();
    const cleanup = () => globalThis.__piWebuiSessions?.forEach((s) => s.destroy());
    process.once("exit", cleanup);
    process.once("SIGINT", cleanup);
    process.once("SIGTERM", cleanup);
  }
  return globalThis.__piWebuiSessions;
}

function getLocks(): Map<string, Promise<{ session: AgentSessionWrapper; realSessionId: string }>> {
  if (!globalThis.__piWebuiStartLocks) globalThis.__piWebuiStartLocks = new Map();
  return globalThis.__piWebuiStartLocks;
}

export function getRpcSession(sessionId: string): AgentSessionWrapper | undefined {
  return getRegistry().get(sessionId);
}

/**
 * Find all alive sessions whose cwd matches the given workspace path.
 */
export function getRpcSessionsByCwd(cwd: string): AgentSessionWrapper[] {
  const result: AgentSessionWrapper[] = [];
  for (const session of getRegistry().values()) {
    if (!session.isAlive()) continue;
    const sessionCwd = session.inner.sessionManager?.getCwd?.();
    if (sessionCwd === cwd) result.push(session);
  }
  return result;
}

/**
 * Get or create an AgentSession for the given session.
 * For new sessions (sessionFile === ""), the agent generates its own id.
 * Pass toolNames to pre-configure active tools (empty array = all tools disabled).
 * Pass workspacePath to enable upload context injection via before_agent_start extension.
 */
export async function startRpcSession(
  sessionId: string,
  sessionFile: string,
  cwd: string,
  toolNames?: string[],
  workspacePath?: string,
  userId?: string
): Promise<{ session: AgentSessionWrapper; realSessionId: string }> {
  const registry = getRegistry();
  const locks = getLocks();

  const existing = registry.get(sessionId);
  if (existing?.isAlive()) return { session: existing, realSessionId: sessionId };

  const inflight = locks.get(sessionId);
  if (inflight) return inflight;

  // Enforce concurrent session limit to prevent resource exhaustion
  const aliveCount = [...registry.values()].filter((s) => s.isAlive()).length;
  if (aliveCount >= MAX_CONCURRENT_SESSIONS) {
    throw new Error(`Maximum concurrent sessions reached (${MAX_CONCURRENT_SESSIONS}). Close an existing session before starting a new one.`);
  }

  // Per-user concurrent session limit
  if (userId) {
    const userAliveCount = [...registry.values()].filter((s) => s.isAlive() && s.userId === userId).length;
    if (userAliveCount >= MAX_CONCURRENT_SESSIONS_PER_USER) {
      throw new Error(`Per-user concurrent session limit reached (${MAX_CONCURRENT_SESSIONS_PER_USER}). Close an existing session first.`);
    }
  }

  const starting = (async () => {
    const { SessionManager, getAgentDir } = await import("@earendil-works/pi-coding-agent");
    const agentDir = getAgentDir();

    const sessionManager = sessionFile
      ? SessionManager.open(sessionFile, undefined)
      : SessionManager.create(cwd, undefined);

    // Resolve custom tool definitions before computing the allowlist,
    // because createAgentSession uses the `tools` array as an allowlist
    // that silently drops any customTool whose name is not present.
    const mcpDefs = getMcpManager().getToolDefinitions(cwd);
    const mcpToolNames = mcpDefs.map((t) => t.name);
    const docDefs = getDocToolDefinitions(cwd);
    const sandboxedTools = createSandboxedToolDefinitions(cwd);
    const allCustomTools = [...sandboxedTools, ...docDefs, ...mcpDefs];

    // Determine which tools to pass based on requested toolNames.
    // Since v0.68.0, createAgentSession expects string[] tool names instead of Tool[] instances.
    // Must include custom tool names here — the SDK uses this as an allowlist filter.
    const allCodingToolNames = ["read", "bash", "edit", "write", "grep", "find", "ls"];
    let toolsOption: string[] | undefined;
    if (toolNames !== undefined) {
      toolsOption = toolNames.length === 0 ? [] : [...allCodingToolNames, ...mcpToolNames];
    }

    const extensionFactories = [
      ...buildExtensionFactories(workspacePath),
      ...buildPathObfuscationFactories(cwd),
    ];
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      extensionFactories,
      appendSystemPrompt: getSystemPromptAddon() ? [getSystemPromptAddon()!] : undefined,
    });
    await resourceLoader.reload();

    const { session: inner } = await createAgentSession({
      cwd,
      agentDir,
      sessionManager,
      resourceLoader,
      ...(toolsOption !== undefined ? { tools: toolsOption } : {}),
      ...(allCustomTools.length > 0 ? { customTools: allCustomTools } : {}),
    });

    // If specific tool names were requested (non-empty), narrow active tools now
    // Always include MCP tool names — they should never be filtered out by presets
    if (toolNames && toolNames.length > 0) {
      inner.setActiveToolsByName([...toolNames, ...mcpToolNames]);
    }

    const wrapper = new AgentSessionWrapper(inner, userId);
    wrapper.start();

    const realSessionId = inner.sessionId as string;
    const realSessionFile = inner.sessionFile as string | undefined;
    if (realSessionFile) cacheSessionPath(realSessionId, realSessionFile);

    wrapper.onDestroy(() => registry.delete(realSessionId));
    registry.set(realSessionId, wrapper);

    return { session: wrapper, realSessionId };
  })().finally(() => locks.delete(sessionId));

  locks.set(sessionId, starting);
  return starting;
}
