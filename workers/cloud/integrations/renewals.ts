// The record of sign-in renewals the dashboard Worker keeps (workers/dashboard/renewal.ts): for each refresh token it has
// exchanged at accounts, the token it got (sealed with a key only the spent token derives) under the spent token's
// hash. One object for the whole host, so every isolate and every location reads the same record.
//
// A row lasts an hour. While it lasts, a spent token is answered here and accounts' theft check never sees it: a copy
// of the token gets the newer one the same way the browser would. An hour covers a retry, a dropped connection and a
// short sleep; a browser that comes back later with a spent token signs in again, and nothing else of the person's is
// signed out.
//
// It also keeps the hand-offs of installed apps' sign-ins (workers/dashboard/handoff.ts): for ten minutes, the sign-in
// an installed app started, under the name the app gave it, with the hash of the app's secret; once the browser
// finished it (only the browser that continued it, by the hash of its cookie's secret), accounts' answer and the code the browser shows, which the app holding the secret takes once with that
// code (five wrong codes end the hand-off).
import { DurableObject, type DurableObjectState } from "cloudflare:workers";

const RENEWAL_KEEP_MS = 60 * 60 * 1000;
/** Rows past this many are dropped oldest first (a row is ~200 bytes; a browser renews every ~10 minutes at most). */
const MAX_ROWS = 200_000;
/** A hand-off lasts as long as the sign-in's own flow cookie (aui-auth: ten minutes). */
const HANDOFF_KEEP_MS = 10 * 60 * 1000;
const MAX_HANDOFFS = 10_000;
/** Wrong codes a hand-off takes before it ends. */
const HANDOFF_TRIES = 5;

export class SignInRenewals extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS renewals (id TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)`);
    ctx.storage.sql.exec(`CREATE INDEX IF NOT EXISTS renewals_at ON renewals (at)`);
    // `handoffs` and `sign_in_handoffs` were earlier versions', whose browser took a code from the app: none of it is kept
    // (a hand-off lasts ten minutes).
    ctx.storage.sql.exec(`DROP TABLE IF EXISTS handoffs`);
    ctx.storage.sql.exec(`DROP TABLE IF EXISTS sign_in_handoffs`);
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS app_sign_in_handoffs (id TEXT PRIMARY KEY, value TEXT NOT NULL, key TEXT NOT NULL, code TEXT, result TEXT, tries INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)`,
    );
    // The hash of the secret in the cookie of the browser that continued a hand-off, which alone gets its code.
    const columns = ctx.storage.sql.exec(`PRAGMA table_info(app_sign_in_handoffs)`).toArray();
    if (!columns.some((c) => c.name === "safari")) ctx.storage.sql.exec(`ALTER TABLE app_sign_in_handoffs ADD COLUMN safari TEXT`);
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

  /** Records the hand-off the app named `id`, with the hash of its secret (`key`): false when the name is taken. */
  handoffBegin(id: string, value: string, key: string): boolean {
    const sql = this.ctx.storage.sql;
    sql.exec(`DELETE FROM app_sign_in_handoffs WHERE at <= ?`, Date.now() - HANDOFF_KEEP_MS);
    sql.exec(`DELETE FROM app_sign_in_handoffs WHERE id IN (SELECT id FROM app_sign_in_handoffs ORDER BY at DESC LIMIT -1 OFFSET ?)`, MAX_HANDOFFS - 1);
    const cursor = sql.exec(`INSERT OR IGNORE INTO app_sign_in_handoffs (id, value, key, at) VALUES (?, ?, ?, ?)`, id, value, key, Date.now());
    cursor.toArray();
    return cursor.rowsWritten > 0;
  }

  /** A hand-off still in time: what it was started with, and whether the browser's answer is kept. */
  handoffLook(id: string): { value: string; done: boolean } | null {
    const row = this.ctx.storage.sql.exec(`SELECT value, result FROM app_sign_in_handoffs WHERE id = ? AND at > ?`, id, Date.now() - HANDOFF_KEEP_MS).toArray()[0];
    return row ? { value: String(row.value), done: row.result !== null } : null;
  }

  /**
   * The browser's Continue: the first binds the hand-off to the hash of the secret in that browser's cookie (`safari`);
   * "again" when `had` (the hash from the cookie it already holds) is that one, so the same browser can go on to accounts
   * again; null when it's gone, has the answer, or another browser holds it, which ends it (so the app's next sign-in
   * starts a new one).
   */
  handoffContinue(id: string, safari: string, had: string | null): "bound" | "again" | null {
    const sql = this.ctx.storage.sql;
    const row = sql.exec(`SELECT safari, result FROM app_sign_in_handoffs WHERE id = ? AND at > ?`, id, Date.now() - HANDOFF_KEEP_MS).toArray()[0];
    if (!row || row.result !== null) return null;
    if (row.safari === null) {
      sql.exec(`UPDATE app_sign_in_handoffs SET safari = ? WHERE id = ?`, safari, id);
      return "bound";
    }
    if (had && String(row.safari) === had) return "again";
    sql.exec(`DELETE FROM app_sign_in_handoffs WHERE id = ?`, id);
    return null;
  }

  /**
   * The answer in the browser that continued the hand-off (`safari`, the hash of its cookie's secret), kept once with the
   * code it shows: the code, to that browser only (a reload there gets the same), or null for anyone else.
   */
  handoffKeep(id: string, safari: string, result: string, code: string): string | null {
    const sql = this.ctx.storage.sql;
    const since = Date.now() - HANDOFF_KEEP_MS;
    sql.exec(`UPDATE app_sign_in_handoffs SET result = ?, code = ? WHERE id = ? AND safari = ? AND result IS NULL AND at > ?`, result, code, id, safari, since);
    const row = sql.exec(`SELECT code FROM app_sign_in_handoffs WHERE id = ? AND safari = ? AND at > ?`, id, safari, since).toArray()[0];
    return row?.code == null ? null : String(row.code);
  }

  /**
   * The browser's answer for the app holding the hand-off's secret (`key`, its hash) with the code the browser showed,
   * once: the hand-off ends with it. A wrong code counts, and the last try ends the hand-off. null: none for this key.
   */
  handoffRedeem(id: string, key: string, code: string): { result: string } | { left: number } | null {
    const sql = this.ctx.storage.sql;
    const row = sql.exec(`SELECT key, code, result, tries FROM app_sign_in_handoffs WHERE id = ? AND at > ?`, id, Date.now() - HANDOFF_KEEP_MS).toArray()[0];
    if (!row || String(row.key) !== key) return null;
    if (row.result !== null && code && String(row.code) === code) {
      sql.exec(`DELETE FROM app_sign_in_handoffs WHERE id = ?`, id);
      return { result: String(row.result) };
    }
    const left = HANDOFF_TRIES - Number(row.tries) - 1;
    if (left <= 0) sql.exec(`DELETE FROM app_sign_in_handoffs WHERE id = ?`, id);
    else sql.exec(`UPDATE app_sign_in_handoffs SET tries = tries + 1 WHERE id = ?`, id);
    return { left: Math.max(0, left) };
  }
}
