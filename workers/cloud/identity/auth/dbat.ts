// DBAT's record in the cloud (workers/cloud/identity/auth/dbat-record.ts has the record and the tokens, which the host kit carries
// to other hosts): one DbatStore per person (by sub), and the key tokens verify with.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { importVerifyingKey, type VerifyingKey } from "./token";
import { BROKER_MS, DBAT_TABLES, DbatRecord, type MintError } from "./dbat-record";
import { inSteps, type CookieUse } from "./dbat-sessions";

export * from "./dbat-record";
export * from "./dbat-sessions";

let verifyingCache: VerifyingKey | undefined;
/** The key DBAT tokens verify with (KeyStore "dbat"; ShellEntry signs with it): kept once read. */
export async function dbatVerifyingKey(exports: { KeyStore: { getByName(name: string): { key(): Promise<{ kid: string; publicJwk: JsonWebKey }> } } }): Promise<VerifyingKey> {
  if (verifyingCache) return verifyingCache;
  const k = await exports.KeyStore.getByName("dbat").key();
  return (verifyingCache = await importVerifyingKey(k.kid, k.publicJwk));
}

/** The sign-ins somebody signed out of, and when the access token was issued that they did it with: accounts' time, as in every token, and no clock of ours. */
const DBAT_SIGNED_OUT = `CREATE TABLE IF NOT EXISTS dbat_signed_out (sid TEXT PRIMARY KEY, iat INTEGER NOT NULL)`;
const DBAT_SEEN = `CREATE TABLE IF NOT EXISTS dbat_seen (sid TEXT PRIMARY KEY, at INTEGER NOT NULL)`;

/**
 * One person's DBAT record, as a Durable Object. Its rules are elsewhere: the cookies' in dbat-record.ts (DbatRecord), when
 * a sign-in still counts in dbat-sessions.ts (inSteps).
 */
export class DbatStore extends DurableObject {
  readonly #record: DbatRecord;
  readonly #sql: DurableObjectState["storage"]["sql"];
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    for (const t of DBAT_TABLES) ctx.storage.sql.exec(t);
    // When each sign-in was last proved live here (a page load, or a token in this host's own shell): the cloud's own
    // record, since accounts' sessions are tokens it verifies, with no list of them to ask.
    ctx.storage.sql.exec(DBAT_SEEN);
    ctx.storage.sql.exec(DBAT_SIGNED_OUT);
    this.#sql = ctx.storage.sql;
    this.#record = new DbatRecord(ctx.storage.sql);
  }
  /** Deletes all of it, so no token is made from it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAll();
    for (const t of DBAT_TABLES) this.#sql.exec(t);
    this.#sql.exec(DBAT_SEEN);
    this.#sql.exec(DBAT_SIGNED_OUT);
  }
  open(hash: string, sid: string, now = Date.now()): void {
    this.#record.open(hash, sid, now);
    this.seen(sid, now);
  }
  /**
   * open, with the access token issued at `iat` (whole seconds): false, and nothing, for one that isn't newer than the one
   * somebody signed out with. A newer one is good though its sign-in has the same name: accounts goes on with a session
   * whose sign-out didn't reach it.
   */
  openFor(hash: string, sid: string, iat: number): boolean {
    if (this.isSignedOut(sid, iat)) return false;
    this.open(hash, sid);
    return true;
  }
  /** Whether somebody signed out of `sid` with the access token issued at `iat`, or a newer one. */
  isSignedOut(sid: string, iat: number): boolean {
    const [out] = this.#sql.exec(`SELECT iat FROM dbat_signed_out WHERE sid = ?`, sid).toArray();
    return !!out && iat <= Number(out.iat);
  }
  /**
   * Sign-out (the dashboard's /api/auth/logout, endBrokerCookie) or a page load with no sign-in (syncBrokerCookie):
   * the record's close ends the sign-in's broker cookies and refresh families. Each token checks its sign-in too
   * (ShellEntry.dbatMint, dbat-sessions.ts inSteps).
   */
  close(hash: string): void {
    this.#record.close(hash);
  }
  /**
   * Somebody signed out of the sign-in `sid`, with the access token issued at `iat`: its brokers and refresh families end,
   * and that token and those before it open no other. A browser still sends its cookie until the sign-out's answer is there.
   */
  signedOut(sid: string, iat: number, now = Date.now()): void {
    this.#sql.exec(`DELETE FROM dbat_signed_out WHERE iat <= ?`, (now - BROKER_MS) / 1000);
    this.#sql.exec(`INSERT INTO dbat_signed_out (sid, iat) VALUES (?, ?) ON CONFLICT(sid) DO UPDATE SET iat = max(iat, excluded.iat)`, sid, iat);
    this.endSession(sid);
  }
  /** The sign-in a broker cookie (its secret's hash) or a refresh family was made from. */
  sidOf(kind: "broker" | "family", key: string): string | null {
    return this.#record.sidOf(kind, key);
  }
  /** The sign-in behind a cookie that is good now: a broker cookie's, or a refresh family's while the secret is its current one. */
  sidHeld({ via, family, hash }: CookieUse, now = Date.now()): string | null {
    const rows =
      via === "refresh"
        ? this.#sql.exec(`SELECT sid FROM families WHERE id = ? AND current = ? AND revoked = 0 AND exp > ?`, family, hash, now)
        : this.#sql.exec(`SELECT sid FROM brokers WHERE hash = ? AND revoked = 0 AND exp > ?`, hash, now);
    const [row] = rows.toArray();
    return row ? String(row.sid) : null;
  }
  /** The sign-in ended: its broker cookies and refresh families end, and it isn't seen any more. */
  endSession(sid: string): void {
    this.#record.endSession(sid);
    this.#sql.exec(`DELETE FROM dbat_seen WHERE sid = ?`, sid);
  }
  /** The sign-in proved live now. */
  seen(sid: string, now = Date.now()): void {
    this.#sql.exec(`INSERT INTO dbat_seen (sid, at) VALUES (?, ?) ON CONFLICT(sid) DO UPDATE SET at = excluded.at`, sid, now);
  }
  /** When the sign-in last proved live here, or null when never (a broker from before this record). */
  seenAt(sid: string): number | null {
    const [row] = this.#sql.exec(`SELECT at FROM dbat_seen WHERE sid = ?`, sid).toArray();
    return row ? Number(row.at) : null;
  }
  /**
   * A use of a cookie after the check of the sign-in it was made from, by the one rule there is (inSteps). On this object
   * each step is SQL that answers at once, so no other call, a sign-out say, comes between the check and the use.
   */
  async useOf(current: string | null | undefined, use: CookieUse): Promise<{ ok: true } | { ok: false; error: MintError }> {
    const steps = inSteps(this, current);
    return use.via === "refresh"
      ? steps.useRefresh(use.family, use.hash, use.next, use.shell, use.ownShell)
      : steps.useBroker(use.hash, use.family, use.next, use.shell, use.ownShell);
  }
  approve(origin: string, now = Date.now()): void {
    this.#record.approve(origin, now);
  }
  shells(): { origin: string; at: number }[] {
    return this.#record.shells();
  }
  unapprove(origin: string): void {
    this.#record.unapprove(origin);
  }
  approved(origin: string): boolean {
    return this.#record.approved(origin);
  }
  useRefresh(family: string, hash: string, next: string, shell: string, ownShell: boolean, now = Date.now()): { ok: true } | { ok: false; error: MintError } {
    return this.#record.useRefresh(family, hash, next, shell, ownShell, now);
  }
  useBroker(hash: string, family: string, next: string, shell: string, ownShell: boolean, now = Date.now()): { ok: true } | { ok: false; error: MintError } {
    return this.#record.useBroker(hash, family, next, shell, ownShell, now);
  }
}

