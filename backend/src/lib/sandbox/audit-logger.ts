/**
 * Sandbox audit logger — records all security-relevant events.
 *
 * Events are written to stdout as structured JSON lines for integration
 * with log aggregation systems (journald, fluentd, etc.).
 */

export type AuditEventType =
  | "command_blocked"
  | "path_denied"
  | "file_size_exceeded"
  | "bwrap_spawn"
  | "bwrap_timeout"
  | "sandbox_degraded"
  | "output_limit_exceeded"
  | "sandbox_initialized"
  | "audit_rate_limited";

export interface AuditEvent {
  type: AuditEventType;
  timestamp: string;
  sessionId?: string;
  workspace?: string;
  detail: string;
  metadata?: Record<string, unknown>;
}

let auditEnabled = true;

// Rate limiting: max audit events per second to prevent log flooding.
// A malicious agent could otherwise spam blocked commands to exhaust
// stdout buffering or fill disk on log aggregation systems.
const MAX_EVENTS_PER_SECOND = 100;
let eventCount = 0;
let windowStart = Date.now();

export function setAuditEnabled(enabled: boolean): void {
  auditEnabled = enabled;
}

/**
 * Reset rate limit counters (useful for testing).
 */
export function resetRateLimit(): void {
  eventCount = 0;
  rateLimitDropped = 0;
  windowStart = Date.now();
}

export function auditSandboxInitialized(mode: string): void {
  emit({
    type: "sandbox_initialized",
    detail: `Sandbox initialized in '${mode}' mode`,
    metadata: { mode },
  });
}

let rateLimitDropped = 0;

function emit(event: Omit<AuditEvent, "timestamp">): void {
  if (!auditEnabled) return;

  // Simple sliding-window rate limit
  const now = Date.now();
  if (now - windowStart >= 1000) {
    // Log a summary if events were dropped in the previous window
    if (rateLimitDropped > 0) {
      const dropped = rateLimitDropped;
      rateLimitDropped = 0;
      // Emit the rate-limit summary before resetting
      try {
        const summary = JSON.stringify({
          type: "audit_rate_limited",
          detail: `${dropped} audit events dropped in previous second`,
          timestamp: new Date(now).toISOString(),
          metadata: { dropped },
        }).replace(/\n/g, "\\n");
        process.stdout.write(summary + "\n");
      } catch { /* best-effort */ }
    }
    eventCount = 0;
    windowStart = now;
  }
  eventCount++;
  if (eventCount > MAX_EVENTS_PER_SECOND) {
    rateLimitDropped++;
    return; // Drop event — prevents log flooding
  }

  try {
    const full: AuditEvent = {
      ...event,
      timestamp: new Date().toISOString(),
    };
    // JSON.stringify preserves literal newlines in string values, which breaks
    // JSON Lines format (one object per line). Replace them before writing.
    const line = JSON.stringify(full).replace(/\n/g, "\\n");
    process.stdout.write(line + "\n");
  } catch {
    // Audit logging is best-effort. Never let a stdout write failure
    // (broken pipe, buffer full) crash the sandbox or caller.
  }
}

export function auditCommandBlocked(command: string, reason: string, sessionId?: string, workspace?: string): void {
  emit({
    type: "command_blocked",
    sessionId,
    workspace,
    detail: reason,
    metadata: { command: command.slice(0, 500) },
  });
}

export function auditPathDenied(path: string, workspace: string, mode: string, reason: string, sessionId?: string): void {
  emit({
    type: "path_denied",
    sessionId,
    workspace,
    detail: reason,
    metadata: { path: path.slice(0, 500), mode },
  });
}

export function auditFileSizeExceeded(path: string, size: number, limit: number, sessionId?: string): void {
  emit({
    type: "file_size_exceeded",
    sessionId,
    detail: `File size ${(size / 1024 / 1024).toFixed(1)}MB exceeds limit of ${(limit / 1024 / 1024).toFixed(1)}MB`,
    metadata: { path: path.slice(0, 500), size, limit },
  });
}

export function auditBwrapSpawn(command: string, workspace: string, sessionId?: string): void {
  emit({
    type: "bwrap_spawn",
    sessionId,
    workspace,
    detail: "bwrap process spawned",
    metadata: { command: command.slice(0, 200) },
  });
}

export function auditBwrapTimeout(workspace: string, sessionId?: string): void {
  emit({
    type: "bwrap_timeout",
    sessionId,
    workspace,
    detail: "bwrap process killed due to timeout",
  });
}

export function auditSandboxDegraded(subsystem: string, reason: string, sessionId?: string): void {
  emit({
    type: "sandbox_degraded",
    sessionId,
    detail: `Sandbox subsystem degraded: ${subsystem}`,
    metadata: { subsystem, reason: reason.slice(0, 500) },
  });
}

export function auditOutputLimitExceeded(workspace: string, limit: number, sessionId?: string): void {
  emit({
    type: "output_limit_exceeded",
    sessionId,
    workspace,
    detail: `Process output exceeded ${(limit / 1024 / 1024).toFixed(0)}MB limit — process killed`,
    metadata: { limit },
  });
}
