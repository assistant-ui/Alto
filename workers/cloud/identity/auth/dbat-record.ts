// DBAT (DID-Bound App Tokens), the host's side: the record of each person's broker cookies and refresh cookies, and
// the short tokens the broker hands to apps and shells (the dashboard Worker serves the broker and its routes).
// No platform imports: the host kit (packages/host-kit) carries it to hosts on Node (nomOS), and workers/cloud/identity/auth/dbat.ts
// keeps it in a Durable Object per person.
//
// Two cookies, neither of them the sign-in, which stays HttpOnly and SameSite=Lax:
//   broker cookie   __Host-dbat_session  b1.<sub>.<sid tag>.<issued s>.<secret>
//                   set next to the sign-in on this host's own pages; SameSite=None, so the broker frame gets it
//                   once it has storage access. It can only start a refresh cookie (with a first token). Revoked on
//                   sign-out here, when a visit finds the sign-in gone or another, and after BROKER_MS.
//   refresh cookie  __Host-dbat_refresh  r1.<sub>.<family>.<secret>
//                   Partitioned: one per shell site, present in the broker without storage access. Each use mints one
//                   token and replaces it (REFRESH_MS from then); a replaced one used again revokes its whole family.
//                   It dies with the broker cookies of its sign-in, and on sign-out.
// The values' secrets are kept only as hashes. One DbatStore per person (by sub).
//
// A token: header { alg: "EdDSA", typ: DBAT_TOKEN_TYPE, kid }, payload { iss: the host's origin, aud: the app's DID or
// the shell's client_id, sub, origin: the window it went to, scope, cap (a page that only shows a file), iat, exp (iat + TOKEN_S) }, signed with the DBAT
// key (KeyStore "dbat", published at the host's /.well-known/jwks.json), never the platform key, so no other token of
// Alto's verifies against it.
//
// An app presents its token to this host's app backends itself (verifyDbatToken; workers/cloud/app-entry.ts), from the
// origin it was handed to, so its calls never pass through the shell.
import { toBase64Url, fromBase64 } from "../../../../packages/app-bundle/src/swbn/keys.ts";
import type { ScreenFrame } from "../../../../packages/protocol/src/screen-calls.ts";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity.ts";
import { TokenError, signPlatformJwt, verifyPlatformJwt, type SigningKey, type VerifyingKey } from "./token.ts";

export const DBAT_TOKEN_TYPE = "alto-dbat+jwt";
/** A token's lifetime: at most 10 minutes (the spec's cap). */
export const DBAT_TOKEN_S = 600;
/** A broker cookie's lifetime, as the sign-in's own refresh cookie's (the dashboard Worker's renewal). */
export const BROKER_MS = 14 * 24 * 3600_000;
/** A visit replaces a broker cookie older than this, so a sign-in in use keeps one. */
export const BROKER_RENEW_MS = 7 * 24 * 3600_000;
/** A refresh cookie's lifetime from its last use. */
export const REFRESH_MS = 24 * 3600_000;

/**
 * Who asks the broker: an app (its DID, proved by its chain on `origin`) or a shell (its CIMD URL, on `origin`).
 * `cap`: the app's frame only shows a file there (a picture of it, or a file another app shows), as its shell told the
 * broker; its token carries it (what the cap means for a call: DbatClaims.cap). A broker hears it from a shell that says
 * so (@alto-os/shell's `shows`, Alto's own shell); in a shell that doesn't, no token carries it.
 */
export type Requester =
  | { did: string; chain: string; origin: string; shell: string; cap?: "viewer"; screen?: ScreenFrame }
  | { client_id: string; origin: string };

export type MintError = "no_refresh" | "login_required" | "consent_required" | "wrong_origin" | "invalid_request";
export type MintResult =
  | { ok: true; token: string; expires_in: number; refresh: string }
  | { ok: false; error: MintError };

/** The shell a requester runs in: its own origin for a shell, the one the broker vouches for for an app. */
export const shellOf = (r: Requester) => ("client_id" in r ? r.origin : r.shell);

const enc = new TextEncoder();
const secret = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const hashOf = async (s: string) => toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
const subOut = (sub: string) => toBase64Url(enc.encode(sub));
function subIn(part: string | undefined): string | undefined {
  if (!part || part.length > 512) return undefined;
  try {
    const s = new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(part));
    return s && !/[\u0000-\u001f]/.test(s) ? s : undefined;
  } catch {
    return undefined;
  }
}
const PART = /^[A-Za-z0-9_-]{1,512}$/;

/** The tag of a sign-in's session id a broker cookie carries, so a visit sees whose sign-in it was without a lookup. */
export async function sidTag(sid: string): Promise<string> {
  return (await hashOf(`alto:dbat-sid\n${sid}`)).slice(0, 16);
}

export interface BrokerCookie {
  sub: string;
  tag: string;
  /** When it was issued (s). */
  iat: number;
  secret: string;
}

export function parseBrokerCookie(v: string | undefined): BrokerCookie | undefined {
  const p = v?.split(".");
  if (!p || p.length !== 5 || p[0] !== "b1" || !p.slice(1).every((x) => PART.test(x)) || !/^[0-9]{1,12}$/.test(p[3]!)) return undefined;
  const sub = subIn(p[1]);
  return sub ? { sub, tag: p[2]!, iat: Number(p[3]), secret: p[4]! } : undefined;
}

export interface RefreshCookie {
  sub: string;
  family: string;
  secret: string;
}

export function parseRefreshCookie(v: string | undefined): RefreshCookie | undefined {
  const p = v?.split(".");
  if (!p || p.length !== 4 || p[0] !== "r1" || !p.slice(1).every((x) => PART.test(x))) return undefined;
  const sub = subIn(p[1]);
  return sub ? { sub, family: p[2]!, secret: p[3]! } : undefined;
}

/** A DBAT token for `aud`, to the window on `origin`. */
export async function mintDbatToken(
  key: SigningKey,
  c: { iss: string; aud: string; sub: string; origin: string; scope: string; own?: true; cap?: "viewer"; screen?: ScreenFrame },
  now = Date.now(),
): Promise<string> {
  const claims = { iss: c.iss, aud: c.aud, sub: c.sub, origin: c.origin, scope: c.scope, ...(c.own ? { own: true } : {}), ...(c.cap ? { cap: c.cap, screen: c.screen } : {}) };
  const { token } = await signPlatformJwt(key, DBAT_TOKEN_TYPE, claims, DBAT_TOKEN_S, now);
  return token;
}

/** An app's DBAT token, verified (verifyDbatToken). */
export interface DbatClaims {
  iss: string;
  /** The app's DID. */
  aud: string;
  sub: string;
  /** `sub` is the person's id in this app alone (mintFor subFor), never the account's. */
  own?: true;
  /** The origin the broker handed it to: the app's. */
  origin: string;
  /** It went to a page that only shows a file (Requester.cap): a host runs its calls as a viewer's at most, and the app's code gets that role. Only Alto's cloud also holds what it does for the caller to reading. */
  cap?: "viewer";
  screen?: ScreenFrame;
  scope: "app";
  iat: number;
  exp: number;
}

/**
 * An app's DBAT token at one of this host's APIs: signed with the DBAT key, issued by this host (one of `issuers`), for
 * an app (its DID, scope "app"; a shell's token is never one), living at most DBAT_TOKEN_S and not expired. Throws a
 * TokenError otherwise. Where it came from is the caller's to check: the token's `origin` against the request's.
 */
export async function verifyDbatToken(token: string, keys: VerifyingKey[], issuers: readonly string[], now = Date.now()): Promise<DbatClaims> {
  const c = await verifyPlatformJwt(token, keys, DBAT_TOKEN_TYPE, DBAT_TOKEN_S, now);
  if (typeof c.iss !== "string" || !issuers.includes(c.iss)) throw new TokenError("wrong issuer");
  if (c.scope !== "app" || typeof c.aud !== "string" || !parseDid(c.aud)) throw new TokenError("not an app's token");
  if (typeof c.sub !== "string" || !c.sub || typeof c.origin !== "string" || !c.origin) throw new TokenError("missing claims");
  // A cap this host doesn't know is no full token.
  if (c.cap !== undefined && c.cap !== "viewer") throw new TokenError("unknown cap");
  return c as unknown as DbatClaims;
}

/** The SQLite a record runs on: a Durable Object's storage.sql, or a host's own database with the same exec. */
export interface DbatSql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

/**
 * The tables a record needs, as SQL a host runs once (its own migrations, or the cloud's DbatStore at start): brokers
 * (broker cookies' secret hashes, by sign-in), families (refresh cookie families, by shell), spent (replaced refresh
 * secrets, so a reuse revokes its family), shells (the origins the person let use their account).
 */
export const DBAT_TABLES = [
  `CREATE TABLE IF NOT EXISTS brokers (hash TEXT PRIMARY KEY, sid TEXT NOT NULL, exp INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS families (id TEXT PRIMARY KEY, sid TEXT NOT NULL, shell TEXT NOT NULL, current TEXT NOT NULL, exp INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS spent (hash TEXT PRIMARY KEY, family TEXT NOT NULL, exp INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS shells (origin TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
] as const;

/**
 * One person's broker cookies, refresh cookie families and the shells they let use their account, over `sql` (with
 * DBAT_TABLES). A host whose person lets shells in another way (nomOS: a shell connected over alto-host/v1) says so
 * by overriding `approved`.
 */
export class DbatRecord {
  protected readonly sql: DbatSql;
  constructor(sql: DbatSql) {
    this.sql = sql;
  }

  #prune(now: number) {
    const sql = this.sql;
    sql.exec(`DELETE FROM brokers WHERE exp <= ?`, now);
    sql.exec(`DELETE FROM families WHERE exp <= ?`, now);
    sql.exec(`DELETE FROM spent WHERE exp <= ?`, now);
  }

  /** Whether a broker cookie of sign-in `sid` is still good: a refresh family lives only as long as one is. */
  #sessionLive(sid: string, now: number): boolean {
    return this.sql.exec(`SELECT 1 FROM brokers WHERE sid = ? AND revoked = 0 AND exp > ? LIMIT 1`, sid, now).toArray().length > 0;
  }

  /**
   * A new broker cookie's secret hash for sign-in `sid`. The sign-in's other ones stay good: concurrent opens (tabs
   * restored at once, two page loads past the renewal mark) must each stay valid, since the browser keeps whichever
   * Set-Cookie arrives last. Each ends at its expiry (BROKER_MS), and close() ends them all at sign-out.
   */
  open(hash: string, sid: string, now = Date.now()): void {
    this.#prune(now);
    const sql = this.sql;
    sql.exec(`INSERT OR REPLACE INTO brokers (hash, sid, exp, revoked) VALUES (?, ?, ?, 0)`, hash, sid, now + BROKER_MS);
  }

  /** Sign-out, or the sign-in gone: every broker cookie and refresh family of the sign-in the cookie `hash` was for. */
  close(hash: string): void {
    const sid = this.sidOf("broker", hash);
    if (sid !== null) this.endSession(sid);
  }

  /** The sign-in a broker cookie (its secret's hash) or a refresh family was made from, while the record holds it. */
  sidOf(kind: "broker" | "family", key: string): string | null {
    const row = this.sql.exec(kind === "broker" ? `SELECT sid FROM brokers WHERE hash = ?` : `SELECT sid FROM families WHERE id = ?`, key).toArray()[0];
    return typeof row?.sid === "string" ? row.sid : null;
  }

  /** The sign-in `sid` ended (signed out, revoked, expired): its broker cookies and refresh families end with it. */
  endSession(sid: string): void {
    this.sql.exec(`UPDATE brokers SET revoked = 1 WHERE sid = ?`, sid);
    this.sql.exec(`UPDATE families SET revoked = 1 WHERE sid = ?`, sid);
  }

  approve(origin: string, now = Date.now()): void {
    this.sql.exec(`INSERT OR REPLACE INTO shells (origin, at) VALUES (?, ?)`, origin, now);
  }

  /** The shells the person let use their account, newest first. */
  shells(): { origin: string; at: number }[] {
    return this.sql.exec(`SELECT origin, at FROM shells ORDER BY at DESC`).toArray().map((r) => ({ origin: String(r.origin), at: Number(r.at) }));
  }

  /** The person took that back: the shell's brokers mint nothing from now on, and it asks again (consent_required). */
  unapprove(origin: string): void {
    this.sql.exec(`DELETE FROM shells WHERE origin = ?`, origin);
    this.sql.exec(`UPDATE families SET revoked = 1 WHERE shell = ?`, origin);
  }

  approved(origin: string): boolean {
    return this.sql.exec(`SELECT 1 FROM shells WHERE origin = ?`, origin).toArray().length > 0;
  }

  /**
   * A use of a refresh cookie (its family, its secret's hash) from the broker in `shell`: the next secret's hash to
   * hold, or why not. A secret this family had before revokes the family. `ownShell`: this host runs that shell.
   */
  useRefresh(family: string, hash: string, next: string, shell: string, ownShell: boolean, now = Date.now()): { ok: true } | { ok: false; error: MintError } {
    this.#prune(now);
    const sql = this.sql;
    const f = sql.exec(`SELECT sid, shell, current, revoked FROM families WHERE id = ?`, family).toArray()[0];
    if (!f) return { ok: false, error: "no_refresh" };
    // Ended by sign-out (or the sign-in gone): say so, rather than send the broker to ask for storage access first.
    if (f.revoked) return { ok: false, error: this.#sessionLive(String(f.sid), now) ? "no_refresh" : "login_required" };
    if (f.current !== hash) {
      // Replaced already: someone kept a copy. The whole family ends, the real broker's newer cookie with it.
      if (sql.exec(`SELECT 1 FROM spent WHERE hash = ? AND family = ?`, hash, family).toArray().length) {
        sql.exec(`UPDATE families SET revoked = 1 WHERE id = ?`, family);
      }
      return { ok: false, error: "no_refresh" };
    }
    if (f.shell !== shell) return { ok: false, error: "wrong_origin" };
    if (!this.#sessionLive(String(f.sid), now)) {
      sql.exec(`UPDATE families SET revoked = 1 WHERE id = ?`, family);
      return { ok: false, error: "login_required" };
    }
    if (!ownShell && !this.approved(shell)) return { ok: false, error: "consent_required" };
    sql.exec(`INSERT OR REPLACE INTO spent (hash, family, exp) VALUES (?, ?, ?)`, hash, family, now + REFRESH_MS);
    sql.exec(`UPDATE families SET current = ?, exp = ? WHERE id = ?`, next, now + REFRESH_MS, family);
    return { ok: true };
  }

  /** A broker cookie (its secret's hash), with storage access, starts a refresh family in `shell`. */
  useBroker(hash: string, family: string, next: string, shell: string, ownShell: boolean, now = Date.now()): { ok: true } | { ok: false; error: MintError } {
    this.#prune(now);
    const sql = this.sql;
    const b = sql.exec(`SELECT sid FROM brokers WHERE hash = ? AND revoked = 0 AND exp > ?`, hash, now).toArray()[0];
    if (!b) return { ok: false, error: "login_required" };
    if (!ownShell && !this.approved(shell)) return { ok: false, error: "consent_required" };
    sql.exec(`INSERT INTO families (id, sid, shell, current, exp, revoked) VALUES (?, ?, ?, ?, ?, 0)`, family, b.sid, shell, next, now + REFRESH_MS);
    return { ok: true };
  }
}

/** What a store looks like from the cloud's entrypoint (a Durable Object stub, or the object itself in a test). */
export type DbatStoreLike = {
  open(hash: string, sid: string): void | Promise<void>;
  close(hash: string): void | Promise<void>;
  approve(origin: string): void | Promise<void>;
  approved(origin: string): boolean | Promise<boolean>;
  useRefresh(family: string, hash: string, next: string, shell: string, ownShell: boolean): { ok: true } | { ok: false; error: MintError } | Promise<{ ok: true } | { ok: false; error: MintError }>;
  useBroker(hash: string, family: string, next: string, shell: string, ownShell: boolean): { ok: true } | { ok: false; error: MintError } | Promise<{ ok: true } | { ok: false; error: MintError }>;
};

/** A store that also says which sign-in a cookie was made from, and ends one (DbatRecord's sidOf and endSession). */
export type DbatSessionStore = DbatStoreLike & {
  sidOf(kind: "broker" | "family", key: string): string | null | Promise<string | null>;
  endSession(sid: string): void | Promise<void>;
};

/**
 * `store` with each mint checking the sign-in its cookie was made from: a host that can tell whether a sign-in is still
 * good (`live`: not revoked, not signed out, unexpired) ends one that isn't, its broker cookies and refresh families
 * with it, at that browser's next mint (login_required), not only at its next page load there (syncBrokerCookie).
 * `live` throwing counts as good: a check that couldn't run doesn't sign anyone out.
 */
export function checkingSessions(store: DbatSessionStore, live: (sid: string) => Promise<boolean>): DbatStoreLike {
  const signedIn = async (kind: "broker" | "family", key: string): Promise<boolean> => {
    const sid = await store.sidOf(kind, key);
    if (sid === null || (await live(sid).catch(() => true))) return true;
    await store.endSession(sid);
    return false;
  };
  return {
    open: (hash, sid) => store.open(hash, sid),
    close: (hash) => store.close(hash),
    approve: (origin) => store.approve(origin),
    approved: (origin) => store.approved(origin),
    useRefresh: async (family, hash, next, shell, own) => ((await signedIn("family", family)) ? store.useRefresh(family, hash, next, shell, own) : { ok: false, error: "login_required" }),
    useBroker: async (hash, family, next, shell, own) => ((await signedIn("broker", hash)) ? store.useBroker(hash, family, next, shell, own) : { ok: false, error: "login_required" }),
  };
}

/** A new broker cookie's value for sign-in `sid` of `sub`, written down in their store. */
export async function openBroker(store: (sub: string) => Pick<DbatStoreLike, "open">, sub: string, sid: string, now = Date.now()): Promise<string> {
  const s = secret();
  await store(sub).open(await hashOf(s), sid);
  return ["b1", subOut(sub), await sidTag(sid), String(Math.floor(now / 1000)), s].join(".");
}

/** Ends the sign-in a broker cookie value was for: its broker cookies and refresh families. */
export async function closeBroker(store: (sub: string) => DbatStoreLike, value: string): Promise<void> {
  const b = parseBrokerCookie(value);
  if (b) await store(b.sub).close(await hashOf(b.secret));
}

/**
 * A token for `requester`, from a refresh cookie (`via: "refresh"`) or a broker cookie (`"broker"`), and the refresh
 * cookie to hold next. The requester was checked by the caller (its origin against its DID and chain, or a shell's
 * against its CIMD); `ownShell` says the shell is this host's own. `subFor`: the id an app's token names the person by, on
 * a host whose people have one for each app; undefined names them as the host does.
 */
export async function mintFor(
  store: (sub: string) => DbatStoreLike,
  key: SigningKey,
  input: { via: "refresh" | "broker"; cookie: string; requester: Requester; issuer: string; ownShell: boolean },
  now = Date.now(),
  subFor?: (sub: string, did: string) => Promise<string | undefined>,
): Promise<MintResult> {
  const r = input.requester;
  const aud = "client_id" in r ? r.client_id : r.did;
  const shell = shellOf(r);
  const next = secret();
  let sub: string;
  let family: string;
  if (input.via === "refresh") {
    const c = parseRefreshCookie(input.cookie);
    if (!c) return { ok: false, error: "no_refresh" };
    const used = await store(c.sub).useRefresh(c.family, await hashOf(c.secret), await hashOf(next), shell, input.ownShell);
    if (!used.ok) return used;
    ({ sub, family } = c);
  } else {
    const c = parseBrokerCookie(input.cookie);
    if (!c) return { ok: false, error: "login_required" };
    family = secret().slice(0, 22);
    const used = await store(c.sub).useBroker(await hashOf(c.secret), family, await hashOf(next), shell, input.ownShell);
    if (!used.ok) return used;
    sub = c.sub;
  }
  const own = "client_id" in r ? undefined : await subFor?.(sub, r.did);
  const { cap, screen } = "client_id" in r ? {} : r;
  const token = await mintDbatToken(key, { iss: input.issuer, aud, sub: own ?? sub, origin: r.origin, scope: "client_id" in r ? "shell" : "app", ...(own !== undefined ? { own: true as const } : {}), ...(cap ? { cap, screen } : {}) }, now);
  return { ok: true, token, expires_in: DBAT_TOKEN_S, refresh: ["r1", subOut(sub), family, next].join(".") };
}
