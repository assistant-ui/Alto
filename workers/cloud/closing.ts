// Accounts on their way out (operator.ts): who asked to be deleted, when it may happen, and when it did. Kept in the
// Directory's SQL. Asked starts GRACE_MS, in which nothing changes and it can be cancelled. Locked shuts the account out
// (ShellEntry #person): nothing new is written while it is deleted, nor after: a device still signed in would bring
// their email and name back. Done keeps the account's id, the dates and who ran it, so a restored object can be found
// and deleted again. Only an operator reopens it (reopen), for someone who wants to start over with an empty account.
import type { Sql } from "./drive";

/** How long after it was asked for an account may be deleted. */
export const GRACE_MS = 30 * 24 * 3600_000;
/**
 * How long after the lock deleting may start: an app's token lasts an hour, and an isolate asks who is locked once a
 * minute (ShellEntry), so by then no token from before the lock is good.
 */
export const LOCK_MS = 70 * 60_000;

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
}

export class Closings {
  constructor(private readonly sql: Sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS closings (user TEXT PRIMARY KEY, asked INTEGER NOT NULL, locked INTEGER, done INTEGER, by TEXT, pass TEXT, skipped TEXT)`);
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
    this.sql.exec(`INSERT INTO closings (user, asked, by) VALUES (?, ?, ?) ON CONFLICT (user) DO UPDATE SET asked = excluded.asked, by = excluded.by, done = NULL, skipped = NULL WHERE closings.done IS NOT NULL AND closings.locked IS NULL`, user, now, by);
    this.sql.exec(`UPDATE closings SET pass = ?, by = ? WHERE user = ? AND done IS NULL AND locked IS NULL`, JSON.stringify(pass), by, user);
    return this.of(user)!;
  }
  /** Whether there was one to cancel: not once deleting may have begun. */
  cancel(user: string, now: number): boolean {
    return this.sql.exec(`DELETE FROM closings WHERE user = ? AND done IS NULL AND (locked IS NULL OR locked > ?) RETURNING user`, user, now - LOCK_MS).toArray().length > 0;
  }
  lock(user: string, by: string, now: number): Closing | null {
    this.sql.exec(`UPDATE closings SET locked = ?, by = ? WHERE user = ? AND locked IS NULL AND done IS NULL AND asked <= ?`, now, by, user, now - GRACE_MS);
    return this.of(user);
  }
  finish(user: string, by: string, skipped: string[], now: number): void {
    this.sql.exec(`UPDATE closings SET done = ?, by = ?, pass = NULL, skipped = ? WHERE user = ? AND done IS NULL`, now, by, JSON.stringify(skipped), user);
  }
  /** Lets a deleted account in again, empty. False when it isn't deleted. */
  reopen(user: string, by: string): boolean {
    return this.sql.exec(`UPDATE closings SET locked = NULL, by = ? WHERE user = ? AND done IS NOT NULL RETURNING user`, by, user).toArray().length > 0;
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

const read = (r: Record<string, unknown>): Closing => ({
  user: r.user as string,
  asked: r.asked as number,
  locked: r.locked as number | null,
  done: r.done as number | null,
  by: r.by as string | null,
  pass: r.pass ? JSON.parse(r.pass as string) : {},
  skipped: r.skipped ? JSON.parse(r.skipped as string) : [],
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
