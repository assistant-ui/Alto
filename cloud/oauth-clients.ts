// The OAuth clients appOS knows (cloud/oauth.ts): those that registered themselves (RFC 7591; kept once a consent
// page used one, dropped after a day if none did), and Client ID Metadata Documents fetched lately (kept as their
// Cache-Control says, within bounds). One for the host ("all").
import { DurableObject } from "cloudflare:workers";
import { OAUTH, type ClientInfo } from "./oauth";

/** A registration that never reached a consent page is dropped after this. */
const UNUSED_REGISTRATION_MS = 24 * 3600_000;

export class OAuthClients extends DurableObject {
  #ready = false;
  get #sql() {
    const sql = this.ctx.storage.sql;
    if (!this.#ready) {
      sql.exec(`CREATE TABLE IF NOT EXISTS dcr (id TEXT PRIMARY KEY, info TEXT NOT NULL, registered INTEGER NOT NULL, used INTEGER)`);
      sql.exec(`CREATE TABLE IF NOT EXISTS rate (ip TEXT PRIMARY KEY, hour INTEGER NOT NULL, n INTEGER NOT NULL)`);
      sql.exec(`CREATE TABLE IF NOT EXISTS cimd (url TEXT PRIMARY KEY, info TEXT NOT NULL, until INTEGER NOT NULL)`);
      this.#ready = true;
    }
    return sql;
  }

  /** A client registered here, or null. Notes the use, so the registration stays. */
  registered(id: string): ClientInfo | null {
    const now = Date.now();
    const row = this.#sql.exec(`SELECT info, registered, used FROM dcr WHERE id = ?`, id).toArray()[0];
    if (!row) return null;
    if (row.used === null && (row.registered as number) < now - UNUSED_REGISTRATION_MS) return null;
    if (row.used === null || (row.used as number) < now - 3600_000) this.#sql.exec(`UPDATE dcr SET used = ? WHERE id = ?`, now, id);
    return JSON.parse(row.info as string) as ClientInfo;
  }

  /** Registers a client for a caller at `ip`; false past OAUTH.registrationsPerHour from that IP. */
  register(info: ClientInfo, ip: string): boolean {
    const now = Date.now();
    const hour = Math.floor(now / 3600_000);
    const sql = this.#sql;
    sql.exec(`DELETE FROM rate WHERE hour < ?`, hour);
    sql.exec(`DELETE FROM dcr WHERE used IS NULL AND registered < ?`, now - UNUSED_REGISTRATION_MS);
    const n = ((sql.exec(`SELECT n FROM rate WHERE ip = ?`, ip).toArray()[0]?.n as number | undefined) ?? 0) + 1;
    if (n > OAUTH.registrationsPerHour) return false;
    sql.exec(`INSERT INTO rate (ip, hour, n) VALUES (?, ?, ?) ON CONFLICT (ip) DO UPDATE SET n = excluded.n`, ip, hour, n);
    sql.exec(`INSERT INTO dcr (id, info, registered, used) VALUES (?, ?, ?, NULL)`, info.client_id, JSON.stringify(info), now);
    return true;
  }

  /** A client document fetched lately, still fresh; or null. */
  document(url: string): ClientInfo | null {
    const row = this.#sql.exec(`SELECT info, until FROM cimd WHERE url = ?`, url).toArray()[0];
    if (!row || (row.until as number) <= Date.now()) return null;
    return JSON.parse(row.info as string) as ClientInfo;
  }

  remember(url: string, info: ClientInfo, ttlMs: number) {
    const now = Date.now();
    this.#sql.exec(`DELETE FROM cimd WHERE until <= ?`, now);
    this.#sql.exec(`INSERT INTO cimd (url, info, until) VALUES (?, ?, ?) ON CONFLICT (url) DO UPDATE SET info = excluded.info, until = excluded.until`, url, JSON.stringify(info), now + ttlMs);
  }
}
