import { useEffect, useState, useCallback, useRef } from "react";
import type { SessionInfo, WorkspaceInfo } from "../lib/types";
import { apiUrl, authedFetch, createWorkspaceApi, deleteWorkspaceApi, fetchWorkspaceSessionsPaginated } from "../lib/api-client";
import { useTranslation } from "react-i18next";
import { useAuth } from "../lib/auth-context";

interface Props {
  selectedSessionId: string | null;
  onSelectSession: (session: SessionInfo, isRestore?: boolean) => void;
  onNewSession?: (workspaceId: string) => void;
  initialSessionId?: string | null;
  onInitialRestoreDone?: () => void;
  refreshKey?: number;
  onSessionDeleted?: (sessionId: string) => void;
  activeWorkspaceId?: string | null;
  onActiveWorkspaceChange?: (workspaceId: string) => void;
  workspaces: WorkspaceInfo[];
  workspacesTotal: number;
  onLoadMoreWorkspaces: () => Promise<void>;
  onSearchWorkspaces: (query: string) => Promise<void>;
  onOpenSettings?: () => void;
  onWorkspaceDeleted?: (workspaceId: string) => void;
  onRefreshWorkspaces?: () => void;
}

function formatRelativeTime(dateStr: string, t: (key: string, options?: { [key: string]: unknown }) => string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return t("common:timeJustNow");
  if (mins < 60) return `${mins}${t("common:timeMinuteAgo")}`;
  if (hours < 24) return `${hours}${t("common:timeHourAgo")}`;
  if (days < 7) return `${days}${t("common:timeDayAgo")}`;
  return date.toLocaleDateString();
}

// Build parent/child tree from flat session list
interface SessionTreeNode {
  session: SessionInfo;
  children: SessionTreeNode[];
}

function buildSessionTree(sessions: SessionInfo[]): SessionTreeNode[] {
  const byId = new Map<string, SessionTreeNode>();
  for (const s of sessions) {
    byId.set(s.id, { session: s, children: [] });
  }
  const parentOf = new Map<string, string>();
  for (const s of sessions) {
    if (s.parentSessionId) parentOf.set(s.id, s.parentSessionId);
  }
  function resolveAncestor(id: string): string | null {
    let cur = parentOf.get(id);
    const visited = new Set<string>();
    while (cur) {
      if (visited.has(cur)) return null;
      visited.add(cur);
      if (byId.has(cur)) return cur;
      cur = parentOf.get(cur);
    }
    return null;
  }
  const roots: SessionTreeNode[] = [];
  for (const node of byId.values()) {
    const ancestor = resolveAncestor(node.session.id);
    if (ancestor) {
      byId.get(ancestor)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const sort = (nodes: SessionTreeNode[]) => {
    nodes.sort((a, b) => b.session.modified.localeCompare(a.session.modified));
    nodes.forEach((n) => sort(n.children));
  };
  sort(roots);
  return roots;
}

// Scramble title effect
const SCRAMBLE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*";

function useScramble(target: string, running: boolean): string {
  const [display, setDisplay] = useState(target);
  const frameRef = useRef<number | null>(null);
  const iterRef = useRef(0);
  useEffect(() => {
    if (!running) { setDisplay(target); return; }
    iterRef.current = 0;
    const totalFrames = target.length * 4;
    const step = () => {
      iterRef.current += 1;
      const progress = iterRef.current / totalFrames;
      const resolved = Math.floor(progress * target.length);
      setDisplay(
        target.split("").map((char, i) => {
          if (char === " ") return " ";
          if (i < resolved) return char;
          return SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
        }).join("")
      );
      if (iterRef.current < totalFrames) {
        frameRef.current = requestAnimationFrame(step);
      } else {
        setDisplay(target);
      }
    };
    frameRef.current = requestAnimationFrame(step);
    return () => { if (frameRef.current) cancelAnimationFrame(frameRef.current); };
  }, [target, running]);
  return display;
}

function PiWebuiTitle() {
  const [showVersion, setShowVersion] = useState(false);
  const [scrambling, setScrambling] = useState(false);
  const revertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const target = showVersion ? `${__APP_VERSION__}a${__AGENT_VERSION__}` : import.meta.env.VITE_APP_NAME;
  const display = useScramble(target, scrambling);
  const triggerScramble = useCallback((toVersion: boolean) => {
    setShowVersion(toVersion);
    setScrambling(true);
    setTimeout(() => setScrambling(false), (toVersion ? 6 : 8) * 4 * (1000 / 60) + 100);
  }, []);
  const handleClick = useCallback(() => {
    if (revertTimerRef.current) clearTimeout(revertTimerRef.current);
    const next = !showVersion;
    triggerScramble(next);
    if (next) { revertTimerRef.current = setTimeout(() => triggerScramble(false), 3000); }
  }, [showVersion, triggerScramble]);
  useEffect(() => () => { if (revertTimerRef.current) clearTimeout(revertTimerRef.current); }, []);
  return (
    <button
      onClick={handleClick}
      style={{
        background: "none", border: "none", padding: 0, cursor: "default",
        fontWeight: 700, fontSize: 15, letterSpacing: "-0.01em",
        color: showVersion ? "var(--accent)" : "var(--text)",
        fontFamily: "var(--font-mono)",
        minWidth: "6ch",
      }}
    >
      {display}
    </button>
  );
}

// Per-workspace session data
interface WorkspaceSessionsData {
  workspaceId: string;
  sessions: SessionInfo[];
  loading: boolean;
  expanded: boolean;
  hasMore?: boolean;
  total?: number;
}

export function SessionSidebar({
  selectedSessionId,
  onSelectSession,
  onNewSession,
  initialSessionId,
  onInitialRestoreDone,
  refreshKey,
  onSessionDeleted,
  activeWorkspaceId,
  onActiveWorkspaceChange,
  workspaces,
  workspacesTotal,
  onLoadMoreWorkspaces,
  onSearchWorkspaces,
  onOpenSettings,
  onWorkspaceDeleted,
  onRefreshWorkspaces,
}: Props) {
  const { t } = useTranslation("sidebar");
  const { currentUser } = useAuth();
  const [workspaceSessionsMap, setWorkspaceSessionsMap] = useState<Map<string, WorkspaceSessionsData>>(new Map());
  const [searchQuery, setSearchQuery] = useState("");
  const [newWorkspaceDialogOpen, setNewWorkspaceDialogOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionRefreshDone, setSessionRefreshDone] = useState(false);
  const [confirmDeleteWorkspaceId, setConfirmDeleteWorkspaceId] = useState<string | null>(null);
  const [deletingWorkspaceId, setDeletingWorkspaceId] = useState<string | null>(null);
  const sessionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const newWorkspaceInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const activeWorkspace = workspaces.find((w) => w.workspaceId === activeWorkspaceId) ?? null;

  // Load sessions for a specific workspace (paginated, supports append for Load More)
  const loadWorkspaceSessions = useCallback(async (workspaceId: string, showLoading = true, append = false) => {
    setWorkspaceSessionsMap((prev) => {
      const next = new Map(prev);
      const existing = next.get(workspaceId);
      next.set(workspaceId, {
        workspaceId,
        sessions: existing?.sessions ?? [],
        loading: showLoading,
        expanded: existing?.expanded ?? true,
        hasMore: existing?.hasMore,
        total: existing?.total,
      });
      return next;
    });
    try {
      const existingCount = append
        ? (workspaceSessionsMap.get(workspaceId)?.sessions.length ?? 0)
        : 0;
      const res = await fetchWorkspaceSessionsPaginated(workspaceId, {
        limit: 20,
        offset: existingCount,
      });
      setWorkspaceSessionsMap((prev) => {
        const next = new Map(prev);
        const existing = next.get(workspaceId);
        const sessions = append
          ? [...(existing?.sessions ?? []), ...res.sessions]
          : res.sessions;
        next.set(workspaceId, {
          workspaceId,
          sessions,
          loading: false,
          expanded: existing?.expanded ?? true,
          hasMore: sessions.length < res.total,
          total: res.total,
        });
        return next;
      });
      setError(null);
    } catch (e) {
      setError(String(e));
      setWorkspaceSessionsMap((prev) => {
        const next = new Map(prev);
        const existing = next.get(workspaceId);
        if (existing) {
          next.set(workspaceId, { ...existing, loading: false });
        }
        return next;
      });
    }
  }, [workspaceSessionsMap]);

  // Load sessions only for already-expanded workspaces on refresh
  useEffect(() => {
    workspaceSessionsMap.forEach((wsData, wsId) => {
      if (wsData.expanded && workspaces.some((w) => w.workspaceId === wsId)) {
        loadWorkspaceSessions(wsId, false);
      }
    });
  }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load sessions for the active workspace on mount or when it first appears
  useEffect(() => {
    if (!activeWorkspaceId) return;
    const wsData = workspaceSessionsMap.get(activeWorkspaceId);
    if (!wsData || (wsData.sessions.length === 0 && !wsData.loading)) {
      loadWorkspaceSessions(activeWorkspaceId);
    }
  }, [activeWorkspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Restore session from URL on first load using global sessions endpoint
  const restoredRef = useRef(false);
  useEffect(() => {
    if (!initialSessionId || restoredRef.current || workspaces.length === 0) return;
    const loadAndRestore = async () => {
      try {
        const res = await authedFetch(apiUrl("/api/sessions"));
        if (!res.ok) { restoredRef.current = true; onInitialRestoreDone?.(); return; }
        const data = await res.json() as { sessions: (SessionInfo & { workspaceId?: string })[] };
        const target = data.sessions.find((s) => s.id === initialSessionId);
        if (target) {
          restoredRef.current = true;
          if (target.workspaceId) {
            onActiveWorkspaceChange?.(target.workspaceId);
          }
          onSelectSession(target, true);
          return;
        }
      } catch { /* fall through */ }
      restoredRef.current = true;
      onInitialRestoreDone?.();
    };
    loadAndRestore();
  }, [initialSessionId, workspaces.length, onSelectSession, onInitialRestoreDone, onActiveWorkspaceChange]);

  // Auto-set first workspace as active if none selected
  useEffect(() => {
    if (!activeWorkspaceId && workspaces.length > 0 && !initialSessionId) {
      onActiveWorkspaceChange?.(workspaces[0].workspaceId);
    }
  }, [activeWorkspaceId, workspaces, initialSessionId, onActiveWorkspaceChange]);

  const toggleWorkspaceExpanded = useCallback((workspaceId: string) => {
    setWorkspaceSessionsMap((prev) => {
      const next = new Map(prev);
      const existing = next.get(workspaceId);
      const newExpanded = !(existing?.expanded ?? false);
      next.set(workspaceId, {
        workspaceId,
        sessions: existing?.sessions ?? [],
        loading: existing?.loading ?? false,
        expanded: newExpanded,
        hasMore: existing?.hasMore,
        total: existing?.total,
      });
      return next;
    });
    // If expanding and no sessions loaded yet, trigger load
    const wsData = workspaceSessionsMap.get(workspaceId);
    const shouldExpand = !(wsData?.expanded ?? false);
    if (shouldExpand && (!wsData?.sessions?.length) && !wsData?.loading) {
      setTimeout(() => loadWorkspaceSessions(workspaceId), 0);
    }
  }, [workspaceSessionsMap, loadWorkspaceSessions]);

  const handleCreateWorkspace = useCallback(async () => {
    if (creatingWorkspace) return;
    setCreatingWorkspace(true);
    try {
      const name = newWorkspaceName.trim() || undefined;
      const info = await createWorkspaceApi(name);
      setNewWorkspaceDialogOpen(false);
      setNewWorkspaceName("");
      onActiveWorkspaceChange?.(info.workspaceId);
    } catch (e) {
      setError(String(e));
    } finally {
      setCreatingWorkspace(false);
    }
  }, [newWorkspaceName, creatingWorkspace, onActiveWorkspaceChange]);

  const handleWorkspaceDeleteClick = useCallback((e: React.MouseEvent, workspaceId: string) => {
    e.stopPropagation();
    setConfirmDeleteWorkspaceId(workspaceId);
  }, []);

  const handleWorkspaceDeleteConfirm = useCallback(async (e: React.MouseEvent, workspaceId: string) => {
    e.stopPropagation();
    setConfirmDeleteWorkspaceId(null);
    setDeletingWorkspaceId(workspaceId);
    try {
      await deleteWorkspaceApi(workspaceId);
      onWorkspaceDeleted?.(workspaceId);
    } catch {
      setDeletingWorkspaceId(null);
    }
  }, [onWorkspaceDeleted]);

  const handleWorkspaceDeleteCancel = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDeleteWorkspaceId(null);
  }, []);

  const handleRefresh = useCallback(() => {
    workspaceSessionsMap.forEach((wsData, wsId) => {
      if (wsData.expanded) {
        loadWorkspaceSessions(wsId, false);
      }
    });
    onRefreshWorkspaces?.();
    setSessionRefreshDone(true);
    if (sessionRefreshTimerRef.current) clearTimeout(sessionRefreshTimerRef.current);
    sessionRefreshTimerRef.current = setTimeout(() => setSessionRefreshDone(false), 2000);
  }, [workspaceSessionsMap, loadWorkspaceSessions, onRefreshWorkspaces]);

  // Search: client-side only, keep full workspace list for session filtering
  const handleSearchChange = useCallback((value: string) => {
    setSearchQuery(value);
    if (!value.trim()) {
      // Clear search — reload first page to restore full list
      onSearchWorkspaces("");
    }
  }, [onSearchWorkspaces]);

  // Client-side filter for sessions within loaded workspaces
  const query = searchQuery.toLowerCase().trim();
  const filteredWorkspaces = query
    ? workspaces.filter((w) => {
        if (w.displayName.toLowerCase().includes(query)) return true;
        const wsData = workspaceSessionsMap.get(w.workspaceId);
        if (wsData) {
          return wsData.sessions.some(
            (s) =>
              (s.name && s.name.toLowerCase().includes(query)) ||
              s.firstMessage.toLowerCase().includes(query) ||
              s.id.toLowerCase().includes(query)
          );
        }
        return false;
      })
    : workspaces;

  // Search: preload sessions for loaded workspaces that haven't been expanded yet
  useEffect(() => {
    if (!query) return;
    workspaces.forEach((w) => {
      const wsData = workspaceSessionsMap.get(w.workspaceId);
      if (!wsData || (wsData.sessions.length === 0 && !wsData.loading)) {
        loadWorkspaceSessions(w.workspaceId, false);
      }
    });
  }, [workspaces, query]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      {/* Header with title and controls */}
      <div style={{ padding: "12px 10px 10px", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <PiWebuiTitle />
          <div style={{ display: "flex", gap: 6 }}>
            <button
              onClick={() => {
                setNewWorkspaceDialogOpen(true);
                setTimeout(() => newWorkspaceInputRef.current?.focus(), 0);
              }}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center", gap: 4,
                background: "var(--bg-hover)",
                border: "1px solid var(--border)",
                color: "var(--text-muted)",
                cursor: "pointer",
                height: 28,
                borderRadius: 7,
                padding: "0 8px",
                flexShrink: 0,
                fontSize: 11,
                transition: "background 0.15s, color 0.15s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "var(--bg-selected)";
                e.currentTarget.style.color = "var(--accent)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "var(--bg-hover)";
                e.currentTarget.style.color = "var(--text-muted)";
              }}
              title={t("sidebar:newWorkspaceTitle")}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                <line x1="5" y1="1" x2="5" y2="9" /><line x1="1" y1="5" x2="9" y2="5" />
              </svg>
              <span>{t("sidebar:newWorkspace")}</span>
            </button>
            <button
              onClick={handleRefresh}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                background: sessionRefreshDone ? "rgba(74,222,128,0.18)" : "var(--bg-hover)",
                border: `1px solid ${sessionRefreshDone ? "rgba(74,222,128,0.4)" : "var(--border)"}`,
                color: sessionRefreshDone ? "#4ade80" : "var(--text-muted)",
                cursor: "pointer",
                width: 28, height: 28,
                borderRadius: 7,
                padding: 0,
                flexShrink: 0,
                transition: "background 0.3s, color 0.3s, border-color 0.3s",
              }}
              onMouseEnter={(e) => {
                if (sessionRefreshDone) return;
                e.currentTarget.style.background = "var(--bg-selected)";
                e.currentTarget.style.color = "var(--accent)";
              }}
              onMouseLeave={(e) => {
                if (sessionRefreshDone) return;
                e.currentTarget.style.background = "var(--bg-hover)";
                e.currentTarget.style.color = "var(--text-muted)";
              }}
              title={t("sidebar:refreshAll")}
            >
              {sessionRefreshDone ? (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                  <path d="M3 3v5h5" />
                </svg>
              )}
            </button>
          </div>
        </div>

        {/* Search box */}
        <div style={{ position: "relative" }}>
          <svg
            width="12" height="12" viewBox="0 0 24 24" fill="none"
            stroke="var(--text-dim)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }}
          >
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder={t("sidebar:searchPlaceholder")}
            style={{
              width: "100%",
              fontSize: 11,
              padding: "5px 8px 5px 26px",
              border: "1px solid var(--border)",
              borderRadius: 7,
              outline: "none",
              background: "var(--bg)",
              color: "var(--text)",
              boxSizing: "border-box",
              transition: "border-color 0.15s",
            }}
            onFocus={(e) => { e.currentTarget.style.borderColor = "var(--accent)"; }}
            onBlur={(e) => { e.currentTarget.style.borderColor = "var(--border)"; }}
          />
          {searchQuery && (
            <button
              onClick={() => { handleSearchChange(""); searchInputRef.current?.focus(); }}
              style={{
                position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)",
                display: "flex", alignItems: "center", justifyContent: "center",
                width: 16, height: 16, padding: 0,
                background: "none", border: "none",
                color: "var(--text-dim)", cursor: "pointer", borderRadius: 3,
              }}
            >
              <svg width="8" height="8" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="2" y1="2" x2="8" y2="8" /><line x1="8" y1="2" x2="2" y2="8" />
              </svg>
            </button>
          )}
        </div>

        {/* New workspace inline dialog */}
        {newWorkspaceDialogOpen && (
          <div style={{ marginTop: 6 }}>
            <input
              ref={newWorkspaceInputRef}
              value={newWorkspaceName}
              onChange={(e) => setNewWorkspaceName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreateWorkspace();
                if (e.key === "Escape") { setNewWorkspaceDialogOpen(false); setNewWorkspaceName(""); }
              }}
              placeholder={t("sidebar:workspaceNamePlaceholder")}
              style={{
                width: "100%",
                fontSize: 11,
                padding: "5px 8px",
                border: "1px solid var(--accent)",
                borderRadius: 5,
                outline: "none",
                background: "var(--bg)",
                color: "var(--text)",
                boxSizing: "border-box",
              }}
            />
            <div style={{ display: "flex", gap: 5, marginTop: 5 }}>
              <button
                onClick={handleCreateWorkspace}
                disabled={creatingWorkspace}
                style={{
                  flex: 1, padding: "4px 0",
                  background: "var(--accent)", border: "none", borderRadius: 5,
                  color: "#fff", fontSize: 11, fontWeight: 600,
                  cursor: creatingWorkspace ? "not-allowed" : "pointer", opacity: creatingWorkspace ? 0.6 : 1,
                }}
              >
                {creatingWorkspace ? t("common:creating") : t("common:create")}
              </button>
              <button
                onClick={() => { setNewWorkspaceDialogOpen(false); setNewWorkspaceName(""); }}
                style={{
                  flex: 1, padding: "4px 0",
                  background: "var(--bg-hover)", border: "1px solid var(--border)", borderRadius: 5,
                  color: "var(--text-muted)", fontSize: 11, cursor: "pointer",
                }}
              >
                {t("common:cancel")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Workspaces + Sessions list */}
      <div style={{ flex: "1 1 0", overflowY: "auto", overflowX: "hidden", minHeight: 0 }}>
        {error && (
          <div style={{ padding: "12px 14px", color: "#f87171", fontSize: 12 }}>
            {error}
          </div>
        )}
        {filteredWorkspaces.length === 0 && !error && (
          <div style={{ padding: "16px 14px", color: "var(--text-muted)", fontSize: 12 }}>
            {query
              ? workspaces.length < workspacesTotal
                ? t("sidebar:noMatchingWorkspacesLoadMore")
                : t("sidebar:noMatchingWorkspaces")
              : t("sidebar:noWorkspaces")}
          </div>
        )}
        {filteredWorkspaces.map((w) => {
          const wsData = workspaceSessionsMap.get(w.workspaceId);
          const sessions = wsData?.sessions ?? [];
          const loading = wsData?.loading ?? false;
          const expanded = wsData?.expanded ?? false;
          const isActive = w.workspaceId === activeWorkspaceId;
          const sessionTotal = wsData?.total;

          // Filter sessions by search query
          const filteredSessions = query
            ? sessions.filter(
                (s) =>
                  (s.name && s.name.toLowerCase().includes(query)) ||
                  s.firstMessage.toLowerCase().includes(query) ||
                  s.id.toLowerCase().includes(query) ||
                  w.displayName.toLowerCase().includes(query)
              )
            : sessions;

          const sessionTree = buildSessionTree(filteredSessions);

          return (
            <div key={w.workspaceId}>
              {/* Workspace group header */}
              <WorkspaceHeader
                workspaceInfo={w}
                isActive={isActive}
                isExpanded={expanded}
                sessionCount={sessionTotal ?? sessions.length}
                isLoading={loading}
                isConfirming={confirmDeleteWorkspaceId === w.workspaceId}
                isDeleting={deletingWorkspaceId === w.workspaceId}
                onToggle={() => { toggleWorkspaceExpanded(w.workspaceId); onActiveWorkspaceChange?.(w.workspaceId); }}
                onNewSession={(e) => { e.stopPropagation(); onNewSession?.(w.workspaceId); }}
                onDeleteClick={(e) => handleWorkspaceDeleteClick(e, w.workspaceId)}
                onDeleteConfirm={(e) => handleWorkspaceDeleteConfirm(e, w.workspaceId)}
                onDeleteCancel={handleWorkspaceDeleteCancel}
              />

              {/* Sessions under this workspace */}
              {expanded && (
                <div>
                  {loading && (
                    <div style={{ padding: "8px 14px 8px 34px", color: "var(--text-dim)", fontSize: 11 }}>
                      {t("common:loading")}
                    </div>
                  )}
                  {!loading && filteredSessions.length === 0 && (
                    <div style={{ padding: "8px 14px 8px 34px", color: "var(--text-dim)", fontSize: 11 }}>
                      {query ? t("sidebar:noMatchingSessions") : t("sidebar:noSessions")}
                    </div>
                  )}
                  {sessionTree.map((node) => (
                    <SessionTreeItem
                      key={node.session.id}
                      node={node}
                      selectedSessionId={selectedSessionId}
                      onSelectSession={onSelectSession}
                      onRenamed={() => loadWorkspaceSessions(w.workspaceId, false)}
                      onSessionDeleted={(id) => {
                        onSessionDeleted?.(id);
                        loadWorkspaceSessions(w.workspaceId, false);
                      }}
                      depth={0}
                      forkPath=""
                    />
                  ))}
                  {/* Load more sessions button */}
                  {wsData?.hasMore && !loading && (
                    <button
                      onClick={(e) => { e.stopPropagation(); loadWorkspaceSessions(w.workspaceId, false, true); }}
                      style={{
                        padding: "6px 14px 6px 34px",
                        fontSize: 11,
                        color: "var(--text-muted)",
                        background: "none",
                        border: "none",
                        cursor: "pointer",
                        width: "100%",
                        textAlign: "left",
                      }}
                    >
                      {t("sidebar:loadMoreSessions")}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {/* Load more workspaces button */}
        {workspaces.length < workspacesTotal && (
          <button
            onClick={onLoadMoreWorkspaces}
            style={{
              padding: "10px 14px",
              fontSize: 11,
              color: "var(--text-muted)",
              background: "none",
              border: "none",
              cursor: "pointer",
              width: "100%",
              textAlign: "center",
              borderTop: "1px solid var(--border)",
            }}
          >
            {t("sidebar:loadMoreWorkspaces")}
          </button>
        )}
      </div>

      {/* Footer: User menu + Settings button */}
      <div style={{ flexShrink: 0, borderTop: "1px solid var(--border)", padding: "6px 8px", display: "flex", alignItems: "center", gap: 4 }}>
        {currentUser && (
          <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 7, padding: "4px 8px", overflow: "hidden" }}>
            <span
              style={{
                width: 20, height: 20, borderRadius: "50%",
                background: currentUser.role === "admin" ? "#3b82f6" : "#6b7280",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 10, fontWeight: 600, color: "#fff", flexShrink: 0,
              }}
            >
              {currentUser.username[0].toUpperCase()}
            </span>
            <span style={{ fontSize: 12, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {currentUser.username}
            </span>
            {currentUser.role === "admin" && (
              <span style={{ fontSize: 10, padding: "1px 5px", borderRadius: 3, background: "rgba(59,130,246,0.15)", color: "#3b82f6", fontWeight: 600, flexShrink: 0 }}>
                Admin
              </span>
            )}
          </div>
        )}
        <button
          onClick={onOpenSettings}
          style={{
            display: "flex", alignItems: "center", gap: 7,
            padding: "6px 8px",
            background: "none", border: "none",
            borderRadius: 7, color: "var(--text-muted)",
            cursor: "pointer", fontSize: 12, flexShrink: 0,
            transition: "background 0.12s, color 0.12s",
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = "var(--bg-hover)"; e.currentTarget.style.color = "var(--text)"; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = "none"; e.currentTarget.style.color = "var(--text-muted)"; }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span>{t("sidebar:settingsLabel")}</span>
        </button>
      </div>
    </div>
  );
}

function SessionTreeItem({
  node,
  selectedSessionId,
  onSelectSession,
  onRenamed,
  onSessionDeleted,
  depth,
  forkPath,
}: {
  node: SessionTreeNode;
  selectedSessionId: string | null;
  onSelectSession: (s: SessionInfo) => void;
  onRenamed?: () => void;
  onSessionDeleted?: (id: string) => void;
  depth: number;
  forkPath: string;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const hasChildren = node.children.length > 0;

  return (
    <div>
      <div style={{ position: "relative" }}>
        {depth > 0 && (
          <div style={{
            position: "absolute", left: depth * 12 + 6, top: 0, bottom: 0,
            width: 1, background: "var(--border)", pointerEvents: "none",
          }} />
        )}
        <SessionItem
          session={node.session}
          isSelected={node.session.id === selectedSessionId}
          onClick={() => onSelectSession(node.session)}
          onRenamed={onRenamed}
          onDeleted={(id) => onSessionDeleted?.(id)}
          depth={depth}
          hasChildren={hasChildren}
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((v) => !v)}
          forkPath={forkPath}
        />
      </div>
      {hasChildren && !collapsed && (
        <div>
          {node.children.map((child, idx) => (
            <SessionTreeItem
              key={child.session.id}
              node={child}
              selectedSessionId={selectedSessionId}
              onSelectSession={onSelectSession}
              onRenamed={onRenamed}
              onSessionDeleted={onSessionDeleted}
              depth={depth + 1}
              forkPath={forkPath ? `${forkPath}.${idx + 1}` : `f${idx + 1}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SessionItem({
  session,
  isSelected,
  onClick,
  onRenamed,
  onDeleted,
  depth = 0,
  hasChildren = false,
  collapsed = false,
  onToggleCollapse,
  forkPath = "",
}: {
  session: SessionInfo;
  isSelected: boolean;
  onClick: () => void;
  onRenamed?: () => void;
  onDeleted?: (id: string) => void;
  depth?: number;
  hasChildren?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  forkPath?: string;
}) {
  const { t } = useTranslation("sidebar");
  const [hovered, setHovered] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const baseTitle = session.name || session.firstMessage.slice(0, 50) || session.id.slice(0, 12);
  const title = forkPath ? forkPath + " " + baseTitle : baseTitle;

  const startRename = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setRenameValue(session.name ?? "");
    setRenaming(true);
    setTimeout(() => inputRef.current?.select(), 0);
  }, [session.name]);

  const commitRename = useCallback(async () => {
    const name = renameValue.trim();
    setRenaming(false);
    if (name === (session.name ?? "")) return;
    try {
      await authedFetch(apiUrl(`/api/sessions/${encodeURIComponent(session.id)}`), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      onRenamed?.();
    } catch { /* ignore */ }
  }, [renameValue, session.id, session.name, onRenamed]);

  const handleDeleteClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDelete(true);
  }, []);

  const handleDeleteConfirm = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDelete(false);
    setDeleting(true);
    try {
      await authedFetch(apiUrl(`/api/sessions/${encodeURIComponent(session.id)}`), { method: "DELETE" });
      onDeleted?.(session.id);
    } catch { setDeleting(false); }
  }, [session.id, onDeleted]);

  const handleDeleteCancel = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDelete(false);
  }, []);

  const ITEM_HEIGHT = 50;

  return (
    <div
      onClick={confirmDelete || renaming ? undefined : onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        height: ITEM_HEIGHT,
        display: "flex",
        alignItems: "center",
        paddingLeft: depth > 0 ? depth * 12 + 14 : 14,
        paddingRight: 8,
        cursor: confirmDelete || renaming ? "default" : "pointer",
        background: confirmDelete
          ? "rgba(239,68,68,0.06)"
          : isSelected ? "var(--bg-selected)" : hovered ? "var(--bg-hover)" : "transparent",
        borderLeft: confirmDelete
          ? "2px solid #ef4444"
          : isSelected ? "2px solid var(--accent)" : "2px solid transparent",
        transition: "background 0.1s",
        opacity: deleting ? 0.5 : 1,
        gap: 6,
        overflow: "hidden",
      }}
    >
      {confirmDelete ? (
        <>
          <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {t("sidebar:deleteConfirm", { title: title.slice(0, 22) + (title.length > 22 ? "…" : "") })}
          </div>
          <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
            <button onClick={handleDeleteConfirm} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4, height: 28, padding: "0 10px", background: "#ef4444", border: "none", borderRadius: 6, color: "#fff", cursor: "pointer", fontSize: 11, fontWeight: 600, whiteSpace: "nowrap" }}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
              {t("common:delete")}
            </button>
            <button onClick={handleDeleteCancel} style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 28, padding: "0 10px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", fontSize: 11, fontWeight: 500, whiteSpace: "nowrap" }}>
              {t("common:cancel")}
            </button>
          </div>
        </>
      ) : renaming ? (
        <input
          ref={inputRef}
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => { if (e.key === "Enter") commitRename(); if (e.key === "Escape") setRenaming(false); }}
          autoFocus
          style={{ flex: 1, fontSize: 12, padding: "4px 7px", border: "1px solid var(--accent)", borderRadius: 5, outline: "none", background: "var(--bg)", color: "var(--text)", height: 28 }}
        />
      ) : (
        <>
          {depth > 0 && (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--text-dim)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <line x1="6" y1="3" x2="6" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" />
            </svg>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12, fontWeight: isSelected ? 500 : 400, lineHeight: 1.4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text)" }} title={title}>
              {title}
            </div>
            <div style={{ marginTop: 2, display: "flex", gap: 8, color: "var(--text-dim)", fontSize: 11 }}>
              <span title={session.modified}>{formatRelativeTime(session.modified, t)}</span>
              <span>{session.messageCount} {t("chat:messageCount")}</span>
            </div>
          </div>
          {hasChildren && (
            <button onClick={(e) => { e.stopPropagation(); onToggleCollapse?.(); }} title={collapsed ? t("sidebar:expandForks") : t("sidebar:collapseForks")} style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 20, height: 20, padding: 0, flexShrink: 0, background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", transform: collapsed ? "rotate(-90deg)" : "none", transition: "transform 0.15s" }}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="2 3.5 5 6.5 8 3.5" /></svg>
            </button>
          )}
          {hovered && (
            <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
              <button onClick={startRename} title={t("common:rename")} style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, padding: 0, background: "var(--bg-hover)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", flexShrink: 0, transition: "background 0.12s, color 0.12s" }} onMouseEnter={(e) => { e.currentTarget.style.background = "var(--bg-selected)"; e.currentTarget.style.color = "var(--accent)"; }} onMouseLeave={(e) => { e.currentTarget.style.background = "var(--bg-hover)"; e.currentTarget.style.color = "var(--text-muted)"; }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" /></svg>
              </button>
              <button onClick={handleDeleteClick} title={t("common:delete")} style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, padding: 0, background: "var(--bg-hover)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", flexShrink: 0, transition: "background 0.12s, color 0.12s" }} onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(239,68,68,0.08)"; e.currentTarget.style.color = "#ef4444"; }} onMouseLeave={(e) => { e.currentTarget.style.background = "var(--bg-hover)"; e.currentTarget.style.color = "var(--text-muted)"; }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function WorkspaceHeader({
  workspaceInfo,
  isActive,
  isExpanded,
  sessionCount,
  isLoading,
  isConfirming,
  isDeleting,
  onToggle,
  onNewSession,
  onDeleteClick,
  onDeleteConfirm,
  onDeleteCancel,
}: {
  workspaceInfo: WorkspaceInfo;
  isActive: boolean;
  isExpanded: boolean;
  sessionCount: number;
  isLoading: boolean;
  isConfirming: boolean;
  isDeleting: boolean;
  onToggle: () => void;
  onNewSession: (e: React.MouseEvent) => void;
  onDeleteClick: (e: React.MouseEvent) => void;
  onDeleteConfirm: (e: React.MouseEvent) => void;
  onDeleteCancel: (e: React.MouseEvent) => void;
}) {
  const { t } = useTranslation("sidebar");
  const [hovered, setHovered] = useState(false);

  return (
    <div
      onClick={isConfirming ? undefined : onToggle}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "6px 10px",
        background: isConfirming
          ? "rgba(239,68,68,0.06)"
          : isActive ? "rgba(37,99,235,0.04)" : "transparent",
        borderBottom: "1px solid var(--border)",
        cursor: isConfirming ? "default" : "pointer",
        userSelect: "none",
        borderLeft: isConfirming
          ? "2px solid #ef4444"
          : "2px solid transparent",
        transition: "background 0.1s",
        opacity: isDeleting ? 0.5 : 1,
      }}
    >
      {isConfirming ? (
        <>
          <div style={{ flex: 1, minWidth: 0, fontSize: 11, fontWeight: 600, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {t("sidebar:deleteWorkspaceConfirm", { title: workspaceInfo.displayName })}
          </div>
          <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
            <button onClick={onDeleteConfirm} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4, height: 28, padding: "0 10px", background: "#ef4444", border: "none", borderRadius: 6, color: "#fff", cursor: "pointer", fontSize: 11, fontWeight: 600, whiteSpace: "nowrap" }}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
              {t("common:delete")}
            </button>
            <button onClick={onDeleteCancel} style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 28, padding: "0 10px", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", fontSize: 11, fontWeight: 500, whiteSpace: "nowrap" }}>
              {t("common:cancel")}
            </button>
          </div>
        </>
      ) : (
        <>
          <svg
            width="9" height="9" viewBox="0 0 10 10" fill="none"
            stroke="var(--text-muted)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
            style={{ transform: isExpanded ? "rotate(90deg)" : "none", transition: "transform 0.15s", flexShrink: 0 }}
          >
            <polyline points="3 2 7 5 3 8" />
          </svg>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={isActive ? "var(--accent)" : "var(--text-muted)"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
          </svg>
          <span
            style={{
              flex: 1,
              fontSize: 11,
              fontWeight: 600,
              color: isActive ? "var(--text)" : "var(--text-muted)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              letterSpacing: "0.02em",
            }}
          >
            {workspaceInfo.displayName}
          </span>
          <span style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0 }}>
            {isLoading ? "" : `${sessionCount}`}
          </span>
          <button
            onClick={onNewSession}
            title={t("sidebar:newSessionIn")}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              width: 20, height: 20, padding: 0,
              background: "none", border: "none",
              color: "var(--text-dim)", cursor: "pointer", borderRadius: 4, flexShrink: 0,
              transition: "color 0.12s, background 0.12s",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--accent)";
              e.currentTarget.style.background = "var(--bg-hover)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--text-dim)";
              e.currentTarget.style.background = "none";
            }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <line x1="5" y1="1" x2="5" y2="9" /><line x1="1" y1="5" x2="9" y2="5" />
            </svg>
          </button>
          {hovered && (
            <button
              onClick={onDeleteClick}
              title={t("common:delete")}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                width: 20, height: 20, padding: 0,
                background: "var(--bg-hover)", border: "1px solid var(--border)",
                color: "var(--text-dim)", cursor: "pointer", borderRadius: 4, flexShrink: 0,
                transition: "color 0.12s, background 0.12s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "rgba(239,68,68,0.08)";
                e.currentTarget.style.color = "#ef4444";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "var(--bg-hover)";
                e.currentTarget.style.color = "var(--text-dim)";
              }}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
              </svg>
            </button>
          )}
        </>
      )}
    </div>
  );
}