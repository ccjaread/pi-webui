import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import MDEditor from "@uiw/react-md-editor";
import { useTheme } from "../hooks/useTheme";
import { createSkillApi, readSkillApi, updateSkillApi, deleteSkillApi } from "../lib/api-client";
import { TextInput, Field } from "./settings-ui";

const DEFAULT_TEMPLATE = `---
name:
description:
---

# Skill Instructions

`;

interface SkillEditorPanelProps {
  mode: "create" | "edit";
  scope: "global" | "workspace";
  workspaceId?: string;
  skillName?: string;
  onSaved: () => void;
  onCancelled: () => void;
  onDelete?: () => void;
}

const btnStyle: React.CSSProperties = {
  padding: "6px 14px",
  borderRadius: 5,
  border: "1px solid var(--border)",
  background: "var(--bg-panel)",
  color: "var(--text)",
  cursor: "pointer",
  fontSize: 12,
  fontWeight: 500,
  transition: "border-color 0.1s, background 0.1s",
};

const primaryBtnStyle: React.CSSProperties = {
  ...btnStyle,
  background: "var(--accent)",
  color: "#fff",
  borderColor: "var(--accent)",
};

const dangerBtnStyle: React.CSSProperties = {
  ...btnStyle,
  color: "#f87171",
  borderColor: "rgba(248,113,113,0.3)",
};

export function SkillEditorPanel({
  mode,
  scope,
  workspaceId,
  skillName,
  onSaved,
  onCancelled,
  onDelete,
}: SkillEditorPanelProps) {
  const { t } = useTranslation("settings");
  const { isDark } = useTheme();

  const [name, setName] = useState(skillName ?? "");
  const [content, setContent] = useState(DEFAULT_TEMPLATE);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(mode === "edit");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (mode !== "edit" || !skillName) return;
    setLoading(true);
    readSkillApi({ scope, skillName, workspaceId })
      .then((d) => setContent(d.content))
      .catch((e) => setError(t("settings:skillEditor.loadError") + ": " + String(e)))
      .finally(() => setLoading(false));
  }, [mode, scope, skillName, workspaceId, t]);

  async function handleSave() {
    if (mode === "create" && !/^[a-z0-9-]+$/.test(name.trim())) {
      setError(t("settings:skillEditor.nameError"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (mode === "create") {
        await createSkillApi({ scope, skillName: name.trim(), content, workspaceId });
      } else {
        await updateSkillApi({ scope, skillName: skillName!, content, workspaceId });
      }
      onSaved();
    } catch (e) {
      setError(t("settings:skillEditor.saveError") + ": " + String(e));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!skillName) return;
    setSaving(true);
    setError(null);
    try {
      await deleteSkillApi({ scope, skillName, workspaceId });
      onDelete?.();
    } catch (e) {
      setError(t("settings:skillEditor.deleteError") + ": " + String(e));
    } finally {
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  if (loading) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "var(--text-muted)", fontSize: 13 }}>
        {t("settings:skills.loading")}
      </div>
    );
  }

  return (
    <div
      data-color-mode={isDark ? "dark" : "light"}
      style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}
    >
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", flexShrink: 0 }}>
        <button onClick={onCancelled} style={{ ...btnStyle, padding: "4px 8px", fontSize: 11 }}>
          ← {t("settings:skillEditor.cancel")}
        </button>
        <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>
          {mode === "create" ? t("settings:skillEditor.createTitle") : t("settings:skillEditor.editTitle")}
        </span>
      </div>

      {/* Name field (create mode only) */}
      {mode === "create" && (
        <div style={{ marginBottom: 10, flexShrink: 0 }}>
          <Field label={t("settings:skillEditor.skillName")}>
            <TextInput
              value={name}
              onChange={setName}
              placeholder={t("settings:skillEditor.skillNamePlaceholder")}
              mono
            />
          </Field>
        </div>
      )}

      {/* Error */}
      {error && (
        <div style={{ fontSize: 12, color: "#f87171", marginBottom: 8, flexShrink: 0 }}>{error}</div>
      )}

      {/* Editor */}
      <div style={{ flex: 1, overflow: "hidden" }}>
        <MDEditor
          value={content}
          onChange={(val) => setContent(val ?? "")}
          height="100%"
          preview="live"
          visibleDragbar={false}
        />
      </div>

      {/* Footer */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 0", flexShrink: 0 }}>
        {mode === "edit" && (
          <>
            {confirmDelete ? (
              <>
                <span style={{ fontSize: 12, color: "#f87171" }}>
                  {t("settings:skillEditor.deleteConfirm", { name: skillName })}
                </span>
                <button onClick={handleDelete} disabled={saving} style={dangerBtnStyle}>
                  {t("settings:skillEditor.delete")}
                </button>
                <button onClick={() => setConfirmDelete(false)} style={btnStyle}>
                  {t("settings:skillEditor.cancel")}
                </button>
              </>
            ) : (
              <button onClick={() => setConfirmDelete(true)} style={dangerBtnStyle}>
                {t("settings:skillEditor.delete")}
              </button>
            )}
          </>
        )}
        <div style={{ flex: 1 }} />
        <button onClick={handleSave} disabled={saving} style={primaryBtnStyle}>
          {saving ? t("settings:skillEditor.saving") : t("settings:skillEditor.save")}
        </button>
      </div>
    </div>
  );
}
