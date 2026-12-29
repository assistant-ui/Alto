// How an app is set on this device: its panels, columns, a picked model. Whoever uses this browser next has it the same.
// What a person wrote, asked or looked for is theirs alone, and goes in alto-ui/own-kept, never here.
//
// It is in the app's own storage (its origin's localStorage), so it comes back when Alto puts a background tab to sleep and
// later wakes it, or the page reloads. Each is kept a moment after the last change (and at once as the page goes away),
// until the app drops it. One left behind (its page never opened again) goes after KEEP_DAYS.
import { onPageAway } from "./on-page-away";
import { KEPT } from "./kept-names";

const WAIT_MS = 300;
const KEEP_DAYS = 30;

const due = new Map<string, { value: unknown; timer: ReturnType<typeof setTimeout> }>();

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(KEPT + key, JSON.stringify({ value, at: Date.now() }));
  } catch {
    /* storage blocked or full: kept for this visit only */
  }
}

/** What is kept under `key`, or undefined. */
export function kept<T>(key: string): T | undefined {
  if (due.has(key)) return due.get(key)!.value as T;
  try {
    const raw = localStorage.getItem(KEPT + key);
    return raw ? (JSON.parse(raw) as { value: T }).value : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps `value` under `key`, a moment after the last call, or `now`, for what another tab must find; undefined drops it, at once. */
export function keep(key: string, value: unknown, now?: "now") {
  const was = due.get(key);
  if (was) clearTimeout(was.timer);
  due.delete(key);
  if (value === undefined) {
    try {
      localStorage.removeItem(KEPT + key);
    } catch {
      /* nothing kept */
    }
    return;
  }
  if (now) return write(key, value);
  due.set(key, {
    value,
    timer: setTimeout(() => {
      due.delete(key);
      write(key, value);
    }, WAIT_MS),
  });
}

/** The keys that start with `prefix` and have something kept under them, without it. */
export function keysOf(prefix: string): string[] {
  const all = [...due].flatMap(([key, { value }]) => (value === undefined ? [] : [key]));
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(KEPT)) all.push(key.slice(KEPT.length));
  } catch {
    /* storage blocked */
  }
  return [...new Set(all)].flatMap((key) => (key.startsWith(prefix) ? [key.slice(prefix.length)] : []));
}

/** Drops all that is kept under a key that `is` says, at once. */
export function forget(is: (key: string) => boolean) {
  for (const key of [...due.keys()]) if (is(key)) keep(key, undefined);
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(KEPT) && is(key.slice(KEPT.length))) localStorage.removeItem(key);
  } catch {
    /* storage blocked */
  }
}

function flush() {
  for (const [key, { value, timer }] of due) {
    clearTimeout(timer);
    write(key, value);
  }
  due.clear();
}

if (typeof window !== "undefined") {
  onPageAway(flush);
  try {
    const old = Date.now() - KEEP_DAYS * 86_400_000;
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
