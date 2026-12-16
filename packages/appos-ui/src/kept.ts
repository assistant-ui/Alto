// Words typed and not sent yet, kept in the app's own storage (its origin's localStorage), so they come back when
// appOS puts a background tab to sleep and later wakes it, or the page reloads, and kept by appOS too (appos.keep),
// whose copy outlasts a Safari quit: WebKit wipes the app's own storage then, and `restored` puts appOS's copy back.
// Each is kept a moment after the last change (and at once as the page goes away), until the app drops it: once sent,
// or discarded. One left behind (its page never opened again) goes after KEEP_DAYS.
import { appos } from "@assistant-ui/appos";

const PREFIX = "appos-kept:";
const WAIT_MS = 300;
const KEEP_DAYS = 30;

const due = new Map<string, { value: unknown; timer: ReturnType<typeof setTimeout> }>();

function write(key: string, value: unknown) {
  const entry = JSON.stringify({ value, at: Date.now() });
  try {
    localStorage.setItem(PREFIX + key, entry);
  } catch {
    /* storage blocked or full: appOS's copy still has it */
  }
  appos.keep(PREFIX + key, entry);
}

function drop(name: string) {
  try {
    localStorage.removeItem(name);
  } catch {
    /* nothing kept */
  }
  appos.keep(name, null);
}

/** What is kept under `key`, or undefined. After a Safari quit, read it once `restored` resolves. */
export function kept<T>(key: string): T | undefined {
  if (due.has(key)) return due.get(key)!.value as T;
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as { value: T }).value : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps `value` under `key`, a moment after the last call; undefined drops it, at once. */
export function keep(key: string, value: unknown) {
  const was = due.get(key);
  if (was) clearTimeout(was.timer);
  due.delete(key);
  if (value === undefined) return drop(PREFIX + key);
  due.set(key, {
    value,
    timer: setTimeout(() => {
      due.delete(key);
      write(key, value);
    }, WAIT_MS),
  });
}

function flush() {
  for (const [key, { value, timer }] of due) {
    clearTimeout(timer);
    write(key, value);
  }
  due.clear();
}

/** Puts back what appOS kept and this page's storage lost, then drops what is past KEEP_DAYS. Never rejects. */
async function restore() {
  const copies = await appos.kept().catch(() => ({}) as Record<string, string | Blob>);
  const old = Date.now() - KEEP_DAYS * 86_400_000;
  const atOf = (raw: string | null) => (JSON.parse(raw ?? "null") as { at?: number } | null)?.at ?? 0;
  try {
    for (const [name, raw] of Object.entries(copies)) {
      if (name.startsWith(PREFIX) && typeof raw === "string" && localStorage.getItem(name) === null) localStorage.setItem(name, raw);
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const name = localStorage.key(i);
      if (name?.startsWith(PREFIX) && atOf(localStorage.getItem(name)) < old) drop(name);
    }
  } catch {
    /* storage blocked: kept() reads nothing, as before */
  }
}

/** Resolves once what appOS kept is back in this page's storage. */
export const restored: Promise<void> = typeof window === "undefined" ? Promise.resolve() : restore();

if (typeof window !== "undefined") {
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
}
