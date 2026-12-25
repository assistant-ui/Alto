// DBAT's record in the cloud (workers/cloud/dbat-record.ts has the record and the tokens, which the host kit carries
// to other hosts): one DbatStore per person (by sub), and the key tokens verify with.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { importVerifyingKey, type VerifyingKey } from "./token";
import { DBAT_TABLES, DbatRecord, type MintError } from "./dbat-record";

export * from "./dbat-record";
export * from "./dbat-sessions";

let verifyingCache: VerifyingKey | undefined;
/** The key DBAT tokens verify with (KeyStore "dbat"; ShellEntry signs with it): kept once read. */
export async function dbatVerifyingKey(exports: { KeyStore: { getByName(name: string): { key(): Promise<{ kid: string; publicJwk: JsonWebKey }> } } }): Promise<VerifyingKey> {
  if (verifyingCache) return verifyingCache;
  const k = await exports.KeyStore.getByName("dbat").key();
  return (verifyingCache = await importVerifyingKey(k.kid, k.publicJwk));
}

const DBAT_SEEN = `CREATE TABLE IF NOT EXISTS dbat_seen (sid TEXT PRIMARY KEY, at INTEGER NOT NULL)`;

/** One person's DBAT record (dbat-record.ts DbatRecord), as a Durable Object. */
export class DbatStore extends DurableObject {
  readonly #record: DbatRecord;
  readonly #sql: DurableObjectState["storage"]["sql"];
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    for (const t of DBAT_TABLES) ctx.storage.sql.exec(t);
    // When each sign-in was last proved live here (a page load, or a token in this host's own shell): the cloud's own
    // record, since accounts' sessions are tokens it verifies, with no list of them to ask.
    ctx.storage.sql.exec(DBAT_SEEN);
    this.#sql = ctx.storage.sql;
    this.#record = new DbatRecord(ctx.storage.sql);
  }
  /** Deletes all of it, so no token is made from it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAll();
    for (const t of DBAT_TABLES) this.#sql.exec(t);
    this.#sql.exec(DBAT_SEEN);
  }
  open(hash: string, sid: string, now = Date.now()): void {
    this.#record.open(hash, sid, now);
    this.seen(sid, now);
  }
  /**
   * Sign-out (the dashboard's /api/auth/logout, endBrokerCookie) or a page load with no sign-in (syncBrokerCookie):
   * the record's close ends the sign-in's broker cookies and refresh families. Each token checks its sign-in too
   * (ShellEntry.dbatMint, the kit's checkingSessions).
   */
  close(hash: string): void {
    this.#record.close(hash);
  }
  /** The sign-in a broker cookie (its secret's hash) or a refresh family was made from. */
  sidOf(kind: "broker" | "family", key: string): string | null {
    return this.#record.sidOf(kind, key);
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

