import React, { useRef, useState, useCallback, useEffect, useImperativeHandle, forwardRef, KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { FileSearchDropdown } from "./FileSearchDropdown";
import { useDictation } from "../hooks/useDictation";
import { checkFileStatus } from "../lib/api-client";

interface FileAttachment {
  id: string;
  displayName: string;
  refToken?: string;
  status: "ready" | "processing" | "failed";
  fileName?: string;
  mdPath?: string;
  error?: string;
  progress?: { currentPage: number; totalPages: number };
}

interface ModelOption {
  provider: string;
  modelId: string;
  name: string;
}

interface Props {
  onSend: (message: string, images?: never[], fileReferences?: Record<string, string>) => void;
  onAbort: () => void;
  onSteer?: (message: string) => void;
  onFollowUp?: (message: string) => void;
  isStreaming: boolean;
  model?: { provider: string; modelId: string } | null;
  modelNames?: Record<string, string>;
  modelList?: { id: string; name: string; provider: string }[];
  onModelChange?: (provider: string, modelId: string) => void;
  onCompact?: () => void;
  onAbortCompaction?: () => void;
  isCompacting?: boolean;
  compactError?: string | null;
  thinkingLevel?: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh";
  onThinkingLevelChange?: (level: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh") => void;
  availableThinkingLevels?: string[] | null;
  thinkingLevelMap?: Record<string, string | null> | null;
  retryInfo?: { attempt: number; maxAttempts: number; errorMessage?: string } | null;
  workspaceId?: string;
  onFileUpload?: (file: File) => void;
}

export interface ChatInputHandle {
  insertText: (text: string) => void;
  insertIfEmpty: (text: string) => void;
  insertAtMention: (displayName: string, refToken: string) => void;
  addProcessingFile: (fileName: string, mdPath: string) => void;
  completeFile: (fileName: string, refToken: string) => void;
  failFile: (fileName: string, error: string) => void;
  updateFileProgress: (fileName: string, currentPage: number, totalPages: number) => void;
  addImages: (files: File[]) => void;
  addFiles: (files: File[]) => void;
}

const THINKING_LEVELS = ["auto", "off", "minimal", "low", "medium", "high", "xhigh"] as const;
const THINKING_LEVEL_KEYS: Record<typeof THINKING_LEVELS[number], string> = {
  auto: "chat:thinkingLevel.auto",
  off: "chat:thinkingLevel.off",
  minimal: "chat:thinkingLevel.minimal",
  low: "chat:thinkingLevel.low",
  medium: "chat:thinkingLevel.medium",
  high: "chat:thinkingLevel.high",
  xhigh: "chat:thinkingLevel.xhigh",
};

function fileIcon(fileName: string) {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (["pdf"].includes(ext)) return "📄";
  if (["doc", "docx"].includes(ext)) return "📝";
  if (["xls", "xlsx"].includes(ext)) return "📊";
  if (["ppt", "pptx"].includes(ext)) return "📑";
  if (["png", "jpg", "jpeg", "gif", "bmp", "tiff"].includes(ext)) return "🖼";
  return "📎";
}

export const ChatInput = forwardRef<ChatInputHandle, Props>(function ChatInput({
  onSend, onAbort, onSteer, onFollowUp, isStreaming, model, modelNames, modelList, onModelChange,
  onCompact, onAbortCompaction, isCompacting, compactError,
  thinkingLevel, onThinkingLevelChange, availableThinkingLevels, thinkingLevelMap,
  retryInfo,
  workspaceId,
  onFileUpload,
}: Props, ref) {
  const { t } = useTranslation("chat");
  const [value, setValue] = useState("");
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [modelDropdownRect, setModelDropdownRect] = useState<{ top: number; left: number; width: number } | null>(null);

  const [thinkingDropdownOpen, setThinkingDropdownOpen] = useState(false);
  const [fileAttachments, setFileAttachments] = useState<FileAttachment[]>([]);
  const [atMentionActive, setAtMentionActive] = useState(false);
  const [atMentionFilter, setAtMentionFilter] = useState("");
  const [atMentionStart, setAtMentionStart] = useState<number | null>(null);
  const [atMentionHighlight, setAtMentionHighlight] = useState(0);
  const [atMentionAnchorRect, setAtMentionAnchorRect] = useState<DOMRect | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const modelDropdownPanelRef = useRef<HTMLDivElement>(null);

  // agent 输出完成后自动 focus 输入框
  useEffect(() => {
    if (!isStreaming) {
      const id = requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [isStreaming]);

  const thinkingDropdownRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const atMentionSelectRef = useRef<(() => void) | null>(null);

  const { isRecording, isProcessing, error: dictationError, startRecording, stopRecording } = useDictation();

  const hasProcessing = fileAttachments.some((a) => a.status === "processing");

  const buildFileRefMap = useCallback(() => {
    const map: Record<string, string> = {};
    for (const a of fileAttachments) {
      if (a.status === "ready" && a.refToken) map[a.displayName] = a.refToken;
    }
    return map;
  }, [fileAttachments]);

  // @ mention detection
  const detectAtMention = useCallback((val: string, cursorPos: number) => {
    if (!workspaceId) { setAtMentionActive(false); return; }
    const beforeCursor = val.slice(0, cursorPos);
    const atIdx = beforeCursor.lastIndexOf("@");
    if (atIdx === -1) { setAtMentionActive(false); return; }
    if (atIdx > 0 && /\w/.test(val[atIdx - 1])) { setAtMentionActive(false); return; }
    const query = beforeCursor.slice(atIdx + 1);
    const firstWord = query.split(" ")[0];
    // Check if this @ matches an existing chip (skip re-activation)
    const existingName = fileAttachments.find((a) => a.displayName === firstWord);
    if (firstWord && existingName) { setAtMentionActive(false); return; }
    if (query.includes(" ") && query.trim() !== query) { setAtMentionActive(false); return; }
    setAtMentionActive(true);
    setAtMentionFilter(query);
    setAtMentionStart(atIdx);
    const ta = textareaRef.current;
    if (ta) {
      const taRect = ta.getBoundingClientRect();
      const charWidth = 7.2;
      const textBeforeAt = val.slice(0, atIdx);
      const lastNewline = textBeforeAt.lastIndexOf("\n");
      const lineChars = textBeforeAt.slice(lastNewline + 1).length;
      const approxLeft = taRect.left + 8 + lineChars * charWidth;
      setAtMentionAnchorRect(new DOMRect(
        Math.min(approxLeft, taRect.right - 100),
        taRect.top,
        1, 1
      ));
    }
  }, [workspaceId, fileAttachments]);

  const handleAtMentionSelect = useCallback(async (relativePath: string, refToken: string) => {
    const displayName = relativePath.split("/").pop() ?? relativePath;
    // Check if already attached
    if (fileAttachments.some((a) => a.displayName === displayName)) {
      setAtMentionActive(false);
      return;
    }
    // Check file MD status for re-add scenario
    if (workspaceId) {
      try {
        const { status, mdPath } = await checkFileStatus(workspaceId, displayName);
        if (status === "processing") {
          // Add as processing chip, will be completed by polling
          setFileAttachments((prev) => [...prev, {
            id: crypto.randomUUID(),
            displayName,
            status: "processing",
            fileName: displayName,
            mdPath,
          }]);
          setAtMentionActive(false);
          // Replace @query with @displayName in textarea
          const ta = textareaRef.current;
          if (ta && atMentionStart !== null) {
            const cursorPos = ta.selectionStart;
            const before = value.slice(0, atMentionStart);
            const after = value.slice(cursorPos);
            const replacement = "@" + displayName + " ";
            setValue(before + replacement + after);
            requestAnimationFrame(() => {
              const newPos = atMentionStart + replacement.length;
              ta.setSelectionRange(newPos, newPos);
              ta.focus();
              ta.style.height = "auto";
              ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
            });
          }
          return;
        }
      } catch {
        // ignore check errors, proceed as ready
      }
    }
    setFileAttachments((prev) => [...prev, {
      id: crypto.randomUUID(),
      displayName,
      refToken,
      status: "ready",
    }]);
    setAtMentionActive(false);
    // Replace @query with @displayName in textarea
    const ta = textareaRef.current;
    if (ta && atMentionStart !== null) {
      const cursorPos = ta.selectionStart;
      const before = value.slice(0, atMentionStart);
      const after = value.slice(cursorPos);
      const replacement = "@" + displayName + " ";
      setValue(before + replacement + after);
      requestAnimationFrame(() => {
        const newPos = atMentionStart + replacement.length;
        ta.setSelectionRange(newPos, newPos);
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    }
  }, [value, atMentionStart, workspaceId, fileAttachments]);

  const removeAttachment = useCallback((id: string) => {
    setFileAttachments((prev) => {
      const attachment = prev.find((a) => a.id === id);
      if (attachment) {
        const atText = "@" + attachment.displayName + " ";
        setValue((v) => v.replace(atText, ""));
      }
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  useImperativeHandle(ref, () => ({
    insertIfEmpty(text: string) {
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      if (current.trim()) return;
      setValue(text);
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    insertText(text: string) {
      const ta = textareaRef.current;
      if (!ta) {
        setValue((v) => v + (v ? " " : "") + text);
        return;
      }
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const before = ta.value.slice(0, start);
      const after = ta.value.slice(end);
      const sep = before.length > 0 && !before.endsWith(" ") ? " " : "";
      const newVal = before + sep + text + after;
      setValue(newVal);
      requestAnimationFrame(() => {
        if (!ta) return;
        const pos = start + sep.length + text.length;
        ta.setSelectionRange(pos, pos);
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    insertAtMention(displayName: string, refToken: string) {
      if (fileAttachments.some((a) => a.displayName === displayName)) return;
      setFileAttachments((prev) => [...prev, {
        id: crypto.randomUUID(),
        displayName,
        refToken,
        status: "ready" as const,
      }]);
      // Insert @text into textarea
      const text = "@" + displayName + " ";
      const ta = textareaRef.current;
      if (ta) {
        const start = ta.selectionStart ?? ta.value.length;
        const before = value.slice(0, start);
        const after = value.slice(start);
        setValue(before + text + after);
        requestAnimationFrame(() => {
          const newPos = start + text.length;
          ta.setSelectionRange(newPos, newPos);
          ta.focus();
          ta.style.height = "auto";
          ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
        });
      } else {
        setValue((v) => v + text);
      }
    },
    addProcessingFile(fileName: string, mdPath: string) {
      if (fileAttachments.some((a) => a.fileName === fileName)) return;
      setFileAttachments((prev) => [...prev, {
        id: crypto.randomUUID(),
        displayName: fileName,
        status: "processing",
        fileName,
        mdPath,
      }]);
    },
    completeFile(fileName: string, refToken: string) {
      setFileAttachments((prev) =>
        prev.map((a) =>
          a.fileName === fileName && a.status === "processing"
            ? { ...a, status: "ready" as const, refToken }
            : a
        )
      );
      // Insert @text into textarea
      const text = "@" + fileName + " ";
      setValue((v) => v + (v && !v.endsWith(" ") ? " " : "") + text);
    },
    failFile(fileName: string, error: string) {
      setFileAttachments((prev) =>
        prev.map((a) =>
          a.fileName === fileName && a.status === "processing"
            ? { ...a, status: "failed" as const, error }
            : a
        )
      );
    },
    updateFileProgress(fileName: string, currentPage: number, totalPages: number) {
      setFileAttachments((prev) =>
        prev.map((a) =>
          a.fileName === fileName && a.status === "processing"
            ? { ...a, progress: { currentPage, totalPages } }
            : a
        )
      );
    },
    addImages(files: File[]) {
      for (const f of files) onFileUpload?.(f);
    },
    addFiles(files: File[]) {
      for (const f of files) onFileUpload?.(f);
    },
  }));

  const handleMicClick = useCallback(async () => {
    if (isRecording) {
      const text = await stopRecording();
      if (text) {
        const ta = textareaRef.current;
        if (ta) {
          const start = ta.selectionStart ?? ta.value.length;
          const end = ta.selectionEnd ?? ta.value.length;
          const before = value.slice(0, start);
          const after = value.slice(end);
          const sep = before.length > 0 && !before.endsWith(" ") ? " " : "";
          setValue(before + sep + text + after);
          requestAnimationFrame(() => {
            const pos = start + sep.length + text.length;
            ta.setSelectionRange(pos, pos);
            ta.focus();
            ta.style.height = "auto";
            ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
          });
        } else {
          setValue((v) => v + (v ? " " : "") + text);
        }
      }
    } else {
      await startRecording();
    }
  }, [isRecording, stopRecording, startRecording, value]);

  const handleSend = useCallback(() => {
    const msg = value.trim();
    const refs = buildFileRefMap();
    if (!msg && Object.keys(refs).length === 0) return;
    if (isStreaming) return;
    if (hasProcessing) return;
    onSend(msg, undefined, Object.keys(refs).length > 0 ? refs : undefined);
    setFileAttachments([]);
    setValue("");
    setAtMentionActive(false);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }, [value, isStreaming, onSend, hasProcessing, buildFileRefMap]);

  const sendQueued = useCallback((mode: "steer" | "followup") => {
    const msg = value.trim();
    if (!msg) return;
    if (mode === "steer" && onSteer) {
      onSteer(msg);
    } else if (mode === "followup" && onFollowUp) {
      onFollowUp(msg);
    }
    setValue("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  }, [value, onSteer, onFollowUp]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (atMentionActive) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setAtMentionHighlight((h) => h + 1);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setAtMentionHighlight((h) => Math.max(0, h - 1));
          return;
        }
        if ((e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) || e.key === "Tab") {
          e.preventDefault();
          if (atMentionSelectRef.current) {
            atMentionSelectRef.current();
          }
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setAtMentionActive(false);
          return;
        }
      }
      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        if (isStreaming && (onSteer || onFollowUp)) {
          sendQueued(onSteer ? "steer" : "followup");
        } else {
          handleSend();
        }
      }
    },
    [isStreaming, onSteer, onFollowUp, sendQueued, handleSend, atMentionActive]
  );

  const handleInput = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, []);

  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageItems = items.filter((item) => item.type.startsWith("image/"));
    if (!imageItems.length) return;
    e.preventDefault();
    const files = imageItems.map((item) => item.getAsFile()).filter((f): f is File => f !== null);
    for (const f of files) onFileUpload?.(f);
  }, [onFileUpload]);

  // Build model options
  const modelOptions: ModelOption[] = (() => {
    if (modelList && modelList.length > 0) {
      return modelList.map((m) => ({ provider: m.provider, modelId: m.id, name: m.name }));
    }
    return Object.entries(modelNames ?? {}).map(([modelId, name]) => ({
      provider: model?.provider ?? "unknown",
      modelId,
      name,
    }));
  })();

  const modelsByProvider: { provider: string; options: ModelOption[] }[] = [];
  for (const opt of modelOptions) {
    const group = modelsByProvider.find((g) => g.provider === opt.provider);
    if (group) group.options.push(opt);
    else modelsByProvider.push({ provider: opt.provider, options: [opt] });
  }

  const currentName = model
    ? (modelOptions.find((o) => o.modelId === model.modelId && o.provider === model.provider)?.name ?? model.modelId)
    : modelOptions.length > 0 ? modelOptions[0].name : null;

  // Close dropdowns on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
        modelDropdownPanelRef.current && !modelDropdownPanelRef.current.contains(e.target as Node)
      ) {
        setModelDropdownOpen(false);
      }
      if (thinkingDropdownRef.current && !thinkingDropdownRef.current.contains(e.target as Node)) {
        setThinkingDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const hasSendContent = value.trim() || fileAttachments.length > 0;

  return (
    <div
      style={{
        flexShrink: 0,
        background: "transparent",
        padding: "0 16px 8px",
        paddingRight: 52,
      }}
    >
      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.pdf,.docx,.xlsx,.pptx,.doc,.xls,.ppt,.txt,.csv"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          for (const f of files) onFileUpload?.(f);
          e.target.value = "";
        }}
      />
      <div style={{ maxWidth: 820, margin: "0 auto" }}>
        {/* Retry banner */}
        {retryInfo && (
          <div style={{
            marginBottom: 8, padding: "5px 10px",
            background: "rgba(234,179,8,0.08)", border: "1px solid rgba(234,179,8,0.25)",
            borderRadius: 6, fontSize: 12, color: "rgba(180,130,0,0.9)",
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
            {t("chat:retrying", { attempt: retryInfo.attempt, max: retryInfo.maxAttempts })}{retryInfo.errorMessage && <span style={{ opacity: 0.7, marginLeft: 4 }}>{t("chat:retryError", { error: retryInfo.errorMessage })}</span>}
          </div>
        )}

        {/* Processing banner */}
        {hasProcessing && (() => {
          const processingFiles = fileAttachments.filter((a) => a.status === "processing");
          const progressTexts = processingFiles
            .filter((a) => a.progress)
            .map((a) => `${a.displayName} (${a.progress!.currentPage}/${a.progress!.totalPages} 页)`);
          const bannerText = progressTexts.length > 0
            ? `附件处理中：${progressTexts.join("、")}`
            : "附件处理中，请稍候…";
          return (
            <div style={{
              marginBottom: 8, padding: "5px 10px",
              background: "rgba(234,179,8,0.08)", border: "1px solid rgba(234,179,8,0.25)",
              borderRadius: 6, fontSize: 12, color: "rgba(180,130,0,0.9)",
              display: "flex", alignItems: "center", gap: 6,
            }}>
              <span style={{
                width: 12, height: 12,
                border: "2px solid rgba(234,179,8,0.3)",
                borderTopColor: "rgba(234,179,8,0.9)",
                borderRadius: "50%",
                animation: "spin 1s linear infinite",
                flexShrink: 0,
              }} />
              {bannerText}
            </div>
          );
        })()}

        {/* File attachment chips */}
        {fileAttachments.length > 0 && (
          <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
            {fileAttachments.map((a) => (
              <div
                key={a.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "4px 8px",
                  background: a.status === "processing"
                    ? "rgba(234,179,8,0.1)"
                    : a.status === "failed"
                      ? "rgba(239,68,68,0.08)"
                      : "rgba(37,99,235,0.08)",
                  border: `1px solid ${a.status === "processing"
                    ? "rgba(234,179,8,0.3)"
                    : a.status === "failed"
                      ? "rgba(239,68,68,0.3)"
                      : "rgba(37,99,235,0.2)"}`,
                  borderRadius: 6,
                  fontSize: 12,
                  maxWidth: 200,
                  color: a.status === "ready" ? "var(--accent)" : "var(--text)",
                }}
              >
                <span style={{ flexShrink: 0 }}>{fileIcon(a.displayName)}</span>
                <span
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    color: a.status === "failed" ? "#f87171" : "inherit",
                  }}
                  title={a.error ? `${a.displayName}: ${a.error}` : a.displayName}
                >
                  {a.status === "processing" && a.progress
                    ? `${a.displayName} (${a.progress.currentPage}/${a.progress.totalPages} 页)`
                    : a.displayName}
                </span>
                {a.status === "processing" && (
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      border: "2px solid rgba(234,179,8,0.3)",
                      borderTopColor: "rgba(234,179,8,0.9)",
                      borderRadius: "50%",
                      animation: "spin 1s linear infinite",
                      flexShrink: 0,
                    }}
                  />
                )}
                {a.status === "failed" && (
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0, color: "#f87171" }}>
                    <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                )}
                <button
                  onClick={() => removeAttachment(a.id)}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    cursor: "pointer",
                    color: a.status === "ready" ? "var(--accent)" : "var(--text-muted)",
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
          </div>
        )}

        {/* Main input */}
        <div
          style={{
            display: "flex",
            gap: 8,
            alignItems: "center",
            background: "var(--bg)",
            border: `1px solid ${isStreaming && (onSteer || onFollowUp)
              ? "rgba(234,179,8,0.4)"
              : "color-mix(in srgb, var(--border) 70%, transparent)"}`,
            borderRadius: 14,
            padding: "12px 10px 12px 14px",
            boxShadow: "0 1px 2px rgba(15,23,42,0.04), 0 8px 24px -12px rgba(15,23,42,0.10)",
            transition: "border-color 0.15s, background 0.15s, box-shadow 0.15s",
            opacity: hasProcessing ? 0.7 : 1,
          } as React.CSSProperties}
        >
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => {
              const newVal = e.target.value;
              setValue(newVal);
              detectAtMention(newVal, e.target.selectionStart);
            }}
            onKeyDown={handleKeyDown}
            onInput={handleInput}
            onPaste={handlePaste}
            disabled={hasProcessing}
            placeholder={
              hasProcessing ? "附件处理中，请稍候…"
                : isStreaming && (onSteer || onFollowUp)
                  ? t("chat:placeholder.steerMode")
                  : isStreaming ? t("chat:placeholder.streaming")
                    : t("chat:placeholder.default")
            }
            rows={1}
            style={{
              flex: 1,
              background: "none",
              border: "none",
              outline: "none",
              resize: "none",
              color: "var(--text)",
              fontSize: 14,
              lineHeight: 1.6,
              fontFamily: "inherit",
              minHeight: 24,
              maxHeight: 200,
              overflow: "auto",
            }}
          />

          {/* @ mention autocomplete dropdown */}
          {atMentionActive && workspaceId && atMentionAnchorRect && (
            <FileSearchDropdown
              workspaceId={workspaceId}
              filter={atMentionFilter}
              anchorRect={atMentionAnchorRect}
              onSelect={handleAtMentionSelect}
              onClose={() => setAtMentionActive(false)}
              highlightedIndex={atMentionHighlight}
              onHighlightChange={setAtMentionHighlight}
              onSelectRef={atMentionSelectRef}
            />
          )}

          {isStreaming ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0, alignSelf: "flex-end" }}>
              {onSteer && (
                <button
                  onClick={() => sendQueued("steer")}
                  disabled={!value.trim()}
                  title={t("chat:steerTitle")}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    padding: "7px 12px",
                    background: value.trim() ? "rgba(234,179,8,0.12)" : "none",
                    border: "1px solid rgba(234,179,8,0.35)",
                    borderRadius: 8,
                    color: value.trim() ? "rgba(180,130,0,1)" : "var(--text-dim)",
                    cursor: value.trim() ? "pointer" : "not-allowed",
                    fontSize: 13, fontWeight: 600, letterSpacing: "-0.01em",
                    transition: "background 0.12s",
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 1 L9 5 L5 9" /><line x1="1" y1="5" x2="9" y2="5" />
                  </svg>
                  {t("chat:steer")}
                </button>
              )}
              {onFollowUp && (
                <button
                  onClick={() => sendQueued("followup")}
                  disabled={!value.trim()}
                  title={t("chat:followUpTitle")}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    padding: "7px 12px",
                    background: value.trim() ? "rgba(129,140,248,0.12)" : "none",
                    border: "1px solid rgba(129,140,248,0.35)",
                    borderRadius: 8,
                    color: value.trim() ? "rgba(99,102,241,1)" : "var(--text-dim)",
                    cursor: value.trim() ? "pointer" : "not-allowed",
                    fontSize: 13, fontWeight: 600, letterSpacing: "-0.01em",
                    transition: "background 0.12s",
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="5" y1="1" x2="5" y2="6" /><polyline points="2.5 3.5 5 1 7.5 3.5" />
                    <line x1="2" y1="9" x2="8" y2="9" />
                  </svg>
                  {t("chat:followUp")}
                </button>
              )}
            </div>
          ) : (
            <button
              onClick={handleSend}
              disabled={!hasSendContent || hasProcessing}
              style={{
                flexShrink: 0,
                alignSelf: "flex-end",
                display: "flex", alignItems: "center", gap: 6,
                padding: "7px 14px",
                background: hasSendContent && !hasProcessing ? "var(--accent)" : "var(--bg-panel)",
                border: "none",
                borderRadius: 8,
                color: hasSendContent && !hasProcessing ? "#fff" : "var(--text-dim)",
                cursor: hasSendContent && !hasProcessing ? "pointer" : "not-allowed",
                fontSize: 13,
                fontWeight: 600,
                letterSpacing: "-0.01em",
                boxShadow: hasSendContent && !hasProcessing ? "0 1px 3px rgba(37,99,235,0.25)" : "none",
                transition: "background 0.15s, box-shadow 0.15s",
              }}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="2" y1="7" x2="11" y2="7" />
                <polyline points="7.5 3 12 7 7.5 11" />
              </svg>
              {t("chat:send")}
            </button>
          )}
        </div>

        {/* Bottom bar: left | center (context) | right */}
        <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 6 }}>

          {/* LEFT: attach + mic + model */}
          <div style={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 2 }}>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={isStreaming || hasProcessing}
              title={t("chat:attachImage")}
              style={{
                flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                width: 32, height: 32, padding: 0,
                background: "none", border: "none",
                borderRadius: 9,
                color: fileAttachments.length ? "var(--accent)" : "var(--text-muted)",
                cursor: (isStreaming || hasProcessing) ? "not-allowed" : "pointer",
                opacity: (isStreaming || hasProcessing) ? 0.5 : 1,
                transition: "background 0.12s, color 0.12s",
              }}
              onMouseEnter={(e) => {
                if (isStreaming || hasProcessing) return;
                e.currentTarget.style.background = "var(--bg-hover)";
                e.currentTarget.style.color = fileAttachments.length ? "var(--accent)" : "var(--text)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "none";
                e.currentTarget.style.color = fileAttachments.length ? "var(--accent)" : "var(--text-muted)";
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
            </button>
            {/* Mic button */}
            <button
              onClick={handleMicClick}
              disabled={isStreaming || isProcessing || hasProcessing}
              title={
                isRecording ? t("chat:stopRecording")
                  : isProcessing ? t("chat:transcribing")
                    : dictationError ? `${t("chat:voiceInput")} — ${dictationError}`
                      : t("chat:voiceInput")
              }
              style={{
                flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                width: 32, height: 32, padding: 0,
                background: isRecording ? "rgba(239, 68, 68, 0.12)" : "none",
                border: "none",
                borderRadius: 9,
                color: isRecording ? "#ef4444" : dictationError ? "#ef4444" : "var(--text-muted)",
                cursor: (isStreaming || isProcessing || hasProcessing) ? "not-allowed" : "pointer",
                opacity: (isStreaming || isProcessing || hasProcessing) ? 0.5 : 1,
                transition: "background 0.12s, color 0.12s",
              }}
              onMouseEnter={(e) => {
                if (isStreaming || isProcessing || hasProcessing) return;
                e.currentTarget.style.background = isRecording ? "rgba(239, 68, 68, 0.2)" : "var(--bg-hover)";
                e.currentTarget.style.color = isRecording ? "#ef4444" : "var(--text)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = isRecording ? "rgba(239, 68, 68, 0.12)" : "none";
                e.currentTarget.style.color = isRecording ? "#ef4444" : dictationError ? "#ef4444" : "var(--text-muted)";
              }}
            >
              {isRecording ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="none">
                  <rect x="6" y="6" width="12" height="12" rx="2" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" y1="19" x2="12" y2="22" />
                </svg>
              )}
            </button>
            {/* Model selector */}
            {modelOptions.length > 0 && currentName && onModelChange && (
                <div ref={dropdownRef} style={{ position: "relative" }}>
                  <button
                    onClick={(e) => {
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      setModelDropdownRect({ top: rect.top, left: rect.left, width: rect.width });
                      setModelDropdownOpen((v) => !v);
                    }}
                    disabled={isStreaming}
                    style={{
                      display: "flex", alignItems: "center", gap: 6,
                      padding: "8px 12px",
                      height: 32,
                      maxWidth: 220, overflow: "hidden",
                      background: modelDropdownOpen ? "var(--bg-hover)" : "none",
                      border: "none",
                      borderRadius: 9,
                      color: "var(--text-muted)",
                      cursor: isStreaming ? "not-allowed" : "pointer",
                      fontSize: 12,
                      opacity: isStreaming ? 0.5 : 1,
                      transition: "background 0.12s, color 0.12s",
                    }}
                    onMouseEnter={(e) => {
                      if (isStreaming) return;
                      e.currentTarget.style.background = "var(--bg-hover)";
                      e.currentTarget.style.color = "var(--text)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = modelDropdownOpen ? "var(--bg-hover)" : "none";
                      e.currentTarget.style.color = "var(--text-muted)";
                    }}
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="4" y="4" width="16" height="16" rx="2" />
                      <rect x="9" y="9" width="6" height="6" />
                      <line x1="9" y1="1" x2="9" y2="4" /><line x1="15" y1="1" x2="15" y2="4" />
                      <line x1="9" y1="20" x2="9" y2="23" /><line x1="15" y1="20" x2="15" y2="23" />
                      <line x1="20" y1="9" x2="23" y2="9" /><line x1="20" y1="14" x2="23" y2="14" />
                      <line x1="1" y1="9" x2="4" y2="9" /><line x1="1" y1="14" x2="4" y2="14" />
                    </svg>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{currentName}</span>
                  </button>
                  {modelDropdownOpen && modelDropdownRect && (() => {
                    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
                    const bottom = viewportHeight - modelDropdownRect.top + 6;
                    const maxH = Math.max(120, Math.min(modelDropdownRect.top - 8, viewportHeight * 0.6));
                    return (
                    <div ref={modelDropdownPanelRef} style={{
                      position: "fixed",
                      bottom, left: modelDropdownRect.left,
                      zIndex: 500, background: "var(--bg)", border: "1px solid var(--border)",
                      borderRadius: 8, boxShadow: "0 -4px 16px rgba(0,0,0,0.10)",
                      overflow: "hidden", width: "max-content", minWidth: modelDropdownRect.width, maxHeight: maxH, overflowY: "auto",
                    }}>
                      {modelsByProvider.map((group, gi) => (
                        <div key={group.provider}>
                          {(modelsByProvider.length > 1) && (
                            <div style={{
                              padding: "6px 12px 4px",
                              fontSize: 10, fontWeight: 600, color: "var(--text-dim)",
                              textTransform: "uppercase", letterSpacing: "0.07em",
                              borderTop: gi > 0 ? "1px solid var(--border)" : "none",
                            }}>
                              {group.provider}
                            </div>
                          )}
                          {group.options.map((opt) => {
                            const isActive = opt.modelId === model?.modelId && opt.provider === model?.provider;
                            return (
                              <button
                                key={`${opt.provider}:${opt.modelId}`}
                                onClick={() => { setModelDropdownOpen(false); if (!isActive) onModelChange(opt.provider, opt.modelId); }}
                                style={{
                                  display: "flex", alignItems: "center", gap: 8,
                                  width: "100%", padding: "7px 12px",
                                  background: isActive ? "var(--bg-selected)" : "none",
                                  border: "none",
                                  color: isActive ? "var(--text)" : "var(--text-muted)",
                                  cursor: "pointer", fontSize: 12, textAlign: "left",
                                  fontWeight: isActive ? 600 : 400,
                                  whiteSpace: "nowrap",
                                }}
                                onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = "var(--bg-hover)"; }}
                                onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = "none"; }}
                              >
                                {isActive
                                  ? <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><polyline points="1.5 5 4 7.5 8.5 2.5" /></svg>
                                  : <span style={{ width: 10, flexShrink: 0 }} />}
                                {opt.name}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                    );
                  })()}
                </div>
            )}
          </div>

          {/* spacer */}
          <div style={{ flex: 1 }} />

          {/* RIGHT */}
          <div style={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 2, marginLeft: "auto" }}>
            {!isStreaming && onThinkingLevelChange && (
              <div ref={thinkingDropdownRef} style={{ position: "relative" }}>
                <button
                  onClick={() => !isStreaming && setThinkingDropdownOpen((v) => !v)}
                  disabled={isStreaming}
                  title={t("chat:thinkingToggleTitle")}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    padding: "8px 12px",
                    height: 32,
                    background: thinkingDropdownOpen ? "var(--bg-hover)" : "none",
                    border: "none",
                    borderRadius: 9,
                    color: "var(--text-muted)",
                    cursor: isStreaming ? "not-allowed" : "pointer",
                    fontSize: 12,
                    opacity: isStreaming ? 0.5 : 1,
                    transition: "background 0.12s, color 0.12s",
                  }}
                  onMouseEnter={(e) => {
                    if (isStreaming) return;
                    e.currentTarget.style.background = "var(--bg-hover)";
                    e.currentTarget.style.color = "var(--text)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = thinkingDropdownOpen ? "var(--bg-hover)" : "none";
                    e.currentTarget.style.color = "var(--text-muted)";
                  }}
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9.5 2A5.5 5.5 0 0 0 4 7.5c0 1.7.78 3.21 2 4.21V14a1 1 0 0 0 1 1h5a1 1 0 0 0 1-1v-2.29c1.22-1 2-2.51 2-4.21A5.5 5.5 0 0 0 9.5 2z" />
                    <line x1="7" y1="18" x2="12" y2="18" />
                    <line x1="8" y1="21" x2="11" y2="21" />
                  </svg>
                  <span>{(() => {
                    const lvl = thinkingLevel ?? "auto";
                    if (lvl === "auto" || !thinkingLevelMap) return lvl;
                    const mapped = thinkingLevelMap[lvl];
                    return mapped != null ? mapped : lvl;
                  })()}</span>
                </button>
                {thinkingDropdownOpen && (
                  <div style={{
                    position: "absolute", bottom: "calc(100% + 6px)", right: 0,
                    zIndex: 100, background: "var(--bg)", border: "1px solid var(--border)",
                    borderRadius: 8, boxShadow: "0 -4px 16px rgba(0,0,0,0.10)",
                    overflow: "hidden", minWidth: 180,
                  }}>
                    {THINKING_LEVELS.filter((lvl) => {
                      if (!availableThinkingLevels) return true;
                      if (lvl === "auto") return true;
                      return availableThinkingLevels.includes(lvl);
                    }).map((lvl) => {
                      const isActive = (thinkingLevel ?? "auto") === lvl;
                      const desc = t(THINKING_LEVEL_KEYS[lvl]);
                      const mappedVal = (lvl !== "auto" && thinkingLevelMap) ? thinkingLevelMap[lvl] : undefined;
                      const displayLabel = (mappedVal != null && mappedVal !== lvl) ? mappedVal : lvl;
                      const showOriginal = mappedVal != null && mappedVal !== lvl;
                      return (
                        <button
                          key={lvl}
                          onClick={() => { setThinkingDropdownOpen(false); if (!isActive) onThinkingLevelChange(lvl); }}
                          style={{
                            display: "flex", alignItems: "center", gap: 8,
                            width: "100%", padding: "7px 12px",
                            background: isActive ? "var(--bg-selected)" : "none",
                            border: "none",
                            color: isActive ? "var(--text)" : "var(--text-muted)",
                            cursor: "pointer", fontSize: 12, textAlign: "left",
                            fontWeight: isActive ? 600 : 400,
                            whiteSpace: "nowrap",
                          }}
                          onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = "var(--bg-hover)"; }}
                          onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = "none"; }}
                        >
                          {isActive
                            ? <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><polyline points="1.5 5 4 7.5 8.5 2.5" /></svg>
                            : <span style={{ width: 10, flexShrink: 0 }} />}
                          <span style={{ flex: 1 }}>
                            {displayLabel}
                            {showOriginal && <span style={{ fontSize: 10, color: "var(--text-dim)", fontFamily: "var(--font-mono)", marginLeft: 5 }}>({lvl})</span>}
                          </span>
                          <span style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 8 }}>{desc}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {!isStreaming && onCompact && (
              <div style={{ position: "relative" }}>
                {compactError && (
                  <div style={{
                    position: "absolute", bottom: "calc(100% + 6px)", right: 0,
                    background: "#1f2937", color: "#f87171",
                    fontSize: 11, padding: "4px 8px", borderRadius: 5,
                    whiteSpace: "nowrap", pointerEvents: "none",
                    boxShadow: "0 2px 8px rgba(0,0,0,0.2)", zIndex: 50,
                  }}>
                    {compactError}
                  </div>
                )}
                <button
                  onClick={isCompacting ? onAbortCompaction : onCompact}
                  disabled={isStreaming && !isCompacting}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    padding: "8px 12px",
                    height: 32,
                    background: isCompacting ? "rgba(239,68,68,0.08)" : "none",
                    border: "none",
                    borderRadius: 9,
                    color: isCompacting ? "#ef4444" : "var(--text-muted)",
                    cursor: (isStreaming && !isCompacting) ? "not-allowed" : "pointer",
                    fontSize: 12, opacity: (isStreaming && !isCompacting) ? 0.5 : 1,
                    transition: "background 0.12s, color 0.12s",
                  }}
                  onMouseEnter={(e) => {
                    if (isStreaming && !isCompacting) return;
                    e.currentTarget.style.background = isCompacting ? "rgba(239,68,68,0.16)" : "var(--bg-hover)";
                    e.currentTarget.style.color = isCompacting ? "#ef4444" : "var(--text)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = isCompacting ? "rgba(239,68,68,0.08)" : "none";
                    e.currentTarget.style.color = isCompacting ? "#ef4444" : "var(--text-muted)";
                  }}
                  title={isCompacting ? t("chat:abortCompactTitle") : t("chat:compactTitle")}
                >
                  {isCompacting ? (
                    <><svg width="10" height="10" viewBox="0 0 10 10" fill="none"><rect x="2" y="2" width="6" height="6" rx="1" fill="currentColor" /></svg> {t("chat:compacting")}</>
                  ) : (
                    <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="4 14 10 14 10 20" /><polyline points="20 10 14 10 14 4" />
                      <line x1="10" y1="14" x2="3" y2="21" /><line x1="21" y1="3" x2="14" y2="10" />
                    </svg> {t("chat:compact")}</>
                  )}
                </button>
              </div>
            )}

            {isStreaming && (
              <button
                onClick={onAbort}
                title={t("chat:stopAgentTitle")}
                style={{
                  display: "flex", alignItems: "center", gap: 6,
                  padding: "8px 14px",
                  height: 32,
                  background: "rgba(239,68,68,0.08)",
                  border: "1px solid rgba(239,68,68,0.3)",
                  borderRadius: 9,
                  color: "#ef4444",
                  cursor: "pointer",
                  fontSize: 12, fontWeight: 600,
                  whiteSpace: "nowrap", letterSpacing: "-0.01em",
                  transition: "background 0.12s",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(239,68,68,0.16)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(239,68,68,0.08)"; }}
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <rect x="1.5" y="1.5" width="7" height="7" rx="1.5" fill="currentColor" />
                </svg>
                {t("chat:stop")}
              </button>
            )}

          </div>

        </div>
      </div>
      <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
    </div>
  );
});
