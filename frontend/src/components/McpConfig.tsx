import { useState, useEffect, useCallback } from "react";
import {
  fetchMcpServers,
  addMcpServer,
  updateMcpServer,
  deleteMcpServer,
  connectMcpServer,
  disconnectMcpServer,
  testMcpConnection,
  authenticateMcpServer,
  logoutMcpServer,
} from "../lib/api-client";
import type { McpServerWithStatus, McpServerConfig, McpToolInfo, McpTransportType } from "../lib/types";
import { Field, inputStyle, Toggle, AddButton, AddButtonSlot } from "./settings-ui";

// ---------------------------------------------------------------------------
// MCP-specific helpers (not shared)
// ---------------------------------------------------------------------------

function StatusDot({ state, error }: { state: string; error: string | null }) {
  const color =
    state === "connected" ? "#22c55e" :
    state === "connecting" ? "#3b82f6" :
    state === "error" ? "#ef4444" :
    state === "needs-auth" ? "#f59e0b" :
    "#6b7280";
  return (
    <div title={error ?? state} style={{
      width: 7, height: 7, borderRadius: "50%", background: color, flexShrink: 0,
    }} />
  );
}

function btnStyle(variant: "primary" | "secondary" | "danger" | "auth", disabled = false): React.CSSProperties {
  const base: React.CSSProperties = {
    padding: "5px 12px", borderRadius: 5, fontSize: 11, cursor: disabled ? "default" : "pointer",
    border: "1px solid", transition: "all 0.1s", opacity: disabled ? 0.5 : 1,
  };
  if (variant === "primary") return { ...base, background: "var(--accent)", borderColor: "var(--accent)", color: "#fff" };
  if (variant === "danger") return { ...base, background: "transparent", borderColor: "#ef4444", color: "#ef4444" };
  if (variant === "auth") return { ...base, background: "#f59e0b", borderColor: "#f59e0b", color: "#fff" };
  return { ...base, background: "transparent", borderColor: "var(--border)", color: "var(--text-muted)" };
}

// ---------------------------------------------------------------------------
// Server list item
// ---------------------------------------------------------------------------

function ServerCard({
  server,
  selected,
  onClick,
}: {
  server: McpServerWithStatus;
  selected: boolean;
  onClick: () => void;
}) {
  const [hover, setHover] = useState(false);
  return (
    <div onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        padding: "7px 8px", cursor: "pointer", borderRadius: 5,
        background: selected ? "var(--bg-selected)" : hover ? "var(--bg-hover)" : "none",
        transition: "background 0.1s",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <StatusDot state={server.state} error={server.error} />
        <span style={{ fontSize: 12, fontWeight: selected ? 600 : 400, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {server.name}
        </span>
        {server.toolCount > 0 && (
          <span style={{ fontSize: 10, color: "var(--accent)", marginLeft: "auto", flexShrink: 0 }}>{server.toolCount} tools</span>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 2 }}>
        <span style={{ fontSize: 10, color: "var(--text-dim)", background: "var(--bg-panel)", padding: "1px 6px", borderRadius: 3 }}>
          {server.transportType}
        </span>
        {server.auth === "oauth" && (
          <span style={{ fontSize: 10, color: "#f59e0b", background: "var(--bg-panel)", padding: "1px 6px", borderRadius: 3 }}>
            OAuth
          </span>
        )}
        {server.auth === "bearer" && (
          <span style={{ fontSize: 10, color: "#8b5cf6", background: "var(--bg-panel)", padding: "1px 6px", borderRadius: 3 }}>
            Bearer
          </span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Server detail / editor
// ---------------------------------------------------------------------------

interface FormState {
  name: string;
  transportType: McpTransportType;
  url: string;
  headers: string;
  command: string;
  args: string;
  env: string;
  enabled: boolean;
  auth: "none" | "oauth" | "bearer";
  bearerToken: string;
  bearerTokenEnv: string;
  oauthClientId: string;
  oauthClientSecret: string;
  oauthScope: string;
  oauthRedirectUri: string;
  lifecycle: "lazy" | "eager" | "keep-alive";
  idleTimeout: string;
}

function formFromConfig(cfg: McpServerConfig): FormState {
  return {
    name: cfg.name ?? "",
    transportType: cfg.transportType ?? "streamable-http",
    url: cfg.url ?? "",
    headers: cfg.headers ? Object.entries(cfg.headers).map(([k, v]) => `${k}=${v}`).join("\n") : "",
    command: cfg.command ?? "",
    args: cfg.args?.join(", ") ?? "",
    env: cfg.env ? Object.entries(cfg.env).map(([k, v]) => `${k}=${v}`).join("\n") : "",
    enabled: cfg.enabled,
    auth: cfg.auth === "oauth" ? "oauth" : cfg.auth === "bearer" ? "bearer" : "none",
    bearerToken: cfg.bearerToken ?? "",
    bearerTokenEnv: cfg.bearerTokenEnv ?? "",
    oauthClientId: cfg.oauth?.clientId ?? "",
    oauthClientSecret: cfg.oauth?.clientSecret ?? "",
    oauthScope: cfg.oauth?.scope ?? "",
    oauthRedirectUri: cfg.oauth?.redirectUri ?? "",
    lifecycle: cfg.lifecycle ?? "lazy",
    idleTimeout: cfg.idleTimeout !== undefined ? String(cfg.idleTimeout) : "",
  };
}

function configFromForm(f: FormState): McpServerConfig {
  const isHttp = f.transportType === "streamable-http" || f.transportType === "sse";
  const headers: Record<string, string> = {};
  for (const line of f.headers.split("\n")) {
    const eq = line.indexOf("=");
    if (eq > 0) headers[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  const env: Record<string, string> = {};
  for (const line of f.env.split("\n")) {
    const eq = line.indexOf("=");
    if (eq > 0) env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return {
    name: f.name.trim(),
    transportType: f.transportType,
    ...(isHttp ? { url: f.url.trim() } : { command: f.command.trim(), args: f.args.split(",").map((s) => s.trim()).filter(Boolean) }),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(Object.keys(env).length > 0 ? { env } : {}),
    enabled: f.enabled,
    ...(f.auth !== "none" ? { auth: f.auth } : {}),
    ...(f.auth === "bearer" && f.bearerToken ? { bearerToken: f.bearerToken } : {}),
    ...(f.auth === "bearer" && f.bearerTokenEnv ? { bearerTokenEnv: f.bearerTokenEnv } : {}),
    ...(f.auth === "oauth" ? {
      oauth: {
        ...(f.oauthClientId ? { clientId: f.oauthClientId } : {}),
        ...(f.oauthClientSecret ? { clientSecret: f.oauthClientSecret } : {}),
        ...(f.oauthScope ? { scope: f.oauthScope } : {}),
        ...(f.oauthRedirectUri ? { redirectUri: f.oauthRedirectUri } : {}),
      },
    } : {}),
    ...(f.lifecycle !== "lazy" ? { lifecycle: f.lifecycle } : {}),
    ...(f.idleTimeout ? { idleTimeout: parseInt(f.idleTimeout, 10) } : {}),
  };
}

const emptyForm: FormState = {
  name: "", transportType: "streamable-http", url: "", headers: "", command: "", args: "", env: "",
  enabled: true, auth: "none", bearerToken: "", bearerTokenEnv: "",
  oauthClientId: "", oauthClientSecret: "", oauthScope: "", oauthRedirectUri: "",
  lifecycle: "lazy", idleTimeout: "",
};

function ServerDetail({
  server,
  isNew,
  onSaved,
  onDeleted,
  onCancel,
}: {
  server: McpServerWithStatus | null;
  isNew: boolean;
  onSaved: () => void;
  onDeleted: () => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<FormState>(() =>
    isNew ? emptyForm : server ? formFromConfig(server) : emptyForm
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ tools: McpToolInfo[]; error: string | null } | null>(null);
  const [testPassed, setTestPassed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isHttp = form.transportType === "streamable-http" || form.transportType === "sse";

  const handleTest = useCallback(async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const config = configFromForm(form);
      const result = await testMcpConnection(config);
      setTestResult(result);
      setTestPassed(!result.error && result.tools.length > 0);
    } catch (err) {
      setTestResult({ tools: [], error: String(err) });
      setTestPassed(false);
    } finally {
      setTesting(false);
    }
  }, [form]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      const config = configFromForm(form);
      if (isNew) {
        await addMcpServer(config);
      } else if (server) {
        await updateMcpServer(server.name, config);
      }
      onSaved();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }, [form, isNew, server, onSaved]);

  const handleDelete = useCallback(async () => {
    if (!server) return;
    if (!window.confirm(`Delete server "${server.name}"?`)) return;
    try {
      await deleteMcpServer(server.name);
      onDeleted();
    } catch (err) {
      setError(String(err));
    }
  }, [server, onDeleted]);

  const handleConnect = useCallback(async () => {
    if (!server) return;
    try { await connectMcpServer(server.name); onSaved(); }
    catch (err) { setError(String(err)); }
  }, [server, onSaved]);

  const handleDisconnect = useCallback(async () => {
    if (!server) return;
    try { await disconnectMcpServer(server.name); onSaved(); }
    catch (err) { setError(String(err)); }
  }, [server, onSaved]);

  const handleAuth = useCallback(async () => {
    if (!server) return;
    try {
      const result = await authenticateMcpServer(server.name);
      if (result.authorizationUrl) {
        window.open(result.authorizationUrl, "_blank");
      }
      onSaved();
    } catch (err) {
      setError(String(err));
    }
  }, [server, onSaved]);

  const handleLogout = useCallback(async () => {
    if (!server) return;
    try {
      await logoutMcpServer(server.name);
      onSaved();
    } catch (err) {
      setError(String(err));
    }
  }, [server, onSaved]);

  const set = (key: keyof FormState, value: string | boolean) => {
    setForm((f) => ({ ...f, [key]: value }));
    setTestPassed(false);
    setTestResult(null);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 20, overflowY: "auto", flex: 1 }}>
      <Field label="Name">
        <input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="My MCP Server" disabled={!isNew} style={inputStyle} />
      </Field>

      <Field label="Transport">
        <div style={{ display: "flex", gap: 4 }}>
          {(["streamable-http", "sse", "stdio"] as McpTransportType[]).map((t) => (
            <button key={t} onClick={() => { set("transportType", t); }}
              style={{
                padding: "4px 10px", borderRadius: 5, border: "1px solid",
                borderColor: form.transportType === t ? "var(--accent)" : "var(--border)",
                background: form.transportType === t ? "var(--accent)" : "transparent",
                color: form.transportType === t ? "#fff" : "var(--text-muted)",
                fontSize: 11, cursor: "pointer", transition: "all 0.1s",
              }}
            >{t}</button>
          ))}
        </div>
      </Field>

      {isHttp ? (
        <>
          <Field label="URL">
            <input value={form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://..." style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} />
          </Field>
          <Field label="Headers (KEY=VALUE per line)">
            <textarea value={form.headers} onChange={(e) => set("headers", e.target.value)} placeholder="Authorization=Bearer token" rows={3} style={{ ...inputStyle, fontFamily: "var(--font-mono)", resize: "vertical" }} />
          </Field>

          {/* Auth section for HTTP servers */}
          <Field label="Authentication">
            <div style={{ display: "flex", gap: 4 }}>
              {(["none", "oauth", "bearer"] as const).map((t) => {
                const labels: Record<string, string> = { none: "None", oauth: "OAuth 2.0", bearer: "Bearer Token" };
                return (
                  <button key={t} onClick={() => set("auth", t)}
                    style={{
                      padding: "4px 10px", borderRadius: 5, border: "1px solid",
                      borderColor: form.auth === t ? "var(--accent)" : "var(--border)",
                      background: form.auth === t ? "var(--accent)" : "transparent",
                      color: form.auth === t ? "#fff" : "var(--text-muted)",
                      fontSize: 11, cursor: "pointer", transition: "all 0.1s",
                    }}
                  >{labels[t]}</button>
                );
              })}
            </div>
          </Field>

          {form.auth === "bearer" && (
            <>
              <Field label="Bearer Token">
                <input value={form.bearerToken} onChange={(e) => set("bearerToken", e.target.value)} placeholder="token or ${TOKEN_ENV_VAR}" style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} />
              </Field>
              <Field label="Bearer Token Env Var (alternative)">
                <input value={form.bearerTokenEnv} onChange={(e) => set("bearerTokenEnv", e.target.value)} placeholder="MY_API_KEY" style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} />
              </Field>
            </>
          )}

          {form.auth === "oauth" && (
            <>
              <Field label="OAuth Client ID (optional)">
                <input value={form.oauthClientId} onChange={(e) => set("oauthClientId", e.target.value)} placeholder="Pre-registered client ID" style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} />
              </Field>
              <Field label="OAuth Client Secret (optional)">
                <input value={form.oauthClientSecret} onChange={(e) => set("oauthClientSecret", e.target.value)} type="password" placeholder="Pre-registered client secret" style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} />
              </Field>
              <Field label="OAuth Scope (optional)">
                <input value={form.oauthScope} onChange={(e) => set("oauthScope", e.target.value)} placeholder="read write" style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} />
              </Field>
              <Field label="OAuth Redirect URI (optional)">
                <input value={form.oauthRedirectUri} onChange={(e) => set("oauthRedirectUri", e.target.value)} placeholder="http://localhost:19876/oauth/callback" style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} />
              </Field>
            </>
          )}
        </>
      ) : (
        <>
          <Field label="Command">
            <input value={form.command} onChange={(e) => set("command", e.target.value)} placeholder="npx" style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} />
          </Field>
          <Field label="Arguments (comma-separated)">
            <input value={form.args} onChange={(e) => set("args", e.target.value)} placeholder="-y, @modelcontextprotocol/server-filesystem, /tmp" style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} />
          </Field>
          <Field label="Environment Variables (KEY=VALUE per line)">
            <textarea value={form.env} onChange={(e) => set("env", e.target.value)} placeholder="API_KEY=xxx" rows={3} style={{ ...inputStyle, fontFamily: "var(--font-mono)", resize: "vertical" }} />
          </Field>
        </>
      )}

      {/* Lifecycle settings */}
      <Field label="Lifecycle">
        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
          {(["lazy", "eager", "keep-alive"] as const).map((t) => (
            <button key={t} onClick={() => set("lifecycle", t)}
              style={{
                padding: "4px 10px", borderRadius: 5, border: "1px solid",
                borderColor: form.lifecycle === t ? "var(--accent)" : "var(--border)",
                background: form.lifecycle === t ? "var(--accent)" : "transparent",
                color: form.lifecycle === t ? "#fff" : "var(--text-muted)",
                fontSize: 11, cursor: "pointer", transition: "all 0.1s",
              }}
            >{t}</button>
          ))}
          <input value={form.idleTimeout} onChange={(e) => set("idleTimeout", e.target.value)} placeholder="Idle timeout (min)" type="number" min="0"
            style={{ ...inputStyle, width: 140, marginLeft: 8, fontSize: 10 }} />
        </div>
      </Field>

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Toggle checked={form.enabled} onChange={(v) => set("enabled", v)} />
        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Enabled</span>
      </div>

      {server && !isNew && (
        <div style={{ padding: "8px 10px", background: "var(--bg-panel)", borderRadius: 6, border: "1px solid var(--border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
            <StatusDot state={server.state} error={server.error} />
            <span style={{ fontSize: 11, color: "var(--text)", fontWeight: 500 }}>{server.state}</span>
            {server.error && <span style={{ fontSize: 10, color: "#ef4444" }}>{server.error}</span>}
            {server.authStatus && (
              <span style={{ fontSize: 10, color: server.authStatus === "authenticated" ? "#22c55e" : "#f59e0b", marginLeft: 4 }}>
                Auth: {server.authStatus}
              </span>
            )}
          </div>
          {server.state === "connected" && server.tools.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
              {server.tools.map((t) => (
                <span key={t.name} title={t.description} style={{ fontSize: 10, padding: "1px 6px", borderRadius: 3, background: "var(--bg)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>{t.name}</span>
              ))}
            </div>
          )}
          {server.state === "needs-auth" && (
            <div style={{ marginTop: 6 }}>
              <button onClick={handleAuth} style={btnStyle("auth")}>Authenticate</button>
            </div>
          )}
          {server.auth === "oauth" && server.authStatus === "authenticated" && (
            <div style={{ marginTop: 6 }}>
              <button onClick={handleLogout} style={btnStyle("secondary")}>Logout</button>
            </div>
          )}
        </div>
      )}

      {testResult && (
        <div style={{ padding: "8px 10px", background: "var(--bg-panel)", borderRadius: 6, border: "1px solid var(--border)" }}>
          {testResult.error ? (
            <span style={{ fontSize: 11, color: "#ef4444", whiteSpace: "pre-wrap" }}>{testResult.error}</span>
          ) : (
            <>
              <div style={{ fontSize: 11, color: "#22c55e", fontWeight: 500, marginBottom: 4 }}>Connected — {testResult.tools.length} tools</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {testResult.tools.map((t) => (
                  <span key={t.name} title={t.description} style={{ fontSize: 10, padding: "1px 6px", borderRadius: 3, background: "var(--bg)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>{t.name}</span>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {error && <div style={{ fontSize: 11, color: "#ef4444", padding: "4px 0" }}>{error}</div>}

      <div style={{ display: "flex", gap: 8, marginTop: "auto", paddingTop: 8, borderTop: "1px solid var(--border)" }}>
        {!isNew && server?.state === "connected" && (
          <button onClick={handleDisconnect} style={btnStyle("secondary")}>Disconnect</button>
        )}
        {!isNew && server?.state !== "connected" && server?.state !== "connecting" && (
          <button onClick={handleConnect} style={btnStyle("secondary")}>Connect</button>
        )}
        <button onClick={handleTest} disabled={testing || !form.name} style={btnStyle("secondary")}>
          {testing ? "Testing..." : "Test"}
        </button>
        <button onClick={handleSave} disabled={saving || (isNew && !testPassed) || !form.name}
          title={isNew && !testPassed ? "Test connection before saving" : undefined}
          style={btnStyle("primary", saving || (isNew && !testPassed) || !form.name)}>
          {saving ? "Saving..." : "Save"}
        </button>
        {!isNew && (
          <button onClick={handleDelete} style={{ ...btnStyle("danger"), marginLeft: "auto" }}>Delete</button>
        )}
        <button onClick={onCancel} style={btnStyle("secondary")}>Cancel</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function McpConfig() {
  const [servers, setServers] = useState<McpServerWithStatus[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await fetchMcpServers();
      setServers(data);
    } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const handleSaved = useCallback(() => {
    setIsNew(false);
    setSelected(null);
    refresh();
  }, [refresh]);

  const handleDeleted = useCallback(() => {
    setSelected(null);
    setIsNew(false);
    refresh();
  }, [refresh]);

  const handleCancel = useCallback(() => {
    setIsNew(false);
    setSelected(null);
  }, []);

  const selectedServer = servers.find((s) => s.name === selected) ?? null;

  return (
    <div style={{ display: "flex", height: "100%", minHeight: 0 }}>
      {/* Left: server list */}
      <div style={{ width: 210, borderRight: "1px solid var(--border)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", fontSize: 12, fontWeight: 600, color: "var(--text)" }}>
          MCP Servers
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "8px 6px", display: "flex", flexDirection: "column", gap: 2 }}>
          {loading ? (
            <div style={{ padding: "20px 12px", color: "var(--text-dim)", fontSize: 11, textAlign: "center" }}>Loading...</div>
          ) : servers.length === 0 && !isNew ? (
            <div style={{ padding: "20px 12px", color: "var(--text-dim)", fontSize: 11, textAlign: "center" }}>No servers configured</div>
          ) : (
            servers.map((s) => (
              <ServerCard key={s.name} server={s} selected={selected === s.name && !isNew} onClick={() => { setSelected(s.name); setIsNew(false); }} />
            ))
          )}
        </div>
        <AddButtonSlot>
          <AddButton onClick={() => { setIsNew(true); setSelected(null); }}>+ Add Server</AddButton>
        </AddButtonSlot>
      </div>

      {/* Right: detail / editor */}
      <div style={{ flex: 1, overflow: "hidden" }}>
        {isNew ? (
          <ServerDetail server={null} isNew onSaved={handleSaved} onDeleted={handleDeleted} onCancel={handleCancel} />
        ) : selectedServer ? (
          <ServerDetail server={selectedServer} isNew={false} onSaved={handleSaved} onDeleted={handleDeleted} onCancel={handleCancel} />
        ) : (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "var(--text-dim)", fontSize: 13 }}>
            Select a server or add a new one
          </div>
        )}
      </div>
    </div>
  );
}
