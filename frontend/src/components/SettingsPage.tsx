import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ModelsConfig } from "./ModelsConfig";
import { SkillsConfig } from "./SkillsConfig";
import { GlobalPromptConfig } from "./GlobalPromptConfig";
import { McpConfig } from "./McpConfig";
import { UserManagementPanel } from "./UserManagementPanel";
import { InvitationCodesPanel } from "./InvitationCodesPanel";
import { useAudio } from "../hooks/useAudio";
import { Toggle, SectionTitle } from "./settings-ui";
import { apiUrl, authedFetch } from "../lib/api-client";
import { useAuth } from "../lib/auth-context";

type SettingsTab = "general" | "tools" | "models" | "skills" | "mcp" | "global-prompts" | "workspace-prompts" | "users" | "invitations";

const BUILTIN_TOOLS = [
  { name: "read", desc: "Read file contents" },
  { name: "bash", desc: "Execute shell commands" },
  { name: "edit", desc: "Edit files with diff" },
  { name: "write", desc: "Write or create files" },
  { name: "grep", desc: "Search file contents" },
  { name: "find", desc: "Find files by name" },
  { name: "ls", desc: "List directory contents" },
];

interface Props {
  onClose: () => void;
  systemPrompt: string | null;
  workspaceId: string | null;
  onModelsConfigClose: () => void;
  activeToolNames: string[];
  onToolNamesChange: (names: string[]) => void;
  userRole?: "admin" | "user";
  onLogout?: () => void;
}

interface PromptSource {
  label: string;
  content: string;
  path: string;
}

function WorkspacePromptsPanel({ systemPrompt, workspaceId }: { systemPrompt: string | null; workspaceId: string }) {
  const { t } = useTranslation("settings");
  const [sources, setSources] = useState<PromptSource[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const loadSources = async () => {
      setLoading(true);
      try {
        const [globalOverride, globalAppend, workspaceOverride, workspaceAppend] = await Promise.all([
          authedFetch(apiUrl("/api/system-prompts/global")).then((r) => r.json()),
          authedFetch(apiUrl("/api/system-prompts/global-append")).then((r) => r.json()),
          authedFetch(apiUrl(`/api/system-prompts?workspaceId=${encodeURIComponent(workspaceId)}`)).then((r) => r.json()),
          authedFetch(apiUrl(`/api/system-prompts/append?workspaceId=${encodeURIComponent(workspaceId)}`)).then((r) => r.json()),
        ]);
        if (cancelled) return;
        setSources([
          {
            label: t("settings:workspacePrompts.globalOverride"),
            content: globalOverride.content ?? "",
            path: globalOverride.path ?? "",
          },
          {
            label: t("settings:workspacePrompts.globalAppend"),
            content: globalAppend.content ?? "",
            path: globalAppend.path ?? "",
          },
          {
            label: t("settings:workspacePrompts.workspaceOverride"),
            content: workspaceOverride.content ?? "",
            path: workspaceOverride.path ?? "",
          },
          {
            label: t("settings:workspacePrompts.workspaceAppend"),
            content: workspaceAppend.content ?? "",
            path: workspaceAppend.path ?? "",
          },
        ]);
      } catch {
        if (!cancelled) setSources([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    loadSources();
    return () => { cancelled = true; };
  }, [workspaceId, t]);

  const sourceBlock: React.CSSProperties = {
    background: "var(--bg)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    padding: "10px 14px",
    marginBottom: 10,
  };

  return (
    <div style={{ padding: "16px 20px", height: "100%", overflowY: "auto" }}>
      {/* Effective System Prompt */}
      <SectionTitle>{t("settings:workspacePrompts.effective")}</SectionTitle>
      <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 8 }}>
        {t("settings:workspacePrompts.effectiveDesc")}
      </div>
      {systemPrompt ? (
        <div
          style={{
            ...sourceBlock,
            color: "var(--text-muted)",
            fontSize: 11,
            lineHeight: 1.7,
            whiteSpace: "pre-wrap",
            fontFamily: "var(--font-mono)",
            maxHeight: 300,
            overflowY: "auto",
          }}
        >
          {systemPrompt}
        </div>
      ) : (
        <div style={{ ...sourceBlock, color: "var(--text-muted)", fontSize: 12, fontStyle: "italic" }}>
          {t("settings:workspacePrompts.effectiveNull")}
        </div>
      )}

      {/* Configuration Sources */}
      <div style={{ marginTop: 20 }}>
        <SectionTitle>{t("settings:workspacePrompts.sources")}</SectionTitle>
        {loading ? (
          <div style={{ padding: 20, color: "var(--text-muted)", fontSize: 12, textAlign: "center" }}>
            {t("settings:workspacePrompts.loading")}
          </div>
        ) : (
          sources.map((src) => (
            <div key={src.label} style={sourceBlock}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text)" }}>{src.label}</span>
                {src.path && (
                  <span style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                    {t("settings:workspacePrompts.filePath", { path: src.path })}
                  </span>
                )}
              </div>
              {src.content.trim() ? (
                <div
                  style={{
                    color: "var(--text-muted)",
                    fontSize: 11,
                    lineHeight: 1.6,
                    whiteSpace: "pre-wrap",
                    fontFamily: "var(--font-mono)",
                    maxHeight: 120,
                    overflowY: "auto",
                  }}
                >
                  {src.content}
                </div>
              ) : (
                <div style={{ fontSize: 11, color: "var(--text-muted)", fontStyle: "italic" }}>
                  {t("settings:workspacePrompts.empty")}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function SettingsPage({ onClose, systemPrompt, workspaceId, onModelsConfigClose, activeToolNames, onToolNamesChange, userRole, onLogout }: Props) {
  const { t, i18n } = useTranslation("settings");
  const { currentUser, logout: authLogout } = useAuth();
  const [activeTab, setActiveTab] = useState<SettingsTab>("general");
  const { soundEnabled, onSoundToggle } = useAudio();
  const [changePasswordMode, setChangePasswordMode] = useState(false);
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState(false);

  const tabContainerRef = useRef<HTMLDivElement>(null);
  const tabMeasureRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [tabWidths, setTabWidths] = useState<number[]>([]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [dropdownPos, setDropdownPos] = useState<{ top: number; right: number } | null>(null);

  const handleChangePassword = async () => {
    setPasswordError("");
    setPasswordSuccess(false);
    if (newPassword.length < 6) { setPasswordError("Password must be at least 6 characters"); return; }
    if (newPassword !== confirmPassword) { setPasswordError("Passwords do not match"); return; }
    try {
      const res = await authedFetch(apiUrl("/api/users/me/password"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ new_password: newPassword }),
      });
      if (res.ok) {
        setPasswordSuccess(true);
        setOldPassword("");
        setNewPassword("");
        setConfirmPassword("");
        setChangePasswordMode(false);
      } else {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setPasswordError(data.error ?? "Failed to change password");
      }
    } catch {
      setPasswordError("Network error");
    }
  };

  const handleLogout = () => {
    authLogout();
    onLogout?.();
    onClose();
  };

  const toggleTool = (toolName: string) => {
    if (activeToolNames.includes(toolName)) {
      onToolNamesChange(activeToolNames.filter((n) => n !== toolName));
    } else {
      onToolNamesChange([...activeToolNames, toolName]);
    }
  };

  const allOn = () => onToolNamesChange(BUILTIN_TOOLS.map((t) => t.name));
  const allOff = () => onToolNamesChange([]);

  const tabs: { key: SettingsTab; label: string; icon: React.ReactNode }[] = [
    {
      key: "general",
      label: t("settings:tabs.general"),
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="2" y1="12" x2="22" y2="12" />
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </svg>
      ),
    },
    {
      key: "tools",
      label: t("settings:tabs.tools"),
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
        </svg>
      ),
    },
    {
      key: "models",
      label: t("settings:tabs.models"),
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="4" width="16" height="16" rx="2" /><rect x="9" y="9" width="6" height="6" />
          <line x1="9" y1="1" x2="9" y2="4" /><line x1="15" y1="1" x2="15" y2="4" />
          <line x1="9" y1="20" x2="9" y2="23" /><line x1="15" y1="20" x2="15" y2="23" />
          <line x1="20" y1="9" x2="23" y2="9" /><line x1="20" y1="14" x2="23" y2="14" />
          <line x1="1" y1="9" x2="4" y2="9" /><line x1="1" y1="14" x2="4" y2="14" />
        </svg>
      ),
    },
    {
      key: "global-prompts",
      label: t("settings:tabs.globalPrompts"),
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 20h9" /><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
      ),
    },
    {
      key: "workspace-prompts",
      label: t("settings:tabs.workspacePrompts"),
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" />
        </svg>
      ),
    },
    {
      key: "skills",
      label: t("settings:tabs.skills"),
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20" />
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10A15.3 15.3 0 0 1 12 2z" />
        </svg>
      ),
    },
    {
      key: "mcp",
      label: t("settings:tabs.mcp"),
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2v6m0 8v6M2 12h6m8 0h6" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      ),
    },
    {
      key: "users",
      label: t("settings:tabs.users"),
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      ),
    },
    {
      key: "invitations",
      label: t("settings:tabs.invitations"),
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      ),
    },
  ];

  // Filter tabs by user role — regular users only see general and workspace-prompts
  const visibleTabs = userRole === "user"
    ? tabs.filter((t) => t.key === "general" || t.key === "workspace-prompts")
    : tabs.filter((t) => {
        // Users and invitations tabs only for admin
        if ((t.key === "users" || t.key === "invitations") && userRole !== "admin") return false;
        return true;
      });

  // If active tab was filtered out, reset to first visible tab
  const effectiveTab = visibleTabs.some((t) => t.key === activeTab) ? activeTab : (visibleTabs[0]?.key ?? "general");

  // ResizeObserver for tab container
  useEffect(() => {
    const el = tabContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Measure individual tab widths from hidden measurement container
  useEffect(() => {
    const el = tabMeasureRef.current;
    if (!el) return;
    const widths = Array.from(el.children).map(
      (child) => (child as HTMLElement).offsetWidth
    );
    setTabWidths(widths);
  }, [visibleTabs.length, i18n.language]);

  // Click-outside handler for "More..." dropdown
  useEffect(() => {
    if (!moreOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        moreButtonRef.current?.contains(target) ||
        dropdownRef.current?.contains(target)
      ) {
        return;
      }
      setMoreOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [moreOpen]);

  // Compute which tabs fit in the bar and which overflow
  const MORE_BUTTON_WIDTH = 80;
  const { visibleInBar: inBarTabs, overflowed: overflowTabs } = useMemo(() => {
    if (tabWidths.length === 0 || containerWidth === 0) {
      return { visibleInBar: visibleTabs, overflowed: [] as typeof visibleTabs };
    }
    const totalTabWidth = tabWidths.reduce((sum, w) => sum + w, 0);
    if (totalTabWidth <= containerWidth) {
      return { visibleInBar: visibleTabs, overflowed: [] as typeof visibleTabs };
    }
    const availableWidth = containerWidth - MORE_BUTTON_WIDTH;
    let usedWidth = 0;
    let splitIndex = 0;
    for (let i = 0; i < tabWidths.length; i++) {
      if (usedWidth + tabWidths[i] > availableWidth) break;
      usedWidth += tabWidths[i];
      splitIndex = i + 1;
    }
    // Ensure at least the first tab is always visible
    if (splitIndex === 0 && visibleTabs.length > 0) splitIndex = 1;
    return {
      visibleInBar: visibleTabs.slice(0, splitIndex),
      overflowed: visibleTabs.slice(splitIndex),
    };
  }, [visibleTabs, tabWidths, containerWidth]);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        display: "flex",
        background: "rgba(0,0,0,0.5)",
        backdropFilter: "blur(4px)",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 960,
          height: "100%",
          maxHeight: "85vh",
          margin: "auto",
          display: "flex",
          flexDirection: "column",
          background: "var(--bg-panel)",
          borderRadius: 12,
          border: "1px solid var(--border)",
          boxShadow: "0 20px 60px rgba(0,0,0,0.3)",
          overflow: "hidden",
          alignSelf: "center",
        }}
      >
        {/* Hidden measurement div for tab widths */}
        <div
          ref={tabMeasureRef}
          aria-hidden
          style={{
            position: "absolute",
            visibility: "hidden",
            pointerEvents: "none",
            display: "flex",
            gap: 0,
            whiteSpace: "nowrap",
            fontSize: 12,
          }}
        >
          {visibleTabs.map((tab) => (
            <div key={tab.key} style={{
              display: "flex", alignItems: "center", gap: 6,
              padding: "0 14px", height: 48, whiteSpace: "nowrap", flexShrink: 0,
            }}>
              <span style={{ width: 14, height: 14 }}>{tab.icon}</span>
              {tab.label}
            </div>
          ))}
        </div>
        {/* Header */}
        <div style={{
          display: "flex",
          alignItems: "center",
          padding: "0 16px",
          height: 48,
          borderBottom: "1px solid var(--border)",
          flexShrink: 0,
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>{t("settings:header")}</span>
          </div>

          {/* Tab buttons */}
          <div
            ref={tabContainerRef}
            style={{ display: "flex", gap: 0, marginLeft: 24, overflow: "hidden", flex: 1, minWidth: 0 }}
          >
            {inBarTabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "0 14px",
                  height: 48,
                  background: "none",
                  border: "none",
                  borderBottom: effectiveTab === tab.key ? "2px solid var(--accent)" : "2px solid transparent",
                  color: effectiveTab === tab.key ? "var(--text)" : "var(--text-muted)",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: effectiveTab === tab.key ? 600 : 400,
                  transition: "color 0.1s, border-color 0.1s",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
                onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.color = effectiveTab === tab.key ? "var(--text)" : "var(--text-muted)"; }}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
            {overflowTabs.length > 0 && (
              <div ref={moreButtonRef}>
                <button
                  onClick={() => {
                    if (moreOpen) {
                      setMoreOpen(false);
                    } else {
                      const rect = moreButtonRef.current?.getBoundingClientRect();
                      if (rect) {
                        setDropdownPos({ top: rect.bottom, right: window.innerWidth - rect.right });
                      }
                      setMoreOpen(true);
                    }
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                    padding: "0 14px",
                    height: 48,
                    background: "none",
                    border: "none",
                    borderBottom: "2px solid transparent",
                    color: moreOpen ? "var(--text)" : "var(--text-muted)",
                    cursor: "pointer",
                    fontSize: 12,
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.color = moreOpen ? "var(--text)" : "var(--text-muted)"; }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="1" /><circle cx="12" cy="5" r="1" /><circle cx="12" cy="19" r="1" />
                  </svg>
                  {t("settings:tabs.more")}
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
              </div>
            )}
          </div>

          {/* Close button */}
          <button
            onClick={onClose}
            style={{
              marginLeft: "auto",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 32,
              height: 32,
              padding: 0,
              background: "none",
              border: "none",
              borderRadius: 8,
              color: "var(--text-muted)",
              cursor: "pointer",
              transition: "background 0.12s, color 0.12s",
              flexShrink: 0,
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = "var(--bg-hover)"; e.currentTarget.style.color = "var(--text)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = "none"; e.currentTarget.style.color = "var(--text-muted)"; }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div style={{ flex: 1, overflow: "hidden" }}>
          {effectiveTab === "tools" && (
            <div style={{ padding: "16px 20px", height: "100%", overflowY: "auto" }}>
              {/* Built-in Tools */}
              <SectionTitle>{t("settings:tools.toolsTitle")}</SectionTitle>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10 }}>
                {t("settings:tools.toolsDesc")}
              </div>

              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                <button
                  onClick={allOn}
                  style={{
                    padding: "3px 10px", fontSize: 11, borderRadius: 4,
                    border: "1px solid var(--border)", background: "none",
                    color: "var(--text-muted)", cursor: "pointer",
                  }}
                >
                  {t("settings:tools.allOn")}
                </button>
                <button
                  onClick={allOff}
                  style={{
                    padding: "3px 10px", fontSize: 11, borderRadius: 4,
                    border: "1px solid var(--border)", background: "none",
                    color: "var(--text-muted)", cursor: "pointer",
                  }}
                >
                  {t("settings:tools.allOff")}
                </button>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {BUILTIN_TOOLS.map((tool) => (
                  <div
                    key={tool.name}
                    style={{
                      display: "flex", alignItems: "center", justifyContent: "space-between",
                      padding: "6px 10px", borderRadius: 6,
                      background: activeToolNames.includes(tool.name) ? "var(--bg-selected)" : "var(--bg)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <div>
                      <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text)", fontFamily: "var(--font-mono)" }}>{tool.name}</span>
                      <span style={{ fontSize: 11, color: "var(--text-muted)", marginLeft: 8 }}>{tool.desc}</span>
                    </div>
                    <Toggle
                      checked={activeToolNames.includes(tool.name)}
                      onChange={() => toggleTool(tool.name)}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
          {effectiveTab === "general" && (
            <div style={{ padding: "16px 20px", height: "100%", overflowY: "auto" }}>
              {/* User Account Section */}
              {currentUser && (
                <div style={{
                  marginBottom: 20, padding: "12px 14px", borderRadius: 8,
                  background: "var(--bg)", border: "1px solid var(--border)",
                }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: changePasswordMode ? 12 : 0 }}>
                    <span style={{
                      width: 36, height: 36, borderRadius: "50%",
                      background: currentUser.role === "admin" ? "#3b82f6" : "#6b7280",
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: 14, fontWeight: 700, color: "#fff", flexShrink: 0,
                    }}>
                      {currentUser.username[0].toUpperCase()}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>{currentUser.username}</span>
                        <span style={{
                          fontSize: 10, padding: "1px 6px", borderRadius: 3,
                          background: currentUser.role === "admin" ? "rgba(59,130,246,0.15)" : "rgba(107,114,128,0.15)",
                          color: currentUser.role === "admin" ? "#3b82f6" : "#6b7280",
                          fontWeight: 600,
                        }}>
                          {currentUser.role === "admin" ? "Admin" : "User"}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                        Logged in
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                      <button
                        onClick={() => { setChangePasswordMode(!changePasswordMode); setPasswordError(""); setPasswordSuccess(false); }}
                        style={{
                          padding: "4px 10px", fontSize: 11, borderRadius: 4,
                          border: "1px solid var(--border)", background: "none",
                          color: "var(--text-muted)", cursor: "pointer",
                        }}
                      >
                        {t("settings:general.changePassword")}
                      </button>
                      <button
                        onClick={handleLogout}
                        style={{
                          padding: "4px 10px", fontSize: 11, borderRadius: 4,
                          border: "1px solid rgba(239,68,68,0.3)", background: "rgba(239,68,68,0.1)",
                          color: "#ef4444", cursor: "pointer",
                        }}
                      >
                        {t("settings:general.logout")}
                      </button>
                    </div>
                  </div>
                  {passwordSuccess && (
                    <div style={{ fontSize: 12, color: "#22c55e", marginTop: 8 }}>
                      Password changed successfully
                    </div>
                  )}
                  {changePasswordMode && (
                    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                      {passwordError && (
                        <div style={{ fontSize: 12, color: "#ef4444" }}>{passwordError}</div>
                      )}
                      <input
                        type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={t("settings:general.newPasswordPlaceholder")}
                        style={{
                          padding: "6px 10px", borderRadius: 5, border: "1px solid var(--border)",
                          background: "var(--bg-panel)", color: "var(--text)", fontSize: 12, outline: "none",
                        }}
                      />
                      <input
                        type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={t("settings:general.confirmPasswordPlaceholder")}
                        style={{
                          padding: "6px 10px", borderRadius: 5, border: "1px solid var(--border)",
                          background: "var(--bg-panel)", color: "var(--text)", fontSize: 12, outline: "none",
                        }}
                      />
                      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                        <button
                          onClick={() => { setChangePasswordMode(false); setPasswordError(""); }}
                          style={{ padding: "4px 10px", fontSize: 11, borderRadius: 4, border: "1px solid var(--border)", background: "none", color: "var(--text-muted)", cursor: "pointer" }}
                        >
                          Cancel
                        </button>
                        <button
                          onClick={handleChangePassword}
                          style={{ padding: "4px 10px", fontSize: 11, borderRadius: 4, border: "none", background: "var(--accent, #3b82f6)", color: "#fff", cursor: "pointer" }}
                        >
                          {t("settings:general.changePassword")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", marginBottom: 12 }}>
                {t("settings:general.language")}
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10 }}>
                {t("settings:general.languageDesc")}
              </div>
              <select
                value={i18n.language}
                onChange={(e) => i18n.changeLanguage(e.target.value)}
                style={{
                  padding: "6px 9px",
                  background: "var(--bg-panel)",
                  border: "1px solid var(--border)",
                  borderRadius: 5,
                  color: "var(--text)",
                  fontSize: 12,
                  outline: "none",
                  width: "100%",
                  boxSizing: "border-box",
                }}
              >
                <option value="en">English</option>
                <option value="zh-CN">简体中文</option>
                <option value="zh-HK">繁體中文（香港）</option>
              </select>
              <div style={{ marginTop: 20 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", marginBottom: 4 }}>
                      {t("settings:general.sound")}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      {t("settings:general.soundDesc")}
                    </div>
                  </div>
                  <Toggle checked={soundEnabled} onChange={onSoundToggle} />
                </div>
              </div>
            </div>
          )}
          {effectiveTab === "models" && (
            <div style={{ height: "100%" }}>
              <ModelsConfig
                onClose={() => {
                  onModelsConfigClose();
                }}
                embedded
              />
            </div>
          )}
          {effectiveTab === "global-prompts" && (
            <div style={{ height: "100%" }}>
              <GlobalPromptConfig embedded />
            </div>
          )}
          {effectiveTab === "workspace-prompts" && (
            <div style={{ height: "100%", overflowY: "auto" }}>
              {workspaceId ? (
                <WorkspacePromptsPanel systemPrompt={systemPrompt} workspaceId={workspaceId} />
              ) : (
                <div style={{ padding: "40px 20px", color: "var(--text-muted)", fontSize: 13, textAlign: "center" }}>
                  {t("settings:workspacePrompts.noWorkspace")}
                </div>
              )}
            </div>
          )}
          {effectiveTab === "skills" && (
            <div style={{ height: "100%" }}>
              <SkillsConfig embedded />
            </div>
          )}
          {effectiveTab === "mcp" && (
            <div style={{ height: "100%" }}>
              <McpConfig />
            </div>
          )}
          {effectiveTab === "users" && (
            <div style={{ height: "100%" }}>
              <UserManagementPanel />
            </div>
          )}
          {effectiveTab === "invitations" && (
            <div style={{ height: "100%" }}>
              <InvitationCodesPanel />
            </div>
          )}
        </div>
      </div>
      {moreOpen && dropdownPos && createPortal(
        <div
          ref={dropdownRef}
          style={{
            position: "fixed",
            top: dropdownPos.top,
            right: dropdownPos.right,
            zIndex: 1100,
            minWidth: 180,
            background: "var(--bg-panel)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: 4,
            boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
          }}
        >
          {overflowTabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => { setActiveTab(tab.key); setMoreOpen(false); }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                width: "100%",
                padding: "7px 12px",
                background: effectiveTab === tab.key ? "var(--bg-selected)" : "none",
                border: "none",
                color: effectiveTab === tab.key ? "var(--text)" : "var(--text-muted)",
                cursor: "pointer",
                fontSize: 12,
                textAlign: "left",
                fontWeight: effectiveTab === tab.key ? 600 : 400,
                whiteSpace: "nowrap",
                borderRadius: 4,
              }}
              onMouseEnter={(e) => {
                if (effectiveTab !== tab.key) e.currentTarget.style.background = "var(--bg-hover)";
              }}
              onMouseLeave={(e) => {
                if (effectiveTab !== tab.key) e.currentTarget.style.background = "none";
              }}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}
