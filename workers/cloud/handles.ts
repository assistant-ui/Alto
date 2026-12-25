// Handles: each person's unique, URL-safe name on this host, the one other people
// invite them by and the first segment of their files' paths. The id stays what the platform keys
// everything by; a handle only points at it, and can change, once every RENAME_MS. One that was public on alto.town, or
// that an app was made under, is never someone else's after: links and apps' DIDs have it. Any other is free again
// RENAME_MS after it was given up; until someone takes it, files' addresses and git remotes that name it go on (worker.ts
// Directory userOf).
//
// A person's first sign-in claims one from their email's local part ("simon@…" → "simon", then "simon-2", …), which the
// auth adapter derives (handleFrom).
//
// The Directory also keeps each person's latest sign-in membership (noteMembership): staff, email, whether it's
// verified, and their orgs. The email is kept because, while Alto is for members only, an agent's refresh has no
// sign-in, and memberNow checks the email again against today's extra members. It is never shown, sent, or reached
// from a handle. Pure over a Durable Object's SQL (one Directory for the host, worker.ts).
import type { Sql } from "./drive";
import { HANDLE_RE, HandleError, RESERVED, cleanHandle } from "../dashboard/src/lib/handles";
import { isKeptBack, namesOf, plainName } from "./public-names";
import { isConfirmed, isMember } from "../dashboard/store";
import type { Membership } from "./auth";

/** One account changes its handle at most once in this long. */
export const RENAME_MS = 30 * 24 * 3600_000;

/** Whose a handle is, now or from before they changed it. */
export interface Holder {
  user: string;
  /** Their handle now. */
  current: string;
  /** They made this handle public, by publishing (confirm): until then nobody learns from alto.town that it is taken. */
  confirmed: boolean;
}

export type Standing = "member" | "not-member" | "closed" | "unconfirmed";

export class Directory {
  readonly #team: Set<string>;

  /** `team`: names only Alto's team may take (worker.ts Env ALTO_TEAM_NAMES). */
  constructor(private readonly sql: Sql, team = "") {
    this.#team = namesOf(team);
    sql.exec(`CREATE TABLE IF NOT EXISTS handles (handle TEXT PRIMARY KEY, user TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)`);
    // `until`: past it anyone may take the handle, unless it is in `names`.
    sql.exec(`CREATE TABLE IF NOT EXISTS released (handle TEXT PRIMARY KEY, user TEXT NOT NULL, until INTEGER NOT NULL)`);
    // `confirmed`: when its person made the handle public (confirm), null until then. `app`: when an app was first made
    // under it, whose DID has it for good (nameApp), null when none was.
    sql.exec(`CREATE TABLE IF NOT EXISTS names (handle TEXT PRIMARY KEY, user TEXT NOT NULL, confirmed INTEGER, app INTEGER)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS renames (user TEXT NOT NULL, at INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS membership (user TEXT PRIMARY KEY, staff INTEGER NOT NULL, email TEXT, verified INTEGER NOT NULL, at INTEGER NOT NULL)`);
    // Added after the table (a JSON list of org ids, null before a sign-in kept it).
    if (!sql.exec(`SELECT name FROM pragma_table_info('membership') WHERE name = 'orgs'`).toArray().length) sql.exec(`ALTER TABLE membership ADD COLUMN orgs TEXT`);
    // Whether accounts said the account is deleted or disabled (added after the table).
    if (!sql.exec(`SELECT name FROM pragma_table_info('membership') WHERE name = 'closed'`).toArray().length) sql.exec(`ALTER TABLE membership ADD COLUMN closed INTEGER NOT NULL DEFAULT 0`);
  }

  /** Keeps what the person's latest sign-in said of their membership (auth.ts Membership); orgs left out keep the ones kept. */
  noteMembership(user: string, m: Membership, now: number): void {
    this.sql.exec(
      `INSERT INTO membership (user, staff, email, verified, at, orgs, closed) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user) DO UPDATE SET staff = excluded.staff, email = excluded.email, verified = excluded.verified, at = excluded.at, orgs = COALESCE(excluded.orgs, membership.orgs), closed = excluded.closed`,
      user, m.staff ? 1 : 0, m.email, m.emailVerified ? 1 : 0, now, m.orgs ? JSON.stringify(m.orgs) : null, m.closed ? 1 : 0,
    );
  }

  /** When the person's kept membership was last written (a sign-in, or accounts' answer); null when none is kept. */
  membershipAt(user: string): number | null {
    const r = this.sql.exec(`SELECT at FROM membership WHERE user = ?`, user).toArray()[0];
    return r ? (r.at as number) : null;
  }

  /**
   * Whether two people share an accounts org, as their latest sign-ins named them (auth.ts Membership orgs). A share
   * between them needs no invite. Someone with no sign-in kept, or no orgs, shares none.
   */
  sameOrg(a: string, b: string): boolean {
    const orgsOf = (user: string): string[] => {
      const r = this.sql.exec(`SELECT orgs FROM membership WHERE user = ?`, user).toArray()[0];
      try {
        const v = typeof r?.orgs === "string" ? JSON.parse(r.orgs) : [];
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
      } catch {
        return [];
      }
    };
    const mine = new Set(orgsOf(a));
    return orgsOf(b).some((o) => mine.has(o));
  }

  /**
   * Whether the person is a member now, by their latest sign-in (or accounts' latest answer) and today's extra members: what an agent's refresh asks
   * (oauth-routes.ts membershipNow). Undefined for someone with nothing kept yet: unknown, and when accounts can't answer either,
   * the refresh is refused for now (a retryable 503) and the grant is kept.
   */
  memberNow(user: string, extraMembers: string): boolean | undefined {
    const r = this.sql.exec(`SELECT staff, email, verified FROM membership WHERE user = ?`, user).toArray()[0];
    if (!r) return undefined;
    return isMember({ staff: r.staff === 1, email: (r.email as string | null) ?? null, emailVerified: r.verified === 1 }, extraMembers);
  }

  /**
   * The person's standing, by the same: "closed" (accounts says the account is deleted or disabled), "unconfirmed" (their
   * address, store.ts isConfirmed), and with `extraMembers`, while Alto is for members only, "not-member"; else "member".
   */
  standing(user: string, extraMembers: string | null): Standing | undefined {
    const r = this.sql.exec(`SELECT staff, verified, closed FROM membership WHERE user = ?`, user).toArray()[0];
    if (!r) return undefined;
    if (r.closed === 1) return "closed";
    if (!isConfirmed({ staff: r.staff === 1, emailVerified: r.verified === 1 })) return "unconfirmed";
    return extraMembers === null || this.memberNow(user, extraMembers) ? "member" : "not-member";
  }

  /** Everyone with a handle, by id, past `after`. */
  people(after: string, limit: number): string[] {
    return this.sql.exec(`SELECT user FROM handles WHERE user > ? ORDER BY user LIMIT ?`, after, limit).toArray().map((r) => r.user as string);
  }

  /** Who changed away from a handle: it still leads to them, until someone takes it. */
  #retiredBy(handle: string): string | null {
    return (this.sql.exec(`SELECT user FROM released WHERE handle = ?`, handle).toArray()[0]?.user as string | undefined) ?? null;
  }

  /** Whether a handle nobody has is kept from `user`: someone else gave it up under RENAME_MS ago, or it was public, or an app was made under it. */
  #keptFrom(user: string, handle: string, now: number): boolean {
    return this.sql.exec(`SELECT 1 FROM released WHERE handle = ? AND user <> ? AND (until > ? OR handle IN (SELECT handle FROM names))`, handle, user, now).toArray().length > 0;
  }

  /** `handle` is `user`'s from now on. */
  #take(user: string, handle: string, now: number): void {
    this.sql.exec(`DELETE FROM released WHERE handle = ?`, handle);
    this.sql.exec(`INSERT INTO handles (handle, user, created) VALUES (?, ?, ?)`, handle, user, now);
  }

  handleOf(user: string): string | null {
    return (this.sql.exec(`SELECT handle FROM handles WHERE user = ?`, user).toArray()[0]?.handle as string | undefined) ?? null;
  }

  userOf(handle: string): string | null {
    return (this.sql.exec(`SELECT user FROM handles WHERE handle = ?`, handle).toArray()[0]?.user as string | undefined) ?? null;
  }

  /** Whose handle `handle` is or was; null for one nobody ever had. */
  holder(handle: string): Holder | null {
    const user = this.userOf(handle) ?? this.#retiredBy(handle);
    const current = user && this.handleOf(user);
    return current ? { user, current, confirmed: this.sql.exec(`SELECT 1 FROM names WHERE handle = ? AND confirmed IS NOT NULL`, handle).toArray().length > 0 } : null;
  }

  /** Makes `handle`, the person's, public from now on. */
  confirm(user: string, handle: string, now: number): void {
    if (this.holder(handle)?.user !== user) return;
    this.sql.exec(`INSERT INTO names (handle, user, confirmed) VALUES (?, ?, ?) ON CONFLICT (handle) DO UPDATE SET confirmed = COALESCE(names.confirmed, excluded.confirmed)`, handle, user, now);
  }

  /** An app is made under `handle`, the person's: before it is, so no app's DID ever has a handle this doesn't know of. */
  nameApp(user: string, handle: string, now: number): void {
    if (this.holder(handle)?.user !== user) return;
    this.sql.exec(`INSERT INTO names (handle, user, app) VALUES (?, ?, ?) ON CONFLICT (handle) DO UPDATE SET app = COALESCE(names.app, excluded.app)`, handle, user, now);
  }

  /** Whether `handle` is kept back (public-names.ts) or a name of someone on Alto's team, and `user` isn't on it. */
  #notTheirs(handle: string, user: string): boolean {
    return (isKeptBack(handle) || this.#team.has(plainName(handle))) && this.memberNow(user, "") !== true;
  }

  /** Whether `user` may publish under `handle`: not one kept back, theirs already or not, and a name of the team's only on it. */
  mayPublish(user: string, handle: string): boolean {
    return HANDLE_RE.test(handle) && !isKeptBack(handle) && !this.#notTheirs(handle, user);
  }

  /**
   * The person's handle, claimed the first time from `suggested` (handleFrom of their email), then "-2", "-3", …; from
   * "user" when that one is kept back: stripe-2 would be taken for Stripe too.
   */
  claim(user: string, suggested: string | undefined, now: number): string {
    const had = this.handleOf(user);
    if (had) return had;
    const base = suggested && HANDLE_RE.test(suggested) && !RESERVED.has(suggested) && !(isKeptBack(suggested) && this.#notTheirs(suggested, user)) ? suggested : "user";
    for (let n = 1; ; n++) {
      const h = n === 1 ? base : `${base.slice(0, 32 - String(n).length - 1).replace(/-$/, "")}-${n}`;
      if (this.userOf(h) || this.#notTheirs(h, user) || this.#keptFrom(user, h, now)) continue;
      this.#take(user, h, now);
      return h;
    }
  }

  /**
   * Changes the person's handle, at most once in RENAME_MS. Refused when someone else has it, when it is kept from them
   * (#keptFrom), and when it isn't theirs to take (#notTheirs). They may take the old one back while nobody has. Someone
   * whose handle is itself kept back, from before it was, may always change it.
   */
  set(user: string, raw: unknown, now: number): string {
    const h = cleanHandle(raw);
    const holder = this.userOf(h);
    if (holder === user) return h;
    if (this.#notTheirs(h, user)) throw new HandleError(`@${h} is kept back, as it could be taken for a company, for Alto or for its team. Pick another.`, "reserved", 409);
    if (holder || this.#keptFrom(user, h, now)) throw new HandleError(`@${h} is taken.`, "handle-taken", 409);
    const old = this.handleOf(user);
    if (old) {
      this.sql.exec(`DELETE FROM renames WHERE at <= ?`, now - RENAME_MS);
      const last = this.sql.exec(`SELECT MAX(at) AS at FROM renames WHERE user = ?`, user).toArray()[0]!.at as number | null;
      if (last !== null && this.mayPublish(user, old)) {
        const next = new Date(Math.ceil((last + RENAME_MS) / 60_000) * 60_000).toISOString().slice(0, 16).replace("T", " ");
        throw new HandleError(`A handle changes at most once in 30 days: yours can change again from ${next} UTC.`, "handle-renames", 409);
      }
      this.sql.exec(`INSERT INTO renames (user, at) VALUES (?, ?)`, user, now);
      this.sql.exec(`INSERT OR REPLACE INTO released (handle, user, until) VALUES (?, ?, ?)`, old, user, now + RENAME_MS);
    }
    this.sql.exec(`DELETE FROM handles WHERE user = ?`, user);
    this.#take(user, h, now);
    // A public name leads to the new one, which is public with it.
    if (old && this.holder(old)?.confirmed) this.confirm(user, h, now);
    return h;
  }
}
