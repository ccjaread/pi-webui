import { useState, useRef, useEffect } from "react";
import { useAuth } from "../lib/auth-context";

export function UserMenu({ dropUp }: { dropUp?: boolean }) {
  const { currentUser, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  if (!currentUser) return null;

  return (
    <div ref={menuRef} style={{ position: "relative" }}>
      <button
        onClick={() => setOpen(!open)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "4px 10px",
          borderRadius: 6,
          border: "1px solid var(--color-border, #333)",
          background: "transparent",
          color: "var(--color-text-primary, #e5e5e5)",
          cursor: "pointer",
          fontSize: 13,
        }}
      >
        <span
          style={{
            width: 24,
            height: 24,
            borderRadius: "50%",
            background: currentUser.role === "admin" ? "#3b82f6" : "#6b7280",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 11,
            fontWeight: 600,
            color: "#fff",
          }}
        >
          {currentUser.username[0].toUpperCase()}
        </span>
        <span>{currentUser.username}</span>
        {currentUser.role === "admin" && (
          <span
            style={{
              fontSize: 10,
              padding: "1px 5px",
              borderRadius: 3,
              background: "rgba(59, 130, 246, 0.15)",
              color: "#3b82f6",
              fontWeight: 600,
            }}
          >
            Admin
          </span>
        )}
      </button>

      {open && (
        <div
          style={{
            position: "absolute",
            right: 0,
            bottom: dropUp ? "100%" : undefined,
            top: dropUp ? undefined : "100%",
            marginBottom: dropUp ? 4 : undefined,
            marginTop: dropUp ? undefined : 4,
            minWidth: 160,
            background: "var(--color-bg-secondary, #1a1a1a)",
            border: "1px solid var(--color-border, #333)",
            borderRadius: 8,
            padding: 4,
            zIndex: 1000,
            boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
          }}
        >
          <button
            onClick={() => {
              setOpen(false);
              logout();
            }}
            style={{
              display: "block",
              width: "100%",
              padding: "8px 12px",
              border: "none",
              background: "transparent",
              color: "var(--color-text-primary, #e5e5e5)",
              cursor: "pointer",
              textAlign: "left",
              fontSize: 13,
              borderRadius: 4,
            }}
            onMouseEnter={(e) => {
              (e.target as HTMLElement).style.background = "var(--color-bg-hover, #2a2a2a)";
            }}
            onMouseLeave={(e) => {
              (e.target as HTMLElement).style.background = "transparent";
            }}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
