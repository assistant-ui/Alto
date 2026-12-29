// Console output and errors forwarded from apps running in the sandbox.
// Kept in memory per app, per tab, while the app is open.

export interface LogEntry {
  seq: number;
  time: number;
  level: "log" | "info" | "warn" | "error" | "debug" | "system";
  text: string;
  path?: string;
}

const MAX_PER_APP = 500;
const logs = new Map<string, LogEntry[]>();
let seq = 0;
const events = new EventTarget();

export function pushLog(appId: string, entry: Omit<LogEntry, "seq">): LogEntry {
  const full = { ...entry, seq: ++seq };
  const list = logs.get(appId) ?? [];
  list.push(full);
  if (list.length > MAX_PER_APP) list.splice(0, list.length - MAX_PER_APP);
  logs.set(appId, list);
  events.dispatchEvent(new CustomEvent("log", { detail: appId }));
  return full;
}

/** Entries for an app, oldest first. `since` is a `seq` to start after. */
export function getLogs(
  appId: string,
  { since = 0, limit = 200 }: { since?: number; limit?: number } = {},
): LogEntry[] {
  const list = (logs.get(appId) ?? []).filter((e) => e.seq > since);
  return list.slice(-limit);
}

export function clearLogs(appId: string) {
  logs.delete(appId);
  events.dispatchEvent(new CustomEvent("log", { detail: appId }));
}

export function onLogs(fn: (appId: string) => void): () => void {
  const listener = (e: Event) => fn((e as CustomEvent<string>).detail);
  events.addEventListener("log", listener);
  return () => events.removeEventListener("log", listener);
}

// Apps with a live frame in this tab, counted (an app can be framed twice), and a draft open here that couldn't be built.
const running = new Map<string, number>();

/** The Web Lock each tab with a live frame of the app holds, shared: how many tabs run it (release-app-tabs.ts). */
export const framesLock = (appId: string) => `alto:frames:${appId}`;
/** What lets this tab's go, by app. */
const locks = new Map<string, () => void>();

export function markRunning(appId: string): () => void {
  if (!running.has(appId) && typeof navigator !== "undefined" && navigator.locks)
    void navigator.locks.request(framesLock(appId), { mode: "shared" }, () => new Promise<void>((resolve) => (running.has(appId) && !locks.has(appId) ? locks.set(appId, resolve) : resolve()))).catch(() => {});
  running.set(appId, (running.get(appId) ?? 0) + 1);
  return () => {
    const n = (running.get(appId) ?? 1) - 1;
    if (n > 0) return void running.set(appId, n);
    running.delete(appId);
    locks.get(appId)?.();
    locks.delete(appId);
  };
}

export function runningApps(): string[] {
  return [...running.keys()];
}

/** How many live frames an app has in this tab. */
export const framesOf = (appId: string): number => running.get(appId) ?? 0;

const LEVELS = new Set(["log", "info", "warn", "error", "debug"]);

/** Validates an `alto:log` message from the sandbox. */
export function logFromMessage(data: {
  level?: unknown;
  text?: unknown;
  time?: unknown;
  path?: unknown;
}): Omit<LogEntry, "seq"> | undefined {
  if (typeof data.text !== "string") return undefined;
  const level = typeof data.level === "string" && LEVELS.has(data.level) ? data.level : "log";
  return {
    level: level as LogEntry["level"],
    text: data.text.slice(0, 4000),
    time: typeof data.time === "number" ? data.time : Date.now(),
    path: typeof data.path === "string" ? data.path.slice(0, 500) : undefined,
  };
}
