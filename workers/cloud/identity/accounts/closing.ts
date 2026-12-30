// Accounts on their way out (operator.ts): who asked to be deleted, when it may happen, and when it did. Kept in the
// Directory's SQL. Asked starts GRACE_MS, in which nothing changes and it can be cancelled. Locked shuts the account out
// (ShellEntry #person): nothing new is written while it is deleted, nor after: a device still signed in would bring
// their email and name back. Done keeps the account's id, the dates and who ran it, so a restored object can be found
// and deleted again, for KEEP_MS (forgetOld). Only an operator reopens it before (reopen), for someone who wants to start
// over with an empty account; after it, whoever signs in with that account starts empty by themselves.
import { GRACE_MS } from "./operator-policy";
import type { Sql } from "../../files/drive/tree";

/**
 * How long after the lock deleting may start: an app's token lasts an hour, and an isolate asks who is locked once a
 * minute (ShellEntry), so by then no token from before the lock is good.
 */
export const LOCK_MS = 70 * 60_000;

/**
 * How long the record stays once the account is deleted: 6 months. Old data can come back for 30 days (Cloudflare's
 * history), and a sign-in at accounts lasts 90 at most, which would bring their email and name back while it is open.
 */
export const KEEP_MS = 183 * 24 * 3600_000;

/**
 * An account's record. What of it stays once the account is deleted is named in DELETING-ACCOUNTS.md ("What stays") and in
 * the privacy policy: a field added here that stays goes into both.
 */
export interface Closing {
  user: string;
  asked: number;
  locked: number | null;
  done: number | null;
  /** Who asked, locked or deleted last, as the script knows them (git's email). */
  by: string | null;
  /** Who gets which key Mint holds for them, by the app's DID: as they said when they asked. */
  pass: Record<string, string>;
  /** What an operator left out, as it couldn't be reached for good: it may still name them. */
  skipped: string[];
  /** Each sign-in's place whose provider didn't say it ended it, with why: they remove Alto there themselves. */
  notEnded: Record<string, string>;
  /** We close it ourselves, for abuse: no file of theirs passes to somebody on it (hand-over.ts). Once said, it stays. */
  abuse: boolean;
}
/** What is said of a place whose ending was tried and not answered: a run that stops between leaves it null. */
const NOT_KNOWN = "the run stopped meanwhile, so nobody knows";

export class Closings {
  constructor(private readonly sql: Sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS closings (user TEXT PRIMARY KEY, asked INTEGER NOT NULL, locked INTEGER, done INTEGER, by TEXT, pass TEXT, skipped TEXT)`);
    // Added after the table: place to why, "" for one that ended, until the account is done, and null while it isn't known.
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('closings') WHERE name = 'endings'`).toArray().length) sql.exec(`ALTER TABLE closings ADD COLUMN endings TEXT`);
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('closings') WHERE name = 'abuse'`).toArray().length) sql.exec(`ALTER TABLE closings ADD COLUMN abuse INTEGER`);
    // A table from Dec 26, 2026 may have a column `past` too, which nothing reads.
  }
  of(user: string): Closing | null {
    const row = this.sql.exec(`SELECT * FROM closings WHERE user = ?`, user).toArray()[0];
    return row ? read(row) : null;
  }
  all(): Closing[] {
    return this.sql.exec(`SELECT * FROM closings ORDER BY asked`).toArray().map(read);
  }
  /** Asked again while it waits: the first date stands, and who gets which key is as said now. Asked again after it was done and reopened: a new one. */
  ask(user: string, by: string, pass: Record<string, string>, now: number): Closing {
    this.sql.exec(`INSERT INTO closings (user, asked, by) VALUES (?, ?, ?) ON CONFLICT (user) DO UPDATE SET asked = excluded.asked, by = excluded.by, done = NULL, skipped = NULL, endings = NULL, abuse = NULL WHERE closings.done IS NOT NULL AND closings.locked IS NULL`, user, now, by);
    this.sql.exec(`UPDATE closings SET pass = ?, by = ? WHERE user = ? AND done IS NULL AND locked IS NULL`, JSON.stringify(pass), by, user);
    return this.of(user)!;
  }
  /** A run said that we close it for abuse: every later run reads it here, with the flag or without. */
  abuse(user: string): void {
    this.sql.exec(`UPDATE closings SET abuse = 1 WHERE user = ? AND done IS NULL`, user);
  }
  /** Whether there was one to cancel: not once deleting may have begun. */
  cancel(user: string, now: number): boolean {
    return this.sql.exec(`DELETE FROM closings WHERE user = ? AND done IS NULL AND (locked IS NULL OR locked > ?) RETURNING user`, user, now - LOCK_MS).toArray().length > 0;
  }
  lock(user: string, by: string, now: number): Closing | null {
    this.sql.exec(`UPDATE closings SET locked = ?, by = ? WHERE user = ? AND locked IS NULL AND done IS NULL AND asked <= ?`, now, by, user, now - GRACE_MS);
    return this.of(user);
  }
  /**
   * The sign-ins at `place` are about to end (no `why`: what is known of them stays), or did: `why` not, "" when their
   * provider said so. Kept here, not only in a run's answer: that may get lost, and a second run finds the place gone.
   */
  ending(user: string, place: string, why?: string): void {
    const row = this.sql.exec(`SELECT endings FROM closings WHERE user = ? AND done IS NULL`, user).toArray()[0];
    if (!row) throw new Error("This account isn't being deleted.");
    const all = endingsOf(row);
    if (why === undefined && Object.hasOwn(all, place)) return;
    this.sql.exec(`UPDATE closings SET endings = ? WHERE user = ?`, JSON.stringify({ ...all, [place]: why ?? null }), user);
  }
  /** What is written down of the sign-ins at `place`: null when a try's answer never came, undefined when there was none. */
  endingOf(user: string, place: string): string | null | undefined {
    const all = endingsOf(this.sql.exec(`SELECT endings FROM closings WHERE user = ?`, user).toArray()[0] ?? {});
    return Object.hasOwn(all, place) ? all[place] : undefined;
  }
  /** The person was told where to remove Alto themselves: the list goes. False when the account isn't deleted yet: a run may still add to it. `gone`: what was left out is deleted now too, by hand. */
  told(user: string, gone = false): boolean {
    return this.sql.exec(`UPDATE closings SET endings = NULL${gone ? ", skipped = NULL" : ""} WHERE user = ? AND done IS NOT NULL RETURNING user`, user).toArray().length > 0;
  }
  finish(user: string, by: string, skipped: string[], now: number): void {
    const row = this.sql.exec(`SELECT endings FROM closings WHERE user = ?`, user).toArray()[0] ?? {};
    const left = Object.fromEntries(Object.entries(endingsOf(row)).filter(([, why]) => why !== ""));
    this.sql.exec(`UPDATE closings SET done = ?, by = ?, pass = NULL, skipped = ?, endings = ? WHERE user = ? AND done IS NULL`, now, by, JSON.stringify(skipped), JSON.stringify(left), user);
  }
  /** Lets a deleted account in again, empty. False when it isn't deleted. */
  reopen(user: string, by: string): boolean {
    return this.sql.exec(`UPDATE closings SET locked = NULL, by = ? WHERE user = ? AND done IS NOT NULL RETURNING user`, by, user).toArray().length > 0;
  }
  /**
   * The hourly cleanup's: deletes the records of accounts deleted KEEP_MS ago, and answers how many went and how many stay,
   * as they still name something: what was left out, or sign-ins the person wasn't told of (`told`).
   */
  forgetOld(now: number): { gone: number; open: number } {
    const old = `done >= asked AND done <= ?`;
    const names = `(coalesce(skipped, '[]') <> '[]' OR coalesce(endings, '{}') <> '{}')`;
    const gone = this.sql.exec(`DELETE FROM closings WHERE ${old} AND NOT ${names} RETURNING user`, now - KEEP_MS).toArray().length;
    const open = this.sql.exec(`SELECT count(*) AS n FROM closings WHERE ${old}`, now - KEEP_MS).toArray()[0]!.n as number;
    return { gone, open };
  }
  /** Whether it is shut out now: from the lock on, and after it was deleted until it is reopened. */
  shut(user: string): boolean {
    return this.sql.exec(`SELECT 1 FROM closings WHERE user = ? AND locked IS NOT NULL`, user).toArray().length > 0;
  }
  /** Who is shut out now. */
  locked(): string[] {
    return this.sql.exec(`SELECT user FROM closings WHERE locked IS NOT NULL`).toArray().map((r) => r.user as string);
  }
}

const endingsOf = (r: Record<string, unknown>): Record<string, string | null> => (r.endings ? JSON.parse(r.endings as string) : {});
const read = (r: Record<string, unknown>): Closing => ({
  user: r.user as string,
  asked: r.asked as number,
  locked: r.locked as number | null,
  done: r.done as number | null,
  by: r.by as string | null,
  pass: r.pass ? JSON.parse(r.pass as string) : {},
  skipped: r.skipped ? JSON.parse(r.skipped as string) : [],
  abuse: r.abuse === 1,
  notEnded: Object.fromEntries(Object.entries(endingsOf(r)).filter(([, why]) => why !== "").map(([place, why]) => [place, why ?? NOT_KNOWN])),
});

/** Why deleting may not start now, or undefined when it may. */
export function notYet(c: Closing | null, now: number): string | undefined {
  if (!c) return "Nobody asked for this account to be deleted: ask first.";
  if (c.done !== null) return `It was deleted on ${new Date(c.done).toISOString()}.`;
  if (now < c.asked + GRACE_MS) return `It may be deleted from ${new Date(c.asked + GRACE_MS).toISOString()}, 30 days after it was asked for.`;
  if (c.locked === null) return "Lock it first.";
  if (now < c.locked + LOCK_MS) return `It was just locked: deleting may start at ${new Date(c.locked + LOCK_MS).toISOString()}, once no old token is good.`;
  return undefined;
}
