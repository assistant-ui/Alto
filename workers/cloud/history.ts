// A file's version history (AppRunner #historyCall; its data restores in app-data.ts): who may use it, the moments
// appOS saved, and which asked-for moments it refuses. It keeps what it knows in the runner's KV and calls nothing of
// Cloudflare's, so the rules hold the same wherever they run.

/** How far back a file's history goes: what Cloudflare keeps of a Durable Object's. */
export const HISTORY_MS = 30 * 86400_000;
/** The most saved moments a file keeps, newest first. */
export const MAX_POINTS = 50;
/** kv: since when the file's data has an AppData of its own (app-data.ts), and with it a history. */
export const DATA_SINCE = "data-since";
const POINTS = "history-points";
const RESTORES = "history-restores";

export interface HistoryKv {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
}

/** A saved moment: before an update's onUpgrade ran, or before a restore (its Undo). */
export type HistoryPoint = { id: string; at: number; kind: "update" | "restore"; version?: string; bookmark: string };
/** A restore, with the bookmark its data's history went on from. */
export type HistoryRestore = { at: number; after: string };
/** A refusal, as the runner answers it (answers.ts fail). */
export type HistoryRefusal = { error: string; message: string; status: number; extra?: Record<string, unknown> };

/** A bookmark's first field, one higher after each restore (on Cloudflare, Dec 13: bookmarks sort in history order). */
export const timeline = (bookmark: string): string => bookmark.split("-")[0] ?? "";

/**
 * Why a call may not see or change a file's history: it comes from appOS's own shell (never an app, a CLI or an
 * agent), from the file's owner, about a file whose data has an AppData. Undefined: it may.
 */
export function historyRefusal(call: { shell?: true; via?: unknown; agent?: unknown }, isOwner: boolean, kv: HistoryKv): HistoryRefusal | undefined {
  if (!call.shell || call.via || call.agent) return { error: "shell-only", message: "A file's history is restored in appOS itself.", status: 403 };
  if (!isOwner) return { error: "forbidden", message: "Only the file's owner can restore it.", status: 403 };
  if (kv.get<number>(DATA_SINCE) === undefined) {
    return { error: "no-history", message: "This file was made before appOS kept version history, so it has none.", status: 409 };
  }
  return undefined;
}

/** The oldest moment the file can go back to: when its data got an AppData, at most 30 days ago. */
export function historyFrom(kv: HistoryKv, now: number): number {
  return Math.max(kv.get<number>(DATA_SINCE) ?? now, now - HISTORY_MS);
}

/** The saved moments still in the file's history, newest first. */
export function savedPoints(kv: HistoryKv, now: number): HistoryPoint[] {
  return (kv.get<HistoryPoint[]>(POINTS) ?? []).filter((p) => p.at > now - HISTORY_MS);
}

/** The file's restores still in its history, oldest first. */
export function pastRestores(kv: HistoryKv, now: number): HistoryRestore[] {
  return (kv.get<HistoryRestore[]>(RESTORES) ?? []).filter((r) => r.at > now - HISTORY_MS);
}

/** What a restore asks to go back to: one of `points`, or a time from `from` to `now` to look up; else why not. */
export function askedMoment(body: unknown, from: number, now: number, points: HistoryPoint[]): { point: HistoryPoint } | { at: number } | HistoryRefusal {
  const asked = body as { at?: unknown; point?: unknown } | null | undefined;
  if (typeof asked?.point === "string") {
    const point = points.find((p) => p.id === asked.point);
    return point ? { point } : { error: "no-point", message: "That moment isn't in this file's history any more.", status: 404 };
  }
  if (typeof asked?.at !== "number" || !Number.isFinite(asked.at)) {
    return { error: "bad-request", message: "Send { at: <ms since 1970> } or { point: <id> }.", status: 400 };
  }
  const at = Math.floor(asked.at);
  if (at < from || at > now) {
    return { error: "out-of-range", message: "Pick a moment since the file was made, at most 30 days ago.", status: 400, extra: { from } };
  }
  return { at };
}

/**
 * A time lookup past a restore finds the history the restore left, not the one it started (on Cloudflare, Dec 13):
 * restoring that would bring back what the restore undid. Refused when `found`, the bookmark looked up for `at`, is on
 * an earlier timeline than the last restore made at or before `at`; the saved moments still go back past it.
 */
export function pastRestoreRefusal(found: string, at: number, restores: HistoryRestore[]): HistoryRefusal | undefined {
  let last: HistoryRestore | undefined;
  for (const r of restores) if (r.at <= at) last = r;
  if (!last || timeline(found) >= timeline(last.after)) return undefined;
  return {
    error: "after-restore",
    message: "That moment is after this file was restored, and appOS can't find it exactly. Pick a moment before the restore, or a saved one.",
    status: 409,
    extra: { restored: last.at },
  };
}

/** Whether an update to `version` saves a moment: once per version, though a hook that failed runs again. */
export function updatePointDue(kv: HistoryKv, now: number, version: string): boolean {
  const latest = savedPoints(kv, now)[0];
  return !(latest?.kind === "update" && latest.version === version);
}

/** Saves `point` as the newest moment, keeping at most MAX_POINTS. */
export function savePoint(kv: HistoryKv, now: number, point: HistoryPoint): void {
  kv.put(POINTS, [point, ...savedPoints(kv, now)].slice(0, MAX_POINTS));
}

/** A restore made at `now`: `undo` (the moment before it) saved, and the bookmark its history goes on from. */
export function saveRestore(kv: HistoryKv, now: number, undo: HistoryPoint, after: string): void {
  savePoint(kv, now, undo);
  kv.put(RESTORES, [...pastRestores(kv, now), { at: now, after } satisfies HistoryRestore]);
}
