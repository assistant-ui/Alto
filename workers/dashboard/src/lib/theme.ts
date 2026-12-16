// The shell's theme: Light, Dark, or System (the default), kept per browser. startup.ts applies the kept choice before
// the first paint as <html data-theme="light|dark">, which styles.css keys its dark set on; this keeps it current when
// the choice changes (here or in another tab) and, on System, when the system's does. The shell's frames follow it
// (sandbox.ts). Shell only: importing it sets the page's theme, so nothing appos-host ships may import it.
import { THEME_KEY } from "../../startup";
import type { ColorScheme } from "./color-scheme";

export type Theme = ColorScheme | "system";

const DARK = "(prefers-color-scheme: dark)";
const listeners = new Set<() => void>();

function kept(): Theme {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value === "light" || value === "dark") return value;
  } catch {
    // Storage blocked: System.
  }
  return "system";
}

let current: Theme = typeof document === "undefined" ? "system" : kept();

export function theme(): Theme {
  return current;
}

/** The scheme the shell shows now: the choice, or on System the system's. */
export function shellScheme(): ColorScheme {
  if (current !== "system") return current;
  return typeof matchMedia === "function" && matchMedia(DARK).matches ? "dark" : "light";
}

function apply() {
  const scheme = shellScheme();
  document.documentElement.dataset.theme = scheme;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = scheme === "dark" ? "#0a0a0a" : "#ffffff";
  for (const listener of listeners) listener();
}

export function setTheme(next: Theme): void {
  try {
    if (next === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, next);
  } catch {
    // Not kept, but still shown for this page.
  }
  current = next;
  apply();
}

/** Calls `listener` whenever the choice or the shown scheme may have changed. Returns a stop function. */
export function onThemeChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof document !== "undefined") {
  apply();
  if (typeof matchMedia === "function") matchMedia(DARK).addEventListener("change", () => current === "system" && apply());
  addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== THEME_KEY && e.key !== null) return;
    current = kept();
    apply();
  });
}
