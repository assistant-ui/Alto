// A live file filling up is told before it refuses writes (app-runner.ts #storageWarning). The team board reached its
// quota on Nov 24 2026 with nothing said until every write failed.
import type { Notice } from "./worker";

/** The share of the quota at which a file's owner hears it is filling. */
const STORAGE_WARN = 0.8;
/** The share it must drop under before they hear it again. */
const STORAGE_WARN_CLEAR = 0.7;

/** What a new measure of a file's size calls for: "warn" once on reaching STORAGE_WARN, "clear" once back under STORAGE_WARN_CLEAR. */
export function storageWarning(size: number, limit: number, warned: boolean): "warn" | "clear" | null {
  const share = size / limit;
  if (warned) return share < STORAGE_WARN_CLEAR ? "clear" : null;
  return share >= STORAGE_WARN ? "warn" : null;
}

/** The Inbox key of a file's storage notice: a newer one takes its place, and it goes once the file is back under. */
export const storageNoticeKey = (app: string, id: string) => `storage ${app} ${id}`;

/**
 * The owner's one notice that a file is filling: the file by its name in Files, and its address (`path`), which opens
 * it when tapped. A file with no name or address yet is "A live file", and the notice opens nothing.
 */
export function storageNotice(file: { app: string; id: string; name?: string; path?: string }, size: number, limit: number, at: number): Notice {
  const mb = (n: number) => Math.round(n / (1 << 20));
  return {
    app: file.app,
    key: storageNoticeKey(file.app, file.id),
    title: `${file.name || "A live file"} is ${Math.round((size / limit) * 100)}% full`,
    body: `${mb(size)} of ${mb(limit)} MB. Once full, it takes nothing new until something in it is removed.`,
    ...(file.path ? { path: file.path } : {}),
    at,
  };
}

/** A storage notice from before Dec 2026, which named no file and opened nothing: the Inbox no longer lists it. */
export const unnamedStorageNotice = (n: Notice) => n.key === undefined && /^A live file is \d+% full$/.test(n.title);
