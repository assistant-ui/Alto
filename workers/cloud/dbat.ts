// DBAT's record in the cloud (workers/cloud/dbat-record.ts has the record and the tokens, which the host kit carries
// to other hosts): one DbatStore per person (by sub), and the key tokens verify with.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { importVerifyingKey, type VerifyingKey } from "./token";
import { DBAT_TABLES, DbatRecord, type MintError } from "./dbat-record";

export * from "./dbat-record";

let verifyingCache: VerifyingKey | undefined;
/** The key DBAT tokens verify with (KeyStore "dbat"; ShellEntry signs with it): kept once read. */
export async function dbatVerifyingKey(exports: { KeyStore: { getByName(name: string): { key(): Promise<{ kid: string; publicJwk: JsonWebKey }> } } }): Promise<VerifyingKey> {
  if (verifyingCache) return verifyingCache;
  const k = await exports.KeyStore.getByName("dbat").key();
  return (verifyingCache = await importVerifyingKey(k.kid, k.publicJwk));
}

/** One person's DBAT record (dbat-record.ts DbatRecord), as a Durable Object. */
export class DbatStore extends DurableObject {
  readonly #record: DbatRecord;
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    for (const t of DBAT_TABLES) ctx.storage.sql.exec(t);
    this.#record = new DbatRecord(ctx.storage.sql);
  }
  open(hash: string, sid: string, now = Date.now()): void {
    this.#record.open(hash, sid, now);
  }
  /**
   * Sign-out (the dashboard's /api/auth/logout, endBrokerCookie) or a page load with no sign-in (syncBrokerCookie):
   * the record's close ends the sign-in's broker cookies and refresh families. The cloud doesn't check a sign-in at each
   * mint (the kit's checkingSessions): accounts sessions are tokens it verifies, with no record of them here to ask.
   */
  close(hash: string): void {
    this.#record.close(hash);
  }
  approve(origin: string, now = Date.now()): void {
    this.#record.approve(origin, now);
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
