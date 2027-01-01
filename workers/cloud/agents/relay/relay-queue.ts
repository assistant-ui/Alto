// A webhook relay's deliveries (relay.ts's HookRelay keeps them in its Durable Object's SQLite), over any SQL with
// Durable Object SQL's shape, so a test runs it on node:sqlite.
//
// A delivery waits for the host's pull until it is acknowledged. One the LiveWorker threw on, the host puts aside
// (later): the cloud gives it again after as long as it has waited so far (1 s, 2 s, 4 s, … up to
// RELAY_LIMITS.retryMaxMs), on its own clock, and the ones behind it come meanwhile. Its try a minute before keepMs runs
// out is its last (pulled with `last: true`): the host drops it if that throws too. Put-aside ones don't count toward
// RELAY_LIMITS.waiting, so a LiveWorker that keeps throwing never turns new webhooks away; they have a cap of their own
// (RELAY_LIMITS.aside), past which the oldest put aside is dropped, logged. Any delivery goes after keepMs, logged.
import { b64 } from "../../b64.ts";
import { RELAY_LIMITS } from "./relay-client.ts";

export interface RelaySql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[]; readonly rowsWritten: number };
}

/** A put-aside delivery's last try comes this long before keepMs runs out. */
const LAST_MS = 60_000;

const log = (event: string, count: number) => console.log(JSON.stringify({ src: "alto-cloud", event, count }));

type Limits = Record<"waiting" | "aside" | "keepMs" | "retryMaxMs", number>;

export class RelayQueue {
  private readonly sql: RelaySql;
  private readonly limits: Limits;
  private readonly name: string;
  /** `name`: what its log lines begin with. Another keeper has limits of its own (hook-queue.ts). */
  constructor(sql: RelaySql, limits: Limits = RELAY_LIMITS, name = "relay") {
    this.sql = sql;
    this.limits = limits;
    this.name = name;
    // `due`: put aside by the host (later), not given again before it.
    sql.exec(`CREATE TABLE IF NOT EXISTS deliveries (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, headers TEXT NOT NULL, body BLOB NOT NULL, due INTEGER)`);
    if (!sql.exec(`SELECT name FROM pragma_table_info('deliveries') WHERE name = 'due'`).toArray().length) sql.exec(`ALTER TABLE deliveries ADD COLUMN due INTEGER`);
    // `search`: the query the sender used ('' or '?…'); rows from before it read ''.
    if (!sql.exec(`SELECT name FROM pragma_table_info('deliveries') WHERE name = 'search'`).toArray().length) sql.exec(`ALTER TABLE deliveries ADD COLUMN search TEXT NOT NULL DEFAULT ''`);
  }

  /** A sender's delivery, or false when limits.waiting wait already (put-aside ones not counted). */
  add(headers: [string, string][], body: ArrayBuffer | Uint8Array, search = "", now = Date.now()): boolean {
    this.expire(now);
    if ((this.sql.exec(`SELECT count(*) AS n FROM deliveries WHERE due IS NULL`).toArray()[0]!.n as number) >= this.limits.waiting) return false;
    this.sql.exec(`INSERT INTO deliveries (at, headers, body, search) VALUES (?, ?, ?, ?)`, now, JSON.stringify(headers), body, search);
    return true;
  }

  /** Drops deliveries older than keepMs, and logs how many (webhooks lost: the host never took them). */
  expire(now = Date.now()) {
    const n = this.sql.exec(`DELETE FROM deliveries WHERE at < ?`, now - this.limits.keepMs).rowsWritten;
    if (n) log(`${this.name}-expired`, n);
  }

  /**
   * Up to 20 to give the host now, in order: not put aside, or put aside and due. A put-aside one given again is no
   * longer aside: the host acknowledges it, or puts it aside again.
   */
  ready(now = Date.now()): { seq: number; at: number; headers: [string, string][]; body: string; search: string; last?: true }[] {
    const found = this.sql
      .exec(`SELECT seq, at, headers, body, search FROM deliveries WHERE due IS NULL OR due <= ? ORDER BY seq LIMIT 20`, now)
      .toArray()
      .map((r) => {
        const at = r.at as number;
        const d = { seq: r.seq as number, at, headers: JSON.parse(r.headers as string) as [string, string][], body: b64(new Uint8Array(r.body as ArrayBuffer)), search: r.search as string };
        return now >= at + this.limits.keepMs - LAST_MS ? { ...d, last: true as const } : d;
      });
    for (const d of found) this.sql.exec(`UPDATE deliveries SET due = NULL WHERE seq = ? AND due IS NOT NULL`, d.seq);
    return found;
  }

  /** When there is one to give next: now when one waits, else when the first put aside is due; null when there is none. */
  nextAt(now = Date.now()): number | null {
    return this.sql.exec(`SELECT min(coalesce(due, ?)) AS at FROM deliveries`, now).toArray()[0]!.at as number | null;
  }

  /** The oldest delivery's arrival, or null: keepMs from it, the alarm drops it. */
  oldest(): number | null {
    return this.sql.exec(`SELECT min(at) AS at FROM deliveries`).toArray()[0]!.at as number | null;
  }

  /**
   * The host handed these to the LiveWorker (or gave up on them): each of `seqs`, and up to `upTo` (a host kit from
   * before acknowledges so) except those put aside since they were given: those it never took.
   */
  ack(upTo: number | undefined, seqs: number[] = []) {
    if (upTo !== undefined) this.sql.exec(`DELETE FROM deliveries WHERE seq <= ? AND due IS NULL`, upTo);
    for (const seq of seqs) this.sql.exec(`DELETE FROM deliveries WHERE seq = ?`, seq);
  }

  /** The LiveWorker threw on `seq`: it comes again after as long as it has waited, its last try before keepMs. */
  later(seq: number, now = Date.now()) {
    const at = this.sql.exec(`SELECT at FROM deliveries WHERE seq = ?`, seq).toArray()[0]?.at as number | undefined;
    if (at === undefined) return;
    const due = Math.min(now + Math.min(Math.max(now - at, 1000), this.limits.retryMaxMs), at + this.limits.keepMs - LAST_MS);
    this.sql.exec(`UPDATE deliveries SET due = ? WHERE seq = ?`, due, seq);
    const over = (this.sql.exec(`SELECT count(*) AS n FROM deliveries WHERE due IS NOT NULL`).toArray()[0]!.n as number) - this.limits.aside;
    if (over > 0) {
      this.sql.exec(`DELETE FROM deliveries WHERE seq IN (SELECT seq FROM deliveries WHERE due IS NOT NULL ORDER BY seq LIMIT ?)`, over);
      log(`${this.name}-aside-dropped`, over);
    }
  }
}
