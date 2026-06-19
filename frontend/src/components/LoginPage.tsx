import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../lib/auth-context";

export function LoginPage() {
  const { login, register } = useAuth();
  const { t, i18n } = useTranslation("login");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [invitationCode, setInvitationCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");

    if (mode === "register" && password.length < 6) {
      setError(t("error.passwordTooShort"));
      return;
    }
    if (mode === "register" && password !== confirmPassword) {
      setError(t("error.passwordMismatch"));
      return;
    }
    if (mode === "register" && !invitationCode.trim()) {
      setError(t("error.invitationRequired"));
      return;
    }

    setLoading(true);
    try {
      if (mode === "login") {
        await login(username, password);
      } else {
        await register(username, password, invitationCode.trim());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t(mode === "login" ? "error.loginFailed" : "error.registerFailed"));
    } finally {
      setLoading(false);
    }
  };

  const switchMode = () => {
    setMode(mode === "login" ? "register" : "login");
    setError("");
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "8px 12px",
    borderRadius: 6,
    border: "1px solid var(--color-border, #333)",
    background: "var(--color-bg-primary, #0a0a0a)",
    color: "inherit",
    fontSize: 14,
    boxSizing: "border-box",
    outline: "none",
  };

  const labelStyle: React.CSSProperties = {
    display: "block",
    fontSize: 13,
    fontWeight: 500,
    marginBottom: 6,
    color: "var(--color-text-secondary, #999)",
  };

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "100vh",
        background: "var(--color-bg-primary, #0a0a0a)",
        color: "var(--color-text-primary, #e5e5e5)",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          width: "100%",
          maxWidth: 360,
          padding: 32,
          borderRadius: 12,
          background: "var(--color-bg-secondary, #1a1a1a)",
          border: "1px solid var(--color-border, #333)",
        }}
      >
        <h1 style={{ fontSize: 20, fontWeight: 600, marginBottom: 4, textAlign: "center" }}>
          {import.meta.env.VITE_APP_NAME}
        </h1>
        <p style={{ fontSize: 13, color: "var(--color-text-secondary, #999)", marginBottom: 24, textAlign: "center" }}>
          {mode === "login" ? t("subtitle.login") : t("subtitle.register")}
        </p>

        {error && (
          <div
            style={{
              padding: "8px 12px",
              marginBottom: 16,
              borderRadius: 6,
              background: "rgba(239, 68, 68, 0.1)",
              color: "#ef4444",
              fontSize: 13,
            }}
          >
            {error}
          </div>
        )}

        <div style={{ marginBottom: 16 }}>
          <label style={labelStyle}>{t("label.username")}</label>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
            autoFocus
            style={inputStyle}
          />
        </div>

        <div style={{ marginBottom: 16 }}>
          <label style={labelStyle}>{t("label.password")}</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
            style={inputStyle}
          />
        </div>

        {mode === "register" && (
          <>
            <div style={{ marginBottom: 16 }}>
              <label style={labelStyle}>{t("label.confirmPassword")}</label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
                style={inputStyle}
              />
            </div>
            <div style={{ marginBottom: 24 }}>
              <label style={labelStyle}>{t("label.invitationCode")}</label>
              <input
                type="text"
                value={invitationCode}
                onChange={(e) => setInvitationCode(e.target.value)}
                required
                placeholder={t("placeholder.invitationCode")}
                style={inputStyle}
              />
            </div>
          </>
        )}

        {mode === "login" && <div style={{ marginBottom: 24 }} />}

        <button
          type="submit"
          disabled={loading}
          style={{
            width: "100%",
            padding: "10px 16px",
            borderRadius: 6,
            border: "none",
            background: "var(--color-accent, #3b82f6)",
            color: "#fff",
            fontSize: 14,
            fontWeight: 500,
            cursor: loading ? "not-allowed" : "pointer",
            opacity: loading ? 0.7 : 1,
          }}
        >
          {loading
            ? (mode === "login" ? t("button.loggingIn") : t("button.registering"))
            : (mode === "login" ? t("button.login") : t("button.register"))}
        </button>

        <div style={{ marginTop: 16, textAlign: "center", fontSize: 13, color: "var(--color-text-secondary, #999)" }}>
          {mode === "login" ? (
            <>
              {t("switch.toRegister")}{" "}
              <button
                type="button"
                onClick={switchMode}
                style={{ background: "none", border: "none", color: "var(--color-accent, #3b82f6)", cursor: "pointer", fontSize: 13, padding: 0 }}
              >
                {t("switch.registerButton")}
              </button>
            </>
          ) : (
            <>
              {t("switch.toLogin")}{" "}
              <button
                type="button"
                onClick={switchMode}
                style={{ background: "none", border: "none", color: "var(--color-accent, #3b82f6)", cursor: "pointer", fontSize: 13, padding: 0 }}
              >
                {t("switch.loginButton")}
              </button>
            </>
          )}
        </div>

        <div style={{ marginTop: 16, textAlign: "center" }}>
          <select
            value={i18n.language}
            onChange={(e) => i18n.changeLanguage(e.target.value)}
            style={{
              padding: "4px 8px",
              background: "var(--color-bg-primary, #0a0a0a)",
              border: "1px solid var(--color-border, #333)",
              borderRadius: 4,
              color: "var(--color-text-secondary, #999)",
              fontSize: 12,
              outline: "none",
              cursor: "pointer",
            }}
          >
            <option value="en">English</option>
            <option value="zh-CN">简体中文</option>
            <option value="zh-HK">繁體中文（香港）</option>
          </select>
        </div>
      </form>
    </div>
  );
}
