// A live file filling up is told before it refuses writes (RunnerStorage #storageWarning). The team board reached its
// quota on Nov 24 2026 with nothing said until every write failed.
import { fileName } from "../../../../packages/protocol/src/shown-name";
import type { Notice } from "../sharing/inbox";
import { amount, ownerFull } from "./person-storage";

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
  const name = fileName(file.name);
  const mb = (n: number) => Math.round(n / (1 << 20));
  return {
    app: file.app,
    key: storageNoticeKey(file.app, file.id),
    title: `${name ? `“${name}”` : "A live file"} is ${Math.round((size / limit) * 100)}% full`,
    body: `${mb(size)} of ${mb(limit)} MB. Once full, it takes nothing new until something in it is removed.`,
    ...(file.path ? { path: file.path } : {}),
    at,
  };
}

/** The Inbox key of the notice that a schedule's writes to a file aren't saved, `kind` for its attachments or its database. */
export const refusedNoticeKey = (app: string, id: string, kind: RefusedKind) => `storage refused ${kind} ${app} ${id}`;
export type RefusedKind = "attachment" | "database";
/** That notice: nobody was there to see it, so it waits in the owner's Inbox until a write like it is saved again. `why`: person-storage.ts refusedText. */
export function refusedNotice(file: { app: string; id: string; name?: string; path?: string }, kind: RefusedKind, why: string, at: number): Notice {
  const name = fileName(file.name);
  return { app: file.app, key: refusedNoticeKey(file.app, file.id, kind), title: `${name ? `“${name}”` : "A live file"} couldn't save by itself`, body: why, ...(file.path ? { path: file.path } : {}), at };
}

/** The Inbox key of the notice on everything a person keeps (Workspace #storageNotice). */
export const allStorageKey = "storage all";
/**
 * The person's one notice that their whole storage fills up, and in its place, that it is full: an app's own words when
 * a write is refused may not say so. It opens Accounts, where what they use shows. `app`: whose file filled it.
 */
export function allStorageNotice(app: string, used: number, limit: number, full: boolean, at: number): Notice {
  return {
    app,
    key: allStorageKey,
    title: full ? "Your Alto storage is full" : `Your Alto storage is ${Math.floor((used / limit) * 100)}% full`,
    body: full ? ownerFull({ used, limit }) : `${amount(used)} of ${amount(limit)} used. Once full, nothing new fits until you delete files and empty Trash.`,
    path: "/accounts",
    at,
  };
}
