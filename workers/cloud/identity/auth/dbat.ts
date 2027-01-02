// DBAT's record in the cloud (workers/cloud/identity/auth/dbat-record.ts has the record and the tokens, which the host kit carries
// to other hosts): one DbatStore per person (by sub), and the key tokens verify with.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { log } from "../../platform/log";
import type { Env } from "../../platform/config";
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

/**
 * The sign-ins somebody signed out of (`sid`), and until which time of issue (`iat`) their access tokens are out. A browser's:
 * when the token was issued that it signed out with, by accounts' clock, as in every token. A CLI's device login's (`dl_…`): a
 * day after it ended, by ours (endDeviceLogin), which is also when its note goes (#forgetLogins).
 */
const DBAT_SIGNED_OUT = `CREATE TABLE IF NOT EXISTS dbat_signed_out (sid TEXT PRIMARY KEY, iat INTEGER NOT NULL)`;
/**
 * What a CLI has open under its device login (`sid`): the files (AppRunner names) it opened an event stream or a WebSocket in,
 * when it last did (`at`) and when the last WebSocket's token runs out (`sockets`, 0: none), in epoch seconds.
 */
const LOGIN_OPEN = `CREATE TABLE IF NOT EXISTS login_open (sid TEXT NOT NULL, file TEXT NOT NULL, at INTEGER NOT NULL, sockets INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (sid, file))`;
/** A note this old is written anew. */
const LOGIN_OPEN_FRESH_S = 24 * 60 * 60;
/** Nothing stays open this long: every deploy of the cloud ends the streams. */
const LOGIN_OPEN_S = 30 * LOGIN_OPEN_FRESH_S;
/** A sign-out is told a file again after this long where the file didn't answer, then twice as long each time, an hour at most. */
const LOGIN_AGAIN_MS = 15_000;
/** How long a file may take over it. */
const LOGIN_TELL_MS = 10_000;
/** How long a sign-out waits for its files: most answer within it, and the CLI has its sign-in to end yet. */
const LOGIN_ANSWER_MS = 2_000;
const DBAT_SEEN = `CREATE TABLE IF NOT EXISTS dbat_seen (sid TEXT PRIMARY KEY, at INTEGER NOT NULL)`;

/**
 * One person's DBAT record, as a Durable Object. Its rules are elsewhere: the cookies' in dbat-record.ts (DbatRecord), when
 * a sign-in still counts in dbat-sessions.ts (inSteps).
 */
export class DbatStore extends DurableObject<Env> {
  readonly #record: DbatRecord;
  readonly #sql: DurableObjectState["storage"]["sql"];
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    for (const t of DBAT_TABLES) ctx.storage.sql.exec(t);
    // When each sign-in was last proved live here (a page load, or a token in this host's own shell): the cloud's own
    // record, since accounts' sessions are tokens it verifies, with no list of them to ask.
    ctx.storage.sql.exec(DBAT_SEEN);
    ctx.storage.sql.exec(DBAT_SIGNED_OUT);
    ctx.storage.sql.exec(LOGIN_OPEN);
    this.#sql = ctx.storage.sql;
    this.#record = new DbatRecord(ctx.storage.sql);
  }
  /** Deletes all of it, so no token is made from it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    for (const t of DBAT_TABLES) this.#sql.exec(t);
    this.#sql.exec(DBAT_SEEN);
    this.#sql.exec(DBAT_SIGNED_OUT);
    this.#sql.exec(LOGIN_OPEN);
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
  /**
   * A CLI opened an event stream or a WebSocket (`until`: its token's end, epoch seconds) in `file` under its device login:
   * noted, so that endLogin ends it. False when that login signed out. One the CLI opens again every minute writes once a day.
   */
  loginOpened(login: string, file: string, until = 0, now = Math.floor(Date.now() / 1000)): boolean {
    if (this.isSignedOut(login, now)) return false;
    const [kept] = this.#sql.exec(`SELECT at, sockets FROM login_open WHERE sid = ? AND file = ?`, login, file).toArray();
    if (kept && Number(kept.at) > now - LOGIN_OPEN_FRESH_S && Number(kept.sockets) >= until) return true;
    this.#sql.exec(`DELETE FROM login_open WHERE at < ?`, now - LOGIN_OPEN_S);
    this.#sql.exec(`INSERT INTO login_open (sid, file, at, sockets) VALUES (?, ?, ?, ?) ON CONFLICT(sid, file) DO UPDATE SET at = excluded.at, sockets = max(sockets, excluded.sockets)`, login, file, now, until);
    return true;
  }
  /** A CLI signed out of its device login (signedOut, just before): what it has open ends. */
  async endLogin(login: string): Promise<void> {
    // First, so that a file that doesn't answer is told again whatever becomes of this call.
    if (this.#sql.exec(`SELECT 1 FROM login_open WHERE sid = ? LIMIT 1`, login).toArray().length) await this.#tellAgain(LOGIN_AGAIN_MS);
    const told = this.#tellFiles();
    this.ctx.waitUntil(told);
    await Promise.race([told, new Promise((r) => setTimeout(r, LOGIN_ANSWER_MS))]);
  }
  async #tellAgain(ms: number): Promise<void> {
    this.ctx.storage.kv.put("login-again", ms);
    await this.ctx.storage.setAlarm(Date.now() + ms);
  }
  async alarm(): Promise<void> {
    const ms = Math.min((this.ctx.storage.kv.get<number>("login-again") ?? LOGIN_AGAIN_MS) * 2, 60 * 60_000);
    await this.#tellAgain(ms);
    await this.#tellFiles();
  }
  /** Has each file end what a login that signed out has open there. Once none is left, the alarm is for the notes. */
  async #tellFiles(): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const left = () => this.#sql.exec(`SELECT o.sid, o.file, o.sockets FROM login_open o JOIN dbat_signed_out s ON s.sid = o.sid`).toArray();
    await Promise.all(left().map(async ({ sid, file, sockets }) => {
      const told: Promise<void> = this.ctx.exports.AppRunner.getByName(String(file)).platformLoginEnded(String(sid), Number(sockets) + 60 > now);
      const ok = await Promise.race([told.then(() => true), new Promise<false>((r) => setTimeout(() => r(false), LOGIN_TELL_MS))]).catch((e) => {
        log("login-end-error", { message: e instanceof Error ? e.message : String(e) });
        return false;
      });
      if (ok) this.#sql.exec(`DELETE FROM login_open WHERE sid = ? AND file = ?`, sid, file);
    }));
    if (!left().length) {
      this.ctx.storage.kv.delete("login-again");
      await this.#forgetLogins();
    }
  }
  /**
   * A device login's note of its sign-out goes after its day (endDeviceLogin): by then its tokens have run out, and its
   * sockets with them. By the alarm, as the account may be deleted, and accounts' word of the sign-out come after that (wipe).
   */
  async #forgetLogins(): Promise<void> {
    this.#sql.exec(`DELETE FROM dbat_signed_out WHERE sid GLOB 'dl_*' AND iat <= ?`, Math.floor(Date.now() / 1000));
    const [next] = this.#sql.exec(`SELECT min(iat) AS iat FROM dbat_signed_out WHERE sid GLOB 'dl_*'`).toArray();
    if (next?.iat == null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Number(next.iat) * 1000);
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

