// Words typed and not sent yet, kept in the app's own storage (its origin's localStorage), so they come back when
// appOS puts a background tab to sleep and later wakes it, or the page reloads. Each is kept a moment after the last
// change (and at once as the page goes away), until the app drops it: once sent, or discarded. One left behind (its
// page never opened again) goes after KEEP_DAYS.

const PREFIX = "appos-kept:";
const WAIT_MS = 300;
const KEEP_DAYS = 30;

const due = new Map<string, { value: unknown; timer: ReturnType<typeof setTimeout> }>();

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ value, at: Date.now() }));
  } catch {
    /* storage blocked or full: kept for this visit only */
  }
}

/** What is kept under `key`, or undefined. */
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
  if (value === undefined) {
    try {
      localStorage.removeItem(PREFIX + key);
    } catch {
      /* nothing kept */
    }
    return;
  }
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

if (typeof window !== "undefined") {
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
  try {
    const old = Date.now() - KEEP_DAYS * 86_400_000;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      const at = (JSON.parse(localStorage.getItem(key) ?? "null") as { at?: number } | null)?.at ?? 0;
      if (at < old) localStorage.removeItem(key);
    }
  } catch {
    /* storage blocked */
  }
}
