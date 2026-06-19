import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { apiUrl, authedFetch } from "../lib/api-client";
import { useAuth } from "../lib/auth-context";
import { inputStyle } from "./settings-ui";

interface UserItem {
  id: string;
  username: string;
  role: "admin" | "user";
  is_active: number;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

const PAGE_SIZE = 10;

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString();
  } catch {
    return iso;
  }
}

export function UserManagementPanel() {
  const { t } = useTranslation("settings");
  const { currentUser } = useAuth();
  const [users, setUsers] = useState<UserItem[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [resetDialog, setResetDialog] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [expiryDialog, setExpiryDialog] = useState<string | null>(null);
  const [expiryValue, setExpiryValue] = useState("");
  const [deleteDialog, setDeleteDialog] = useState<string | null>(null);
  const [error, setError] = useState("");

  // Reset page when search changes
  useEffect(() => { setPage(1); }, [search]);

  const loadUsers = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      params.set("limit", String(PAGE_SIZE));
      params.set("offset", String((page - 1) * PAGE_SIZE));
      const res = await authedFetch(apiUrl(`/api/users?${params}`));
      if (res.ok) {
        const data = (await res.json()) as { users: UserItem[]; total: number };
        setUsers(data.users);
        setTotal(data.total);
        // If current page is empty and not first page, go back
        if (data.users.length === 0 && page > 1) {
          setPage((p) => p - 1);
        }
      }
    } catch { /* ignore */ }
    setLoading(false);
  }, [search, page]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const handleResetPassword = async (userId: string) => {
    if (newPassword.length < 6) { setError("Password must be at least 6 characters"); return; }
    try {
      const res = await authedFetch(apiUrl(`/api/users/${userId}/password`), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ new_password: newPassword }),
      });
      if (res.ok) { setResetDialog(null); setNewPassword(""); setError(""); }
      else {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "Failed");
      }
    } catch { setError("Network error"); }
  };

  const handleToggleActive = async (userId: string, isActive: boolean) => {
    try {
      await authedFetch(apiUrl(`/api/users/${userId}/active`), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !isActive }),
      });
      loadUsers();
    } catch { /* ignore */ }
  };

  const handleSetExpiry = async (userId: string) => {
    try {
      await authedFetch(apiUrl(`/api/users/${userId}/expires`), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expires_at: expiryValue || null }),
      });
      setExpiryDialog(null);
      setExpiryValue("");
      loadUsers();
    } catch { /* ignore */ }
  };

  const handleDelete = async (userId: string) => {
    try {
      await authedFetch(apiUrl(`/api/users/${userId}`), { method: "DELETE" });
      setDeleteDialog(null);
      loadUsers();
    } catch { /* ignore */ }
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

  const dialogOverlay: React.CSSProperties = {
    position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)",
    display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1100,
  };

  const dialogBox: React.CSSProperties = {
    background: "var(--bg-panel)", border: "1px solid var(--border)",
    borderRadius: 8, padding: 20, minWidth: 320, maxWidth: 400,
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  if (loading) {
    return <div style={{ padding: 20, color: "var(--text-muted)", fontSize: 12, textAlign: "center" }}>Loading...</div>;
  }

  return (
    <div style={{ padding: "16px 20px", height: "100%", overflowY: "auto" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>{t("settings:users.header")}</span>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("settings:users.search")}
          style={{ ...inputStyle, width: 200 }}
        />
      </div>

      {users.length === 0 ? (
        <div style={{ padding: 20, color: "var(--text-muted)", fontSize: 12, textAlign: "center" }}>
          {t("settings:users.noUsers")}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {users.map((u) => {
            const isSelf = currentUser?.id === u.id;
            return (
              <div
                key={u.id}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "space-between",
                  padding: "8px 12px", borderRadius: 6,
                  background: "var(--bg)", border: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <span
                    style={{
                      width: 28, height: 28, borderRadius: "50%",
                      background: u.role === "admin" ? "#3b82f6" : "#6b7280",
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: 12, fontWeight: 600, color: "#fff", flexShrink: 0,
                    }}
                  >
                    {u.username[0].toUpperCase()}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text)" }}>{u.username}</span>
                      {badge(
                        u.role === "admin" ? t("settings:users.admin") : t("settings:users.user"),
                        u.role === "admin" ? "#3b82f6" : "#6b7280",
                      )}
                      {badge(
                        u.is_active ? t("settings:users.active") : t("settings:users.inactive"),
                        u.is_active ? "#22c55e" : "#ef4444",
                      )}
                    </div>
                    <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 2 }}>
                      {u.expires_at
                        ? (new Date(u.expires_at) < new Date()
                            ? `${t("settings:users.expired")} ${formatDate(u.expires_at)}`
                            : `${t("settings:users.expires")}: ${formatDate(u.expires_at)}`)
                        : t("settings:users.never")}
                    </div>
                  </div>
                </div>

                {isSelf ? (
                  <span style={{
                    fontSize: 10, padding: "2px 8px", borderRadius: 3,
                    background: "rgba(59,130,246,0.12)", color: "#3b82f6", fontWeight: 600,
                  }}>
                    {t("settings:users.self")}
                  </span>
                ) : u.role !== "admin" ? (
                  <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                    <button style={btnStyle} onClick={() => { setResetDialog(u.id); setNewPassword(""); setError(""); }}>
                      {t("settings:users.resetPassword")}
                    </button>
                    <button
                      style={{ ...btnStyle, color: u.is_active ? "#ef4444" : "#22c55e" }}
                      onClick={() => handleToggleActive(u.id, !!u.is_active)}
                    >
                      {u.is_active ? t("settings:users.freeze") : t("settings:users.activate")}
                    </button>
                    <button style={btnStyle} onClick={() => { setExpiryDialog(u.id); setExpiryValue(u.expires_at ?? ""); }}>
                      {t("settings:users.setExpiry")}
                    </button>
                    <button style={{ ...btnStyle, color: "#ef4444" }} onClick={() => setDeleteDialog(u.id)}>
                      {t("settings:users.deleteUser")}
                    </button>
                  </div>
                ) : null}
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
              {t("settings:users.prev")}
            </button>
            <span style={{ padding: "4px 6px", fontSize: 11, color: "var(--text-muted)" }}>
              {page} / {totalPages}
            </span>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
              style={{ ...btnStyle, opacity: page >= totalPages ? 0.4 : 1, cursor: page >= totalPages ? "default" : "pointer" }}
            >
              {t("settings:users.next")}
            </button>
          </div>
        </div>
      )}

      {/* Reset Password Dialog */}
      {resetDialog && (
        <div style={dialogOverlay} onClick={(e) => { if (e.target === e.currentTarget) setResetDialog(null); }}>
          <div style={dialogBox}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: "var(--text)" }}>
              {t("settings:users.resetPassword")}
            </div>
            {error && <div style={{ fontSize: 12, color: "#ef4444", marginBottom: 8 }}>{error}</div>}
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t("settings:users.newPasswordPlaceholder")}
              style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }}
            />
            <div style={{ display: "flex", gap: 8, marginTop: 12, justifyContent: "flex-end" }}>
              <button style={btnStyle} onClick={() => setResetDialog(null)}>Cancel</button>
              <button
                style={{ ...btnStyle, background: "var(--accent, #3b82f6)", color: "#fff", border: "none" }}
                onClick={() => handleResetPassword(resetDialog)}
              >
                {t("settings:users.resetConfirm")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Set Expiry Dialog */}
      {expiryDialog && (
        <div style={dialogOverlay} onClick={(e) => { if (e.target === e.currentTarget) setExpiryDialog(null); }}>
          <div style={dialogBox}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: "var(--text)" }}>
              {t("settings:users.setExpiry")}
            </div>
            <input
              type="date"
              value={expiryValue ? expiryValue.split("T")[0] : ""}
              onChange={(e) => setExpiryValue(e.target.value ? new Date(e.target.value).toISOString() : "")}
              style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }}
            />
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <label style={{ fontSize: 12, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 4 }}>
                <input
                  type="checkbox"
                  checked={!expiryValue}
                  onChange={(e) => setExpiryValue(e.target.checked ? "" : new Date().toISOString())}
                />
                {t("settings:users.never")}
              </label>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 12, justifyContent: "flex-end" }}>
              <button style={btnStyle} onClick={() => setExpiryDialog(null)}>Cancel</button>
              <button
                style={{ ...btnStyle, background: "var(--accent, #3b82f6)", color: "#fff", border: "none" }}
                onClick={() => handleSetExpiry(expiryDialog)}
              >
                {t("settings:users.setExpiry")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Dialog */}
      {deleteDialog && (
        <div style={dialogOverlay} onClick={(e) => { if (e.target === e.currentTarget) setDeleteDialog(null); }}>
          <div style={dialogBox}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: "var(--text)" }}>
              {t("settings:users.deleteUser")}
            </div>
            <div style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 16 }}>
              {t("settings:users.deleteConfirm", { name: users.find((u) => u.id === deleteDialog)?.username ?? "" })}
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button style={btnStyle} onClick={() => setDeleteDialog(null)}>Cancel</button>
              <button
                style={{ ...btnStyle, background: "#ef4444", color: "#fff", border: "none" }}
                onClick={() => handleDelete(deleteDialog)}
              >
                {t("settings:users.deleteUser")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
