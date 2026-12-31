// The OAuth clients Alto knows (workers/cloud/identity/oauth/oauth.ts): those that registered themselves (RFC 7591; kept once a consent
// page used one, dropped after a day if none did), and Client ID Metadata Documents fetched lately (kept as their
// Cache-Control says, within bounds). Three instances: "dcr" keeps the registrations, "cimd" the fetched documents,
// and "device" keeps device authorizations instead (RFC 8628): what a CLI
// asked for, by its device code's hash and by its user code, until the person decides on Alto's page and the CLI
// collects its tokens, or it expires.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { OAUTH, newUserCode, type ClientInfo } from "./oauth";

/** What a CLI asked for with the device grant, as the page shows it and the grant is made of it. */
interface DeviceAsk {
  client: string;
  /** The resource it named, at the issuer: a file's address or a URL under it (not yet looked up: only the person may). */
  resource: string;
  /** What it says it is and where it runs, cleaned: shown, never trusted. */
  deviceName?: string;
}

/** The file grant the person made of a device authorization (AppRunner's), for the token endpoint to redeem. */
interface DeviceMade {
  app: string;
  lw: string;
  grant: string;
}

/** What the token endpoint learns of a device code (RFC 8628 §3.5). */
export type DevicePoll =
  | { state: "pending" | "slow_down" | "denied" | "expired" }
  | { state: "approved"; made: DeviceMade };

/** A registration that never reached a consent page is dropped after this. */
const UNUSED_REGISTRATION_MS = 24 * 3600_000;
/** One no consent page has used for this long is dropped too (the client registers again: RFC 7591). */
const IDLE_REGISTRATION_MS = 90 * 24 * 3600_000;

export class OAuthClients extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    const sql = ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS dcr (id TEXT PRIMARY KEY, info TEXT NOT NULL, registered INTEGER NOT NULL, used INTEGER)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS rate (ip TEXT PRIMARY KEY, hour INTEGER NOT NULL, n INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS cimd (url TEXT PRIMARY KEY, info TEXT NOT NULL, until INTEGER NOT NULL)`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS device (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, ask TEXT NOT NULL, until INTEGER NOT NULL, polled INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'pending', made TEXT)`,
    );
  }

  get #sql() {
    return this.ctx.storage.sql;
  }

  /** Counts one more request from `ip` this hour; false, counting nothing, past `limit`. Older hours' counts go. */
  #count(ip: string, limit: number): boolean {
    const hour = Math.floor(Date.now() / 3600_000);
    const sql = this.#sql;
    sql.exec(`DELETE FROM rate WHERE hour < ?`, hour);
    const n = ((sql.exec(`SELECT n FROM rate WHERE ip = ?`, ip).toArray()[0]?.n as number | undefined) ?? 0) + 1;
    if (n > limit) return false;
    sql.exec(`INSERT INTO rate (ip, hour, n) VALUES (?, ?, ?) ON CONFLICT (ip) DO UPDATE SET n = excluded.n`, ip, hour, n);
    return true;
  }

  /**
   * A client registered here, or null. With `note` (a signed-in person's consent page asked), notes the use, so the
   * registration stays; a request nobody signed in to makes keeps nothing.
   */
  registered(id: string, note = false): ClientInfo | null {
    const now = Date.now();
    const row = this.#sql.exec(`SELECT info, registered, used FROM dcr WHERE id = ?`, id).toArray()[0];
    if (!row) return null;
    if (row.used === null && (row.registered as number) < now - UNUSED_REGISTRATION_MS) return null;
    if (note && (row.used === null || (row.used as number) < now - 3600_000)) this.#sql.exec(`UPDATE dcr SET used = ? WHERE id = ?`, now, id);
    return JSON.parse(row.info as string) as ClientInfo;
  }

  /**
   * Deletes the registrations no consent page has used for IDLE_REGISTRATION_MS (the cloud's scheduled cleanup): how
   * many, of how many in all. And the counts by IP of the hours before.
   */
  sweep(): { deleted: number; total: number } {
    const before = Date.now() - IDLE_REGISTRATION_MS;
    const sql = this.#sql;
    sql.exec(`DELETE FROM rate WHERE hour < ?`, Math.floor(Date.now() / 3600_000));
    const total = sql.exec(`SELECT count(*) AS n FROM dcr`).toArray()[0]!.n as number;
    const deleted = sql.exec(`SELECT count(*) AS n FROM dcr WHERE used IS NOT NULL AND used < ?`, before).toArray()[0]!.n as number;
    if (deleted) sql.exec(`DELETE FROM dcr WHERE used IS NOT NULL AND used < ?`, before);
    return { deleted, total };
  }

  /** Registers a client for a caller at `ip`; false past OAUTH.registrationsPerHour from that IP. */
  register(info: ClientInfo, ip: string): boolean {
    const now = Date.now();
    const sql = this.#sql;
    sql.exec(`DELETE FROM dcr WHERE used IS NULL AND registered < ?`, now - UNUSED_REGISTRATION_MS);
    if (!this.#count(ip, OAUTH.registrationsPerHour)) return false;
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

  /**
   * A CLI asks (POST /oauth/device_authorization): its device code's hash is `id`. Answers its user code, or null past
   * OAUTH.devicesPerHour from `ip`. Expired ones go.
   */
  startDevice(id: string, ask: DeviceAsk, ip: string): { userCode: string } | null {
    const now = Date.now();
    const sql = this.#sql;
    sql.exec(`DELETE FROM device WHERE until <= ?`, now);
    if (!this.#count(ip, OAUTH.devicesPerHour)) return null;
    for (;;) {
      const userCode = newUserCode();
      if (sql.exec(`SELECT 1 FROM device WHERE code = ?`, userCode).toArray().length) continue;
      sql.exec(`INSERT INTO device (id, code, ask, until) VALUES (?, ?, ?, ?)`, id, userCode, JSON.stringify(ask), now + OAUTH.deviceS * 1000);
      return { userCode };
    }
  }

  /** The device authorization a user code names, while it waits for the person: what it asked, its id and when it ends. */
  pendingDevice(userCode: string): { id: string; ask: DeviceAsk; until: number } | null {
    const row = this.#sql.exec(`SELECT id, ask, until FROM device WHERE code = ? AND state = 'pending' AND until > ?`, userCode, Date.now()).toArray()[0];
    return row ? { id: row.id as string, ask: JSON.parse(row.ask as string) as DeviceAsk, until: row.until as number } : null;
  }

  /** The person's answer: the grant they made, or none (Deny). False when it no longer waits (decided, or expired). */
  decideDevice(id: string, made: DeviceMade | null): boolean {
    const row = this.#sql.exec(`SELECT 1 FROM device WHERE id = ? AND state = 'pending' AND until > ?`, id, Date.now()).toArray()[0];
    if (!row) return false;
    this.#sql.exec(`UPDATE device SET state = ?, made = ? WHERE id = ?`, made ? "approved" : "denied", made ? JSON.stringify(made) : null, id);
    return true;
  }

  /**
   * The token endpoint asks after a device code (its hash, `id`) for `client`: still waiting, asked too soon after the
   * last time (slow_down), denied, gone, or approved with the grant made of it. Denied and approved answer once:
   * the code is spent.
   */
  pollDevice(id: string, client: string): DevicePoll {
    const now = Date.now();
    const row = this.#sql.exec(`SELECT ask, until, polled, state, made FROM device WHERE id = ?`, id).toArray()[0];
    if (!row || (row.until as number) <= now || (JSON.parse(row.ask as string) as DeviceAsk).client !== client) return { state: "expired" };
    if (row.state === "pending") {
      const soon = (row.polled as number) > now - (OAUTH.deviceIntervalS - 1) * 1000;
      this.#sql.exec(`UPDATE device SET polled = ? WHERE id = ?`, now, id);
      return { state: soon ? "slow_down" : "pending" };
    }
    if (row.state === "spent") return { state: "expired" };
    // Kept until it expires, so that againDevice can give it back.
    this.#sql.exec(`UPDATE device SET state = 'spent' WHERE id = ?`, id);
    return row.state === "approved" ? { state: "approved", made: JSON.parse(row.made as string) as DeviceMade } : { state: "denied" };
  }

  /** An approved code whose file can't make its tokens now: the next poll gets it again. */
  againDevice(id: string) {
    this.#sql.exec(`UPDATE device SET state = 'approved' WHERE id = ? AND state = 'spent' AND made IS NOT NULL`, id);
  }
}
