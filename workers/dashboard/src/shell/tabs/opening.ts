import { useSyncExternalStore } from "react";
import { isBuiltinId } from "./tab-ids";
import { activeAppId } from "./navigation/addresses";
import { stepNow } from "./navigation/history";
import { appUrl, withParam } from "./navigation/location";
import { isAwake } from "./tabs";
import { asked } from "../../platform/telemetry/timing-watch";

let openStart: number | undefined;

/** Call when the user asks to open an app; the open is timed from here. */
export function markOpenStart(startTime = performance.now()) {
  openStart = startTime;
  performance.mark("alto:open-start", { startTime });
}

export function takeOpenStart() {
  const start = openStart ?? performance.now();
  openStart = undefined;
  return start;
}

// Opening an app (AUI-876). Its pane mounts behind what shows (AppHost), where its frame loads and paints out of
// sight, and the open goes on (its tab, its route) once the app has painted: the click takes a moment instead of
// showing a loading screen. An open still waiting after SLOW_MS goes on anyway, to the pane's quiet loading state, so a
// slow cold open is never a dead click; an error goes on at once, to say so. A press on what opens a file (pointerdown)
// starts its frame early, and the click's open takes that same frame; a press no open follows drops it after DROP_MS,
// or at once when the browser cancels it (a touch that scrolls). The frame is the open's, run by the same AppPane and
// launch(): what a preload starts is what an open would, checks and all.

/** How long an open waits for its app to paint before its tab shows with the loading state. */
const SLOW_MS = 1000;
/** How long a press's frame waits for its click. Canvas counts on it, and on AppView's LINGER_MS (Canvas's useHere). */
const DROP_MS = 2000;

interface Opening {
  /** The page of its app it opens at, for the frame it starts: gone with the opening, so a dropped one leaves nothing. */
  path?: string;
  /** What the open does once the app is ready: navigates to its tab. Unset for a press no click has followed yet. */
  go?: () => void;
  /** The pane said the app painted, or can't open. */
  ready?: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

const openings = new Map<string, Opening>();
let ids: string[] = [];
const listeners = new Set<() => void>();

function changed() {
  ids = [...openings.keys()];
  for (const l of listeners) l();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The files whose panes open behind what shows: rendered by AppHost after the tabs. */
export function useOpenings(): string[] {
  return useSyncExternalStore(subscribe, () => ids, () => ids);
}

/** Whether opening `id` waits for its app: an app's file whose frame isn't awake yet. */
function waits(id: string): boolean {
  return !isBuiltinId(id) && !isAwake(id);
}

function drop(id: string) {
  const o = openings.get(id);
  if (!o || o.go) return;
  clearTimeout(o.timer);
  openings.delete(id);
  if (hovered?.id === id) hovered = undefined;
  changed();
}

/** A press (pointerdown) on what opens file `id`: its frame starts loading, out of sight, at `path` of its app. */
export function preload(id: string, path?: string) {
  if (!waits(id) || openings.has(id)) return;
  markOpenStart();
  openings.set(id, { path, timer: setTimeout(() => drop(id), DROP_MS) });
  changed();
}

/** The press ended without its click (pointercancel): its frame goes. */
export function cancelPreload(id: string) {
  drop(id);
}

/** Keeps the frame a hover or a press started for `id` past its time, while something shows it. Answers what to call once nothing does. */
export function keepOpening(id: string): () => void {
  const o = openings.get(id);
  if (!o || o.go) return () => {};
  clearTimeout(o.timer);
  return () => {
    if (openings.get(id) === o && !o.go) o.timer = setTimeout(() => drop(id), DROP_MS);
  };
}

/** What an open goes to: a file, by its id, on whatever page it shows, or on its app's page `path`. */
export type OpenAt = { id: string; path?: string };

/**
 * Opens a file: `navigate` to its tab runs once its app is ready, or SLOW_MS from now. A file that doesn't wait (its
 * frame is already awake, a built-in) goes at once. One open at a time: an earlier one still waiting is dropped.
 * With `path`, at that page of its app: a frame that starts for the open starts there (openingPath), and the address
 * names it for any other, which AppView sends there. The file in front already, on that page where the open names one, as a
 * link to the page one is on: its step is replaced by itself, so Forward stays.
 */
export function openAt({ id, path }: OpenAt, navigate: (to: string, how?: { replace: true; state: unknown }) => void) {
  asked(id);
  const go = () => {
    const { pathname, search, hash, state } = stepNow();
    const to = path === undefined ? `/apps/${id}` : appUrl(id, path);
    const shows = path === undefined ? activeAppId(pathname) === id : pathname + withParam(search, "side", undefined) + hash === to;
    if (shows) navigate(pathname + search + hash, { replace: true, state });
    else navigate(to);
  };
  for (const [other, o] of openings) if (other !== id && o.go) abandon(other);
  if (!waits(id)) {
    markOpenStart();
    return go();
  }
  let o = openings.get(id);
  if (!o) {
    markOpenStart();
    o = {};
    openings.set(id, o);
    changed();
  }
  clearTimeout(o.timer);
  o.go = go;
  o.path = path;
  if (o.ready) return show(id);
  o.timer = setTimeout(() => show(id), SLOW_MS);
}

/** The page an open of `id` that is under way asked for: where the frame it starts goes first. */
export const openingPath = (id: string): string | undefined => openings.get(id)?.path;

/** The panes with something to see: their app has painted, or can't open, or it is a start page that stays one. */
const showing = new Set<string>();
/** Whether the pane of `id` has something to see: what an app file's drop waits for (DropToInstall). */
export const useShowing = (id: string): boolean => useSyncExternalStore(subscribe, () => showing.has(id), () => false);

/** The pane of `id` has its app showing (painted) or an error to say: a waiting open goes on. Answers what to call once it no longer has. */
export function ready(id: string): () => void {
  showing.add(id);
  for (const l of listeners) l();
  const o = openings.get(id);
  if (o) {
    o.ready = true;
    show(id);
  }
  return () => void showing.delete(id);
}

function show(id: string) {
  const o = openings.get(id);
  const go = o?.go;
  if (!o || !go) return;
  clearTimeout(o.timer);
  o.go = undefined;
  // The pane stays until its tab takes it (AppRoute, opened), so its frame never remounts.
  o.timer = setTimeout(() => drop(id), DROP_MS);
  go();
}

/** File `id`'s tab is open (AppRoute): its pane is the tab's now. */
export function opened(id: string) {
  if (hovered?.id === id) hovered = undefined;
  const o = openings.get(id);
  if (!o) return;
  clearTimeout(o.timer);
  openings.delete(id);
  changed();
}

/** The person went elsewhere while `id` waited (or closed its tab): it doesn't open. */
export function abandon(id: string) {
  const o = openings.get(id);
  if (!o) return;
  o.go = undefined;
  drop(id);
}

/** The route moved by other means than an open: waiting opens are dropped, as the person went elsewhere. */
export function abandonOpenings() {
  for (const [id, o] of openings) if (o.go) abandon(id);
}

const pressed = new Map<string, Promise<string | undefined>>();

/**
 * A press (pointerdown) on what opens something, `key`, whose file `find` names when there is one already (it never
 * makes one): that file's frame starts loading.
 */
export function press(key: string, find: () => Promise<string | undefined>) {
  const id = find().catch(() => undefined);
  pressed.set(key, id);
  void id.then((f) => f && preload(f));
}

/** The press on `key` ended without its click (pointercancel). */
export function unpress(key: string) {
  void pressed.get(key)?.then((f) => f && cancelPreload(f));
  pressed.delete(key);
}

/** How long a mouse pointer rests over an item before its frame starts preloading. */
const HOVER_MS = 80;
let hovered: { key: string; timer?: ReturnType<typeof setTimeout>; id?: string } | undefined;

/** A mouse hover with intent over `key`: starts preloading after HOVER_MS if the pointer stays. */
export function hover(key: string, find: () => string | undefined | Promise<string | undefined>) {
  if (hovered?.key === key && (!hovered.id || openings.has(hovered.id))) return;
  unhover();
  const entry: { key: string; timer?: ReturnType<typeof setTimeout>; id?: string } = { key };
  entry.timer = setTimeout(() => {
    void Promise.resolve(find())
      .catch(() => undefined)
      .then((id) => {
        if (hovered !== entry || !id) return;
        entry.id = id;
        preload(id);
      });
  }, HOVER_MS);
  hovered = entry;
}

/** Cancels a hover-intent preload when the pointer leaves without pressing. */
export function unhover(key?: string) {
  if (!hovered || (key !== undefined && hovered.key !== key)) return;
  clearTimeout(hovered.timer);
  if (hovered.id) drop(hovered.id);
  hovered = undefined;
}
