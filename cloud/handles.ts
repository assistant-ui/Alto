// Handles (docs/backend.md, "Handles"): each person's unique, URL-safe name on this host, the one other people
// invite them by and, next, the first segment of their files' paths. The id stays what the platform keys
// everything by; a handle only points at it, and can change.
//
// A person's first sign-in claims one from their email's local part ("simon@…" → "simon", then "simon-2", …).
// The auth adapter derives it (handleFrom); the email itself never gets past it. Pure over a Durable Object's SQL (one Directory for the host, worker.ts).
import type { Sql } from "./drive";
import { HANDLE_RE, HandleError, RESERVED, cleanHandle } from "../src/lib/handles";

export { HANDLE_RE, HandleError, cleanHandle, handleFrom } from "../src/lib/handles";

export class Directory {
  constructor(private readonly sql: Sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS handles (handle TEXT PRIMARY KEY, user TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)`);
  }

  handleOf(user: string): string | null {
    return (this.sql.exec(`SELECT handle FROM handles WHERE user = ?`, user).toArray()[0]?.handle as string | undefined) ?? null;
  }

  userOf(handle: string): string | null {
    return (this.sql.exec(`SELECT user FROM handles WHERE handle = ?`, handle).toArray()[0]?.user as string | undefined) ?? null;
  }

  /** The person's handle, claimed the first time from `suggested` (handleFrom of their email), then "-2", "-3", …. */
  claim(user: string, suggested: string | undefined, now: number): string {
    const had = this.handleOf(user);
    if (had) return had;
    const base = suggested && HANDLE_RE.test(suggested) && !RESERVED.has(suggested) ? suggested : "user";
    for (let n = 1; ; n++) {
      const h = n === 1 ? base : `${base.slice(0, 32 - String(n).length - 1)}-${n}`;
      if (this.userOf(h)) continue;
      this.sql.exec(`INSERT INTO handles (handle, user, created) VALUES (?, ?, ?)`, h, user, now);
      return h;
    }
  }

  /** Changes the person's handle. Refused when someone else has it. The old one is free at once. */
  set(user: string, raw: unknown, now: number): string {
    const h = cleanHandle(raw);
    const holder = this.userOf(h);
    if (holder === user) return h;
    if (holder) throw new HandleError(`@${h} is taken.`, "handle-taken", 409);
    this.sql.exec(`DELETE FROM handles WHERE user = ?`, user);
    this.sql.exec(`INSERT INTO handles (handle, user, created) VALUES (?, ?, ?)`, h, user, now);
    return h;
  }
}
