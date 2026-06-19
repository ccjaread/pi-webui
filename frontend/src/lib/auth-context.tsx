import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";
import { authedFetch, apiUrl } from "./api-client";

export interface UserInfo {
  id: string;
  username: string;
  role: "admin" | "user";
  is_active?: number;
  expires_at?: string | null;
}

interface AuthState {
  currentUser: UserInfo | null;
  loading: boolean;
  isAdmin: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, invitationCode: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

const TOKEN_KEY = "pi_auth_token";
const USER_KEY = "pi_auth_user";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<UserInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const loadUser = useCallback(async () => {
    const token = localStorage.getItem(TOKEN_KEY);
    const savedUser = localStorage.getItem(USER_KEY);
    if (!token || !savedUser) {
      setLoading(false);
      return;
    }
    try {
      const res = await authedFetch(apiUrl("/api/users/me"));
      if (!res.ok) {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        setCurrentUser(null);
      } else {
        const user = (await res.json()) as UserInfo;
        setCurrentUser(user);
        localStorage.setItem(USER_KEY, JSON.stringify(user));
      }
    } catch {
      try {
        const cached = JSON.parse(savedUser) as UserInfo;
        setCurrentUser(cached);
      } catch {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => { loadUser(); }, [loadUser]);

  const login = useCallback(async (username: string, password: string) => {
    const res = await authedFetch(apiUrl("/api/users/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? "Login failed");
    }
    const data = (await res.json()) as { token: string; user: UserInfo };
    localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    setCurrentUser(data.user);
  }, []);

  const register = useCallback(async (username: string, password: string, invitationCode: string) => {
    const res = await authedFetch(apiUrl("/api/users/register"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, invitation_code: invitationCode }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? "Registration failed");
    }
    const data = (await res.json()) as { token: string; user: UserInfo };
    localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    setCurrentUser(data.user);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setCurrentUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{
      currentUser,
      loading,
      isAdmin: currentUser?.role === "admin",
      login,
      register,
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
