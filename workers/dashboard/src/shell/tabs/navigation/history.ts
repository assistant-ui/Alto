// The shell's writes of an app's page into the browser's history (showInUrl), few enough for WebKit: it refuses
// more than 100 in 10 seconds, the app's frame counted in, and React Router loads Alto anew for a push that is refused.
// So writes in place are gathered (the last one wins), and while an app moves that fast its step isn't one of its own:
// it takes the place of the last.

import type { NavigateFunction } from "react-router";
import { appUrl, pageAt, pageStep, withParam, type AppPlace, type PageStep } from "./location";
import { activeAppId } from "./addresses";
import { sideNow } from "../../windows/windows";

/** What a write in place puts on the step that shows. */
type PageWrite = { url: string; usr: Record<string, unknown> };

const EVERY_MS = 500;
const AGAIN_MS = 2000;
const SPAN_MS = 10_000;
/** Writes in SPAN_MS, the frames' own too, from which no step is added. */
const MANY = 70;

const recent: number[] = [];
/**
 * What waits for a step, by its index. A replace gives the same step a new key (goAsLink's), so while the step shows its
 * index is enough. Once Back or Forward has `left` it, a new push may take that index: from then on only the step with
 * this key is still the same one.
 */
type Waiting = { key: string | undefined; write: PageWrite; put: (write: PageWrite) => void; left?: boolean };
const pending = new Map<number | undefined, Waiting>();
let timer: ReturnType<typeof setTimeout> | undefined;
let last = -Infinity;

/** A write in the history, by the shell or as an app's frame reports. */
export function countWrite(): void {
  recent.push(performance.now());
  if (recent.length > MANY) recent.shift();
}

/** Whether a step can be added now. */
function canPush(): boolean {
  return recent.length < MANY || recent[0]! <= performance.now() - SPAN_MS;
}

/** React Router counts the steps in `idx`. */
export const stepShown = () => window.history.state as { idx?: number; key?: string } | null;

/** What waits for the step that shows. One replaced by another file's, or by another page of Alto's own, has none. */
function waitingHere(): Waiting | undefined {
  const step = stepShown();
  const item = pending.get(step?.idx);
  if (!item || item.key === step?.key) return item;
  const here = window.location.pathname;
  const to = new URL(item.write.url, window.location.origin).pathname;
  const id = activeAppId(here);
  if (item.left || id !== activeAppId(to) || (id === undefined && to !== here)) return undefined;
  item.key = step?.key;
  return item;
}

/** What the step that shows will say once a gathered write is in; undefined with none waiting for it. */
export function waiting(): PageWrite | undefined {
  return waitingHere()?.write;
}

/** The step that shows takes `write`, by `put`, which throws when the browser refuses it: at once, or with what else comes soon. */
function writeSoon(write: PageWrite, put: (write: PageWrite) => void): void {
  const step = stepShown();
  pending.delete(step?.idx);
  pending.set(step?.idx, { key: step?.key, write, put });
  if (pending.size > 200) pending.delete(pending.keys().next().value);
  if (timer === undefined) next(last + EVERY_MS - performance.now());
}

function next(ms: number) {
  if (ms <= 0) return writeNow();
  timer = setTimeout(writeNow, ms);
}

/** Puts in what waits: before a step is added, as the side window opens or closes, and as Alto goes away. Refused, it waits on. */
function writeNow(): void {
  clearTimeout(timer);
  timer = undefined;
  const step = stepShown();
  const now = waitingHere();
  pending.delete(step?.idx);
  if (!now) return;
  last = performance.now();
  try {
    now.put(now.write);
    countWrite();
  } catch {
    if (!pending.has(step?.idx)) pending.set(step?.idx, now);
    timer ??= setTimeout(writeNow, AGAIN_MS);
  }
}

let poppedAt = -Infinity;
/** Whether the browser took a frame along on Back or Forward over a step of Alto's: its page began to load then, at `startedAt`. One of the frame's own steps moves it at another time, with no popstate here. */
export const byStep = (startedAt: number | undefined): boolean => startedAt !== undefined && startedAt <= poppedAt + 50;

// Restore the destination before React Router reads its state.
window.addEventListener(
  "popstate",
  () => {
    poppedAt = Date.now();
    writeNow();
    const shown = stepShown()?.idx;
    for (const [idx, item] of pending) if (idx !== shown) item.left = true;
  },
  { capture: true },
);
window.addEventListener("pagehide", writeNow);

/**
 * Puts the app's page in the URL while the URL names file `id`: a step of its own for the app's pushState
 * (`push`, once the shell owns the page's history), else in place of what's there. Before the app has said where it is, the
 * step keeps the page it names, under the file's address as it is now. The step records the page and
 * its history state (pageStep), so Back and Forward take the app there, or open it there once its frame is
 * gone. Read from the address bar itself, not a render: a page that reports as the person leaves (its first load, as
 * they go Home) must not take the URL back. The app in the side window (`side`) has its steps there too, under the
 * same URL. True when a step was added.
 */
export function showInUrl(id: string, at: AppPlace, navigate: NavigateFunction, push: boolean, side = false): boolean {
  if (!shows(id, side)) return false;
  const { pathname, search, hash, state: kept } = stepNow();
  const here = pathname + search + hash;
  const recorded = pageStep(kept, id);
  const path = at === undefined ? pageAt(id, { pathname, search, hash, state: kept })?.path : at?.path;
  const url = side ? here : appUrl(id, path ?? "/", new URLSearchParams(search).get("side") ?? undefined);
  // A frame that opens again on a step's page (a hibernated tab woken) has no state of its own yet: the step keeps its.
  const page: PageStep | undefined = at === undefined ? recorded : at ? { id, path: at.path, state: at.state ?? (recorded?.path === at.path ? recorded.state : null), doc: at.doc } : undefined;
  const pages = { appPage: kept?.appPage, sidePage: kept?.sidePage, [side ? "sidePage" : "appPage"]: page };
  if (push && page && canPush()) {
    writeNow();
    countWrite();
    void navigate(url, { state: pages });
    return true;
  }
  if (url === here && (!page || JSON.stringify(recorded) === JSON.stringify(page))) return false;
  writeSoon({ url, usr: { ...kept, ...pages } }, (write) => {
    const { pathname, search, hash } = window.location;
    const to = new URL(write.url, window.location.origin);
    if (activeAppId(pathname) !== activeAppId(to.pathname)) return;
    const url = to.pathname + to.search + to.hash;
    const { usr } = write;
    // Only the page is new (the app's root, or its own state): no render, React Router reads it on Back and Forward.
    if (url === pathname + search + hash) window.history.replaceState({ ...(window.history.state as object | null), usr }, "");
    else void navigate(url, { replace: true, state: usr });
  });
  return false;
}

/**
 * Puts file `id`, the side window's, in the URL (`side`; undefined: it closed), in place of what's there. The step keeps
 * what it says, and takes what waits for it. But the page of a file that isn't beside any more goes: opened there again,
 * the file shows the page it is on by then.
 */
export function showSideInUrl(id: string | undefined, navigate: NavigateFunction): void {
  const { pathname, search, hash, state } = stepNow();
  const usr = { ...state, sidePage: id && pageStep(state, id) };
  writeSoon({ url: pathname + withParam(search, "side", id) + hash, usr }, (write) => void navigate(write.url, { replace: true, state: write.usr }));
  writeNow();
}

/** The step that shows, with what is still to be written to it. */
export function stepNow(): { pathname: string; search: string; hash: string; state: Record<string, unknown> | undefined } {
  const to = waiting();
  const { pathname, search, hash } = to ? new URL(to.url, window.location.origin) : window.location;
  return { pathname, search, hash, state: to?.usr ?? (window.history.state as { usr?: Record<string, unknown> } | null)?.usr };
}

/**
 * Goes to `to` as a link does: to the page that shows, its step is replaced by itself, so Forward stays. The address's
 * `side` is the side window's, and no part of the page.
 */
export function goAsLink(to: string, navigate: (to: string, how?: { replace: true; state: unknown }) => void) {
  const { pathname, search, hash, state } = stepNow();
  if (pathname + withParam(search, "side", undefined) + hash === to) navigate(pathname + search + hash, { replace: true, state });
  else navigate(to);
}

/** File `id` is the one the address bar names, or the side window's. */
export const shows = (id: string, side = false) => (side ? sideNow() : activeAppId(window.location.pathname)) === id;

/** The app's page the step in the address bar records for file `id`. */
export const stepHere = (id: string) => pageStep(stepNow().state, id);
