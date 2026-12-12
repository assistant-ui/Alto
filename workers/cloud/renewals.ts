// The record of sign-in renewals the dashboard Worker keeps (workers/dashboard/renewal.ts): for each refresh token it has
// exchanged at accounts, the token it got (sealed with a key only the spent token derives) under the spent token's
// hash. One object for the whole host, so every isolate and every location reads the same record.
//
// A row lasts an hour. While it lasts, a spent token is answered here and accounts' theft check never sees it: a copy
// of the token gets the newer one the same way the browser would. An hour covers a retry, a dropped connection and a
// short sleep; a browser that comes back later with a spent token signs in again, and nothing else of the person's is
// signed out.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";

export const RENEWAL_KEEP_MS = 60 * 60 * 1000;
/** Rows past this many are dropped oldest first (a row is ~200 bytes; a browser renews every ~10 minutes at most). */
const MAX_ROWS = 200_000;

export class SignInRenewals extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS renewals (id TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)`);
    ctx.storage.sql.exec(`CREATE INDEX IF NOT EXISTS renewals_at ON renewals (at)`);
  }

  get(id: string): string | null {
    const rows = this.ctx.storage.sql.exec(`SELECT value FROM renewals WHERE id = ? AND at > ?`, id, Date.now() - RENEWAL_KEEP_MS).toArray();
    return rows.length ? String(rows[0]!.value) : null;
  }

  put(id: string, value: string): void {
    const sql = this.ctx.storage.sql;
    // The first exchange of a token is the one that counts: a racing tab's replayed answer writes the same.
    sql.exec(`INSERT OR IGNORE INTO renewals (id, value, at) VALUES (?, ?, ?)`, id, value, Date.now());
    sql.exec(`DELETE FROM renewals WHERE at <= ?`, Date.now() - RENEWAL_KEEP_MS);
    sql.exec(`DELETE FROM renewals WHERE id IN (SELECT id FROM renewals ORDER BY at DESC LIMIT -1 OFFSET ?)`, MAX_ROWS);
  }
}
