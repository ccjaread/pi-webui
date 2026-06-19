import { useCallback, useSyncExternalStore } from "react";

type Theme = "light" | "dark";

const listeners = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): Theme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getServerSnapshot(): Theme {
  return "light";
}

type ToggleOrigin = { x: number; y: number };

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const toggleTheme = useCallback((origin?: ToggleOrigin) => {
    const next: Theme = getSnapshot() === "dark" ? "light" : "dark";

    const apply = () => {
      if (next === "dark") {
        document.documentElement.classList.add("dark");
      } else {
        document.documentElement.classList.remove("dark");
      }
      try {
        localStorage.setItem("pi-webui-theme", next);
      } catch {
        // ignore storage errors (private mode, quota, etc.)
      }
      listeners.forEach((cb) => cb());
    };

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const supportsVT = typeof document.startViewTransition === "function";

    if (!supportsVT || reduceMotion) {
      apply();
      return;
    }

    const x = origin?.x ?? window.innerWidth / 2;
    const y = origin?.y ?? window.innerHeight / 2;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );

    // Drive the reveal via CSS @keyframes (see globals.css ::view-transition-new(root)).
    // Setting these before startViewTransition means the animation reads them at
    // start; no WAAPI/transition.ready.then timing race.
    const root = document.documentElement;
    root.style.setProperty("--theme-reveal-x", `${x}px`);
    root.style.setProperty("--theme-reveal-y", `${y}px`);
    root.style.setProperty("--theme-reveal-r", `${endRadius}px`);

    // Freeze CSS transitions for the snapshot so the new snapshot captures the
    // final themed state directly — otherwise elements with inline
    // `transition: color 0.1s` get captured at t=0 of their transition (still
    // the old color) and visibly snap when the real DOM takes over at VT end.
    let noTransitionEl: HTMLStyleElement | null = null;
    if (!document.getElementById("vt-no-transition")) {
      noTransitionEl = document.createElement("style");
      noTransitionEl.id = "vt-no-transition";
      noTransitionEl.textContent = "* { transition: none !important; }";
      document.head.appendChild(noTransitionEl);
    }

    const transition = document.startViewTransition(apply);
    transition.finished.finally(() => {
      if (noTransitionEl) noTransitionEl.remove();
    });
  }, []);

  return { theme, toggleTheme, isDark: theme === "dark" };
}
