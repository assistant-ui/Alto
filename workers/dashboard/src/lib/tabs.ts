import { useSyncExternalStore } from "react";
import { isBuiltinId } from "../terminal/bridge";
import { noteActivity, startWork } from "./work";

// Open app tabs, in the order they were opened. Kept in localStorage so the
// tabs (and the in-app page each was on) come back after a reload. Because
// every sandboxed app runs on its own PSL site (`<label>.apps.auiusercontent.com`)
// in its own renderer process, only recently used / active app tabs stay
// mounted ("awake"); the rest hibernate with zero iframe or process cost and
// wake behind the current view when selected.

const MAX_TABS = 16;
/** Maximum mounted sandboxed app frames kept alive at once (excluding extra visible/held panes). */
const MAX_AWAKE_APPS = 3;
/** Background idle time after which an unpinned, unheld app frame hibernates. */
const IDLE_HIBERNATE_MS = 10 * 60 * 1000;

const KEY = "appos:tabs";

interface TabsState {
  /** App/file ids, in tab order. */
  ids: string[];
  /** Last time each tab was active or used. */
  used: Record<string, number>;
  /** Last cleaned in-app path (`appos:location`) reported by each tab. */
  paths: Record<string, string>;
}

function load(): TabsState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<TabsState> | null;
    if (raw && Array.isArray(raw.ids) && raw.ids.every((id) => typeof id === "string")) {
      const ids = raw.ids.slice(0, MAX_TABS);
      const keep = new Set(ids);
      const used: Record<string, number> = {};
      if (raw.used && typeof raw.used === "object") {
        for (const [k, v] of Object.entries(raw.used)) if (keep.has(k) && typeof v === "number") used[k] = v;
      }
      const paths: Record<string, string> = {};
      if (raw.paths && typeof raw.paths === "object") {
        for (const [k, v] of Object.entries(raw.paths)) if (keep.has(k) && typeof v === "string") paths[k] = v;
      }
      return { ids, used, paths };
    }
  } catch {
    // Storage blocked or garbage: start empty.
  }
  return { ids: [], used: {}, paths: {} };
}

let state: TabsState = typeof localStorage === "undefined" ? { ids: [], used: {}, paths: {} } : load();
const listeners = new Set<() => void>();

function save(next: TabsState, notifyTabs = true) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Not persisted; tabs still work for this page.
  }
  if (notifyTabs) for (const l of listeners) l();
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

// --- Awake (mounted) sandboxed app tabs: session-only, trimmed by LRU + idle timer.

const awake = new Set<string>();
let awakeSnapshot: string[] = [];
const awakeListeners = new Set<() => void>();
/** Visible panes (`active`, `side`) that must stay awake. */
let visiblePinned = new Set<string>();
/** Panes currently opening behind the view (`opening.ts`), protected from eviction. */
let openingPinned = new Set<string>();
/** Refcount of in-flight background work (`appos:ai`, `appos:voice`, prompts/pickers) per tab id. */
const awakeHolds = new Map<string, number>();
let idleTimer: ReturnType<typeof setTimeout> | undefined;

function emitAwake() {
  const next = [...awake];
  if (next.length === awakeSnapshot.length && next.every((id, i) => id === awakeSnapshot[i])) return;
  awakeSnapshot = next;
  for (const l of awakeListeners) l();
}

function subscribeAwake(fn: () => void) {
  awakeListeners.add(fn);
  return () => awakeListeners.delete(fn);
}

export function useAwakeTabs(): string[] {
  return useSyncExternalStore(subscribeAwake, () => awakeSnapshot, () => awakeSnapshot);
}

export function useIsAwake(id: string): boolean {
  return useSyncExternalStore(subscribeAwake, () => isBuiltinId(id) || awake.has(id), () => isBuiltinId(id) || awake.has(id));
}

export function isAwake(id: string): boolean {
  return isBuiltinId(id) || awake.has(id);
}

const isProtected = (id: string) => visiblePinned.has(id) || openingPinned.has(id) || (awakeHolds.get(id) ?? 0) > 0;

function touchUsed(idsToTouch: Iterable<string>, now = Date.now()) {
  let changed = false;
  const used = { ...state.used };
  for (const id of idsToTouch) {
    if (!state.ids.includes(id)) continue;
    used[id] = now;
    changed = true;
  }
  if (changed) save({ ...state, used }, false);
}

function scheduleIdleTrim(now = Date.now()) {
  clearTimeout(idleTimer);
  idleTimer = undefined;
  let earliest = Infinity;
  for (const id of awake) {
    if (isProtected(id)) continue;
    const due = (state.used[id] ?? 0) + IDLE_HIBERNATE_MS;
    if (due < earliest) earliest = due;
  }
  if (earliest < Infinity) {
    idleTimer = setTimeout(() => trimAwake(), Math.max(250, earliest - now));
  }
}

function trimAwake(now = Date.now()) {
  const openSet = new Set(state.ids);
  for (const id of [...awake]) {
    if (!openSet.has(id) || isBuiltinId(id)) {
      awake.delete(id);
      continue;
    }
    if (!isProtected(id) && now - (state.used[id] ?? 0) >= IDLE_HIBERNATE_MS) {
      awake.delete(id);
    }
  }
  while (awake.size > MAX_AWAKE_APPS) {
    let victim: string | undefined;
    let oldest = Infinity;
    for (const id of awake) {
      if (isProtected(id)) continue;
      const t = state.used[id] ?? 0;
      if (t <= oldest) {
        oldest = t;
        victim = id;
      }
    }
    if (!victim) break;
    awake.delete(victim);
  }
  scheduleIdleTrim(now);
  emitAwake();
}

function wakeInternal(id: string, now = Date.now()) {
  if (isBuiltinId(id)) return;
  if (!awake.has(id)) noteActivity();
  awake.add(id);
  trimAwake(now);
}

/**
 * Updates which panes are currently visible (`active`, `side`) and opening (`openings`).
 * Visible tabs wake immediately; tabs leaving visibility get a fresh `used` timestamp so their background idle timer
 * starts from when the user left them, not when they entered them.
 */
export function syncVisibleTabs(visible: Iterable<string>, openings: Iterable<string> = []) {
  const now = Date.now();
  const nextVisible = new Set<string>();
  for (const id of visible) if (id) nextVisible.add(id);
  const left: string[] = [];
  for (const prev of visiblePinned) if (!nextVisible.has(prev)) left.push(prev);
  visiblePinned = nextVisible;
  openingPinned = new Set(openings);
  if (left.length) touchUsed(left, now);
  const before = awake.size;
  for (const id of nextVisible) {
    if (state.ids.includes(id) && !isBuiltinId(id)) awake.add(id);
  }
  // An app's frame waking or opening, by a click or not (Back or Forward, a restore, a file opened with appOS).
  if (awake.size > before || openingPinned.size) noteActivity();
  if (nextVisible.size) touchUsed(nextVisible, now);
  trimAwake(now);
}

/** Whether an app's frame is mounted (awake) or opening: a page reload now would cut into it (src/lib/pwa.ts). */
export function appsInUse(): boolean {
  return awake.size > 0 || openingPinned.size > 0;
}

/** Explicitly hibernates a background tab (no-op if currently visible or held by active work). */
export function hibernateTab(id: string): boolean {
  if (!awake.has(id) || isProtected(id)) return false;
  awake.delete(id);
  scheduleIdleTrim();
  emitAwake();
  return true;
}

/**
 * Keeps `id` awake while background work is in flight (AI streaming, voice capture, file/permission dialogs).
 * Releasing stamps `used` so the tab gets a normal idle window afterward.
 */
export function holdAwake(id: string): () => void {
  if (!id || isBuiltinId(id)) return () => {};
  awakeHolds.set(id, (awakeHolds.get(id) ?? 0) + 1);
  const endWork = startWork();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    endWork();
    const next = (awakeHolds.get(id) ?? 1) - 1;
    if (next <= 0) awakeHolds.delete(id);
    else awakeHolds.set(id, next);
    if (next <= 0) {
      touchUsed([id]);
      trimAwake();
    }
  };
}

function forgetTabRuntime(id: string) {
  awake.delete(id);
  awakeHolds.delete(id);
  startPaths.delete(id);
  if (infos.delete(id)) {
    infoVersion++;
    for (const l of infoListeners) l();
  }
}

/** Opens (or selects) a tab and wakes it. Returns the ids closed to stay under MAX_TABS. */
export function openTab(id: string): string[] {
  const now = Date.now();
  const used = { ...state.used, [id]: now };
  const paths = { ...state.paths };
  let ids = state.ids.includes(id) ? state.ids : [...state.ids, id];
  const closed: string[] = [];
  while (ids.length > MAX_TABS) {
    const candidates = ids.filter((t) => t !== id && !isProtected(t));
    const pool = candidates.length ? candidates : ids.filter((t) => t !== id);
    if (!pool.length) break;
    const lru = pool.reduce((a, b) => ((used[a] ?? 0) <= (used[b] ?? 0) ? a : b));
    ids = ids.filter((t) => t !== lru);
    delete used[lru];
    delete paths[lru];
    forgetTabRuntime(lru);
    closed.push(lru);
  }
  const listChanged = ids !== state.ids;
  if (listChanged || state.used[id] !== used[id]) {
    save({ ids, used, paths }, listChanged);
  }
  wakeInternal(id, now);
  return closed;
}

/** Saves a new tab order (same ids, dragged around). */
export function reorderTabs(ids: string[]) {
  const same = ids.length === state.ids.length && ids.every((id) => state.ids.includes(id));
  if (!same) return;
  save({ ...state, ids: [...ids] });
}

/**
 * Tab `from` becomes tab `to` in its place (an app's start page, the file picked there). When `to` is open already,
 * `from` closes instead.
 */
export function replaceTab(from: string, to: string) {
  if (!state.ids.includes(from)) return void openTab(to);
  if (state.ids.includes(to)) {
    closeTab(from);
    wakeInternal(to);
    return;
  }
  const now = Date.now();
  const used = { ...state.used, [to]: now };
  const paths = { ...state.paths };
  delete used[from];
  delete paths[from];
  forgetTabRuntime(from);
  save({ ids: state.ids.map((t) => (t === from ? to : t)), used, paths });
  wakeInternal(to, now);
}

export function closeTab(id: string) {
  if (!state.ids.includes(id)) return;
  const used = { ...state.used };
  const paths = { ...state.paths };
  delete used[id];
  delete paths[id];
  forgetTabRuntime(id);
  save({ ids: state.ids.filter((t) => t !== id), used, paths });
  trimAwake();
}

/** The most recently used open tab other than `except`. */
export function lastUsedTab(except?: string): string | undefined {
  return state.ids
    .filter((t) => t !== except)
    .sort((a, b) => (state.used[b] ?? 0) - (state.used[a] ?? 0))[0];
}

/** Remembers the cleaned in-app path (`appos:location`) for `id` across hibernation and reloads. */
export function setTabPath(id: string, path: string | undefined) {
  if (!state.ids.includes(id)) return;
  const normalized = path && path !== "/" ? path : undefined;
  if (state.paths[id] === normalized) return;
  const paths = { ...state.paths };
  if (normalized) paths[id] = normalized;
  else delete paths[id];
  save({ ...state, paths }, false);
}

export function getTabPath(id: string): string | undefined {
  return state.paths[id];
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
