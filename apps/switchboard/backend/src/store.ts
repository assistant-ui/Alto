// Switchboard's file, in its SQLite: the connections (each with the id of its appOS connection, and its tool list as
// it was last read), and the log.
//
// Keys are appOS's: a connection's key or sign-in is sealed there, and the file keeps only the connection's id. A file
// made when Switchboard kept keys itself has them in a `key` column: opening it deletes them and the column, and each
// such connection waits to be connected again.
//
// Which tools agents get is the owner's (RFC-read-only-hints.md): a tool they turned off is a row of `tools_off`, and a
// connection they limited to read-only tools has `read_only` set.
//
// The log is the calls that passed through the file.
import { slugFor as slug } from "appos-statewire/slug";
import type { Tool } from "./upstream";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

type ConnectionStatus = "ok" | "error";

/** Whether the tool's server says it changes nothing (MCP's readOnlyHint). The server's claim: nothing checks it. */
export const isReadOnly = (t: Pick<Tool, "annotations">) => t.annotations?.readOnlyHint === true;

/**
 * Whether agents get a tool of `c`: the owner didn't turn it off, and when they limited the connection to read-only
 * tools, its server marks it read-only. A tool its server says nothing about counts as one that writes.
 */
export const isOn = (c: Pick<Connection, "limit">, t: Pick<Tool, "annotations">, off: boolean) => !off && (c.limit !== "read-only" || isReadOnly(t));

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
  /** "read-only": agents get only the tools its server marks read-only. Absent: every tool the owner didn't turn off. */
  limit?: "read-only";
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
    sql(`CREATE TABLE IF NOT EXISTS tools_off (slug TEXT NOT NULL, tool TEXT NOT NULL, PRIMARY KEY (slug, tool))`);
    const columns = new Set(sql(`PRAGMA table_info(connections)`).map((c) => String(c.name)));
    if (!columns.has("connection")) sql(`ALTER TABLE connections ADD COLUMN connection TEXT`);
    if (!columns.has("read_only")) sql(`ALTER TABLE connections ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0`);
    // A file from when Switchboard kept keys itself: the keys are deleted, never sent or moved anywhere. Each row
    // keeps its name, address and tools, has no appOS connection, and so reads as not connected.
    if (columns.has("key")) {
      sql(`UPDATE connections SET key = NULL`);
      sql(`ALTER TABLE connections DROP COLUMN key`);
    }
  }

  connections(): Connection[] {
    return this.#sql(`SELECT slug, name, url, connection, status, error, tools, read_only, added_at FROM connections ORDER BY added_at, slug`).map((r) => ({
      slug: String(r.slug),
      name: String(r.name),
      url: String(r.url),
      ...(r.connection != null && { connection: String(r.connection) }),
      status: r.status === "ok" ? "ok" : "error",
      ...(r.error != null && { error: String(r.error) }),
      tools: JSON.parse(String(r.tools)) as Tool[],
      ...(Number(r.read_only) === 1 && { limit: "read-only" as const }),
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
    this.#sql(`DELETE FROM tools_off WHERE slug = ?`, slug);
    return this.#sql(`DELETE FROM connections WHERE slug = ? RETURNING slug`, slug).length > 0;
  }

  /** The tools the owner turned off, by connection slug. They stay off through a new address or a new tool list. */
  off(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const r of this.#sql(`SELECT slug, tool FROM tools_off`)) {
      const slug = String(r.slug);
      if (!out.has(slug)) out.set(slug, new Set());
      out.get(slug)!.add(String(r.tool));
    }
    return out;
  }

  isOff(slug: string, tool: string): boolean {
    return this.#sql(`SELECT 1 FROM tools_off WHERE slug = ? AND tool = ?`, slug, tool).length > 0;
  }

  setOff(slug: string, tool: string, off: boolean): void {
    if (off) this.#sql(`INSERT INTO tools_off (slug, tool) VALUES (?, ?) ON CONFLICT DO NOTHING`, slug, tool);
    else this.#sql(`DELETE FROM tools_off WHERE slug = ? AND tool = ?`, slug, tool);
  }

  setLimit(slug: string, limit: "read-only" | undefined): void {
    this.#sql(`UPDATE connections SET read_only = ? WHERE slug = ?`, limit === "read-only" ? 1 : 0, slug);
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
