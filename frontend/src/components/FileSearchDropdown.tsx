import { useEffect, useState, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { workspaceFileUrl } from "../lib/file-paths";
import { apiUrl, authedFetch } from "../lib/api-client";
import { getFileIcon } from "./FileIcons";

interface FileSearchResult {
  name: string;
  relativePath: string;
  isDir: boolean;
  refToken: string;
}

interface Props {
  workspaceId: string;
  filter: string;
  anchorRect: DOMRect | null;
  onSelect: (relativePath: string, refToken: string) => void;
  onClose: () => void;
  highlightedIndex: number;
  onHighlightChange: (index: number) => void;
  onSelectRef?: React.MutableRefObject<(() => void) | null>;
}

export function FileSearchDropdown({ workspaceId, filter, anchorRect, onSelect, onClose, highlightedIndex, onHighlightChange, onSelectRef }: Props) {
  const { t } = useTranslation("files");
  const [results, setResults] = useState<FileSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevFilterRef = useRef("");
  const resultsRef = useRef<FileSearchResult[]>([]);
  resultsRef.current = results;
  const highlightedRef = useRef(highlightedIndex);
  highlightedRef.current = highlightedIndex;

  const fetchResults = useCallback(async (query: string) => {
    if (!query) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const url = apiUrl(workspaceFileUrl(workspaceId, "", "search", { q: query }));
      const res = await authedFetch(url);
      const data = await res.json();
      if (Array.isArray(data.results)) {
        setResults(data.results);
      } else {
        setResults([]);
      }
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  // Wire up the select callback for parent keyboard handling
  useEffect(() => {
    if (onSelectRef) {
      onSelectRef.current = () => {
        const r = resultsRef.current;
        const idx = highlightedRef.current;
        if (r[idx]) onSelect(r[idx].relativePath, r[idx].refToken);
      };
    }
    return () => {
      if (onSelectRef) onSelectRef.current = null;
    };
  }, [onSelectRef, onSelect]);

  useEffect(() => {
    if (filter === prevFilterRef.current) return;
    prevFilterRef.current = filter;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      fetchResults(filter);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [filter, fetchResults]);

  useEffect(() => {
    onHighlightChange(0);
  }, [results, onHighlightChange]);

  useEffect(() => {
    if (highlightedIndex < 0 || !listRef.current) return;
    const items = listRef.current.children;
    if (highlightedIndex < items.length) {
      items[highlightedIndex].scrollIntoView({ block: "nearest" });
    }
  }, [highlightedIndex]);

  if (!anchorRect) return null;

  const dropdownStyle: React.CSSProperties = {
    position: "fixed",
    bottom: `calc(100vh - ${anchorRect.top - 4}px)`,
    left: anchorRect.left,
    width: 320,
    maxHeight: 240,
    overflowY: "auto",
    background: "var(--bg-panel)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    boxShadow: "0 4px 16px rgba(0,0,0,0.2)",
    zIndex: 500,
    fontSize: 12,
  };

  const renderContent = () => {
    if (loading) {
      return (
        <div style={{ padding: "10px 14px", color: "var(--text-dim)" }}>
          {t("searchLoading")}
        </div>
      );
    }
    if (results.length === 0) {
      if (!filter) {
        return (
          <div style={{ padding: "10px 14px", color: "var(--text-dim)" }}>
            {t("searchPlaceholder")}
          </div>
        );
      }
      return (
        <div style={{ padding: "10px 14px", color: "var(--text-dim)" }}>
          {t("searchNoResults")}
        </div>
      );
    }
    return (
      <div ref={listRef}>
        {results.map((r, i) => (
          <div
            key={r.relativePath}
            onClick={() => onSelect(r.relativePath, r.refToken)}
            onMouseEnter={() => onHighlightChange(i)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "6px 12px",
              cursor: "pointer",
              background: i === highlightedIndex ? "var(--bg-hover)" : "transparent",
              color: i === highlightedIndex ? "var(--text)" : "var(--text-muted)",
              transition: "background 0.08s, color 0.08s",
            }}
          >
            <span style={{ flexShrink: 0, display: "flex", alignItems: "center" }}>
              {r.isDir ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: "#eab308" }}>
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                </svg>
              ) : (
                getFileIcon(r.name)
              )}
            </span>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--font-mono)" }}>
              {r.relativePath}
            </span>
          </div>
        ))}
      </div>
    );
  };

  return <div style={dropdownStyle}>{renderContent()}</div>;
}
