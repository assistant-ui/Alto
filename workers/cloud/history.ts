// A file's history: copies of its data that Alto keeps by itself, and going back to one.
//
//   GET  /actor/<id>/_history                    { copies: [{ id, at, why, to? }] }, newest first
//   POST /actor/<id>/_history { restore: "<id>" }  the file's data is that copy's again: { restored, undo }
//
// A copy is made at two moments (AppRunner #keepCopy): before a newer build of the app first runs on the file, so before
// its constructor and its onUpgrade, and before a restore, which is how one is undone. The fork copier makes it
// (fork-copy.ts), with the app stopped, into a facet of the file's own runner that no app code ever runs as. So it is one
// moment of the data, and needs nothing of its host but the copier. Another host makes its copies its own way and keeps
// these rules and calls (the host kit carries them): altod copies the box's SQLite file (packages/altod/src/history.ts).
//
// Not for an app that works with an outside service (usesServices: Mail, Calendar, AI Gateway, what reads GitHub). What its
// files hold is mostly that service's, which has a trash of its own, or the keys to it, and signing out or removing a key
// must leave none of it here.
//
// Only the file's owner, and only from Alto's own page (never an app, a CLI or an agent): what a copy holds may be gone
// from the file since, and nobody else on it could tell that it is still here.
//
// What goes back: the file's database and its KV entries. What stays as it is now: its sign-ins (the vault), who it is
// shared with, its links, its blobs, its schedules and its agents. What the copier can't copy (fork-copy.ts, Limits: a
// contentless FTS5 table's index) comes back empty. What the app was told since of people's access and of agent sessions
// that ended, it is told again (AppRunner #noteTold). The app doesn't go back to an older build: data from before an
// update has the running build's onUpgrade run on it again.
import { usesServices } from "../dashboard/src/lib/swbn/manifest";
import type { Release } from "../dashboard/src/lib/swbn/release";
import type { Deployed } from "./deploy";

/** The most copies one file keeps, and their bytes together (keptCopies says which). */
const COPIES = 20;
const COPIES_BYTES = 1024 ** 3;
/** The newest ones, which stay before any older day's. */
const RECENT = 3;
/** A copy is deleted this long after it was made (AppRunner alarm). */
export const COPY_MS = 30 * 86400_000;

/** The build that last ran on some data, its onUpgrade done (AppRunner "ran"). */
export type Ran = { bundleHash: string; version: string; build?: number };

export interface FileCopy {
  id: string;
  at: number;
  /** What it was made before. */
  why: "update" | "restore";
  /** For an update: the build that was about to run. */
  to?: Release;
  /** The build its data last ran on: once restored, the file's onUpgrade goes on from there. */
  ran?: Ran;
  /** How much of what the app is told (onAccess, onSessionEnded) its data has heard: once restored, it hears the rest again. */
  told: number;
  /** Its tables: a copy that lost some is never restored. */
  tables: number;
  bytes: number;
}

/** A copy as the owner's page sees it. */
export const shownCopy = ({ id, at, why, to }: Pick<FileCopy, "id" | "at" | "why" | "to">) => ({ id, at, why, ...(to ? { to } : {}) });

/**
 * Which of `copies` (newest first) stay at `now`: the newest few, then the newest of each day (UTC), then the others, newest
 * first, until COPIES or COPIES_BYTES is reached. The newest alone would not do: an app that ships ten builds a day would
 * push last week's copy out in two days. The very newest stays whatever its size, for Undo to put back. Those in `held` do
 * whatever the limits say: a restore is reading them.
 */
export function keptCopies<T extends Pick<FileCopy, "id" | "at" | "bytes">>(copies: readonly T[], now: number, held: readonly string[] = []): T[] {
  const day = (c: T) => Math.floor(c.at / 86400_000);
  const live = copies.filter((c) => c.at > now - COPY_MS);
  const first = live.filter((c, i) => i < RECENT || day(c) !== day(live[i - 1]!));
  const kept = new Set<T>();
  let bytes = 0;
  for (const c of [...first, ...live.filter((c) => !first.includes(c))]) {
    bytes += c.bytes;
    if (kept.size === COPIES || (kept.size > 0 && bytes > COPIES_BYTES)) break;
    kept.add(c);
  }
  return copies.filter((c) => kept.has(c) || held.includes(c.id));
}

type Refusal = { code: string; message: string; status: number };

/** Whether a file is copied before `build` first runs on it, and before a restore. */
export const keepsCopies = (build: Pick<Deployed, "network" | "connections">): boolean => !usesServices(build);

/**
 * Who may see and restore a file's copies: its owner (from Alto's own page: the runner refuses any other caller,
 * shellOnlyCall), while the build it runs is one whose files are copied.
 */
export function historyCaller(method: string, isOwner: boolean, running?: Pick<Deployed, "network" | "connections">): Refusal | undefined {
  if (method !== "GET" && method !== "POST") return { code: "method", message: "GET or POST.", status: 405 };
  if (!isOwner) return { code: "forbidden", message: "Only the file's owner can see its history and restore it.", status: 403 };
  if (running && !keepsCopies(running)) return { code: "no-history", message: "This file's app works with an outside service, so Alto keeps no copies of the file.", status: 409 };
  return undefined;
}
