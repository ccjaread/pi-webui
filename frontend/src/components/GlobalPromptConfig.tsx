import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { apiUrl, authedFetch } from "../lib/api-client";
import { SectionTitle } from "./settings-ui";

type PromptType = "override" | "append";

interface PromptEntry {
  key: PromptType;
  content: string;
  path: string;
  loaded: boolean;
}

const PROMPT_CONFIG: { key: PromptType; apiPath: string }[] = [
  { key: "override", apiPath: "/api/system-prompts/global" },
  { key: "append", apiPath: "/api/system-prompts/global-append" },
];

export function GlobalPromptConfig({ embedded }: { embedded?: boolean }) {
  const { t } = useTranslation("settings");
  const [entries, setEntries] = useState<Record<PromptType, PromptEntry>>({
    override: { key: "override", content: "", path: "", loaded: false },
    append: { key: "append", content: "", path: "", loaded: false },
  });
  const [selected, setSelected] = useState<PromptType>("override");
  const [editContent, setEditContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    for (const cfg of PROMPT_CONFIG) {
      authedFetch(apiUrl(cfg.apiPath))
        .then((r) => r.json())
        .then((data: { content: string; path: string }) => {
          setEntries((prev) => ({
            ...prev,
            [cfg.key]: { key: cfg.key, content: data.content ?? "", path: data.path ?? "", loaded: true },
          }));
          if (cfg.key === "override") {
            setEditContent(data.content ?? "");
          }
        })
        .catch(() => {
          setEntries((prev) => ({ ...prev, [cfg.key]: { ...prev[cfg.key], loaded: true } }));
        });
    }
  }, []);

  const handleSelect = useCallback(
    (key: PromptType) => {
      if (dirty) return;
      setSelected(key);
      setEditContent(entries[key].content);
      setDirty(false);
    },
    [entries, dirty],
  );

  const handleSave = useCallback(async () => {
    const cfg = PROMPT_CONFIG.find((c) => c.key === selected)!;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await authedFetch(apiUrl(cfg.apiPath), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: editContent }),
      });
      if (!res.ok) throw new Error(await res.text());
      setEntries((prev) => ({
        ...prev,
        [selected]: { ...prev[selected], content: editContent },
      }));
      setDirty(false);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, [selected, editContent]);

  const current = entries[selected];

  return (
    <div style={{ display: "flex", height: "100%", overflow: "hidden" }}>
      {/* Left: prompt type list */}
      <div
        style={{
          width: 200,
          borderRight: "1px solid var(--border)",
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
        }}
      >
        {!embedded && (
          <div
            style={{
              padding: "14px 16px",
              fontSize: 14,
              fontWeight: 600,
              color: "var(--text)",
              borderBottom: "1px solid var(--border)",
            }}
          >
            {t("settings:globalPrompts.header")}
          </div>
        )}
        {PROMPT_CONFIG.map((cfg) => {
          const isActive = selected === cfg.key && !dirty;
          const isTarget = selected === cfg.key;
          const hasContent = entries[cfg.key].content.trim().length > 0;
          return (
            <button
              key={cfg.key}
              onClick={() => handleSelect(cfg.key)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 16px",
                background: isTarget ? "var(--bg-selected)" : "none",
                border: "none",
                borderBottom: "1px solid var(--border)",
                cursor: dirty ? "not-allowed" : "pointer",
                width: "100%",
                textAlign: "left",
                opacity: dirty && !isTarget ? 0.5 : 1,
              }}
            >
              <div
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: "50%",
                  background: hasContent ? "var(--accent)" : "var(--text-muted)",
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontSize: 12,
                  fontWeight: isActive ? 600 : 400,
                  color: isTarget ? "var(--text)" : "var(--text-muted)",
                }}
              >
                {t(`settings:globalPrompts.${cfg.key === "override" ? "systemOverride" : "systemAppend"}`)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Right: editor */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {!current.loaded ? (
          <div style={{ padding: 40, color: "var(--text-muted)", fontSize: 13, textAlign: "center" }}>
            {t("settings:globalPrompts.loading")}
          </div>
        ) : (
          <>
            {/* Header */}
            <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)" }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", marginBottom: 4 }}>
                {t(`settings:globalPrompts.${selected === "override" ? "systemOverride" : "systemAppend"}`)}
              </div>
              {current.path && (
                <div style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                  {t("settings:globalPrompts.filePath", { path: current.path })}
                </div>
              )}
            </div>

            {/* Editor */}
            <div style={{ flex: 1, padding: "12px 16px", overflow: "hidden", display: "flex" }}>
              <textarea
                value={editContent}
                onChange={(e) => {
                  setEditContent(e.target.value);
                  setDirty(true);
                }}
                placeholder={t(
                  selected === "override"
                    ? "settings:globalPrompts.placeholder_override"
                    : "settings:globalPrompts.placeholder_append",
                )}
                spellCheck={false}
                style={{
                  flex: 1,
                  resize: "none",
                  background: "var(--bg)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: "12px 14px",
                  color: "var(--text)",
                  fontSize: 12,
                  lineHeight: 1.6,
                  fontFamily: "var(--font-mono)",
                  outline: "none",
                }}
              />
            </div>

            {/* Footer with save */}
            <div
              style={{
                padding: "10px 16px",
                borderTop: "1px solid var(--border)",
                display: "flex",
                alignItems: "center",
                gap: 12,
              }}
            >
              {dirty && (
                <>
                  <button
                    onClick={handleSave}
                    disabled={saving}
                    style={{
                      padding: "6px 16px",
                      fontSize: 12,
                      fontWeight: 600,
                      borderRadius: 6,
                      border: "none",
                      background: saving ? "var(--bg-hover)" : "var(--accent)",
                      color: saving ? "var(--text-muted)" : "#fff",
                      cursor: saving ? "wait" : "pointer",
                    }}
                  >
                    {saving ? t("settings:globalPrompts.saving") : t("settings:globalPrompts.save")}
                  </button>
                  <button
                    onClick={() => {
                      setEditContent(entries[selected].content);
                      setDirty(false);
                    }}
                    style={{
                      padding: "6px 16px",
                      fontSize: 12,
                      fontWeight: 600,
                      borderRadius: 6,
                      border: "1px solid var(--border)",
                      background: "none",
                      color: "var(--text-muted)",
                      cursor: "pointer",
                    }}
                  >
                    {t("settings:globalPrompts.cancel")}
                  </button>
                </>
              )}
              {saveError && (
                <span style={{ fontSize: 11, color: "var(--error, #e55)" }}>{saveError}</span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
