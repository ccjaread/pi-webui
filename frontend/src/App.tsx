import { Suspense, useEffect, useState } from "react";
import { AppShell } from "./components/AppShell";
import { AuthProvider, useAuth } from "./lib/auth-context";
import { LoginPage } from "./components/LoginPage";
import { apiUrl } from "./lib/api-client";

function AuthGate() {
  const { currentUser, loading } = useAuth();
  const [multiUserMode, setMultiUserMode] = useState<boolean | null>(null);

  useEffect(() => {
    // Check if the backend has multi-user mode enabled
    fetch(apiUrl("/api/users/status"))
      .then((r) => r.json())
      .then((data: { multiUser?: boolean }) => setMultiUserMode(!!data.multiUser))
      .catch(() => setMultiUserMode(false));
  }, []);

  // Still checking multi-user status
  if (loading || multiUserMode === null) {
    return (
      <div style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        height: "100vh",
        background: "var(--color-bg-primary, #0a0a0a)",
        color: "var(--color-text-secondary, #999)",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}>
        Loading...
      </div>
    );
  }

  // Legacy mode: no login required
  if (!multiUserMode) {
    return <Suspense><AppShell /></Suspense>;
  }

  // Multi-user mode: need to be logged in
  if (!currentUser) {
    return <Suspense fallback={<div style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      height: "100vh",
      background: "var(--color-bg-primary, #0a0a0a)",
      color: "var(--color-text-secondary, #999)",
      fontFamily: "system-ui, -apple-system, sans-serif",
    }}>Loading...</div>}><LoginPage /></Suspense>;
  }

  return <Suspense><AppShell /></Suspense>;
}

export function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}
