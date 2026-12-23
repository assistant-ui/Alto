// A file's history: copies of its data that Alto keeps by itself, and going back to one.
//
//   GET  /actor/<id>/_history                    { copies: [{ id, at, why, to? }] }, newest first
//   POST /actor/<id>/_history { restore: "<id>" }  the file's data is that copy's again: { restored, undo }
//
// A copy is made at two moments (AppRunner #keepCopy): before a newer build of the app first runs on the file, so before
// its constructor and its onUpgrade, and before a restore, which is how one is undone. The fork copier makes it
// (fork-copy.ts), with the app stopped, into a facet of the file's own runner that no app code ever runs as. So it is one
// moment of the data, and needs nothing of its host but the copier. A restore puts one back in a single
// transaction of the file's facet: cut off anywhere, by a deploy or a revert of one, the file is as it was. One may stay
// open for 30 seconds, which is time for some 10 million rows; a file of more, the most small rows 256 MB hold, can't go back.
//
// Another host makes its copies its own way and keeps these rules and calls (the host kit carries them): altod copies the
// box's SQLite file (packages/altod/src/history.ts).
//
// Not for an app that works with an outside service (usesServices: Mail, Calendar, AI Gateway, what reads GitHub). What its
// files hold is mostly that service's, which has a trash of its own, or the keys to it, and signing out or removing a key
// must leave none of it here. Forge keeps its own Git tokens in the file, so it is left out too.
//
// Only the file's owner, and only from Alto's own page (never an app, a CLI or an agent): what a copy holds may be gone
// from the file since, and nobody else on it could tell that it is still here.
//
// What goes back: the file's database and its KV entries. What stays as it is now: its sign-ins (the vault), who it is
// shared with, its links, its blobs, its schedules and its agents. What the copier can't copy (fork-copy.ts, Limits: a
// contentless FTS5 table's index) comes back empty. What the app was told since of people's access and of agent sessions
// that ended, it is told again (AppRunner #noteTold). The app doesn't go back to an older build: data from before an
// update has the running build's onUpgrade run on it again.
import { firstPartyDids, newDid } from "../dashboard/app-moves";
import { usesServices } from "../dashboard/src/lib/swbn/manifest";
import type { Release } from "../dashboard/src/lib/swbn/release";
import type { Deployed } from "./deploy";

const DAY_MS = 86400_000;
/** The most bytes one file's copies take together: past it, the oldest go. */
const COPIES_BYTES = 1024 ** 3;
/** And the most copies. A stop, far above what the rule leaves (keptCopies). */
const COPIES = 200;
/** Only the newest copy of a UTC day stays past its first 24 hours. */
function expiresAt(at: number, newer?: number): number {
  const sameDay = newer !== undefined && Math.floor(at / DAY_MS) === Math.floor(newer / DAY_MS);
  return at + (sameDay ? 1 : 30) * DAY_MS;
}

/** The next copy to expire, even if the file has no more updates or schedules. */
export function copiesDue(copies: readonly Pick<FileCopy, "at">[]): number | undefined {
  if (!copies.length) return undefined;
  return Math.min(...copies.map((c, i) => expiresAt(c.at, copies[i - 1]?.at)));
}

/** The build that last ran on some data, its onUpgrade done (AppRunner "ran"); `copies`: whether its files are copied (keepsCopies). */
export type Ran = { bundleHash: string; version: string; build?: number; copies?: boolean };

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
 * Which of `copies` (newest first) stay at `now`: all of the last 24 hours, then the newest of each day (UTC) for as long as
 * one is kept at all. An app may ship many builds a day, and the newest few of those would be all there is. The very newest
 * stays whatever its size, for Undo to put back. Those in `held` do whatever the limits say: a restore is reading them.
 */
export function keptCopies<T extends Pick<FileCopy, "id" | "at" | "bytes">>(copies: readonly T[], now: number, held: readonly string[] = []): T[] {
  const due = copies.filter((c, i) => expiresAt(c.at, copies[i - 1]?.at) > now);
  let bytes = 0;
  const past = due.findIndex((c, i) => (bytes += c.bytes) > COPIES_BYTES && i > 0);
  const kept = due.slice(0, past < 0 ? COPIES : Math.min(past, COPIES));
  return copies.filter((c) => kept.includes(c) || held.includes(c.id));
}

type Refusal = { code: string; message: string; status: number };

type HistoryBuild = Pick<Deployed, "did" | "network" | "connections">;
// Restoring Forge's database would undo a person's revocation of a Git token.
const forge = firstPartyDids(newDid("codestorage"));

/** Whether a file is copied before `build` first runs on it, and before a restore. For an update, the build before must say so too: what its service gave it is in the file still. */
export const keepsCopies = (build: HistoryBuild): boolean => !!build.did && !forge.includes(build.did) && !usesServices(build);

/**
 * Who may see and restore a file's copies: its owner (from Alto's own page: the runner refuses any other caller,
 * shellOnlyCall), while the build it runs is one whose files are copied.
 */
export function historyCaller(method: string, isOwner: boolean, running?: HistoryBuild): Refusal | undefined {
  if (method !== "GET" && method !== "POST") return { code: "method", message: "GET or POST.", status: 405 };
  if (!isOwner) return { code: "forbidden", message: "Only the file's owner can see its history and restore it.", status: 403 };
  if (!running || !keepsCopies(running)) return { code: "no-history", message: "Version history isn't available for this app.", status: 409 };
  return undefined;
}
