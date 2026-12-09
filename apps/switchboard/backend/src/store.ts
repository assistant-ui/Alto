// Switchboard's file, in its SQLite: the connections (each with the id of its appOS connection, and its tool list as
// it was last read), and the log.
//
// Keys are appOS's: a connection's key or sign-in is sealed there, and the file keeps only the connection's id. A file
// made when Switchboard kept keys itself still has them in a `key` column, which nothing sends anywhere: the owner
// moves them to appOS (`heldKeys`, `moved`) or deletes them (`dropHeldKeys`), and the column goes with the last one.
//
// The log is one table for everything that passes through the file: v1 writes `call` entries; incoming events from
// connections will be `event` entries in the same table (the event half).
import type { Tool } from "./upstream";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

export type ConnectionStatus = "ok" | "error";

/** A connection as the page and agents see it: never a key. */
export type Connection = {
  slug: string;
  name: string;
  url: string;
  /** Its appOS connection's id, once it is connected. */
  connection?: string;
  /** Whether the file still keeps a key for it, from when Switchboard kept keys. */
  heldKey: boolean;
  status: ConnectionStatus;
  /** Why it failed, when it did. */
  error?: string;
  /** Its tools as last read, each as the connection describes it. */
  tools: Tool[];
  /** When its tools were last read (ms). */
  readAt?: number;
  addedAt: number;
};

export type LogEntry = {
  id: number;
  kind: "call" | "event";
  connection: string;
  /** The tool called (or, later, the event's name). */
  name: string;
  /** Who: the person behind the agent that called. */
  by: string;
  at: number;
  ok: boolean;
  ms: number;
  /** The arguments, as JSON cut to LOG_DETAIL_CHARS, then the error when it failed. */
  detail: string;
};

/** How many log entries a file keeps, and how many the page shows. */
export const LOG_KEPT = 1000;
export const LOG_SHOWN = 100;
export const LOG_DETAIL_CHARS = 1000;
/** The most connections a file holds. */
export const MAX_CONNECTIONS = 50;
/** A connection's slug: lowercase letters, digits and dashes, unique in the file. */
export const SLUG_CHARS = 32;

/** The slug for a connection's name, unique among `taken` (appOS's workspace rule: cloud/workspace.ts slugFor). */
export function slugFor(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, SLUG_CHARS)
      .replace(/-+$/, "") || "connection";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, SLUG_CHARS - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** A connection's URL: https, with no credentials or fragment. */
export function parseConnectionUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:") return undefined;
  if (url.username || url.password || url.hash) return undefined;
  return url.href;
}

export class Store {
  readonly #sql: Sql;
  /** Whether the connections table has the `key` column of a file made when Switchboard kept keys. */
  #keyColumn: boolean;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS connections (
      slug TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, connection TEXT,
      status TEXT NOT NULL, error TEXT, tools TEXT NOT NULL, read_at INTEGER, added_at INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, connection TEXT NOT NULL, name TEXT NOT NULL,
      by TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL, ms INTEGER NOT NULL, detail TEXT NOT NULL)`);
    const columns = new Set(sql(`PRAGMA table_info(connections)`).map((c) => String(c.name)));
    if (!columns.has("connection")) sql(`ALTER TABLE connections ADD COLUMN connection TEXT`);
    this.#keyColumn = columns.has("key");
  }

  connections(): Connection[] {
    const held = this.#keyColumn ? "key IS NOT NULL" : "0";
    return this.#sql(`SELECT slug, name, url, connection, ${held} AS held_key, status, error, tools, read_at, added_at FROM connections ORDER BY added_at, slug`).map((r) => ({
      slug: String(r.slug),
      name: String(r.name),
      url: String(r.url),
      ...(r.connection != null && { connection: String(r.connection) }),
      heldKey: Boolean(r.held_key),
      status: r.status === "ok" ? "ok" : "error",
      ...(r.error != null && { error: String(r.error) }),
      tools: JSON.parse(String(r.tools)) as Tool[],
      ...(r.read_at != null && { readAt: Number(r.read_at) }),
      addedAt: Number(r.added_at),
    }));
  }

  /** The id of the connection's appOS connection, when it has one. */
  connectionOf(slug: string): string | undefined {
    const [row] = this.#sql(`SELECT connection FROM connections WHERE slug = ?`, slug);
    return row?.connection == null ? undefined : String(row.connection);
  }

  add(c: { slug: string; name: string; url: string; connection?: string }, now = Date.now()): void {
    this.#sql(`INSERT INTO connections (slug, name, url, connection, status, tools, added_at) VALUES (?, ?, ?, ?, 'error', '[]', ?)`, c.slug, c.name, c.url, c.connection ?? null, now);
  }

  /**
   * A new URL, a new appOS connection, or both. A new URL without a new connection clears the connection: it was for
   * the old server. Either one also clears a key the file still kept for the row: that key was for what it replaces.
   */
  change(slug: string, change: { url?: string; connection?: string }): void {
    if (change.url !== undefined) this.#sql(`UPDATE connections SET url = ?, connection = ? WHERE slug = ?`, change.url, change.connection ?? null, slug);
    else if (change.connection !== undefined) this.#sql(`UPDATE connections SET connection = ? WHERE slug = ?`, change.connection, slug);
    else return;
    if (this.#keyColumn) this.#sql(`UPDATE connections SET key = NULL WHERE slug = ?`, slug);
  }

  /** The keys the file still keeps, each with where it goes: none in a file without the old column. */
  heldKeys(): { slug: string; name: string; url: string; key: string }[] {
    if (!this.#keyColumn) return [];
    return this.#sql(`SELECT slug, name, url, key FROM connections WHERE key IS NOT NULL ORDER BY added_at, slug`).map((r) => ({ slug: String(r.slug), name: String(r.name), url: String(r.url), key: String(r.key) }));
  }

  /** The row's key is appOS's now, as `connection`: the file keeps the id and forgets the key. */
  moved(slug: string, connection: string): void {
    this.#sql(`UPDATE connections SET connection = ?${this.#keyColumn ? ", key = NULL" : ""} WHERE slug = ?`, connection, slug);
  }

  /** Deletes every key the file still keeps, and the column that held them. Answers how many keys it deleted. */
  dropHeldKeys(): number {
    if (!this.#keyColumn) return 0;
    const dropped = this.#sql(`UPDATE connections SET key = NULL WHERE key IS NOT NULL RETURNING slug`).length;
    this.#sql(`ALTER TABLE connections DROP COLUMN key`);
    this.#keyColumn = false;
    return dropped;
  }

  read(slug: string, result: { tools: Tool[] } | { error: string }, now = Date.now()): void {
    if ("tools" in result) this.#sql(`UPDATE connections SET status = 'ok', error = NULL, tools = ?, read_at = ? WHERE slug = ?`, JSON.stringify(result.tools), now, slug);
    else this.#sql(`UPDATE connections SET status = 'error', error = ?, read_at = ? WHERE slug = ?`, result.error, now, slug);
  }

  remove(slug: string): boolean {
    return this.#sql(`DELETE FROM connections WHERE slug = ? RETURNING slug`, slug).length > 0;
  }

  log(entry: Omit<LogEntry, "id">): LogEntry {
    const [row] = this.#sql(
      `INSERT INTO log (kind, connection, name, by, at, ok, ms, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      entry.kind, entry.connection, entry.name, entry.by, entry.at, entry.ok ? 1 : 0, entry.ms, entry.detail,
    );
    const id = Number(row!.id);
    this.#sql(`DELETE FROM log WHERE id <= ?`, id - LOG_KEPT);
    return { id, ...entry };
  }

  recent(limit = LOG_SHOWN): LogEntry[] {
    return this.#sql(`SELECT id, kind, connection, name, by, at, ok, ms, detail FROM log ORDER BY id DESC LIMIT ?`, limit).map((r) => ({
      id: Number(r.id),
      kind: r.kind === "event" ? "event" : "call",
      connection: String(r.connection),
      name: String(r.name),
      by: String(r.by),
      at: Number(r.at),
      ok: Boolean(r.ok),
      ms: Number(r.ms),
      detail: String(r.detail),
    }));
  }
}
