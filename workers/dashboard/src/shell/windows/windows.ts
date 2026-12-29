import { tabAt } from "../tabs/navigation/addresses";
import { useSyncExternalStore } from "react";
import * as wm from "./wm";

// The shell's windows (src/shell/windows/wm.ts is the core, shared
// with nomOS). A screen is a shell route: Home ("/") or an open file
// ("/apps/<id>"). The main window is the route, so its stack is the
// browser's history. The side window opens beside it on a wide screen when
// an app opens another file (alto.newLiveFile(), alto.files.openInApp(), a
// page's new window), and keeps its own stack with back and forward. On a
// narrow screen there is one stack: the open is a route change, and back
// returns to the app that asked. The side window's stack is kept in
// localStorage; the URL names its screen (?side=<id>).

const KEY = "alto:windows";
/** From this width (px) a screen holds two windows. */
const WIDE = 1024;
export const isWide = () => window.innerWidth >= WIDE;

const screenOf = (id: string) => `/apps/${id}`;
const idOf = (url: string | null) => (url ? tabAt(url.split(/[?#]/, 1)[0])?.id : undefined);

function load(): wm.Wm {
  const fresh = wm.start("/");
  try {
    const kept = wm.parse(JSON.parse(localStorage.getItem(KEY) ?? "null"));
    // A link's ?side= wins over what was kept, unless it names the screen the kept side window shows (a reload).
    const linked = new URLSearchParams(location.search).get("side");
    if (linked && (!kept || wm.current(kept, "side") !== screenOf(linked))) return wm.open(fresh, "side", screenOf(linked));
    return kept ?? fresh;
  } catch {
    return fresh;
  }
}

let state: wm.Wm = load();
const listeners = new Set<() => void>();

/**
 * The windows changed. `mainOnly`: only the main window moved (a route change), so the side window's stack is kept as
 * stored: another browser window may have changed it since, and this one's copy of it is older.
 */
function set(next: wm.Wm, mainOnly = false) {
  if (next === state) return;
  state = next;
  try {
    const stored = mainOnly ? wm.parse(JSON.parse(localStorage.getItem(KEY) ?? "null")) : null;
    localStorage.setItem(KEY, JSON.stringify(stored ? { ...next, side: stored.side } : next));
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

/** The same, now. */
export const sideNow = () => sideId(state);

/** The main window's screen follows the route. */
export const setMain = (path: string) => set(wm.replace(state, "main", path), true);

/**
 * An app opened another file. On a wide screen it opens in the side window
 * (true); otherwise the caller changes the route (false).
 */
export function openFromApp(id: string, o: { wide: boolean; from: string | undefined }): boolean {
  // Narrow, the side window isn't drawn (Layout): the open is a route change, or it would land out of sight.
  if (!o.wide || !o.from || o.from === id) return false;
  if (wm.target(state, { wide: o.wide, from: "main", prefersSide: true }) !== "side") return false;
  set(wm.open(state, "side", screenOf(id)));
  return true;
}

/** Shows a draft in the side window (layout.tsx draftBeside), also on a narrow screen, where it takes turns with the assistant. */
export const openDraftBeside = (id: string) => set(wm.open(state, "side", screenOf(id)));

export const sideBack = () => set(wm.back(state, "side"));
export const sideForward = () => set(wm.forward(state, "side"));
export const closeSide = () => set(wm.close(state));

/** Tab `from` became tab `to` (a start page, the file picked there): the side window shows `to` where it showed `from`. */
export function renameScreen(from: string, to: string) {
  const s = state.side;
  if (!s || !s.urls.includes(screenOf(from))) return;
  set({ ...state, side: { ...s, urls: s.urls.map((u) => (u === screenOf(from) ? screenOf(to) : u)) } });
}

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
