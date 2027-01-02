// How an app is set on this device: its panels, columns, a picked model. Whoever uses this browser next has it the same.
// What a person wrote, asked or looked for is theirs alone, and goes in alto-ui/own-kept, never here.
//
// It is in the app's own storage (its origin's localStorage), so it comes back when Alto puts a background tab to sleep and
// later wakes it, or the page reloads. Each is kept a moment after the last change (and at once as the page goes away),
// until the app drops it. One left behind goes: a setting after KEEP_DAYS in which nobody read it, what is a person's alone
// KEEP_DAYS after it was written.
import { onPageAway } from "./on-page-away";
import { KEPT, NOBODY, OWN } from "./kept-names";
import { heldFrom, signedOutSince } from "./signed-out";

const WAIT_MS = 300;
const KEEP_DAYS = 30;
const DAY_MS = 86_400_000;

/** One change of what is kept: `was` with this page's earlier changes in it, `there` as storage has it. */
type Change = (was: unknown, there: unknown) => unknown;
/**
 * What this page kept or read, by key, for as long as it lives: storage that is blocked, full or cleared from outside takes
 * nothing from it. `timer`: it is written once that runs. `refused`: storage didn't take it. It isn't tried again by itself,
 * as another window may have written since: the next change here is. So what was refused is lost with a page that closes
 * without one, even where there is room again by then.
 *
 * `changes`: what `change` made of it here that storage doesn't have yet. They are made again as it is written, of what
 * is there by then, so nothing another window wrote meanwhile goes. `base`: what they were last made of, for where
 * storage has nothing: cleared from outside, the page's own comes back with them. What another window dropped doesn't.
 * `alone`: as `change`'s. `stale`: `value` is from before the last change, and is made as somebody asks for it (made).
 * `full`: at the last try there was no room for it.
 */
type Here = { value: unknown; timer?: ReturnType<typeof setTimeout>; refused?: true; full?: boolean; changes?: Change[]; base?: unknown; alone?: () => unknown; stale?: true };
const here = new Map<string, Here>();
const hears = new Set<() => void>();
const tell = () => hears.forEach((fn) => fn());
/** `fn` hears when what noRoom answers may have changed. */
export const onNoRoom = (fn: () => void) => (hears.add(fn), () => void hears.delete(fn));
/** The first key that `is` says, whose value is only in this page, as storage had no room for it. Not where storage is blocked. */
export const noRoom = (is: (key: string) => boolean): string | undefined => [...here].find(([key, own]) => own.full && is(key))?.[0];
const waits = (own: { timer?: unknown; refused?: true }) => own.timer !== undefined || !!own.refused;

/** What storage has under `key` now; undefined where it has nothing, or can't be read. */
function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(KEPT + key);
    if (!raw) return undefined;
    const { value, at } = JSON.parse(raw) as { value: unknown; at: number };
    // A setting in use stays: its time is put on once a day. Not that of a person's own, which a sign-out erases by.
    if (!key.startsWith(OWN) && Date.now() - at > DAY_MS) {
      try {
        localStorage.setItem(KEPT + key, JSON.stringify({ value, at: Date.now() }));
      } catch {
        // No room: it is read all the same.
      }
    }
    return value;
  } catch {
    return undefined;
  }
}

/** What this page has under `key`, with all that waits in it. */
function made(key: string, own: Here): unknown {
  if (own.stale) {
    const base = read(key) ?? own.base;
    own.value = own.changes!.reduce((was, to) => to(was, base), base);
    delete own.stale;
  }
  return own.value;
}

/** Writes what waits under `key`, now. */
function write(key: string) {
  const own = here.get(key);
  if (!own) return;
  clearTimeout(own.timer);
  const { changes, alone } = own;
  const base = changes && (read(key) ?? own.base);
  const value = changes ? changes.reduce((was, to) => to(was, base), base) : own.value;
  if (value === undefined) return keep(key, undefined);
  let stored: Here | undefined;
  let full = false;
  /** A person's alone (own-kept.ts). Once somebody signed out it stays in this page (signed-out.ts). */
  const personal = key.startsWith(OWN) && !key.startsWith(NOBODY);
  for (const make of personal && signedOutSince() ? [] : [() => value, alone]) {
    try {
      const one = make?.();
      if (one === undefined) continue;
      localStorage.setItem(KEPT + key, JSON.stringify({ value: one, at: Date.now(), ...(personal && { from: heldFrom() }) }));
      stored = { value: one };
      break;
    } catch (e) {
      // No room, or storage blocked.
      full = (e as Error).name === "QuotaExceededError";
    }
  }
  here.set(key, stored ?? { value, refused: true, full, changes, base, alone });
  if (own.full || full) tell();
}

/** What is kept under `key`, or undefined. */
export function kept<T>(key: string): T | undefined {
  const own = here.get(key);
  if (own && waits(own)) return made(key, own) as T;
  // Another window may have written since.
  const value = read(key);
  if (value === undefined) return own?.value as T | undefined;
  here.set(key, { value });
  return value as T;
}

/**
 * Keeps `value` under `key`, a moment after the last call, or `now`, for what another tab must find; undefined drops it, at
 * once. It is written whole, over what is there: a list that several windows add to is kept with `change`.
 */
export function keep(key: string, value: unknown, now?: "now") {
  const { timer, full } = here.get(key) ?? {};
  clearTimeout(timer);
  here.delete(key);
  if (value === undefined) {
    try {
      localStorage.removeItem(KEPT + key);
    } catch {
      /* nothing kept */
    }
    if (full) tell();
    return;
  }
  here.set(key, { value, full, timer: setTimeout(() => write(key), WAIT_MS) });
  if (now) write(key);
}

/**
 * Keeps what `to` makes of what is kept under `key`, where several windows each add their own to one list. `to` runs again
 * as it is written, and after a write that was refused: `was` has what is stored by then, another window's too, with this
 * page's changes that aren't stored yet. `there` is what is stored alone, for a change that joins all the page has with
 * it. undefined drops it. `now` as `keep`'s. `alone`: what is written over what is there, where storage has no room for
 * that with the changes; without it, they are refused.
 *
 * The same `to` again, before it is stored, goes last in place of the one that waits, and nothing is read or made for it
 * until it is written or asked for: one that puts in what the page has by then may be given for each word of an answer.
 */
export function change<T>(key: string, to: (was: T | undefined, there: T | undefined) => T | undefined, now?: "now", alone?: () => T | undefined) {
  const own = here.get(key);
  clearTimeout(own?.timer);
  const waiting = own && waits(own) ? own : undefined;
  const again = waiting?.changes?.includes(to as Change);
  const base = again ? waiting!.base : (read(key) ?? (waiting ? waiting.base : own?.value));
  // A whole value that waits is this page's first change: it is over what is there, as it was to be.
  const changes = [...(waiting ? (waiting.changes ?? [() => waiting.value]) : []).filter((one) => one !== to), to as Change];
  const value = again ? waiting!.value : changes.reduce((was, next) => next(was, base), base);
  if (!again && value === undefined) return keep(key, undefined);
  here.set(key, { value, changes, base, full: own?.full, alone: alone ?? waiting?.alone, ...(again && { stale: true }), timer: setTimeout(() => write(key), WAIT_MS) });
  if (now) write(key);
}

/** The keys that start with `prefix` and have something kept under them, without it. */
export function keysOf(prefix: string): string[] {
  const all = [...here].flatMap(([key, own]) => (made(key, own) === undefined ? [] : [key]));
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(KEPT)) all.push(key.slice(KEPT.length));
  } catch {
    /* storage blocked */
  }
  return [...new Set(all)].flatMap((key) => (key.startsWith(prefix) ? [key.slice(prefix.length)] : []));
}

/** Drops all that is kept under a key that `is` says, at once. */
export function forget(is: (key: string) => boolean) {
  for (const key of [...here.keys()]) if (is(key)) keep(key, undefined);
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(KEPT) && is(key.slice(KEPT.length))) localStorage.removeItem(key);
  } catch {
    /* storage blocked */
  }
}

/** It was dropped elsewhere: what this page has of it from storage goes, and what it changed since stays. */
function gone(key: string) {
  const own = here.get(key);
  if (!own) return;
  if (waits(own)) delete own.base;
  else here.delete(key);
}

function flush() {
  for (const [key, { timer }] of here) if (timer !== undefined) write(key);
}

if (typeof window !== "undefined") {
  onPageAway(flush);
  // Another window dropped it: it is gone here too. All of storage cleared (no key) isn't that.
  addEventListener("storage", (e) => {
    const { key, newValue } = e as StorageEvent;
    if (!key?.startsWith(KEPT)) return;
    if (newValue === null) return gone(key.slice(KEPT.length));
    // Another window wrote it: what this one's waiting changes made of it is from before that.
    const own = here.get(key.slice(KEPT.length));
    if (own?.changes && waits(own)) own.stale = true;
  });
  // Back from the browser's back cache, it wasn't told what others dropped.
  addEventListener("pageshow", (e) => {
    if ((e as PageTransitionEvent).persisted) for (const key of [...here.keys()]) gone(key);
  });
  try {
    const old = Date.now() - KEEP_DAYS * DAY_MS;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith(KEPT)) continue;
      const at = (JSON.parse(localStorage.getItem(key) ?? "null") as { at?: number } | null)?.at ?? 0;
      if (at < old) localStorage.removeItem(key);
    }
  } catch {
    /* storage blocked */
  }
}
