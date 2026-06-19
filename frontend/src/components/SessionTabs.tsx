import { useRef, useCallback } from "react";
import type { SessionInfo } from "../lib/types";
import { useTheme } from "../hooks/useTheme";
import { useTranslation } from "react-i18next";
import { computeForkPath } from "../lib/session-utils";

interface Props {
  openSessions: SessionInfo[];
  activeSessionId: string | null;
  onSelectSession: (session: SessionInfo) => void;
  onCloseTab: (sessionId: string) => void;
  onNewSession: () => void;
  activeWorkspaceName?: string | null;
  allSessions?: SessionInfo[];
}

export function SessionTabs({ openSessions, activeSessionId, onSelectSession, onCloseTab, onNewSession, activeWorkspaceName, allSessions }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { isDark, toggleTheme } = useTheme();
  const { t } = useTranslation("sidebar");

  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (scrollRef.current) {
      scrollRef.current.scrollLeft += e.deltaY;
    }
  }, []);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "stretch",
        height: "100%",
        flex: 1,
        minWidth: 0,
      }}
    >
      <div
        ref={scrollRef}
        onWheel={handleWheel}
        style={{
          display: "flex",
          alignItems: "stretch",
          height: "100%",
          overflowX: "auto",
          overflowY: "hidden",
          flex: 1,
          minWidth: 0,
          scrollbarWidth: "none",
        }}
      >
        {openSessions.map((session, idx) => {
          const isActive = session.id === activeSessionId;
          const forkPath = allSessions ? computeForkPath(session.id, allSessions) : "";
          const baseTitle = session.name || session.firstMessage?.slice(0, 30) || session.id.slice(0, 12);
          const title = forkPath ? forkPath + " " + baseTitle : baseTitle;
          return (
            <div
              key={session.id}
              onClick={() => onSelectSession(session)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                height: "100%",
                paddingLeft: 12,
                paddingRight: 4,
                cursor: "pointer",
                background: isActive ? "var(--bg-selected)" : "transparent",
                borderTop: isActive ? "2px solid var(--accent)" : "2px solid transparent",
                borderRight: "1px solid var(--border)",
                whiteSpace: "nowrap",
                minWidth: 0,
                maxWidth: 200,
                flexShrink: 0,
                transition: "background 0.1s, border-color 0.1s",
                position: "relative",
              }}
              onMouseEnter={(e) => {
                if (!isActive) {
                  e.currentTarget.style.background = "var(--bg-hover)";
                }
              }}
              onMouseLeave={(e) => {
                if (!isActive) {
                  e.currentTarget.style.background = "transparent";
                }
              }}
            >
              <span
                style={{
                  fontSize: 11,
                  color: isActive ? "var(--text)" : "var(--text-muted)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  flex: 1,
                  minWidth: 0,
                  fontWeight: isActive ? 500 : 400,
                }}
                title={title}
              >
                {title}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(session.id);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 18,
                  height: 18,
                  padding: 0,
                  background: "none",
                  border: "none",
                  borderRadius: 4,
                  color: "var(--text-dim)",
                  cursor: "pointer",
                  flexShrink: 0,
                  transition: "background 0.1s, color 0.1s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color = "var(--text)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "none";
                  e.currentTarget.style.color = "var(--text-dim)";
                }}
                title={t("sidebar:tabs.closeTab")}
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <line x1="2" y1="2" x2="8" y2="8" />
                  <line x1="8" y1="2" x2="2" y2="8" />
                </svg>
              </button>
            </div>
          );
        })}
        {/* New session "+" button */}
        <button
          onClick={onNewSession}
          title={t("sidebar:tabs.newSession")}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 36,
            height: "100%",
            padding: 0,
            background: "none",
            border: "none",
            color: "var(--text-muted)",
            cursor: "pointer",
            flexShrink: 0,
            transition: "color 0.1s, background 0.1s",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = "var(--accent)";
            e.currentTarget.style.background = "var(--bg-hover)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = "var(--text-muted)";
            e.currentTarget.style.background = "none";
          }}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <line x1="7" y1="2" x2="7" y2="12" />
            <line x1="2" y1="7" x2="12" y2="7" />
          </svg>
        </button>
      </div>
      {activeWorkspaceName && (
        <div style={{
          display: "flex",
          alignItems: "center",
          gap: 5,
          height: "100%",
          paddingLeft: 10,
          paddingRight: 10,
          flexShrink: 0,
        }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
            stroke="var(--text-dim)"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            style={{ flexShrink: 0 }}
          >
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
          </svg>
          <span style={{
            fontSize: 11,
            fontWeight: 500,
            color: "var(--text-dim)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            maxWidth: 180,
          }}>
            {activeWorkspaceName}
          </span>
        </div>
      )}
      {/* Theme toggle */}
      <button
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          toggleTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
        }}
        title={isDark ? t("sidebar:tabs.switchLight") : t("sidebar:tabs.switchDark")}
        aria-label={isDark ? t("sidebar:tabs.switchLight") : t("sidebar:tabs.switchDark")}
        aria-pressed={isDark}
        style={{
          display: "flex", alignItems: "center", justifyContent: "center",
          width: 36, height: "100%", padding: 0,
          background: "none", border: "none", borderLeft: "1px solid var(--border)", borderRight: "1px solid var(--border)",
          color: "var(--text-muted)", cursor: "pointer", flexShrink: 0, transition: "color 0.12s",
        }}
        onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; }}
        onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-muted)"; }}
      >
        {isDark ? (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="5" />
            <line x1="12" y1="1" x2="12" y2="3" /><line x1="12" y1="21" x2="12" y2="23" />
            <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" /><line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
            <line x1="1" y1="12" x2="3" y2="12" /><line x1="21" y1="12" x2="23" y2="12" />
            <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" /><line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
          </svg>
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
          </svg>
        )}
      </button>
    </div>
  );
}
