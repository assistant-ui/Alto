import { useSyncExternalStore } from "react";
import * as wm from "./wm";

// The shell's windows in the tabs layout (src/lib/wm.ts is the core, shared
// with nomOS). A screen is a shell route: Home ("/") or an open file
// ("/apps/<id>"). The main window is the route, so its stack is the
// browser's history. The side window opens beside it on a wide screen when
// an app opens another file (appos.newLiveFile(), appos.files.openInApp(), a
// page's new window), and keeps its own stack with back and forward. On a
// narrow screen there is one stack: the open is a route change, and back
// returns to the app that asked. The side window's stack is kept in
// localStorage; the URL names its screen (?side=<id>).

const KEY = "appos:windows";
/** From this width (px) a screen holds two windows. */
const WIDE = 1024;
export const isWide = () => window.innerWidth >= WIDE;

const screenOf = (id: string) => `/apps/${id}`;
const idOf = (url: string | null) => (url ? /^\/apps\/([^/?#]+)/.exec(url)?.[1] : undefined);

function load(): wm.Wm {
  const fresh = wm.start("/");
  try {
    // A link's ?side= wins over what was kept.
    const linked = new URLSearchParams(location.search).get("side");
    if (linked) return wm.open(fresh, "side", screenOf(linked));
    return wm.parse(JSON.parse(localStorage.getItem(KEY) ?? "null")) ?? fresh;
  } catch {
    return fresh;
  }
}

let state: wm.Wm = typeof localStorage === "undefined" ? wm.start("/") : load();
const listeners = new Set<() => void>();

function set(next: wm.Wm) {
  if (next === state) return;
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Not kept; the windows still work for this page.
  }
  for (const l of listeners) l();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function useWindows(): wm.Wm {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/** The file the side window shows, if it is open. */
export const sideId = (w: wm.Wm) => idOf(wm.current(w, "side"));

/** The main window's screen follows the route. */
export const setMain = (path: string) => set(wm.replace(state, "main", path));

/**
 * An app opened another file. On a wide screen it opens in the side window
 * (true); otherwise the caller changes the route (false).
 */
export function openFromApp(id: string, o: { wide: boolean; from: string | undefined }): boolean {
  if (!o.from || o.from === id) return false;
  if (wm.target(state, { wide: o.wide, from: "main", prefersSide: true }) !== "side") return false;
  set(wm.open(state, "side", screenOf(id)));
  return true;
}

export const sideBack = () => set(wm.back(state, "side"));
export const sideForward = () => set(wm.forward(state, "side"));
export const closeSide = () => set(wm.close(state));

/** Drops closed files from the side window's stack; with none left it closes. */
export function pruneSide(open: (id: string) => boolean) {
  const s = state.side;
  if (!s) return;
  const urls = s.urls.filter((u) => open(idOf(u) ?? ""));
  if (urls.length === s.urls.length) return;
  if (!urls.length) return set(wm.close(state));
  const at = Math.min(s.urls.slice(0, s.at + 1).filter((u) => urls.includes(u)).length - 1, urls.length - 1);
  set({ ...state, side: { urls, at: Math.max(at, 0) } });
}
