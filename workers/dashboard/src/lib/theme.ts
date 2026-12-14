// appOS's own light or dark: System (the device's, the default), Light or Dark, picked in the avatar menu and
// kept on this device. The choice lands on <html> as data-theme="light" | "dark", which styles.css's dark rules
// key on, and as its color-scheme, for the browser's own controls and scrollbars. The apps appOS frames get the
// choice as their frame's color-scheme (sandbox.ts), so they see it as prefers-color-scheme.

import { useSyncExternalStore } from "react";
import { watchColorScheme, type ColorScheme, type ColorSchemePreference } from "./color-scheme";

const KEY = "appos:theme";
const listeners = new Set<() => void>();
let stopWatching = () => {};

function kept(): ColorSchemePreference {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

/** The choice in force: the kept one, or the one just picked when storage is off. */
let preference = kept();

function apply(scheme: ColorScheme) {
  const root = document.documentElement;
  root.dataset.theme = scheme;
  root.style.colorScheme = scheme;
  // The browser's own chrome around the page (a phone's status bar, an installed app's title bar).
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.removeAttribute("media");
    meta.content = scheme === "dark" ? "#0a0a0a" : "#ffffff";
  }
}

/** Starts following the choice: call once, before the first paint. */
export function startTheme() {
  stopWatching();
  stopWatching = watchColorScheme(preference, apply);
}

export function setThemePreference(next: ColorSchemePreference) {
  try {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // Storage is off: the choice lasts until the page goes.
  }
  preference = next;
  startTheme();
  for (const tell of listeners) tell();
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** Calls `onPreference` with the choice now and whenever it changes. Returns a stop function. */
export function watchThemePreference(onPreference: (preference: ColorSchemePreference) => void): () => void {
  onPreference(preference);
  return subscribe(() => onPreference(preference));
}

/** The choice, for the switch that sets it. */
export const useThemePreference = () => useSyncExternalStore(subscribe, () => preference, () => "system" as const);
