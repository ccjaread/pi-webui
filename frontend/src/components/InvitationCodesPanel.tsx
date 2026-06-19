import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { apiUrl, authedFetch } from "../lib/api-client";
import { inputStyle } from "./settings-ui";

interface InvitationCode {
  id: string;
  code: string;
  expires_at: string | null;
  max_uses: number;
  used_count: number;
  created_at: string;
  created_by: string;
}

const PAGE_SIZE = 10;

export function InvitationCodesPanel() {
  const { t } = useTranslation("settings");
  const [codes, setCodes] = useState<InvitationCode[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [genCount, setGenCount] = useState(1);
  const [genDays, setGenDays] = useState(30);
  const [genMaxUses, setGenMaxUses] = useState(1);
  const [generating, setGenerating] = useState(false);
  const [generatedCodes, setGeneratedCodes] = useState<string[]>([]);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<string | null>(null);

  // Reset page when search changes
  useEffect(() => { setPage(1); }, [search]);

  const loadCodes = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      params.set("limit", String(PAGE_SIZE));
      params.set("offset", String((page - 1) * PAGE_SIZE));
      const res = await authedFetch(apiUrl(`/api/invitation-codes?${params}`));
      if (res.ok) {
        const data = (await res.json()) as { codes: InvitationCode[]; total: number };
        setCodes(data.codes);
        setTotal(data.total);
        if (data.codes.length === 0 && page > 1) {
          setPage((p) => p - 1);
        }
      }
    } catch { /* ignore */ }
    setLoading(false);
  }, [search, page]);

  useEffect(() => { loadCodes(); }, [loadCodes]);

  const handleGenerate = async () => {
    setGenerating(true);
    setGeneratedCodes([]);
    try {
      const res = await authedFetch(apiUrl("/api/invitation-codes"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          count: genCount,
          expires_days: genDays === -1 ? undefined : genDays,
          max_uses: genMaxUses === 0 ? 0 : genMaxUses,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { codes: InvitationCode[] };
        setGeneratedCodes(data.codes.map((c) => c.code));
        loadCodes();
      }
    } catch { /* ignore */ }
    setGenerating(false);
  };

  const handleDelete = async (id: string) => {
    try {
      await authedFetch(apiUrl(`/api/invitation-codes/${id}`), { method: "DELETE" });
      setDeleteDialog(null);
      loadCodes();
    } catch { /* ignore */ }
  };

  const copyCode = async (code: string, idx: number) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1500);
    } catch { /* ignore */ }
  };

  const getCodeStatus = (c: InvitationCode): "active" | "expired" | "permanent" => {
    if (!c.expires_at) return "permanent";
    if (new Date(c.expires_at) < new Date()) return "expired";
    return "active";
  };

  const badge = (label: string, color: string) => (
    <span style={{
      fontSize: 10, padding: "1px 6px", borderRadius: 3,
      background: `${color}20`, color, fontWeight: 600,
    }}>
      {label}
    </span>
  );

  const btnStyle: React.CSSProperties = {
    padding: "4px 10px", fontSize: 11, borderRadius: 4,
    border: "1px solid var(--border)", background: "none",
    color: "var(--text-muted)", cursor: "pointer",
    transition: "background 0.12s, color 0.12s",
  };

  const selectStyle: React.CSSProperties = {
    ...inputStyle,
    width: undefined as unknown as string,
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div style={{ padding: "16px 20px", height: "100%", overflowY: "auto" }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", marginBottom: 16 }}>
        {t("settings:invitations.header")}
      </div>

      {/* Generate form */}
      <div style={{
        display: "flex", gap: 10, alignItems: "flex-end",
        padding: "12px 14px", borderRadius: 8,
        background: "var(--bg)", border: "1px solid var(--border)",
        marginBottom: 16, flexWrap: "wrap",
      }}>
        <div>
          <label style={{ display: "block", fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>
            {t("settings:invitations.count")}
          </label>
          <input
            type="number" min={1} max={100} value={genCount}
            onChange={(e) => setGenCount(Math.min(100, Math.max(1, parseInt(e.target.value) || 1)))}
            style={{ ...inputStyle, width: 60 }}
          />
        </div>
        <div>
          <label style={{ display: "block", fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>
            {t("settings:invitations.validity")}
          </label>
          <select value={genDays} onChange={(e) => setGenDays(parseInt(e.target.value))} style={selectStyle}>
            <option value={7}>7 {t("settings:invitations.days", { days: "" }).trim()}</option>
            <option value={30}>30 {t("settings:invitations.days", { days: "" }).trim()}</option>
            <option value={90}>90 {t("settings:invitations.days", { days: "" }).trim()}</option>
            <option value={-1}>{t("settings:invitations.permanent")}</option>
          </select>
        </div>
        <div>
          <label style={{ display: "block", fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>
            {t("settings:invitations.maxUses")}
          </label>
          <select value={genMaxUses} onChange={(e) => setGenMaxUses(parseInt(e.target.value))} style={selectStyle}>
            <option value={1}>1</option>
            <option value={5}>5</option>
            <option value={10}>10</option>
            <option value={0}>{t("settings:invitations.unlimited")}</option>
          </select>
        </div>
        <button
          onClick={handleGenerate}
          disabled={generating}
          style={{
            ...btnStyle,
            background: "var(--accent, #3b82f6)", color: "#fff", border: "none",
            padding: "5px 14px", opacity: generating ? 0.7 : 1,
          }}
        >
          {generating ? "..." : t("settings:invitations.generate")}
        </button>
      </div>

      {/* Generated codes */}
      {generatedCodes.length > 0 && (
        <div style={{
          padding: "12px 14px", borderRadius: 8,
          background: "var(--bg)", border: "1px solid var(--border)",
          marginBottom: 16,
        }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text)", marginBottom: 8 }}>
            {t("settings:invitations.generatedTitle")}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {generatedCodes.map((code, idx) => (
              <div key={code} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <code style={{
                  fontSize: 12, fontFamily: "var(--font-mono)",
                  color: "var(--accent, #3b82f6)", letterSpacing: 0.5,
                }}>
                  {code}
                </code>
                <button
                  onClick={() => copyCode(code, idx)}
                  style={{ ...btnStyle, fontSize: 10 }}
                >
                  {copiedIdx === idx ? t("settings:invitations.copied") : t("settings:invitations.copy")}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search */}
      <div style={{ marginBottom: 12 }}>
        <input
          type="text" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search..."
          style={{ ...inputStyle, width: 200 }}
        />
      </div>

      {/* Code list */}
      {loading ? (
        <div style={{ padding: 20, color: "var(--text-muted)", fontSize: 12, textAlign: "center" }}>Loading...</div>
      ) : codes.length === 0 ? (
        <div style={{ padding: 20, color: "var(--text-muted)", fontSize: 12, textAlign: "center" }}>
          {t("settings:invitations.noCodes")}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {codes.map((c) => {
            const status = getCodeStatus(c);
            return (
              <div
                key={c.id}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "space-between",
                  padding: "8px 12px", borderRadius: 6,
                  background: "var(--bg)", border: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <code style={{
                    fontSize: 12, fontFamily: "var(--font-mono)",
                    color: "var(--accent, #3b82f6)", letterSpacing: 0.5,
                  }}>
                    {c.code}
                  </code>
                  {badge(
                    status === "active" ? t("settings:invitations.active")
                      : status === "expired" ? t("settings:invitations.expired")
                        : t("settings:invitations.permanentBadge"),
                    status === "active" ? "#22c55e" : status === "expired" ? "#ef4444" : "#6b7280",
                  )}
                  <span style={{ fontSize: 10, color: "var(--text-muted)" }}>
                    {c.used_count}{c.max_uses > 0 ? `/${c.max_uses}` : ""} uses
                  </span>
                </div>
                <div style={{ display: "flex", gap: 4 }}>
                  <button style={btnStyle} onClick={() => copyCode(c.code, -1)}>
                    {t("settings:invitations.copy")}
                  </button>
                  <button style={{ ...btnStyle, color: "#ef4444" }} onClick={() => setDeleteDialog(c.id)}>
                    {t("settings:invitations.delete")}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {total > 0 && (
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          marginTop: 12, fontSize: 11, color: "var(--text-muted)",
        }}>
          <span>
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} / {total}
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
              style={{ ...btnStyle, opacity: page <= 1 ? 0.4 : 1, cursor: page <= 1 ? "default" : "pointer" }}
            >
              {t("settings:invitations.prev")}
            </button>
            <span style={{ padding: "4px 6px", fontSize: 11, color: "var(--text-muted)" }}>
              {page} / {totalPages}
            </span>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
              style={{ ...btnStyle, opacity: page >= totalPages ? 0.4 : 1, cursor: page >= totalPages ? "default" : "pointer" }}
            >
              {t("settings:invitations.next")}
            </button>
          </div>
        </div>
      )}

      {/* Delete Dialog */}
      {deleteDialog && (
        <div
          style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)",
            display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1100,
          }}
          onClick={(e) => { if (e.target === e.currentTarget) setDeleteDialog(null); }}
        >
          <div style={{
            background: "var(--bg-panel)", border: "1px solid var(--border)",
            borderRadius: 8, padding: 20, minWidth: 300,
          }}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: "var(--text)" }}>
              {t("settings:invitations.delete")}
            </div>
            <div style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 16 }}>
              {t("settings:invitations.deleteConfirm")}
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button style={btnStyle} onClick={() => setDeleteDialog(null)}>Cancel</button>
              <button
                style={{ ...btnStyle, background: "#ef4444", color: "#fff", border: "none" }}
                onClick={() => handleDelete(deleteDialog)}
              >
                {t("settings:invitations.delete")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
