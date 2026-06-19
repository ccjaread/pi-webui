import { useState } from "react";

// ── Form field helpers ─────────────────────────────────────────────────────

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <label style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 500 }}>{label}</label>
      {children}
    </div>
  );
}

export const inputStyle: React.CSSProperties = {
  padding: "6px 9px",
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 5,
  color: "var(--text)",
  fontSize: 12,
  outline: "none",
  width: "100%",
  boxSizing: "border-box",
};

export function TextInput({ value, onChange, placeholder, mono }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
}) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      style={{ ...inputStyle, fontFamily: mono ? "var(--font-mono)" : "inherit" }}
    />
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      fontSize: 11, fontWeight: 600, color: "var(--text-dim)",
      textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 2,
    }}>
      {children}
    </div>
  );
}

// ── Toggle switch (40×22) ──────────────────────────────────────────────────

export function Toggle({ checked, onChange, disabled, title }: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      onClick={disabled ? undefined : () => onChange(!checked)}
      disabled={disabled}
      title={title}
      style={{
        flexShrink: 0,
        width: 40,
        height: 22,
        borderRadius: 11,
        border: "none",
        padding: 0,
        cursor: disabled ? "default" : "pointer",
        background: checked ? "var(--accent)" : "var(--border)",
        position: "relative",
        transition: "background 0.18s",
        outline: "none",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span style={{
        position: "absolute",
        top: 3,
        left: checked ? 21 : 3,
        width: 16,
        height: 16,
        borderRadius: "50%",
        background: "var(--bg)",
        boxShadow: "0 1px 4px rgba(0,0,0,0.22)",
        transition: "left 0.18s cubic-bezier(.4,0,.2,1)",
      }} />
    </button>
  );
}

// ── Add button (dashed border, full-width) ─────────────────────────────────

export function AddButton({ onClick, children }: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        width: "100%",
        padding: "6px 0",
        background: "none",
        border: "1px dashed",
        borderColor: hover ? "var(--accent)" : "var(--border)",
        borderRadius: 5,
        color: hover ? "var(--accent)" : "var(--text-muted)",
        cursor: "pointer",
        fontSize: 12,
        transition: "border-color 0.1s, color 0.1s",
      }}
    >
      {children}
    </button>
  );
}

// ── List item (no border, background-only selection) ───────────────────────

export function ListItem({ selected, onClick, children }: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const [hover, setHover] = useState(false);
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "flex",
        alignItems: "center",
        padding: "7px 8px",
        borderRadius: 5,
        cursor: "pointer",
        background: selected ? "var(--bg-selected)" : hover ? "var(--bg-hover)" : "none",
        transition: "background 0.1s",
      }}
    >
      {children}
    </div>
  );
}

// ── Add button wrapper (with borderTop separator) ──────────────────────────

export function AddButtonSlot({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ padding: "8px 6px", borderTop: "1px solid var(--border)", flexShrink: 0 }}>
      {children}
    </div>
  );
}
