import React from "react";
import type { UploadEntry } from "../lib/types.js";

interface Props {
  uploads: UploadEntry[];
  onRemove: (fileName: string) => void;
}

function fileIcon(fileName: string) {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (["pdf"].includes(ext)) return "📄";
  if (["doc", "docx"].includes(ext)) return "📝";
  if (["xls", "xlsx"].includes(ext)) return "📊";
  if (["ppt", "pptx"].includes(ext)) return "📑";
  if (["png", "jpg", "jpeg", "gif", "bmp", "tiff"].includes(ext)) return "🖼";
  return "📎";
}

export function FileAttachmentTray({ uploads, onRemove }: Props) {
  if (uploads.length === 0) return null;

  return (
    <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
      {uploads.map((u) => (
        <div
          key={u.id}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            padding: "4px 8px",
            background: "var(--bg-panel)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            fontSize: 12,
            maxWidth: 180,
          }}
        >
          <span style={{ flexShrink: 0 }}>{fileIcon(u.fileName)}</span>
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              color: u.status === "failed" ? "#f87171" : "var(--text)",
            }}
            title={u.error ? `${u.fileName}: ${u.error}` : u.fileName}
          >
            {u.fileName}
          </span>
          {u.status === "processing" && (
            <span
              style={{
                width: 10,
                height: 10,
                border: "2px solid var(--border)",
                borderTopColor: "var(--accent)",
                borderRadius: "50%",
                animation: "spin 1s linear infinite",
                flexShrink: 0,
              }}
            />
          )}
          {u.status === "completed" && (
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0, color: "#22c55e" }}>
              <path d="M2.5 6L5 8.5L9.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          {u.status === "failed" && (
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0, color: "#f87171" }}>
              <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          )}
          <button
            onClick={() => onRemove(u.fileName)}
            style={{
              background: "none",
              border: "none",
              padding: 0,
              cursor: "pointer",
              color: "var(--text-muted)",
              lineHeight: 1,
              flexShrink: 0,
            }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <line x1="1" y1="1" x2="9" y2="9" /><line x1="9" y1="1" x2="1" y2="9" />
            </svg>
          </button>
        </div>
      ))}
      <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
    </div>
  );
}
