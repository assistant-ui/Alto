// Handles (docs/backend.md, "Handles"): each person's unique, URL-safe name on this host, the one other people
// invite them by and, next, the first segment of their files' paths. The id stays what the platform keys
// everything by; a handle only points at it, and can change.
//
// A person's first sign-in claims one from their email's local part ("simon@…" → "simon", then "simon-2", …).
// The auth adapter derives it (handleFrom); the email itself never gets past it. Pure over a Durable Object's SQL (one Directory for the host, worker.ts).
import type { Sql } from "./drive";

export const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])$/;

/** The dashboard's own first path segments, and a few that would mislead. A handle is never one. */
const RESERVED = new Set(
  (
    "a f s u api app apps accounts account settings dev share shared canvas assets fonts icons voice files file folders " +
    "trash home docs store admin root system appos assistant-ui login logout signin signout sign-in sign-out auth oauth help about " +
    "new open me you everyone support security static public www mail null undefined favicon manifest sw boot cloud"
  ).split(" "),
);

export class HandleError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** A handle as a person typed it: lowercased, "@" off. Throws HandleError bad-handle. */
export function cleanHandle(raw: unknown): string {
  const h = typeof raw === "string" ? raw.trim().replace(/^@/, "").toLowerCase() : "";
  if (!HANDLE_RE.test(h) || h.includes("--")) {
    throw new HandleError("A handle is 2 to 32 letters, digits or dashes, and starts and ends with a letter or digit.", "bad-handle");
  }
  if (RESERVED.has(h)) throw new HandleError(`"${h}" is reserved.`, "reserved", 409);
  return h;
}

/** The handle to start from for an email: its local part, made URL-safe; "user" when nothing usable is left. */
export function handleFrom(email: string | null | undefined): string {
  const local = (email ?? "").split("@")[0]!.split("+")[0]!.toLowerCase();
  const h = local.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28).replace(/-+$/, "");
  return h.length >= 2 && !RESERVED.has(h) ? h : "user";
}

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
