import { useSyncExternalStore } from "react";

// Open app tabs, in the order they were opened. Kept in localStorage so the
// tabs come back after a reload (the apps themselves reload). At most
// MAX_TABS: opening one more closes the least recently used.

export const MAX_TABS = 8;
const KEY = "appos:tabs";

interface TabsState {
  /** App ids, in tab order. */
  ids: string[];
  /** Last time each tab was opened or selected. */
  used: Record<string, number>;
}

function load(): TabsState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as TabsState | null;
    if (raw && Array.isArray(raw.ids) && raw.ids.every((id) => typeof id === "string")) {
      return { ids: raw.ids.slice(0, MAX_TABS), used: raw.used && typeof raw.used === "object" ? raw.used : {} };
    }
  } catch {
    // Storage blocked or garbage: start empty.
  }
  return { ids: [], used: {} };
}

let state: TabsState = typeof localStorage === "undefined" ? { ids: [], used: {} } : load();
const listeners = new Set<() => void>();

function set(next: TabsState) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Not persisted; tabs still work for this page.
  }
  for (const l of listeners) l();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The open tabs' app ids, in tab order. */
export function useTabs(): string[] {
  return useSyncExternalStore(subscribe, () => state.ids, () => state.ids);
}

export function getTabs(): string[] {
  return state.ids;
}

/** Opens (or selects) a tab. Returns the ids closed to stay under MAX_TABS. */
export function openTab(id: string): string[] {
  const used = { ...state.used, [id]: Date.now() };
  let ids = state.ids.includes(id) ? state.ids : [...state.ids, id];
  const closed: string[] = [];
  while (ids.length > MAX_TABS) {
    const lru = ids
      .filter((t) => t !== id)
      .reduce((a, b) => ((used[a] ?? 0) <= (used[b] ?? 0) ? a : b));
    ids = ids.filter((t) => t !== lru);
    delete used[lru];
    closed.push(lru);
  }
  if (ids === state.ids && state.used[id] === used[id]) return closed;
  set({ ids, used });
  return closed;
}

/** Saves a new tab order (same ids, dragged around). */
export function reorderTabs(ids: string[]) {
  const same = ids.length === state.ids.length && ids.every((id) => state.ids.includes(id));
  if (!same) return;
  set({ ...state, ids: [...ids] });
}

export function closeTab(id: string) {
  if (!state.ids.includes(id)) return;
  const used = { ...state.used };
  delete used[id];
  set({ ids: state.ids.filter((t) => t !== id), used });
}

/** The most recently used open tab other than `except`. */
export function lastUsedTab(except?: string): string | undefined {
  return state.ids
    .filter((t) => t !== except)
    .sort((a, b) => (state.used[b] ?? 0) - (state.used[a] ?? 0))[0];
}

/** What a tab's app pane reports for the header: name, icon, tooltip. */
export interface TabInfo {
  name: string;
  icon?: string;
  appKey: string;
  origin: string;
  publisher: string;
  title: string;
  openMs?: number;
  openPath?: string;
  error?: string;
  /** Opened from a share link, not installed: the tab offers Install. */
  temporary?: boolean;
}

/** Where a tab's next launch lands instead of the app's start page (share links). */
const startPaths = new Map<string, string>();
export function setStartPath(id: string, path: string) {
  startPaths.set(id, path);
}
export function takeStartPath(id: string): string | undefined {
  const p = startPaths.get(id);
  startPaths.delete(id);
  return p;
}
/**
 * A launch that ended before its app ran gives its start path back to the next one, unless a newer one is set:
 * a share link closes the file's open tab and opens it again, and the closing frame can launch first.
 */
export function returnStartPath(id: string, path: string) {
  if (!startPaths.has(id)) startPaths.set(id, path);
}

const infos = new Map<string, TabInfo>();
const infoListeners = new Set<() => void>();
let infoVersion = 0;

export function setTabInfo(id: string, info: TabInfo) {
  infos.set(id, info);
  infoVersion++;
  for (const l of infoListeners) l();
}

function subscribeInfo(fn: () => void) {
  infoListeners.add(fn);
  return () => infoListeners.delete(fn);
}

export function useTabInfo(id: string): TabInfo | undefined {
  useSyncExternalStore(subscribeInfo, () => infoVersion, () => infoVersion);
  return infos.get(id);
}

/** Any tab's info, outside React (shared frames read every window's). */
export function getTabInfo(id: string): TabInfo | undefined {
  return infos.get(id);
}

/** Re-renders when any tab's info changes. */
export function useTabInfoVersion(): number {
  return useSyncExternalStore(subscribeInfo, () => infoVersion, () => infoVersion);
}
