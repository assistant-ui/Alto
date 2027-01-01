import type { DevApp } from "../../developer/dev-store";
import type { EmbedOf } from "../../../../../packages/shell/src/embeds";
import type { AppOffer } from "../../agents/assistant/offers";
import { useSyncExternalStore } from "react";
import { deviceStore } from "../../platform/storage/device-store";
import { LIBRARY_ID, STORE_ID, isBuiltinId, isPageId } from "./tab-ids";
import { noteActivity, startWork } from "./work";

// Open app tabs, in the order they were opened. Kept in localStorage so the
// tabs (and the in-app page each was on) come back after a reload. Because
// every sandboxed app runs on its own PSL site (`<label>.apps.auiusercontent.com`)
// in its own renderer process, only recently used / active app tabs, and those
// whose page holds work, stay mounted ("awake"); the rest hibernate with zero
// iframe or process cost and wake behind the current view when selected.

const MAX_TABS = 16;
/** Maximum mounted sandboxed app frames kept alive at once (excluding extra visible/held panes). Those that stay for what their page holds come on top: the other apps sleep as they would without them. */
const MAX_AWAKE_APPS = 3;
/** Background idle time after which an unpinned, unheld app frame hibernates. */
const IDLE_HIBERNATE_MS = 10 * 60 * 1000;
/** How long a tab stays awake for what its page holds before it may be picked to sleep, and so asked, again. */
const ASK_AGAIN_MS = 60 * 1000;

const KEY = "alto:tabs";

interface TabsState {
  /** App/file ids, in tab order. */
  ids: string[];
  /** Last time each tab was active or used. */
  used: Record<string, number>;
  /** Last cleaned in-app path (`alto:location`) reported by each tab. */
  paths: Record<string, string>;
}

function load(): TabsState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<TabsState> | null;
    if (raw && Array.isArray(raw.ids) && raw.ids.every((id) => typeof id === "string")) {
      // "local-" ids were local pages' tabs, which are gone: alto dev's link is the way to run a page from this computer.
      // STORE_ID was the App Store's, which is a page now (/explore), LIBRARY_ID Library's, which is Browse's, and the shell's other pages had theirs (isPageId).
      const ids = raw.ids.filter((id) => !id.startsWith("local-") && id !== STORE_ID && id !== LIBRARY_ID && !isPageId(id)).slice(0, MAX_TABS);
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

let state: TabsState = load();
const listeners = new Set<() => void>();
const closeListeners = new Set<(ids: string[]) => void>();
/** Calls `fn` with the tabs this window closes, whichever way. */
export const onTabsClosed = (fn: (ids: string[]) => void) => void closeListeners.add(fn);

/** Each of this window's tabs holds a shared lock while it is open, so another window can tell (openAnywhere). */
const held = new Map<string, () => void>();
const lockOf = (id: string) => `alto:tab:${id}`;
function hold() {
  if (!navigator.locks) return;
  for (const [id, release] of held) if (!state.ids.includes(id) && held.delete(id)) release();
  for (const id of state.ids) {
    if (held.has(id)) continue;
    const open = new Promise<void>((release) => held.set(id, release));
    void navigator.locks.request(lockOf(id), { mode: "shared" }, () => open).catch(() => {});
  }
}
hold();

/** Whether `id` is a tab of any window of this browser, one closed with it and not yet back included. True when it can't be told. */
export async function openAnywhere(id: string): Promise<boolean> {
  if (!navigator.locks || state.ids.includes(id) || load().ids.includes(id)) return true;
  return navigator.locks.request(lockOf(id), { ifAvailable: true }, (free) => !free);
}

function save(next: TabsState, notifyTabs = true, closes = true) {
  const prev = state;
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(onto(load(), prev, next)));
  } catch {
    // Not persisted; tabs still work for this page.
  }
  hold();
  const closed = prev.ids.filter((id) => !next.ids.includes(id));
  if (closes) for (const id of closed) shut.add(id);
  if (closes && closed.length) for (const l of closeListeners) l(closed);
  if (notifyTabs) for (const l of listeners) l();
}

/**
 * What to store: this window's change (`prev` to `next`) made on what is `stored` now. Another window of this browser
 * keeps its tabs under the same key, and its changes since stay (a tab it opened or closed, a page it went to), so a
 * reload of either has both. With no other window, `stored` is `prev` and this is `next`.
 */
function onto(stored: TabsState, prev: TabsState, next: TabsState): TabsState {
  const had = new Set(prev.ids);
  const has = new Set(next.ids);
  const kept = new Set(stored.ids);
  const both = (a: string[], b: Set<string>) => a.filter((id) => b.has(id));
  const moved = both(prev.ids, has).some((id, i) => both(next.ids, had)[i] !== id);
  // This window moved a tab: its tabs in its order, less those another window closed, then those another window
  // opened. Otherwise the stored order stays (another window's move): less what this one closed, with what it opened
  // each after the tab before it here.
  let ids: string[];
  if (moved) {
    ids = [...next.ids.filter((id) => !had.has(id) || kept.has(id)), ...stored.ids.filter((id) => !had.has(id) && !has.has(id))];
  } else {
    ids = stored.ids.filter((id) => !had.has(id) || has.has(id));
    next.ids.forEach((id, i) => {
      if (had.has(id) || ids.includes(id)) return;
      const after = next.ids.slice(0, i).reverse().find((b) => ids.includes(b));
      ids.splice(after === undefined ? 0 : ids.indexOf(after) + 1, 0, id);
    });
  }
  const field = <T,>(of: (s: TabsState) => Record<string, T>) => {
    const out: Record<string, T> = { ...of(stored) };
    for (const k of new Set([...Object.keys(of(prev)), ...Object.keys(of(next))])) {
      if (of(prev)[k] === of(next)[k]) continue;
      if (k in of(next)) out[k] = of(next)[k]!;
      else delete out[k];
    }
    return out;
  };
  const used = field((s) => s.used);
  const paths = field((s) => s.paths);
  // Both windows' tabs past the limit: the least recently used go, as openTab closes them in one window.
  while (ids.length > MAX_TABS) {
    const lru = ids.reduce((a, b) => ((used[a] ?? 0) <= (used[b] ?? 0) ? a : b));
    ids = ids.filter((id) => id !== lru);
  }
  const open = new Set(ids);
  for (const map of [used, paths]) for (const k of Object.keys(map)) if (!open.has(k)) delete map[k];
  return { ids, used, paths };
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
/** Panes currently opening behind the view, protected from eviction. */
let openingPinned = new Set<string>();
/** In-flight background work (`alto:ai`, `alto:voice`, prompts/pickers) per tab id, one token per hold. */
type AwakeHold = { kind?: "ai" };
const awakeHolds = new Map<string, Set<AwakeHold>>();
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

/** Tabs asked whether they may sleep, and those that answered no. */
const asking = new Set<string>();
const staying = new Set<string>();
let holdsWork = async (_id: string): Promise<boolean> => false;
/** Whether a tab's page holds work that sleep would lose or cut off (close-ask.ts, which reads this file). */
export const askBeforeSleep = (fn: typeof holdsWork) => void (holdsWork = fn);

const isProtected = (id: string) => visiblePinned.has(id) || openingPinned.has(id) || isHeld(id) || asking.has(id) || staying.has(id);

/** Puts `id` to sleep, unless its page says that would lose or cut off something. */
async function sleep(id: string) {
  asking.add(id);
  const used = state.used[id];
  const holds = await holdsWork(id);
  asking.delete(id);
  // Used, or closed and opened, since: the answer is from before that.
  if (awake.has(id) && state.used[id] === used) {
    if (holds) {
      staying.add(id);
      setTimeout(() => staying.delete(id) && trimAwake(), ASK_AGAIN_MS);
    } else if (!isProtected(id)) awake.delete(id);
  }
  trimAwake();
}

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
    if (!isProtected(id) && now - (state.used[id] ?? 0) >= IDLE_HIBERNATE_MS) void sleep(id);
  }
  while ([...awake].filter((id) => !asking.has(id) && !staying.has(id)).length > MAX_AWAKE_APPS) {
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
    void sleep(victim);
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
  // An app's frame waking or opening, by a click or not (Back or Forward, a restore, a file opened with Alto).
  if (awake.size > before || openingPinned.size) noteActivity();
  if (nextVisible.size) touchUsed(nextVisible, now);
  trimAwake(now);
}

/** Whether an app's frame is mounted (awake) or opening: a page reload now would cut into it. */
export function appsInUse(): boolean {
  return awake.size > 0 || openingPinned.size > 0;
}

/**
 * Keeps `id` awake while background work is in flight (AI streaming, voice capture, file/permission dialogs).
 * Releasing stamps `used` so the tab gets a normal idle window afterward.
 */
export function holdAwake(id: string, kind?: AwakeHold["kind"]): () => void {
  if (!id || isBuiltinId(id)) return () => {};
  // A hold from a frame of a tab since closed (and maybe reopened) ends only itself: closing forgets the tab's set.
  const token = { kind };
  const holds = awakeHolds.get(id) ?? new Set<AwakeHold>();
  holds.add(token);
  awakeHolds.set(id, holds);
  const endWork = startWork();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    endWork();
    if (!holds.delete(token)) return;
    if (!holds.size && awakeHolds.get(id) === holds) awakeHolds.delete(id);
    if (!holds.size) {
      touchUsed([id]);
      trimAwake();
    }
  };
}

/** Sleep and updates wait for every hold. Closing asks about AI calls alone. */
export function isHeld(id: string, kind?: AwakeHold["kind"]): boolean {
  const holds = awakeHolds.get(id);
  if (!holds) return false;
  return kind ? [...holds].some((hold) => hold.kind === kind) : holds.size > 0;
}

/**
 * The holds of a tab closed while its frame still lingers (AppView's LINGER_MS): reopened in time, that same frame is
 * its pane again, and what it still has in flight holds it awake again (frameKept). Its frame gone, they end with it.
 */
const lingeringHolds = new Map<string, Set<AwakeHold>>();

/** A tab's lingering frame is its pane again: its holds (work still in flight there) keep it awake again. */
export function frameKept(id: string) {
  const holds = lingeringHolds.get(id);
  lingeringHolds.delete(id);
  if (holds?.size && !awakeHolds.has(id)) awakeHolds.set(id, holds);
}

/** A tab's lingering frame was removed: its holds never hold a new frame of the tab. */
export function frameGone(id: string) {
  lingeringHolds.delete(id);
  // A closed tab's badge goes with its frame. Nothing shows it, so nobody is told (AppHost calls this as it renders).
  if (!state.ids.includes(id)) badges.delete(id);
}

function forgetTabRuntime(id: string) {
  // Asleep, it has no frame left to go (frameGone); awake, its frame lingers and may be its pane again, badge and all.
  if (!awake.has(id)) badges.delete(id);
  awake.delete(id);
  const holds = awakeHolds.get(id);
  if (holds?.size) lingeringHolds.set(id, holds);
  awakeHolds.delete(id);
  startPaths.delete(id);
  // Its header info (name, icon) stays: a tab reopened while its pane lingers (AppHost) gets the same pane back, which
  // reported it once and doesn't again; a new pane reports its own.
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

/** Tabs of files that aren't for who is here to see (filesOfOthers), kept until they are again. */
interface Away {
  id: string;
  used?: number;
  path?: string;
}
const away = deviceStore<readonly Away[]>("alto:tabs-away", (kept) => (Array.isArray(kept) ? kept.filter((t): t is Away => typeof t?.id === "string") : []));

/** Puts a tab away: gone from the strip, but not closed. */
export function putTabAway(id: string) {
  if (!state.ids.includes(id)) return;
  away.change((was) => {
    // Put away before, and only its address opened since: it is on the page it was on.
    const had = was.find((t) => t.id === id);
    return [...was.filter((t) => t.id !== id), { id, used: had?.used ?? state.used[id], path: state.paths[id] ?? had?.path }].slice(-3 * MAX_TABS);
  });
  const { [id]: _used, ...used } = state.used;
  const { [id]: _path, ...paths } = state.paths;
  forgetTabRuntime(id);
  infos.delete(id);
  shut.delete(id);
  save({ ids: state.ids.filter((t) => t !== id), used, paths }, true, false);
  trimAwake();
}

/** What is to come back to this window, as it was when it found who is here (`cameFor`): the first window that brings a tab back takes it from `away`. */
let coming: readonly Away[] = [];
/** What this window closed while the same person is here, maybe before it was known whose its file is: it doesn't come back once it is. It stays in `away`, which may keep it for somebody else. */
const shut = new Set<string>();
let cameFor: string | null | undefined;

/** Brings back the tabs put away that are for `person`, who is here (`mine`), and forgets those of files that are gone (`gone`). */
export function bringTabsBack(person: string | null | undefined, mine: (id: string) => boolean, gone: (id: string) => boolean) {
  if (person && person !== cameFor) {
    // Those another window brought back already are in what is stored, as a reload would have them.
    const stored = load();
    coming = [...away.read(), ...stored.ids.map((id) => ({ id, used: stored.used[id], path: stored.paths[id] }))];
  }
  if (cameFor !== undefined && person !== undefined && person !== cameFor) shut.clear();
  if (person !== undefined) cameFor = person;
  const all = [...new Map([...coming, ...away.read()].map((t) => [t.id, t])).values()];
  coming = coming.filter((t) => !mine(t.id) && !gone(t.id));
  const back = all.filter((t) => mine(t.id) && !shut.has(t.id) && !state.ids.includes(t.id)).slice(0, Math.max(0, MAX_TABS - state.ids.length));
  if (away.read().some((t) => mine(t.id) || gone(t.id))) away.change((was) => was.filter((t) => !mine(t.id) && !gone(t.id)));
  if (!back.length) return;
  save({
    ids: [...state.ids, ...back.map((t) => t.id)],
    used: { ...state.used, ...Object.fromEntries(back.map((t) => [t.id, t.used ?? 0])) },
    paths: { ...state.paths, ...Object.fromEntries(back.flatMap((t) => (t.path ? [[t.id, t.path]] : []))) },
  });
}

/** The most recently used open tab other than `except`. */
export function lastUsedTab(except?: string): string | undefined {
  return state.ids
    .filter((t) => t !== except)
    .sort((a, b) => (state.used[b] ?? 0) - (state.used[a] ?? 0))[0];
}

/** Remembers the cleaned in-app path (`alto:location`) for `id` across hibernation and reloads. */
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
  /** The tab is a file of its app, not the app itself (its home file, its start page). */
  file?: boolean;
  title: string;
  /** A file's, shown after its name. */
  ext?: string;
  error?: string;
  /** A build made on this machine (`alto push`, the Dev page): its tab says "dev". */
  dev?: boolean;
  /** The app the tab runs, by its own name, and its file's title where it has one. None for a page of Alto's own. */
  app?: { did: string; name: string };
  fileTitle?: string;
  /** A draft, with what says which apps may change it. */
  draft?: Pick<DevApp, "id" | "madeBy" | "letIn">;
}

/**
 * The count each tab's app asked to show on it (alto.setBadge), only in this window's memory: nothing stores or syncs
 * it. A tab put to sleep keeps its last one; each launch of its app starts with none.
 */
const badges = new Map<string, number>();
const badgeListeners = new Set<() => void>();

/** `count`: a whole number, 0 or more (the sandbox checks what the app sent). 0: no badge. */
export function setTabBadge(id: string, count: number) {
  if ((badges.get(id) ?? 0) === count) return;
  if (count) badges.set(id, count);
  else badges.delete(id);
  for (const l of badgeListeners) l();
}

/** Someone else is signed in, or no one: the counts were the person's before. */
export function clearTabBadges() {
  badges.clear();
  for (const l of badgeListeners) l();
}

function subscribeBadges(fn: () => void) {
  badgeListeners.add(fn);
  return () => badgeListeners.delete(fn);
}

/** The badges of tabs `ids`, added up. */
export function useTabBadge(...ids: string[]): number {
  const sum = () => ids.reduce((n, id) => n + (badges.get(id) ?? 0), 0);
  return useSyncExternalStore(subscribeBadges, sum, sum);
}

/** Something each tab's app says of itself, while its frame shows that page. */
function saidByTab<T>() {
  const all = new Map<string, T>();
  const listeners = new Set<() => void>();
  const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
  return {
    set(id: string, now: T | null) {
      if ((all.get(id) ?? null) === now) return;
      if (now) all.set(id, now);
      else all.delete(id);
      for (const l of listeners) l();
    },
    use: (id: string): T | undefined => useSyncExternalStore(subscribe, () => all.get(id), () => all.get(id)),
  };
}
/** What is selected in it (alto.setSelection). */
export const { set: setTabSelection, use: useTabSelection } = saidByTab<NonNullable<ReturnType<EmbedOf["selection"]["get"]>>>();
/** What the person's assistant may use there (alto.experimental.assistant.offer). */
export const { set: setTabOffer, use: useTabOffer } = saidByTab<AppOffer>();

/** Where a tab's next launch lands: a share link's, whose key no address may show (relaunchTab). Any other page is in the address (openAt). */
const startPaths = new Map<string, string>();
const relaunchListeners = new Set<(id: string) => void>();
/**
 * A link opens file `id`: its next launch lands on `path`, and a frame it has that doesn't show the app (stuck, or
 * refused before the link let the person in) launches again now. One that runs stays, with what it hasn't saved.
 */
export function relaunchTab(id: string, path?: string) {
  if (path !== undefined) startPaths.set(id, path);
  for (const fn of relaunchListeners) fn(id);
}
export function onRelaunch(fn: (id: string) => void): () => void {
  relaunchListeners.add(fn);
  return () => void relaunchListeners.delete(fn);
}
export function takeStartPath(id: string): string | undefined {
  const p = startPaths.get(id);
  startPaths.delete(id);
  return p;
}
/** A launch that ended before its app ran gives its start path back to the tab's next one, unless a newer one is set or the tab is closed. */
export function returnStartPath(id: string, path: string) {
  if (state.ids.includes(id) && !startPaths.has(id)) startPaths.set(id, path);
}

const infos = new Map<string, TabInfo>();
const infoListeners = new Set<() => void>();
let infoVersion = 0;

const sameApp = (a: TabInfo["app"], b: TabInfo["app"]) => a === b || (!!a && !!b && a.did === b.did && a.name === b.name);
/** Whether they say the same. A pane says all of it again at each step of its launch, each time in a new object. */
const sameInfo = (a: TabInfo, b: TabInfo) =>
  sameApp(a.app, b.app) && [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => k === "app" || a[k as keyof TabInfo] === b[k as keyof TabInfo]);

export function setTabInfo(id: string, info: TabInfo) {
  const was = infos.get(id);
  if (was && sameInfo(was, info)) return;
  infos.set(id, info);
  infoVersion++;
  for (const l of infoListeners) l();
}

function subscribeInfo(fn: () => void) {
  infoListeners.add(fn);
  return () => infoListeners.delete(fn);
}

/** Tab `id`'s info. Renders again when that changes, and for no other tab's. */
export function useTabInfo(id: string): TabInfo | undefined {
  const get = () => infos.get(id);
  return useSyncExternalStore(subscribeInfo, get, get);
}

/** Every open tab's name in one string, to do something again as any of them changes. */
export function useTabNames(): string {
  const get = () => state.ids.map((id) => infos.get(id)?.name).join("\n");
  return useSyncExternalStore(subscribeInfo, get, get);
}

/** Any tab's info, outside React (shared frames read every window's). */
export function getTabInfo(id: string): TabInfo | undefined {
  return infos.get(id);
}

/** Re-renders when any tab's info changes. */
export function useTabInfoVersion(): number {
  return useSyncExternalStore(subscribeInfo, () => infoVersion, () => infoVersion);
}
