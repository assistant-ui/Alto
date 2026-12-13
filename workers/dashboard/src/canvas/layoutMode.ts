import { useSyncExternalStore } from "react";
import { desktop } from "../terminal/bridge";

// Which window manager the shell uses: app tabs (the default) or the canvas,
// where every open app is a window on a zoomable plane. The canvas exists
// only in appOS Desktop, switched from its menu bar (View → Tabs / Canvas);
// the web shows tabs, even when a desktop run saved "canvas" here. Kept per
// browser profile.

type LayoutMode = "tabs" | "canvas";
const KEY = "appos:layout";

/** The desktop shell's View menu, when there is one. */
const viewMenu = () => desktop()?.view;

/** Whether this build has the canvas at all (appOS Desktop). */
const canvasAvailable = () => !!desktop();

/**
 * Desktop builds from before the View menu switch from appOS's menu instead
 * (src/components/HomeTab.tsx), until they update.
 */
export const needsMenuSwitch = () => !!desktop() && !viewMenu();

function load(): LayoutMode {
  try {
    return localStorage.getItem(KEY) === "canvas" ? "canvas" : "tabs";
  } catch {
    return "tabs";
  }
}

let saved: LayoutMode = typeof localStorage === "undefined" ? "tabs" : load();
const listeners = new Set<() => void>();

export function getLayoutMode(): LayoutMode {
  return canvasAvailable() ? saved : "tabs";
}

export function setLayoutMode(next: LayoutMode) {
  if (!canvasAvailable()) return;
  viewMenu()?.layout(next);
  if (next === saved) return;
  saved = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Not remembered; still switches for this page.
  }
  for (const l of listeners) l();
}

let wired = false;
/** Follows the View menu and shows the current layout's checkmark there. */
function wire() {
  const view = viewMenu();
  if (wired || !view) return;
  wired = true;
  view.onLayout(setLayoutMode);
  view.layout(saved);
}

export function useLayoutMode(): LayoutMode {
  wire();
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getLayoutMode,
    getLayoutMode,
  );
}
