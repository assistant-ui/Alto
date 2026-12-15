// Switchboard's file, in its SQLite: the connections (each with the id of its appOS connection, and its tool list as
// it was last read), and the log.
//
// Keys are appOS's: a connection's key or sign-in is sealed there, and the file keeps only the connection's id. A file
// made when Switchboard kept keys itself has them in a `key` column: opening it deletes them and the column, and each
// such connection waits to be connected again.
//
// The log is the calls that passed through the file.
import { slugFor as slug } from "appos-statewire/slug";
import type { Tool } from "./upstream";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

type ConnectionStatus = "ok" | "error";

/** A connection as the page and agents see it: never a key. */
export type Connection = {
  slug: string;
  name: string;
  url: string;
  /** Its appOS connection's id, once it is connected. */
  connection?: string;
  status: ConnectionStatus;
  /** Why it failed, when it did. */
  error?: string;
  /** Its tools as last read, each as the connection describes it. */
  tools: Tool[];
  addedAt: number;
};

export type LogEntry = {
  id: number;
  kind: "call";
  connection: string;
  /** The tool called. */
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
const LOG_KEPT = 1000;
export const LOG_SHOWN = 100;
export const LOG_DETAIL_CHARS = 1000;
/** The most connections a file holds. */
export const MAX_CONNECTIONS = 50;
/** A connection's slug: lowercase letters, digits and dashes, unique in the file. */
const SLUG_CHARS = 32;

/** The slug for a connection's name, unique among `taken`: appOS's slug rule, as the workspace names files. */
export const slugFor = (name: string, taken: ReadonlySet<string>) => slug(name, taken, { max: SLUG_CHARS, fallback: "connection" });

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

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS connections (
      slug TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, connection TEXT,
      status TEXT NOT NULL, error TEXT, tools TEXT NOT NULL, added_at INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, connection TEXT NOT NULL, name TEXT NOT NULL,
      by TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL, ms INTEGER NOT NULL, detail TEXT NOT NULL)`);
    const columns = new Set(sql(`PRAGMA table_info(connections)`).map((c) => String(c.name)));
    if (!columns.has("connection")) sql(`ALTER TABLE connections ADD COLUMN connection TEXT`);
    // A file from when Switchboard kept keys itself: the keys are deleted, never sent or moved anywhere. Each row
    // keeps its name, address and tools, has no appOS connection, and so reads as not connected.
    if (columns.has("key")) {
      sql(`UPDATE connections SET key = NULL`);
      sql(`ALTER TABLE connections DROP COLUMN key`);
    }
  }

  connections(): Connection[] {
    return this.#sql(`SELECT slug, name, url, connection, status, error, tools, added_at FROM connections ORDER BY added_at, slug`).map((r) => ({
      slug: String(r.slug),
      name: String(r.name),
      url: String(r.url),
      ...(r.connection != null && { connection: String(r.connection) }),
      status: r.status === "ok" ? "ok" : "error",
      ...(r.error != null && { error: String(r.error) }),
      tools: JSON.parse(String(r.tools)) as Tool[],
      addedAt: Number(r.added_at),
    }));
  }

  add(c: { slug: string; name: string; url: string; connection?: string }): void {
    const now = Date.now();
    this.#sql(`INSERT INTO connections (slug, name, url, connection, status, tools, added_at) VALUES (?, ?, ?, ?, 'error', '[]', ?)`, c.slug, c.name, c.url, c.connection ?? null, now);
  }

  /**
   * A new URL, a new appOS connection, or both. A new URL without a new connection clears the connection: it was for
   * the old server.
   */
  change(slug: string, change: { url?: string; connection?: string }): void {
    if (change.url !== undefined) this.#sql(`UPDATE connections SET url = ?, connection = ? WHERE slug = ?`, change.url, change.connection ?? null, slug);
    else if (change.connection !== undefined) this.#sql(`UPDATE connections SET connection = ? WHERE slug = ?`, change.connection, slug);
  }

  read(slug: string, result: { tools: Tool[] } | { error: string }): void {
    if ("tools" in result) this.#sql(`UPDATE connections SET status = 'ok', error = NULL, tools = ? WHERE slug = ?`, JSON.stringify(result.tools), slug);
    else this.#sql(`UPDATE connections SET status = 'error', error = ? WHERE slug = ?`, result.error, slug);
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

  recent(): LogEntry[] {
    return this.#sql(`SELECT id, kind, connection, name, by, at, ok, ms, detail FROM log ORDER BY id DESC LIMIT ?`, LOG_SHOWN).map((r) => ({
      id: Number(r.id),
      kind: "call",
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
