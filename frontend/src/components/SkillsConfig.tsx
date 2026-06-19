import { useState, useEffect, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { apiUrl, authedFetch } from "../lib/api-client";
import { Toggle, AddButton, AddButtonSlot } from "./settings-ui";
import { SkillEditorPanel } from "./SkillEditorPanel";
import type { SkillSearchResult } from "../lib/types";

interface Skill {
  name: string;
  description: string;
  filePath: string;
  baseDir: string;
  disableModelInvocation: boolean;
  sourceInfo: {
    source?: string;
    scope?: string;
  };
}

function shortenPath(p: string): string {
  return p.replace(/^\/(?:Users|home)\/[^/]+/, "~");
}

function SkillDetail({
  skill,
  onToggle,
  toggling,
  saveError,
  onEdit,
}: {
  skill: Skill;
  onToggle: (skill: Skill) => void;
  toggling: boolean;
  saveError: string | null;
  onEdit?: () => void;
}) {
  const enabled = !skill.disableModelInvocation;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Tag + path + toggle + edit */}
      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
        <span
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            color: "var(--text-dim)",
            flex: 1,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {shortenPath(skill.filePath)}
        </span>
        {onEdit && (
          <button
            onClick={onEdit}
            title="Edit skill"
            style={{
              flexShrink: 0,
              width: 28,
              height: 28,
              borderRadius: 5,
              border: "1px solid var(--border)",
              background: "var(--bg-panel)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-muted)",
              fontSize: 13,
              padding: 0,
            }}
          >
            ✎
          </button>
        )}
        <Toggle
          checked={enabled}
          disabled={toggling}
          onChange={() => onToggle(skill)}
          title={enabled ? "Visible in model prompt — click to disable" : "Hidden from model prompt — click to enable"}
        />
        {saveError && (
          <span style={{ fontSize: 12, color: "#f87171", flexShrink: 0 }}>
            {saveError}
          </span>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)", fontWeight: 500 }}>
          Name
        </span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 14, color: "var(--text)" }}>
          {skill.name}
        </span>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)", fontWeight: 500 }}>
          Description
        </span>
        <span style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.6 }}>
          {skill.description}
        </span>
      </div>
    </div>
  );
}

export function AddSkillPanel({ onInstalled }: { onInstalled: () => void }) {
  const { t } = useTranslation("settings");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SkillSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installedPkgs, setInstalledPkgs] = useState<Set<string>>(new Set());
  const [proxy, setProxy] = useState("");
  const [proxySaved, setProxySaved] = useState(false);
  const [proxySaving, setProxySaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    authedFetch(apiUrl("/api/skills/proxy"))
      .then((r) => r.json())
      .then((d: { proxy?: string }) => setProxy(d.proxy ?? ""))
      .catch(() => {});
  }, []);

  const saveProxy = useCallback(async () => {
    setProxySaving(true);
    try {
      await authedFetch(apiUrl("/api/skills/proxy"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proxy: proxy.trim() }),
      });
      setProxySaved(true);
      setTimeout(() => setProxySaved(false), 2000);
    } catch {
      /* ignore */
    } finally {
      setProxySaving(false);
    }
  }, [proxy]);

  const search = useCallback(async (q: string) => {
    if (!q.trim()) return;
    setSearching(true);
    setSearchError(null);
    setResults([]);
    try {
      const res = await authedFetch(apiUrl("/api/skills/search"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q.trim() }),
      });
      const d = (await res.json()) as {
        results?: SkillSearchResult[];
        error?: string;
      };
      if (d.error) {
        setSearchError(d.error);
        return;
      }
      setResults(d.results ?? []);
      if ((d.results ?? []).length === 0) setSearchError(t("settings:skills.noResults"));
    } catch (e) {
      setSearchError(String(e));
    } finally {
      setSearching(false);
    }
  }, [t]);

  const install = useCallback(
    async (pkg: string) => {
      setInstalling(pkg);
      setInstallError(null);
      try {
        const res = await authedFetch(apiUrl("/api/skills/install"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ package: pkg }),
        });
        const d = (await res.json()) as { success?: boolean; error?: string };
        if (!res.ok || d.error) {
          setInstallError(d.error ?? `HTTP ${res.status}`);
          return;
        }
        setInstalledPkgs((prev) => new Set(prev).add(pkg));
        onInstalled();
      } catch (e) {
        setInstallError(String(e));
      } finally {
        setInstalling(null);
      }
    },
    [onInstalled],
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Proxy config */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)", fontWeight: 500, flexShrink: 0 }}>
          {t("settings:skills.proxyLabel")}
        </span>
        <input
          value={proxy}
          onChange={(e) => { setProxy(e.target.value); setProxySaved(false); }}
          placeholder={t("settings:skills.proxyPlaceholder")}
          style={{
            flex: 1,
            padding: "5px 8px",
            fontSize: 12,
            background: "var(--bg-panel)",
            border: "1px solid var(--border)",
            borderRadius: 5,
            color: "var(--text)",
            outline: "none",
            fontFamily: "var(--font-mono)",
          }}
        />
        <button
          onClick={saveProxy}
          disabled={proxySaving}
          style={{
            padding: "5px 10px",
            fontSize: 11,
            borderRadius: 5,
            border: "1px solid var(--border)",
            background: proxySaved ? "rgba(34,197,94,0.1)" : "var(--bg-panel)",
            color: proxySaved ? "#16a34a" : "var(--text-muted)",
            cursor: "pointer",
            flexShrink: 0,
          }}
        >
          {proxySaved ? t("settings:skills.proxySaved") : t("settings:skills.proxySave")}
        </button>
      </div>

      {/* Search row */}
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") search(query);
          }}
          placeholder={t("settings:skills.searchPlaceholder")}
          style={{
            flex: 1,
            padding: "7px 10px",
            fontSize: 13,
            background: "var(--bg-panel)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            color: "var(--text)",
            outline: "none",
          }}
        />
        <button
          onClick={() => search(query)}
          disabled={searching || !query.trim()}
          style={{
            padding: "7px 16px",
            fontSize: 13,
            borderRadius: 6,
            border: "none",
            background: "var(--accent)",
            color: "#fff",
            cursor: searching || !query.trim() ? "not-allowed" : "pointer",
            opacity: searching || !query.trim() ? 0.5 : 1,
            flexShrink: 0,
          }}
        >
          {searching ? t("settings:skills.searching") : t("settings:skills.searchButton")}
        </button>
      </div>

      {/* Errors */}
      {searchError && (
        <div style={{ fontSize: 12, color: "#f87171", marginBottom: 8 }}>{searchError}</div>
      )}
      {installError && (
        <div style={{ fontSize: 12, color: "#f87171", marginBottom: 8, wordBreak: "break-word" }}>
          {installError}
        </div>
      )}

      {/* Results list */}
      {results.length > 0 ? (
        <div style={{ flex: 1, overflowY: "auto" }}>
          {results.map((r) => {
            const isInstalled = installedPkgs.has(r.package);
            const isInstalling = installing === r.package;
            const atIdx = r.package.indexOf("@");
            const repopart = atIdx > -1 ? r.package.slice(0, atIdx) : r.package;
            const skillpart = atIdx > -1 ? r.package.slice(atIdx + 1) : null;
            return (
              <div
                key={r.package}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  padding: "12px 0",
                  borderBottom: "1px solid var(--border)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", marginBottom: 3 }}>
                    {skillpart ?? repopart}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-dim)" }}>
                      {repopart}
                    </span>
                    <span style={{ fontSize: 12, color: "var(--text-muted)", fontWeight: 500 }}>
                      {r.installs}
                    </span>
                    {r.url && (
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noreferrer"
                        style={{ fontSize: 12, color: "var(--accent)", textDecoration: "none" }}
                      >
                        {t("settings:skills.externalLink")}
                      </a>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => !isInstalled && !isInstalling && install(r.package)}
                  disabled={isInstalled || isInstalling || installing !== null}
                  style={{
                    flexShrink: 0,
                    padding: "5px 14px",
                    fontSize: 12,
                    fontWeight: 500,
                    borderRadius: 5,
                    border: "1px solid var(--border)",
                    cursor: isInstalled || isInstalling || installing !== null ? "not-allowed" : "pointer",
                    background: isInstalled ? "rgba(34,197,94,0.1)" : "none",
                    color: isInstalled ? "#16a34a" : isInstalling ? "var(--accent)" : "var(--text-muted)",
                    transition: "color 0.12s",
                  }}
                >
                  {isInstalled ? t("settings:skills.installed") : isInstalling ? t("settings:skills.installing") : t("settings:skills.install")}
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        !searchError && !searching && (
          <div style={{ fontSize: 13, color: "var(--text-dim)", lineHeight: 1.8 }}>
            {t("settings:skills.emptyState")}
          </div>
        )
      )}
    </div>
  );
}

export function SkillsConfig({ embedded }: { embedded?: boolean }) {
  const { t } = useTranslation("settings");
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [toggling, setToggling] = useState<Set<string>>(new Set());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<"list" | "create" | "edit" | "registry">("list");
  const [editSkillName, setEditSkillName] = useState<string | null>(null);

  const loadSkills = useCallback(() => {
    setLoading(true);
    setError(null);
    authedFetch(apiUrl("/api/skills/global"))
      .then((r) => r.json())
      .then((d: { skills?: Skill[]; error?: string }) => {
        if (d.error) {
          setError(d.error);
          return;
        }
        const list = d.skills ?? [];
        setSkills(list);
        if (list.length > 0 && !selected) setSelected(list[0].filePath);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [selected]);

  useEffect(() => {
    loadSkills();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = useCallback(async (skill: Skill) => {
    const next = !skill.disableModelInvocation;
    setToggling((s) => new Set(s).add(skill.filePath));
    setSaveError(null);
    try {
      const res = await authedFetch(apiUrl("/api/skills/global"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          skillName: skill.name,
          disableModelInvocation: next,
        }),
      });
      const d = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || d.error) {
        setSaveError(d.error ?? `HTTP ${res.status}`);
        return;
      }
      setSkills((prev) =>
        prev.map((s) =>
          s.filePath === skill.filePath
            ? { ...s, disableModelInvocation: next }
            : s,
        ),
      );
    } catch (e) {
      setSaveError(String(e));
    } finally {
      setToggling((s) => {
        const n = new Set(s);
        n.delete(skill.filePath);
        return n;
      });
    }
  }, []);

  const selectedSkill = skills.find((s) => s.filePath === selected) ?? null;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      {!embedded && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            padding: "12px 18px",
            borderBottom: "1px solid var(--border)",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text)" }}>
              {t("settings:skills.header")}
            </span>
          </div>
        </div>
      )}

      {/* Body */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        {/* Left: skill list */}
        <div
          style={{
            width: 210,
            borderRight: "1px solid var(--border)",
            display: "flex",
            flexDirection: "column",
            flexShrink: 0,
            background: "var(--bg-panel)",
          }}
        >
          <div style={{ flex: 1, overflowY: "auto", padding: "8px 6px" }}>
            {loading ? (
              <div style={{ padding: "10px 8px", fontSize: 12, color: "var(--text-muted)" }}>
                {t("settings:skills.loading")}
              </div>
            ) : error ? (
              <div style={{ padding: "10px 8px", fontSize: 11, color: "#f87171" }}>
                {error}
              </div>
            ) : skills.length === 0 ? (
              <div style={{ padding: "10px 8px", fontSize: 11, color: "var(--text-dim)" }}>
                {t("settings:skills.noSkills")}
              </div>
            ) : (
              skills.map((skill) => {
                const isSelected = (editorMode === "list" || editorMode === "registry") && selected === skill.filePath;
                const disabled = skill.disableModelInvocation;
                return (
                  <div
                    key={skill.filePath}
                    onClick={() => {
                      setSelected(skill.filePath);
                      setEditorMode("list");
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                      padding: "8px 8px",
                      borderRadius: 5,
                      cursor: "pointer",
                      background: isSelected ? "var(--bg-selected)" : "none",
                    }}
                    onMouseEnter={(e) => {
                      if (!isSelected) e.currentTarget.style.background = "var(--bg-hover)";
                    }}
                    onMouseLeave={(e) => {
                      if (!isSelected) e.currentTarget.style.background = "none";
                    }}
                  >
                    <span
                      style={{
                        flexShrink: 0,
                        width: 7,
                        height: 7,
                        borderRadius: "50%",
                        background: disabled ? "var(--border)" : "var(--accent)",
                        boxShadow: disabled ? "none" : "0 0 4px var(--accent)",
                        transition: "background 0.15s, box-shadow 0.15s",
                      }}
                    />
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: isSelected ? 600 : 400,
                        color: disabled ? "var(--text-dim)" : "var(--text)",
                        fontFamily: "var(--font-mono)",
                        flex: 1,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {skill.name}
                    </span>
                  </div>
                );
              })
            )}
          </div>
          {/* Add skill button */}
          <AddButtonSlot>
            <div style={{ display: "flex", gap: 6 }}>
              <AddButton onClick={() => { setEditorMode("registry"); }}>
                + {t("settings:skills.addFromRegistry")}
              </AddButton>
              <AddButton onClick={() => { setEditorMode("create"); setEditSkillName(null); }}>
                + {t("settings:skillEditor.createManually")}
              </AddButton>
            </div>
          </AddButtonSlot>
        </div>

        {/* Right: detail or add panel */}
        <div style={{ flex: 1, overflowY: "auto", padding: 20 }}>
          {editorMode === "registry" ? (
            <AddSkillPanel
              onInstalled={() => { loadSkills(); }}
            />
          ) : editorMode === "create" ? (
            <SkillEditorPanel
              mode="create"
              scope="global"
              onSaved={() => { setEditorMode("list"); loadSkills(); }}
              onCancelled={() => setEditorMode("list")}
            />
          ) : editorMode === "edit" && editSkillName ? (
            <SkillEditorPanel
              mode="edit"
              scope="global"
              skillName={editSkillName}
              onSaved={() => { setEditorMode("list"); loadSkills(); }}
              onCancelled={() => setEditorMode("list")}
              onDelete={() => { setEditorMode("list"); setSelected(null); loadSkills(); }}
            />
          ) : loading ? null : selectedSkill ? (
            <SkillDetail
              key={selectedSkill.filePath}
              skill={selectedSkill}
              onToggle={toggle}
              toggling={toggling.has(selectedSkill.filePath)}
              saveError={saveError}
              onEdit={() => { setEditorMode("edit"); setEditSkillName(selectedSkill.name); }}
            />
          ) : (
            <div
              style={{
                height: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--text-dim)",
                fontSize: 13,
              }}
            >
              {t("settings:skills.selectSkill")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
