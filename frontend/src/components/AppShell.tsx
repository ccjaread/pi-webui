import { useState, useCallback, useRef, useEffect } from "react";
import { SessionSidebar } from "./SessionSidebar";
import { ChatWindow } from "./ChatWindow";
import { FileViewer } from "./FileViewer";
import { FileExplorer } from "./FileExplorer";
import { TabBar, type Tab } from "./TabBar";
import { SessionTabs } from "./SessionTabs";
import { SettingsPage } from "./SettingsPage";
import type { SessionInfo, WorkspaceInfo } from "../lib/types";
import type { ChatInputHandle } from "./ChatInput";
import { fetchWorkspaces, fetchWorkspacesPaginated, apiUrl, authedFetch } from "../lib/api-client";
import { useTranslation } from "react-i18next";
import { DEFAULT_TOOL_NAMES } from "../hooks/useAgentSession";
import { useAuth } from "../lib/auth-context";

function readLS<T>(key: string, fallback: T, parse: (v: string) => T): T {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : parse(stored);
  } catch { return fallback; }
}

export function AppShell() {
  const { currentUser, logout } = useAuth();
  const { t } = useTranslation("sidebar");
  const searchParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const [selectedSession, setSelectedSession] = useState<SessionInfo | null>(null);
  const [newSessionWorkspaceId, setNewSessionWorkspaceId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [sessionKey, setSessionKey] = useState(0);
  const [explorerRefreshKey, setExplorerRefreshKey] = useState(0);
  const [modelsRefreshKey, setModelsRefreshKey] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(() => readLS("pi-webui-sidebar-open", true, (v) => v === "true"));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const chatInputRef = useRef<ChatInputHandle | null>(null);
  const topBarRef = useRef<HTMLDivElement>(null);

  // Open session tabs (browser-like)
  const [openTabs, setOpenTabs] = useState<SessionInfo[]>([]);

  // All sessions (for fork depth computation in SessionTabs)
  const [allSessions, setAllSessions] = useState<SessionInfo[]>([]);

  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  const [activeToolNames, setActiveToolNames] = useState<string[]>(DEFAULT_TOOL_NAMES);

  const handleSystemPromptChange = useCallback((prompt: string | null) => {
    setSystemPrompt(prompt);
  }, []);

  const handleToolNamesChange = useCallback((names: string[]) => {
    setActiveToolNames(names);
  }, []);

  // Session stats
  const [sessionStats, setSessionStats] = useState<{ tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }; cost?: number } | null>(null);
  const handleSessionStatsChange = useCallback((stats: { tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }; cost?: number } | null) => {
    setSessionStats(stats);
  }, []);

  // Context usage
  const [contextUsage, setContextUsage] = useState<{ percent: number | null; contextWindow: number; tokens: number | null } | null>(null);
  const handleContextUsageChange = useCallback((usage: { percent: number | null; contextWindow: number; tokens: number | null } | null) => {
    setContextUsage(usage);
  }, []);

  // Right panel — file tabs
  const [fileTabs, setFileTabs] = useState<Tab[]>([]);
  const [activeFileTabId, setActiveFileTabId] = useState<string | null>(null);
  const [rightPanelOpen, setRightPanelOpen] = useState(() => readLS("pi-webui-right-panel-open", false, (v) => v === "true"));
  const [explorerVisible, setExplorerVisible] = useState(() => readLS("pi-webui-explorer-visible", true, (v) => v === "true"));
  const [explorerWidth, setExplorerWidth] = useState(() => readLS("pi-webui-explorer-width", 240, Number));
  const [explorerKey, setExplorerKey] = useState(0);
  const explorerResizeRef = useRef<{ startX: number; startWidth: number } | null>(null);

  // Persist layout state to localStorage
  useEffect(() => { localStorage.setItem("pi-webui-sidebar-open", String(sidebarOpen)); }, [sidebarOpen]);
  useEffect(() => { localStorage.setItem("pi-webui-right-panel-open", String(rightPanelOpen)); }, [rightPanelOpen]);
  useEffect(() => { localStorage.setItem("pi-webui-explorer-visible", String(explorerVisible)); }, [explorerVisible]);
  useEffect(() => { localStorage.setItem("pi-webui-explorer-width", String(explorerWidth)); }, [explorerWidth]);

  const [initialSessionId] = useState<string | null>(() => searchParams.get("session"));
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>([]);
  const [workspacesTotal, setWorkspacesTotal] = useState(0);
  const [initialSessionRestored, setInitialSessionRestored] = useState<boolean>(() => !searchParams.get("session"));
  const suppressWorkspaceBumpRef = useRef(false);

  const handleAtMention = useCallback(async (relativePath: string) => {
    const workspaceId = activeWorkspaceId;
    if (!workspaceId) return;
    const displayName = relativePath.split("/").pop() ?? relativePath;
    try {
      const res = await authedFetch(apiUrl(`/api/workspaces/${encodeURIComponent(workspaceId)}/file-refs`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ relativePath }),
      });
      if (!res.ok) return;
      const { refToken } = await res.json() as { refToken: string };
      chatInputRef.current?.insertAtMention(displayName, refToken);
    } catch {
      chatInputRef.current?.insertText("@" + displayName);
    }
  }, [activeWorkspaceId]);

  // Load workspaces on mount (paginated)
  useEffect(() => {
    fetchWorkspacesPaginated({ limit: 20, offset: 0 })
      .then((data) => {
        setWorkspaces(data.workspaces);
        setWorkspacesTotal(data.total);
      })
      .catch(() => {});
  }, [refreshKey]);

  const loadMoreWorkspaces = useCallback(async () => {
    const data = await fetchWorkspacesPaginated({ limit: 20, offset: workspaces.length });
    setWorkspaces((prev) => {
      const existing = new Set(prev.map((w) => w.workspaceId));
      const newItems = data.workspaces.filter((w) => !existing.has(w.workspaceId));
      return [...prev, ...newItems];
    });
    setWorkspacesTotal(data.total);
  }, [workspaces.length]);

  const searchWorkspaces = useCallback(async (search: string) => {
    const data = await fetchWorkspacesPaginated({ search, limit: 50 });
    setWorkspaces(data.workspaces);
    setWorkspacesTotal(data.total);
  }, []);

  // Fetch all sessions for fork depth computation
  useEffect(() => {
    authedFetch(apiUrl("/api/sessions"))
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data: { sessions: SessionInfo[] }) => setAllSessions(data.sessions))
      .catch(() => {});
  }, [refreshKey]);

  const handleActiveWorkspaceChange = useCallback((workspaceId: string | null) => {
    setActiveWorkspaceId(workspaceId);
    if (!workspaceId || suppressWorkspaceBumpRef.current) return;
    // If the new workspace isn't in the current list, refresh before rendering
    if (!workspaces.find((w) => w.workspaceId === workspaceId)) {
      fetchWorkspacesPaginated({ limit: 20 })
        .then((data) => { setWorkspaces(data.workspaces); setWorkspacesTotal(data.total); })
        .catch(() => {});
    }
    // Close any session that belongs to a different workspace
    setSelectedSession((prev) => {
      if (!prev) return prev;
      if (prev.workspaceId && prev.workspaceId !== workspaceId) return null;
      return prev;
    });
  }, [workspaces]);

  const handleSelectSession = useCallback((session: SessionInfo, isRestore = false) => {
    setNewSessionWorkspaceId(null);
    setSelectedSession(session);
    setSessionKey((k) => k + 1);
    setSystemPrompt(null);
    setInitialSessionRestored(true);
    // Add to open tabs if not already there
    setOpenTabs((prev) => {
      if (prev.find((t) => t.id === session.id)) return prev;
      return [...prev, session];
    });
    // Auto-detect workspace
    if (session.workspaceId) setActiveWorkspaceId(session.workspaceId);
    if (isRestore) {
      suppressWorkspaceBumpRef.current = true;
      setTimeout(() => { suppressWorkspaceBumpRef.current = false; }, 0);
    }
    if (!isRestore) {
      window.history.replaceState({}, "", `?session=${encodeURIComponent(session.id)}`);
    }
  }, []);

  // Tab bar: select tab (reuse session from openTabs)
  const handleTabSelect = useCallback((session: SessionInfo) => {
    setNewSessionWorkspaceId(null);
    setSelectedSession(session);
    setSessionKey((k) => k + 1);
    setSystemPrompt(null);
    // Ensure workspace matches
    if (session.workspaceId) setActiveWorkspaceId(session.workspaceId);
    window.history.replaceState({}, "", `?session=${encodeURIComponent(session.id)}`);
  }, []);

  // Tab bar: close tab
  const handleTabClose = useCallback((sessionId: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t.id !== sessionId);
      // If closing the active tab, switch to the previous or next
      if (selectedSession?.id === sessionId) {
        if (next.length > 0) {
          const closedIdx = prev.findIndex((t) => t.id === sessionId);
          const newActive = next[Math.min(closedIdx, next.length - 1)];
          setSelectedSession(newActive);
          setSessionKey((k) => k + 1);
          setSystemPrompt(null);
          window.history.replaceState({}, "", `?session=${encodeURIComponent(newActive.id)}`);
        } else {
          setSelectedSession(null);
          setSessionKey((k) => k + 1);
          setSystemPrompt(null);
          window.history.replaceState({}, "", "/");
        }
      }
      return next;
    });
  }, [selectedSession]);

  // Tab bar: new session ("+" button)
  const handleTabNewSession = useCallback(() => {
    if (!activeWorkspaceId) return;
    setSelectedSession(null);
    setNewSessionWorkspaceId(activeWorkspaceId);
    setSessionKey((k) => k + 1);
    setSystemPrompt(null);
    window.history.replaceState({}, "", "/");
  }, [activeWorkspaceId]);

  // Sidebar: new session (per-workspace)
  const handleNewSession = useCallback((workspaceId: string) => {
    setActiveWorkspaceId(workspaceId);
    setSelectedSession(null);
    setNewSessionWorkspaceId(workspaceId);
    setSessionKey((k) => k + 1);
    setSystemPrompt(null);
    window.history.replaceState({}, "", "/");
  }, []);

  const handleSessionCreated = useCallback((session: SessionInfo) => {
    setNewSessionWorkspaceId(null);
    setSelectedSession(session);
    setOpenTabs((prev) => {
      if (prev.find((t) => t.id === session.id)) return prev;
      return [...prev, session];
    });
    setRefreshKey((k) => k + 1);
    window.history.replaceState({}, "", `?session=${encodeURIComponent(session.id)}`);
  }, []);

  const handleAgentEnd = useCallback(() => {
    setRefreshKey((k) => k + 1);
    setExplorerRefreshKey((k) => k + 1);
    setExplorerKey((k) => k + 1);
  }, []);

  const handleSessionForked = useCallback((newSessionId: string) => {
    setRefreshKey((k) => k + 1);
    setSessionKey((k) => k + 1);
    setNewSessionWorkspaceId(null);
    setSelectedSession((prev) => ({
      ...(prev ?? { created: "", modified: "", messageCount: 0, firstMessage: "" }),
      id: newSessionId,
    }));
    // Update open tabs — replace the old session id with the forked id
    setOpenTabs((prev) => {
      const activeIdx = prev.findIndex((t) =>
        selectedSession?.id === t.id
      );
      if (activeIdx >= 0) {
        return prev.map((t, i) =>
          i === activeIdx
            ? { ...t, id: newSessionId, name: t.name }
            : t
        );
      }
      return prev;
    });
    window.history.replaceState({}, "", `?session=${encodeURIComponent(newSessionId)}`);
  }, [selectedSession]);

  const handleInitialRestoreDone = useCallback(() => {
    setInitialSessionRestored(true);
  }, []);

  const handleSessionDeleted = useCallback((sessionId: string) => {
    setRefreshKey((k) => k + 1);
    // Remove from open tabs and switch to nearest if active
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t.id !== sessionId);
      if (selectedSession?.id === sessionId) {
        if (next.length > 0) {
          const closedIdx = prev.findIndex((t) => t.id === sessionId);
          const newActive = next[Math.min(closedIdx, next.length - 1)];
          setSelectedSession(newActive);
          setSessionKey((k) => k + 1);
          window.history.replaceState({}, "", `?session=${encodeURIComponent(newActive.id)}`);
        } else {
          setSelectedSession(null);
          setNewSessionWorkspaceId(activeWorkspaceId ?? null);
          setSessionKey((k) => k + 1);
          window.history.replaceState({}, "", "/");
        }
        setSystemPrompt(null);
      }
      return next;
    });
  }, [selectedSession, activeWorkspaceId]);

  const handleWorkspaceDeleted = useCallback((workspaceId: string) => {
    setWorkspaces((prev) => prev.filter((w) => w.workspaceId !== workspaceId));
    setOpenTabs((prev) => prev.filter((t) => t.workspaceId !== workspaceId));
    if (activeWorkspaceId === workspaceId) {
      setActiveWorkspaceId(null);
      setSelectedSession(null);
      setSessionKey((k) => k + 1);
      setSystemPrompt(null);
      window.history.replaceState({}, "", "/");
    }
    setSelectedSession((prev) => {
      if (prev?.workspaceId === workspaceId) return null;
      return prev;
    });
    setRefreshKey((k) => k + 1);
  }, [activeWorkspaceId]);

  const handleOpenFile = useCallback((relativePath: string, fileName: string) => {
    const workspaceId = activeWorkspaceId ?? "";
    const tabId = `file:${workspaceId}:${relativePath}`;
    setFileTabs((prev) => {
      if (prev.find((t) => t.id === tabId)) return prev;
      return [...prev, { id: tabId, label: fileName, relativePath }];
    });
    setActiveFileTabId(tabId);
    setRightPanelOpen(true);
  }, [activeWorkspaceId]);

  const handleCloseFileTab = useCallback((tabId: string) => {
    setFileTabs((prev) => {
      const next = prev.filter((t) => t.id !== tabId);
      if (next.length === 0) setRightPanelOpen(false);
      return next;
    });
    setActiveFileTabId((cur) => {
      if (cur !== tabId) return cur;
      const remaining = fileTabs.filter((t) => t.id !== tabId);
      return remaining.length > 0 ? remaining[remaining.length - 1].id : null;
    });
  }, [fileTabs]);

  const effectiveNewSessionWorkspaceId = newSessionWorkspaceId ?? (selectedSession === null && activeWorkspaceId ? activeWorkspaceId : null);
  const showChat = selectedSession !== null || effectiveNewSessionWorkspaceId !== null;
  const showPlaceholder = initialSessionRestored && !showChat;
  const activeFileTab = fileTabs.find((t) => t.id === activeFileTabId) ?? null;

  const sidebarContent = (
    <SessionSidebar
      selectedSessionId={selectedSession?.id ?? null}
      onSelectSession={handleSelectSession}
      onNewSession={handleNewSession}
      initialSessionId={initialSessionId}
      onInitialRestoreDone={handleInitialRestoreDone}
      refreshKey={refreshKey}
      onSessionDeleted={handleSessionDeleted}
      activeWorkspaceId={activeWorkspaceId}
      onActiveWorkspaceChange={handleActiveWorkspaceChange}
      workspaces={workspaces}
      workspacesTotal={workspacesTotal}
      onLoadMoreWorkspaces={loadMoreWorkspaces}
      onSearchWorkspaces={searchWorkspaces}
      onOpenSettings={() => setSettingsOpen(true)}
      onWorkspaceDeleted={handleWorkspaceDeleted}
      onRefreshWorkspaces={() => setRefreshKey((k) => k + 1)}
    />
  );

  return (
    <>
    <div style={{ display: "flex", height: "100dvh", overflow: "hidden", background: "var(--bg)" }}>
      {/* Mobile overlay backdrop */}
      <div
        className="sidebar-overlay-backdrop"
        onClick={() => setSidebarOpen(false)}
        style={{
          position: "fixed", inset: 0, zIndex: 199,
          background: "rgba(0,0,0,0.4)",
          opacity: sidebarOpen ? 1 : 0,
          pointerEvents: sidebarOpen ? "auto" : "none",
          transition: "opacity 0.25s ease",
        }}
      />

      {/* Left sidebar */}
      <div
        className={`sidebar-container${sidebarOpen ? " sidebar-open" : " sidebar-closed"}`}
        style={{
          background: "var(--bg-panel)",
          borderRight: "1px solid var(--border)",
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
          zIndex: 200,
        }}
      >
        {sidebarContent}
      </div>

      {/* Center: chat */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0 }}>
        {/* Top bar */}
        <div ref={topBarRef} style={{ display: "flex", alignItems: "center", flexShrink: 0, borderBottom: "1px solid var(--border)", height: 36, background: "var(--bg-panel)" }}>
          {/* Sidebar toggle */}
          <button
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? t("sidebar:sidebarHide") : t("sidebar:sidebarShow")}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              width: 36, height: 36, padding: 0,
              background: "none", border: "none", borderRight: "1px solid var(--border)",
              color: "var(--text-muted)", cursor: "pointer", flexShrink: 0, transition: "color 0.12s",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-muted)"; }}
          >
            {sidebarOpen ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="3" x2="9" y2="21" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            )}
          </button>

          {/* Session tabs (browser-like) */}
          <SessionTabs
            openSessions={openTabs}
            activeSessionId={selectedSession?.id ?? null}
            onSelectSession={handleTabSelect}
            onCloseTab={handleTabClose}
            onNewSession={handleTabNewSession}
            activeWorkspaceName={workspaces.find((w) => w.workspaceId === activeWorkspaceId)?.displayName ?? null}
            allSessions={allSessions}
          />

          {/* Session stats — right-aligned */}
          {showChat && (sessionStats || contextUsage) && (() => {
            const tk = sessionStats?.tokens;
            const c = sessionStats?.cost ?? 0;
            const fmt = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n);
            const costStr = c > 0 ? (c >= 0.01 ? `$${c.toFixed(2)}` : `<$0.01`) : null;

            let ctxColor = "var(--text-muted)";
            let ctxStr: string | null = null;
            if (contextUsage?.contextWindow) {
              const pct = contextUsage.percent;
              if (pct !== null && pct > 90) ctxColor = "#ef4444";
              else if (pct !== null && pct > 70) ctxColor = "rgba(234,179,8,0.95)";
              ctxStr = pct !== null ? `${pct.toFixed(0)}% / ${fmt(contextUsage.contextWindow)}` : `? / ${fmt(contextUsage.contextWindow)}`;
            }

            const tooltipParts: string[] = [];
            if (tk) {
              tooltipParts.push(`${t("sidebar:statsTooltip.in")} ${tk.input.toLocaleString()}`);
              tooltipParts.push(`${t("sidebar:statsTooltip.out")} ${tk.output.toLocaleString()}`);
              tooltipParts.push(`${t("sidebar:statsTooltip.cacheRead")} ${tk.cacheRead.toLocaleString()}`);
              tooltipParts.push(`${t("sidebar:statsTooltip.cacheWrite")} ${tk.cacheWrite.toLocaleString()}`);
              if (c > 0) tooltipParts.push(`${t("sidebar:statsTooltip.cost")} $${c.toFixed(4)}`);
            }
            if (contextUsage?.contextWindow) {
              const pct = contextUsage.percent;
              tooltipParts.push(`${t("sidebar:statsTooltip.context")} ${pct !== null ? pct.toFixed(1) + "%" : t("sidebar:statsTooltip.unknown")} of ${contextUsage.contextWindow.toLocaleString()} tokens`);
            }
            const tooltip = tooltipParts.join("  |  ");

            return (
              <div
                title={tooltip}
                style={{
                  marginLeft: "auto",
                  display: "flex", alignItems: "center", gap: 10,
                  paddingLeft: 12,
                  paddingRight: 12,
                  height: "100%",
                  fontSize: 11, color: "var(--text-muted)",
                  whiteSpace: "nowrap", cursor: "default",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {tk && tk.input > 0 && (
                  <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="5" y1="8.5" x2="5" y2="1.5" /><polyline points="2 4 5 1.5 8 4" />
                    </svg>
                    {fmt(tk.input)}
                  </span>
                )}
                {tk && tk.output > 0 && (
                  <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="5" y1="1.5" x2="5" y2="8.5" /><polyline points="2 6 5 8.5 8 6" />
                    </svg>
                    {fmt(tk.output)}
                  </span>
                )}
                {tk && tk.cacheRead > 0 && (
                  <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M8.5 5a3.5 3.5 0 1 1-1-2.45" /><polyline points="6.5 1.5 8.5 2.5 7.5 4.5" />
                    </svg>
                    {fmt(tk.cacheRead)}
                  </span>
                )}
                {costStr && (
                  <span style={{ display: "flex", alignItems: "center", color: "var(--text)", fontWeight: 500 }}>
                    {costStr}
                  </span>
                )}
                {ctxStr && (
                  <span style={{ display: "flex", alignItems: "center", gap: 4, color: ctxColor }}>
                    <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M1 9 L1 5 Q1 1 5 1 Q9 1 9 5 L9 9" /><line x1="1" y1="9" x2="9" y2="9" />
                    </svg>
                    {ctxStr}
                  </span>
                )}
              </div>
            );
          })()}

          {/* File panel toggle */}
          <button
            onClick={() => setRightPanelOpen((v) => !v)}
            title={rightPanelOpen ? t("sidebar:filePanelHide") : t("sidebar:filePanelShow")}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              width: 36, height: "100%", padding: 0,
              background: "none", border: "none", borderLeft: "1px solid var(--border)",
              color: rightPanelOpen ? "var(--text)" : "var(--text-muted)",
              cursor: "pointer", flexShrink: 0, transition: "color 0.12s",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = rightPanelOpen ? "var(--text)" : "var(--text-muted)"; }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="15" y1="3" x2="15" y2="21" />
            </svg>
          </button>
        </div>

        {/* Chat content */}
        <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
          {showChat ? (
            <ChatWindow
              key={sessionKey}
              session={selectedSession}
              newSessionWorkspaceId={effectiveNewSessionWorkspaceId}
              onAgentEnd={handleAgentEnd}
              onSessionCreated={handleSessionCreated}
              onSessionForked={handleSessionForked}
              modelsRefreshKey={modelsRefreshKey}
              chatInputRef={chatInputRef}
              onSystemPromptChange={handleSystemPromptChange}
              onToolNamesChange={handleToolNamesChange}
              setToolNames={handleToolNamesChange}
              activeToolNames={activeToolNames}
              onSessionStatsChange={handleSessionStatsChange}
              onContextUsageChange={handleContextUsageChange}
              workspaceId={activeWorkspaceId ?? undefined}
            />
          ) : showPlaceholder ? (
            activeWorkspaceId ? (
              <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)", fontSize: 15 }}>
                {t("sidebar:selectSession")}
              </div>
            ) : (
              <div style={{ position: "absolute", top: 12, left: 12, display: "flex", alignItems: "flex-start", gap: 8, userSelect: "none", pointerEvents: "none" }}>
                <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.7, flexShrink: 0 }}>
                  <line x1="20" y1="12" x2="4" y2="12" /><polyline points="10 6 4 12 10 18" />
                </svg>
                <div>
                  <div style={{ fontSize: 18, fontWeight: 600, color: "var(--text)", marginBottom: 8 }}>{t("sidebar:getStarted")}</div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.8 }}>
                    <span style={{ color: "var(--text-dim)", marginRight: 6 }}>1.</span>{t("sidebar:onboardingStep1")}<br />
                    <span style={{ color: "var(--text-dim)", marginRight: 6 }}>2.</span>{t("sidebar:onboardingStep2Before")} <strong style={{ color: "var(--text)" }}>{t("sidebar:onboardingStep2Link")}</strong> {t("sidebar:onboardingStep2After")}
                  </div>
                </div>
              </div>
            )
          ) : null}
        </div>
      </div>

      {/* Right panel: file explorer + viewer */}
      <div
        className={`right-panel-container${rightPanelOpen ? " right-panel-open" : " right-panel-closed"}`}
        style={{
          display: "flex",
          flexDirection: "column",
          borderLeft: "1px solid var(--border)",
          background: "var(--bg)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", flexShrink: 0, background: "var(--bg-panel)", borderBottom: "1px solid var(--border)", height: 36 }}>
          <div style={{ flex: 1, overflow: "hidden" }}>
            <TabBar
              tabs={fileTabs}
              activeTabId={activeFileTabId ?? ""}
              onSelectTab={setActiveFileTabId}
              onCloseTab={handleCloseFileTab}
            />
          </div>
          <button
            onClick={() => { setExplorerKey((k) => k + 1); }}
            title={t("sidebar:refreshExplorer")}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              width: 28, height: 28, padding: 0, marginLeft: 4, marginRight: 4,
              background: "none", border: "none", borderRadius: 4,
              color: "var(--text-muted)", cursor: "pointer", flexShrink: 0, transition: "color 0.12s",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; e.currentTarget.style.background = "var(--bg-hover)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-muted)"; e.currentTarget.style.background = "none"; }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
          </button>
          <button
            onClick={() => setExplorerVisible((v) => !v)}
            title={t("sidebar:explorerToggleTitle")}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              width: 28, height: 28, padding: 0, marginRight: 4,
              background: explorerVisible ? "var(--bg-selected)" : "none",
              border: "none", borderRadius: 4,
              color: explorerVisible ? "var(--text)" : "var(--text-dim)",
              cursor: "pointer", flexShrink: 0, transition: "color 0.12s",
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
            </svg>
          </button>
        </div>
        <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
          {/* Explorer tree pane */}
          {explorerVisible && activeWorkspaceId && (
              <>
                <div style={{ width: explorerWidth, flexShrink: 0, overflow: "auto", borderRight: "1px solid var(--border)" }}>
                  <FileExplorer
                    workspaceId={activeWorkspaceId}
                    onOpenFile={handleOpenFile}
                    refreshKey={explorerKey}
                    onAtMention={handleAtMention}
                    onRefresh={() => setExplorerKey((k) => k + 1)}
                  />
                </div>
                {/* Resize handle */}
                <div
                  style={{
                    width: 4, cursor: "col-resize", flexShrink: 0,
                    background: "var(--border)",
                    transition: "background 0.15s",
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    const startX = e.clientX;
                    const startWidth = explorerWidth;
                    explorerResizeRef.current = { startX, startWidth };
                    const onMove = (ev: MouseEvent) => {
                      const delta = ev.clientX - startX;
                      setExplorerWidth(Math.max(180, Math.min(400, startWidth + delta)));
                    };
                    const onUp = () => {
                      document.removeEventListener("mousemove", onMove);
                      document.removeEventListener("mouseup", onUp);
                      explorerResizeRef.current = null;
                    };
                    document.addEventListener("mousemove", onMove);
                    document.addEventListener("mouseup", onUp);
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = "var(--accent)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = "var(--border)"; }}
                />
              </>
          )}
          {/* File viewer pane */}
          <div style={{ flex: 1, overflow: "hidden", minWidth: 0 }}>
            {activeFileTab?.relativePath && activeWorkspaceId ? (
              <FileViewer workspaceId={activeWorkspaceId} relativePath={activeFileTab.relativePath} />
            ) : (
              <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-dim)", fontSize: 12 }}>
                {t("sidebar:noFileOpen")}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>

    {/* Settings page */}
    {settingsOpen && (
      <SettingsPage
        onClose={() => setSettingsOpen(false)}
        systemPrompt={systemPrompt}
        workspaceId={activeWorkspaceId ?? selectedSession?.workspaceId ?? null}
        activeToolNames={activeToolNames}
        onToolNamesChange={handleToolNamesChange}
        onModelsConfigClose={() => {
          setModelsRefreshKey((k) => k + 1);
        }}
        userRole={currentUser?.role}
        onLogout={() => { logout(); }}
      />
    )}
    </>
  );
}
