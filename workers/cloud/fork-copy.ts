// A file's fork (AppRunner #forkCall): how its database gets from one LiveWorker's facet into another's. A file's history
// (history.ts) copies the same way, into a facet kept beside the file's own, and back.
//
// A LiveWorker's database is its facet's storage (SQLite and the KV API over it), which only code running as that
// facet can read. So the supervisor stops the app there and starts the same facet with the class below instead: the
// platform's own code, with no app code beside it. Nothing the app does can change what is copied, and the app writes
// nothing while it is (one snapshot). The new file's facet starts the same way, so none of the fork's code runs
// before its data is there.
//
// What is copied: every table, index, trigger and view the app made, every row, and the KV API's entries. Never the
// vault: _alto_oauth (_appos_oauth before the Alto rename), where the host keeps the file's sign-ins (runtime.ts),
// stays behind, and so does anything else of the platform's (_cf_*). What the app itself sealed (env.alto.sealKey()) is copied as bytes, and opens only under
// the same app's key.
//
// Limits: a virtual table (FTS5) is copied through the table itself, so a contentless one comes out empty; alarms the
// app set on its facet are not copied.

/** One table of a dump: how to make it and how to page its rows. */
export interface CopyTable {
  name: string;
  /** Its CREATE statement. */
  sql: string;
  /** The columns that are written (none generated or hidden). */
  columns: string[];
  /** Whether it has a rowid: its rows keep theirs, and are paged by it. */
  rowid: boolean;
}

export interface CopySchema {
  tables: CopyTable[];
  /** Indexes, triggers and views, made once the rows are in. */
  after: string[];
  /** sqlite_sequence's rows (AUTOINCREMENT counters). */
  sequences: [string, number][];
}

/** A page of rows (each [rowid?, ...columns]) or KV entries, and where the next one starts; none: that was the last. */
export interface CopyPage<T> {
  items: T[];
  next?: number | string;
}

/** The copier's methods, as the supervisor calls them on the facet's stub. */
export interface CopierStub {
  schema(): Promise<CopySchema>;
  rows(table: CopyTable, after?: number): Promise<CopyPage<unknown[]>>;
  entries(after?: string): Promise<CopyPage<[string, unknown]>>;
  create(schema: CopySchema): Promise<void>;
  insert(table: CopyTable, rows: unknown[][]): Promise<void>;
  put(entries: [string, unknown][]): Promise<void>;
  finish(schema: CopySchema): Promise<void>;
  /** The database's size in bytes. */
  size(): Promise<number>;
  /** Removes everything a copy has (never the vault), so that one can go in. */
  clear(): Promise<void>;
  /** After an older copy went in: what the file counted since is gone, so what remembers a place in it starts over. */
  rewound(): Promise<void>;
}

/** What a copy is read from, and what it goes into (copyDatabase). */
export type CopySource = Pick<CopierStub, "schema" | "rows" | "entries">;
export type CopySink = Pick<CopierStub, "create" | "insert" | "put" | "finish">;

/** The copier's class name in COPIER. */
export const COPIER_CLASS = "Copier";

/** Source of the copier's module. Plain JS: the Worker Loader runs it as it is. */
export const COPIER = String.raw`
import { DurableObject } from "cloudflare:workers";

// The platform's own tables in a facet's storage: never read, never written.
const skipped = (name) => name.startsWith("sqlite_") || name.startsWith("_cf_") || name === "_alto_oauth" || name === "_appos_oauth";
const q = (name) => '"' + name.replaceAll('"', '""') + '"';
const PAGE_BYTES = 4 * 1024 * 1024;
const PAGE_ROWS = 5000;
// The most values one statement takes in a Durable Object.
const PARAMS = 100;
const sizeOf = (v) => (typeof v === "string" ? v.length * 2 : v instanceof ArrayBuffer ? v.byteLength : 8);

export class Copier extends DurableObject {
  #all(query, ...params) {
    return this.ctx.storage.sql.exec(query, ...params).toArray();
  }

  schema() {
    const kinds = new Map(this.#all("SELECT name, type FROM pragma_table_list WHERE schema = 'main'").map((r) => [r.name, r.type]));
    const tables = [];
    const after = [];
    for (const m of this.#all("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid")) {
      if (skipped(m.name) || skipped(m.tbl_name) || !m.sql) continue;
      // An FTS table's shadow tables are made with it, and the runtime refuses writes to them.
      if (kinds.get(m.name) === "shadow" || kinds.get(m.tbl_name) === "shadow") continue;
      if (m.type !== "table") {
        after.push(m.sql);
        continue;
      }
      const columns = this.#all("SELECT name FROM pragma_table_xinfo(?) WHERE hidden = 0 ORDER BY cid", m.name).map((r) => r.name);
      let rowid = true;
      try {
        this.#all("SELECT rowid FROM " + q(m.name) + " LIMIT 0");
      } catch {
        rowid = false;
      }
      tables.push({ name: m.name, sql: m.sql, columns, rowid });
    }
    let sequences = [];
    try {
      sequences = this.#all("SELECT name, seq FROM sqlite_sequence").filter((r) => !skipped(r.name)).map((r) => [r.name, r.seq]);
    } catch {
      // No AUTOINCREMENT table: no sqlite_sequence.
    }
    return { tables, after, sequences };
  }

  // The read under way: the pages of a table come from one cursor, so a page never looks for its start again.
  #reading;

  rows(table, after) {
    if (skipped(table.name)) return { items: [] };
    let reading = this.#reading;
    // Not the page after the last one: this copier was started again meanwhile, or another table's turn came.
    if (!reading || reading.name !== table.name || reading.next !== after) {
      const cols = table.columns.map(q).join(", ");
      const cursor = table.rowid
        ? this.ctx.storage.sql.exec("SELECT rowid, " + cols + " FROM " + q(table.name) + " WHERE rowid > ? ORDER BY rowid", after ?? -9223372036854775807)
        : this.ctx.storage.sql.exec("SELECT " + cols + " FROM " + q(table.name) + " LIMIT -1 OFFSET ?", after ?? 0);
      this.#reading = reading = { name: table.name, rows: cursor.raw() };
    }
    const items = [];
    let bytes = 0;
    while (items.length < PAGE_ROWS && bytes < PAGE_BYTES) {
      const row = reading.rows.next();
      if (row.done) {
        this.#reading = undefined;
        return { items };
      }
      items.push(row.value);
      for (const v of row.value) bytes += sizeOf(v);
    }
    reading.next = table.rowid ? items[items.length - 1][0] : (after ?? 0) + items.length;
    return { items, next: reading.next };
  }

  async entries(after) {
    const found = await this.ctx.storage.list({ ...(after === undefined ? {} : { startAfter: after }), limit: 128 });
    const items = [...found];
    return items.length ? { items, next: items[items.length - 1][0] } : { items };
  }

  create(schema) {
    // The rows go in table by table, in pages: a row may name one that comes later.
    this.ctx.storage.sql.exec("PRAGMA foreign_keys = OFF");
    for (const t of schema.tables) if (!skipped(t.name)) this.ctx.storage.sql.exec(t.sql);
  }

  insert(table, rows) {
    if (skipped(table.name) || !rows.length) return;
    this.ctx.storage.sql.exec("PRAGMA foreign_keys = OFF");
    const cols = (table.rowid ? ["rowid", ...table.columns] : table.columns).map((c) => (c === "rowid" ? c : q(c)));
    const insert = "INSERT INTO " + q(table.name) + " (" + cols.join(", ") + ") VALUES ";
    const values = "(" + cols.map(() => "?").join(", ") + ")";
    // Many rows a statement: with one each, a file of many small rows took minutes.
    const most = Math.max(1, Math.floor(PARAMS / cols.length));
    const full = insert + Array(most).fill(values).join(", ");
    this.ctx.storage.transactionSync(() => {
      let at = 0;
      for (; at + most <= rows.length; at += most) this.ctx.storage.sql.exec(full, ...rows.slice(at, at + most).flat());
      for (; at < rows.length; at++) this.ctx.storage.sql.exec(insert + values, ...rows[at]);
    });
  }

  async put(entries) {
    if (entries.length) await this.ctx.storage.put(Object.fromEntries(entries));
  }

  finish(schema) {
    for (const sql of schema.after) this.ctx.storage.sql.exec(sql);
    for (const [name, seq] of schema.sequences) {
      if (skipped(name)) continue;
      this.ctx.storage.sql.exec("DELETE FROM sqlite_sequence WHERE name = ?", name);
      this.ctx.storage.sql.exec("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", name, seq);
    }
    this.ctx.storage.sql.exec("PRAGMA foreign_keys = ON");
  }

  size() {
    return this.ctx.storage.sql.databaseSize;
  }

  async clear() {
    this.ctx.storage.sql.exec("PRAGMA foreign_keys = OFF");
    const made = this.#all("SELECT m.type, m.name, m.tbl_name, l.type AS kind FROM sqlite_master m LEFT JOIN pragma_table_list l ON l.schema = 'main' AND l.name = m.name WHERE m.type <> 'index'")
      .filter((m) => !skipped(m.name) && !skipped(m.tbl_name));
    // Triggers and views first: one may name a table that is gone. An index goes with its table, a shadow table with its virtual one.
    const order = ["trigger", "view", "table"];
    this.ctx.storage.transactionSync(() => {
      for (const type of order) for (const m of made) if (m.type === type && m.kind !== "shadow") this.ctx.storage.sql.exec("DROP " + type + " IF EXISTS " + q(m.name));
    });
    for (;;) {
      const keys = [...(await this.ctx.storage.list({ limit: 128 })).keys()];
      if (!keys.length) return;
      await this.ctx.storage.delete(keys);
    }
  }

  rewound() {
    // The file's MCP events (@alto-os/sdk/statewire fileEvents): an agent's cursor from before may be past the events
    // there are now, and would skip the next ones. Under a new epoch it reads as lost, and the agent reads the file again.
    if (this.#all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mcp_events_kept'").length) {
      this.ctx.storage.sql.exec("UPDATE mcp_events_kept SET value = ? WHERE key = 'epoch'", crypto.randomUUID());
    }
  }
}
`;

/** Copies everything `from` holds into `to` (a facet that holds nothing yet): the schema, the rows page by page, the KV entries. */
export async function copyDatabase(from: CopySource, to: CopySink): Promise<{ tables: number; rows: number; entries: number }> {
  const schema = await from.schema();
  await to.create(schema);
  let rows = 0;
  for (const table of schema.tables) {
    for (let after: number | undefined; ; ) {
      const page = await from.rows(table, after);
      if (page.items.length) await to.insert(table, page.items);
      rows += page.items.length;
      if (page.next === undefined) break;
      after = page.next as number;
    }
  }
  let entries = 0;
  for (let after: string | undefined; ; ) {
    const page = await from.entries(after);
    if (page.items.length) await to.put(page.items);
    entries += page.items.length;
    if (page.next === undefined) break;
    after = page.next as string;
  }
  await to.finish(schema);
  return { tables: schema.tables.length, rows, entries };
}
