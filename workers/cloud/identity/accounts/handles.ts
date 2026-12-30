// Handles: each person's unique, URL-safe name on this host, the one other people
// invite them by and the first segment of their files' paths. The id stays what the platform keys
// everything by; a handle only points at it, and can change, once every RENAME_MS. A handle is never someone else's
// after: files' addresses, git remotes and apps' DIDs still name it, and go on (directory.ts userOf).
//
// A person's first sign-in claims one from their email's local part ("simon@…" → "simon", then "simon-2", …), which the
// auth adapter derives (handleFrom).
//
// The Directory also keeps each person's latest sign-in membership (noteMembership): staff, email, whether it's
// verified, and their orgs. The email is kept because, while Alto is for members only, an agent's refresh has no
// sign-in, and memberNow checks the email again against today's extra members. It is never shown, sent, or reached
// from a handle. Pure over a Durable Object's SQL (one Directory for the host, directory.ts).
import type { Sql } from "../../files/drive/tree";
import { HANDLE_RE, HandleError, RESERVED, cleanHandle, likeAnId } from "../../../../packages/protocol/src/handles";
import { isKeptBack, namesOf, plainName } from "./public-names";
import { isConfirmed, isMember } from "../../../dashboard/store";
import { sha256Sync } from "../../../../packages/app-bundle/src/swbn/sha256";
import type { Membership } from "../auth/auth";
import { listed } from "../../integrations/discord";

/** One account changes its handle at most once in this long. */
const RENAME_MS = 30 * 24 * 3600_000;

/** Whose a handle is, now or from before they changed it. */
export interface Holder {
  user: string;
  /** Their handle now. */
  current: string;
  /** They made this handle public, by publishing (confirm): until then nobody learns from alto.town that it is taken. */
  confirmed: boolean;
}

export type Standing = "member" | "not-member" | "closed" | "unconfirmed";

/** What an operator sees of a person (operator.ts). `email`: from their latest sign-in, or accounts' answer, at `at`. */
export interface About {
  email: string | null;
  verified: boolean;
  at: number | null;
  /** When they took the handle they have now. */
  since: number | null;
  /** Every handle they have or gave up, and what becomes of it when the account is deleted (forget). */
  handles: { handle: string; now: boolean; becomes: "the app's" | "nobody's" }[];
}

export class Directory {
  readonly #team: Set<string>;

  /** `team`: names only Alto's team may take (platform/config.ts Env ALTO_TEAM_NAMES). `secret`: the cloud's first (ai-keys.ts firstSecret), so nobody finds a deleted account's handle by hashing names (#hashOf). */
  constructor(private readonly sql: Sql, team = "", private readonly secret: () => string | undefined) {
    this.#team = namesOf(team);
    sql.exec(`CREATE TABLE IF NOT EXISTS handles (handle TEXT PRIMARY KEY, user TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)`);
    // Handles someone changed away from: theirs for good.
    sql.exec(`CREATE TABLE IF NOT EXISTS released (handle TEXT PRIMARY KEY, user TEXT NOT NULL)`);
    // Handles their person made public (confirm), and when. Which ones apps are under, the apps say (AppRow town).
    sql.exec(`CREATE TABLE IF NOT EXISTS names (handle TEXT PRIMARY KEY, user TEXT NOT NULL, confirmed INTEGER)`);
    // Tables from before Dec 25, 2026 have a column each that nothing reads, and handles that were never public in `names`.
    const has = (table: string, column: string) => sql.exec(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = '${column}'`).toArray().length > 0;
    if (has("released", "until")) sql.exec(`ALTER TABLE released DROP COLUMN until`);
    if (has("names", "app")) {
      sql.exec(`DELETE FROM names WHERE confirmed IS NULL`);
      sql.exec(`ALTER TABLE names DROP COLUMN app`);
    }
    // Handles of deleted accounts, hashed (#hashOf): nobody else ever gets one.
    sql.exec(`CREATE TABLE IF NOT EXISTS gone (hash TEXT PRIMARY KEY)`);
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
   * (oauth/routes.ts membershipNow). Undefined for someone with nothing kept yet: unknown, and when accounts can't answer either,
   * the refresh is refused for now (a retryable 503) and the grant is kept.
   */
  memberNow(user: string, extraMembers: string): boolean | undefined {
    const r = this.sql.exec(`SELECT staff, email, verified FROM membership WHERE user = ?`, user).toArray()[0];
    if (!r) return undefined;
    return isMember({ staff: r.staff === 1, email: (r.email as string | null) ?? null, emailVerified: r.verified === 1 }, extraMembers);
  }

  /** Whether the person passes the Discord gate by `list` (discord.ts listed), by the same kept sign-in; nobody with nothing kept. */
  listedNow(user: string, list: string): boolean {
    const r = this.sql.exec(`SELECT email, verified FROM membership WHERE user = ?`, user).toArray()[0];
    return !!r && listed({ email: (r.email as string | null) ?? null, emailVerified: r.verified === 1 }, list);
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

  /** How many people have a handle, how many of their ids have a "_", and how many handles, held now or before, have the form of an id (likeAnId). Numbers only. */
  forms(): { people: number; underscoreIds: number; likeIds: number; likeIdsBefore: number } {
    const n = (sql: string) => this.sql.exec(sql).toArray()[0]!.n as number;
    const like = `length(handle) = 32 AND handle NOT LIKE '%-%'`;
    return {
      people: n(`SELECT COUNT(*) AS n FROM handles`),
      underscoreIds: n(`SELECT COUNT(*) AS n FROM handles WHERE instr(user, '_') > 0`),
      likeIds: n(`SELECT COUNT(*) AS n FROM handles WHERE ${like}`),
      likeIdsBefore: n(`SELECT COUNT(*) AS n FROM released WHERE ${like}`),
    };
  }

  /** Everyone with a handle, by id, past `after`. */
  people(after: string, limit: number): string[] {
    return this.sql.exec(`SELECT user FROM handles WHERE user > ? ORDER BY user LIMIT ?`, after, limit).toArray().map((r) => r.user as string);
  }

  /** Whose latest sign-in named this email (any case), confirmed; null for none, or for more than one. */
  userByEmail(email: string): string | null {
    const r = this.sql.exec(`SELECT user FROM membership WHERE lower(email) = lower(?) AND verified = 1 LIMIT 2`, email.trim()).toArray();
    return r.length === 1 ? (r[0]!.user as string) : null;
  }

  /** `apps`: the handles an app of theirs is under (namesWithApps). */
  #handlesOf(user: string, apps: readonly string[]): About["handles"] {
    return this.sql
      .exec(`SELECT handle, 1 AS now FROM handles WHERE user = ?1 UNION SELECT handle, 0 FROM released WHERE user = ?1 ORDER BY now DESC, handle`, user)
      .toArray()
      .map((r) => ({ handle: r.handle as string, now: r.now === 1, becomes: apps.includes(r.handle as string) ? "the app's" : "nobody's" }));
  }

  about(user: string, apps: readonly string[]): About {
    const r = this.sql.exec(`SELECT email, verified, at FROM membership WHERE user = ?`, user).toArray()[0];
    const h = this.sql.exec(`SELECT created FROM handles WHERE user = ?`, user).toArray()[0];
    return { email: (r?.email as string | null) ?? null, verified: r?.verified === 1, at: (r?.at as number) ?? null, since: (h?.created as number) ?? null, handles: this.#handlesOf(user, apps) };
  }

  /**
   * Forgets a person whose account is deleted. A handle an app was made under goes on leading to that app, whose DID has
   * it: other people's copies read its document and feed there, in the store that is under the account's id (town.ts
   * personStore). Of any other only a hash stays, so nobody else ever gets it: addresses in other people's mails and git
   * remotes still name it, and would open the new person's files.
   */
  forget(user: string, apps: readonly string[]): void {
    for (const { handle, becomes } of this.#handlesOf(user, apps)) {
      if (becomes === "the app's") {
        this.sql.exec(`INSERT OR IGNORE INTO released (handle, user) VALUES (?, ?)`, handle, user);
        continue;
      }
      this.sql.exec(`INSERT OR IGNORE INTO gone (hash) VALUES (?)`, this.#hashOf(handle));
      for (const t of ["released", "names"]) this.sql.exec(`DELETE FROM ${t} WHERE handle = ?`, handle);
    }
    for (const t of ["handles", "renames", "membership"]) this.sql.exec(`DELETE FROM ${t} WHERE user = ?`, user);
  }

  #hashOf(handle: string): string {
    const secret = this.secret();
    if (!secret) throw new Error("The cloud's secret isn't set.");
    return Array.from(sha256Sync(new TextEncoder().encode(`handle\n${secret}\n${handle}`)), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  /** Whether a deleted account's handle was this one. */
  #isGone(handle: string): boolean {
    return this.sql.exec(`SELECT 1 FROM gone LIMIT 1`).toArray().length > 0 && this.sql.exec(`SELECT 1 FROM gone WHERE hash = ?`, this.#hashOf(handle)).toArray().length > 0;
  }

  /** Who changed away from a handle: it stays theirs. */
  #retiredBy(handle: string): string | null {
    return (this.sql.exec(`SELECT user FROM released WHERE handle = ?`, handle).toArray()[0]?.user as string | undefined) ?? null;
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
    // A deleted account has none: its app's name stands for itself.
    const current = user && (this.handleOf(user) ?? handle);
    return current ? { user, current, confirmed: this.sql.exec(`SELECT 1 FROM names WHERE handle = ?`, handle).toArray().length > 0 } : null;
  }

  /** Makes `handle`, the person's, public from now on. */
  confirm(user: string, handle: string, now: number): void {
    if (this.holder(handle)?.user !== user) return;
    this.sql.exec(`INSERT INTO names (handle, user, confirmed) VALUES (?, ?, ?) ON CONFLICT (handle) DO NOTHING`, handle, user, now);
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
      if (this.userOf(h) || this.#isGone(h) || this.#notTheirs(h, user) || (this.#retiredBy(h) ?? user) !== user) continue;
      this.sql.exec(`DELETE FROM released WHERE handle = ?`, h);
      this.sql.exec(`INSERT INTO handles (handle, user, created) VALUES (?, ?, ?)`, h, user, now);
      return h;
    }
  }

  /**
   * Changes the person's handle, at most once in RENAME_MS. Refused when someone else has it or ever had it, and when it
   * isn't theirs to take (#notTheirs). The old one stays theirs, to take back too: but not one of 32 letters and digits
   * in a row, which nobody gets any more, themselves included. Someone whose handle is itself kept back, from before it
   * was, may always change it.
   */
  set(user: string, raw: unknown, now: number): string {
    const h = cleanHandle(raw);
    const holder = this.userOf(h);
    if (holder === user) return h;
    // Nobody takes one in the form of an id anew; whoever has one keeps it.
    if (likeAnId(h)) throw new HandleError("A handle can't be 32 letters and digits in a row. Add a dash, or pick another.", "bad-handle");
    if (this.#notTheirs(h, user)) throw new HandleError(`@${h} is kept back, as it could be taken for a company, for Alto or for its team. Pick another.`, "reserved", 409);
    if (holder || this.#isGone(h) || (this.#retiredBy(h) ?? user) !== user) throw new HandleError(`@${h} is taken.`, "handle-taken", 409);
    const old = this.handleOf(user);
    if (old) {
      this.sql.exec(`DELETE FROM renames WHERE at <= ?`, now - RENAME_MS);
      const last = this.sql.exec(`SELECT MAX(at) AS at FROM renames WHERE user = ?`, user).toArray()[0]!.at as number | null;
      if (last !== null && this.mayPublish(user, old)) {
        const next = new Date(Math.ceil((last + RENAME_MS) / 60_000) * 60_000).toISOString().slice(0, 16).replace("T", " ");
        throw new HandleError(`A handle changes at most once in 30 days: yours can change again from ${next} UTC.`, "handle-renames", 409);
      }
      this.sql.exec(`INSERT INTO renames (user, at) VALUES (?, ?)`, user, now);
      this.sql.exec(`INSERT OR REPLACE INTO released (handle, user) VALUES (?, ?)`, old, user);
    }
    this.sql.exec(`DELETE FROM released WHERE handle = ?`, h);
    this.sql.exec(`DELETE FROM handles WHERE user = ?`, user);
    this.sql.exec(`INSERT INTO handles (handle, user, created) VALUES (?, ?, ?)`, h, user, now);
    // A public name leads to the new one, which is public with it.
    if (old && this.holder(old)?.confirmed) this.confirm(user, h, now);
    return h;
  }
}
