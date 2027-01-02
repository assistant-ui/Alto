// A file's fork (AppRunner #forkCall): how its database gets from one LiveWorker's facet into another's.
//
// A LiveWorker's database is its facet's storage (SQLite and the KV API over it), which only code running as that
// facet can read. So the supervisor stops the app there and starts the same facet with the class below instead: the
// platform's own code, with no app code beside it. Nothing the app does can change what is copied, and the app writes
// nothing while it is (one snapshot). The new file's facet starts the same way, so none of the fork's code runs
// before its data is there.
//
// What is copied: every table, index, trigger and view the app made, every row, and the KV API's entries, but for what
// SKIPPED below says: the platform's own, and what a person has there for themselves alone. What the app itself sealed
// (env.alto.sealKey()) is copied as bytes, and opens only under the same app's key.
//
// Every value arrives as it was. A Durable Object's SQL gives a JS number for an integer, which past 2^53 is another one,
// and binds one as a real, which a column with no type keeps. So such integers travel as text with a mark (CODE).
//
// Limits: a virtual table (FTS5) is copied through the table itself, so a contentless one comes out empty; alarms the
// app set on its facet are not copied.

/** Whether a backend's code names a private table (SKIPPED): written out there, never put together from parts. */
export const namesPrivate = (code: string): boolean => /_private_/i.test(code);

/** One table of a dump: how to make it, and what its rows hold. */
interface CopyTable {
  name: string;
  /** Its CREATE statement. */
  sql: string;
  /** What a row's values are, in order: the name to write each to, how to read it, and whether it may be coded (CODE). */
  values: { to: string; read: string; coded: boolean }[];
}

interface CopySchema {
  tables: CopyTable[];
  /** Indexes, triggers and views, made once the rows are in. */
  after: string[];
  /** sqlite_sequence's rows (AUTOINCREMENT counters), the number as text. */
  sequences: [string, string][];
}

/** A page of rows (each a table's values) or KV entries, and which comes next; none: that was the last. */
interface CopyPage<T> {
  items: T[];
  next?: number | string;
}

/** The copier's methods, as the supervisor calls them on the facet's stub. */
export interface CopierStub {
  /** Sealed sign-ins left by an older host, for permanent deletion only. */
  legacySignIns(): Promise<unknown[]>;
  schema(): Promise<CopySchema>;
  rows(table: CopyTable, page?: number): Promise<CopyPage<unknown[]>>;
  entries(after?: string): Promise<CopyPage<[string, unknown]>>;
  create(schema: CopySchema): Promise<void>;
  /** Named so that a runner of another version, which reads and writes rows its own way, refuses a fork's rather than mix them up. */
  write(table: CopyTable, rows: unknown[][]): Promise<void>;
  put(entries: [string, unknown][]): Promise<void>;
  finish(schema: CopySchema): Promise<void>;
  /** The database's size in bytes. */
  size(): Promise<number>;
  /** Deletes what is there for the person `user` alone (SKIPPED), by their id in the app: how many rows, and how many such tables it couldn't do. */
  forget(user: string): Promise<{ rows: number; left: number }>;
  /** Deletes what is there for anybody but the people `known`, by their ids in the app: after a restore, those whose account went since. */
  forgetOthers(known: string[]): Promise<{ rows: number; left: number }>;
  /** Whether anybody but `user` has something in a private table: that they do, not who or how much. */
  others(user: string): Promise<boolean>;
}

/** What a copy is read from, and what it goes into (copyDatabase). */
type CopySource = Pick<CopierStub, "schema" | "rows" | "entries">;
export type CopySink = Pick<CopierStub, "create" | "write" | "put" | "finish">;

/** The copier's class name in COPIER. */
export const COPIER_CLASS = "Copier";

/**
 * What is in no copy of a file, neither a fork (this) nor a download (export.ts). This is the one place that says it:
 *
 * - The platform's own tables in a facet's storage: _alto_oauth (_appos_oauth before the Alto rename), where the host kept
 *   the file's sign-ins until it took them out of there (runtime/facet/oauth.ts), and Cloudflare's and SQLite's. A file's
 *   sign-ins are its supervisor's now, and nothing of a supervisor's is copied.
 * - Private tables: those named _private_…, in any case. Such a table holds what each person on the file has for themselves
 *   alone, and its app gives it to nobody else. The file's owner gets these copies, so it isn't in them.
 *   Which apps have some, as of Dec 28, 2026 (the runbooks point here): Forge alone, for changes that aren't committed yet
 *   (apps/codestorage/backend/drafts.ts). Each device of the person's has a copy in its browser, which we can't delete: it is
 *   shown to nobody else, and goes once that browser opens the repository after they committed or discarded it.
 *
 * What a private table keeps to: its name is written out in the app's code (namesPrivate), it has a column named "user", the
 * person's id as the app knows them, and no trigger is on it or names it. A row under a person is work of theirs: none is left
 * without any. One under "" is nobody's, the app's own note, which a restore may take. By that column the platform, in the files that ran such code,
 * - deletes a person's rows itself: as their account goes, whether they are on the file or were, in Trash too (app-runner.ts
 *   #forgetPrivate), and as a restore brings back rows of somebody whose account went since (platformRestored);
 * - tells a file's owner, before it is deleted for good, that others have work in it (#othersWork).
 * For our own apps for now: not in the reference, and no promise to anybody else's.
 */
export const SKIPPED = String.raw`const isPrivate = (name) => name.toLowerCase().startsWith("_private_");
const skipped = (name) => isPrivate(name) || name.startsWith("sqlite_") || name.startsWith("_cf_") || name === "_alto_oauth" || name === "_appos_oauth";`;

/**
 * How a table's rows keep their rowid in a copy (COPIER's, and the download's in export.ts): the name to read and write
 * it by, or undefined where a column is the rowid (INTEGER PRIMARY KEY, which has no index of its own), the table has none
 * (WITHOUT ROWID), its columns take every name for it, or they are 100, the most a table may have and a statement takes.
 */
export const ROWID = String.raw`const rowidOf = (sql, table, columns) => {
  const key = columns.filter((c) => c.pk);
  if (key.length === 1 && key[0].type.toUpperCase() === "INTEGER" && !sql.exec("SELECT 1 FROM pragma_index_list(?) WHERE origin = 'pk'", table).toArray().length) return undefined;
  const rowid = ["rowid", "_rowid_", "oid"].find((n) => !columns.some((c) => c.name.toLowerCase() === n));
  if (!rowid || columns.length >= 100) return undefined;
  try {
    sql.exec("SELECT " + rowid + ' FROM "' + table.replaceAll('"', '""') + '" LIMIT 0').toArray();
    return rowid;
  } catch {
    return undefined;
  }
};`;

/** Source of the copier's module. Plain JS: the Worker Loader runs it as it is. */
export const COPIER = String.raw`
import { DurableObject } from "cloudflare:workers";

${SKIPPED}
${ROWID}
const q = (name) => '"' + name.replaceAll('"', '""') + '"';
const PAGE_BYTES = 4 * 1024 * 1024;
const PAGE_ROWS = 5000;
// The most values one statement takes in a Durable Object.
const PARAMS = 100;
const sizeOf = (v) => (typeof v === "string" ? v.length * 2 : v instanceof ArrayBuffer ? v.byteLength : 8);
// At least what a KV value, any that can be cloned, weighs on its way. A view brings its whole buffer.
const weigh = (v, seen = new Set()) => {
  if (typeof v !== "object" || v === null) return sizeOf(v);
  if (seen.has(v)) return 8;
  seen.add(v);
  if (v instanceof ArrayBuffer) return v.byteLength;
  if (ArrayBuffer.isView(v)) return v.buffer.byteLength;
  let bytes = 16;
  if (v instanceof Error) bytes += 2 * (v.message.length + (v.stack ?? "").length);
  for (const x of v instanceof Map ? [...v.keys(), ...v.values()] : v instanceof Set ? v : [...Object.keys(v), ...Object.values(v)]) bytes += weigh(x, seen);
  return bytes;
};

// How a value that JS or its binding would change travels: this character, then "i" and an integer's digits, or "t" and
// a text that itself starts with it.
const CODE = String.fromCharCode(1);
const integer = (c) => "char(1) || 'i' || " + c;
const SAFE = "BETWEEN -9007199254740991 AND 9007199254740991";
const PLAIN = { coded: false, read: (c) => c };
const reading = (type, strict) => {
  const t = type.toUpperCase();
  const untyped = strict ? t === "ANY" : t === "" || (t.includes("BLOB") && !t.includes("INT"));
  // By SQLite's rules for a column's affinity: no integer stays one in a text or a real column.
  if (!untyped && !t.includes("INT") && /CHAR|CLOB|TEXT|REAL|FLOA|DOUB/.test(t)) return PLAIN;
  if (strict && t === "BLOB") return PLAIN;
  return {
    coded: true,
    read: (c) => "CASE typeof(" + c + ") WHEN 'integer' THEN " + (untyped ? integer(c) : "iif(" + c + " " + SAFE + ", " + c + ", " + integer(c) + ")")
      + " WHEN 'text' THEN iif(unicode(" + c + ") = 1, char(1) || 't' || " + c + ", " + c + ") ELSE " + c + " END",
  };
};

export class Copier extends DurableObject {
  #all(query, ...params) {
    return this.ctx.storage.sql.exec(query, ...params).toArray();
  }

  // As in facet/oauth.ts, but only the tokens needed for revocation. The file is about to go.
  legacySignIns() {
    const rows = [];
    for (const table of ["_alto_oauth", "_appos_oauth"]) {
      if (!this.#all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length) continue;
      rows.push(...this.#all("SELECT name, value, at FROM " + table + " WHERE name GLOB 'tokens:*' AND length(name) <= 512 AND length(value) <= 16384 ORDER BY at DESC, name LIMIT ?", 200 - rows.length));
    }
    return rows;
  }

  schema() {
    const kinds = new Map(this.#all("SELECT name, type, strict FROM pragma_table_list WHERE schema = 'main'").map((r) => [r.name, r]));
    const tables = [];
    const after = [];
    for (const m of this.#all("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid")) {
      if (skipped(m.name) || skipped(m.tbl_name) || !m.sql) continue;
      // An FTS table's shadow tables are made with it, and the runtime refuses writes to them.
      if (kinds.get(m.name)?.type === "shadow" || kinds.get(m.tbl_name)?.type === "shadow") continue;
      if (m.type !== "table") {
        after.push(m.sql);
        continue;
      }
      const columns = this.#all("SELECT name, type, pk FROM pragma_table_xinfo(?) WHERE hidden = 0 ORDER BY cid", m.name);
      const values = columns.map((c) => {
        const { coded, read } = reading(c.type, kinds.get(m.name)?.strict === 1);
        return { to: q(c.name), read: read(q(c.name)), coded };
      });
      const rowid = rowidOf(this.ctx.storage.sql, m.name, columns);
      if (rowid) values.unshift({ to: rowid, read: "iif(" + rowid + " " + SAFE + ", " + rowid + ", " + integer(rowid) + ")", coded: true });
      tables.push({ name: m.name, sql: m.sql, values });
    }
    let sequences = [];
    try {
      sequences = this.#all("SELECT name, CAST(seq AS TEXT) AS seq FROM sqlite_sequence").filter((r) => !skipped(r.name)).map((r) => [r.name, r.seq]);
    } catch {
      // No AUTOINCREMENT table: no sqlite_sequence.
    }
    return { tables, after, sequences };
  }

  // The read under way: the pages of a table come from one cursor, so a page never looks for its start again.
  #reading;

  rows(table, page = 0) {
    if (skipped(table.name)) return { items: [] };
    if (page === 0) this.#reading = { name: table.name, page, rows: this.ctx.storage.sql.exec("SELECT " + table.values.map((v) => v.read).join(", ") + " FROM " + q(table.name)).raw() };
    const reading = this.#reading;
    if (reading?.name !== table.name || reading.page !== page) throw new Error("This copy was cut off.");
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
    return { items, next: ++reading.page };
  }

  // By their bytes, as rows are: a value may be 2 MB, and one call carries 32 MB.
  entries(after) {
    const items = [];
    let bytes = 0;
    for (const [key, value] of this.ctx.storage.kv.list(after === undefined ? {} : { startAfter: after })) {
      items.push([key, value]);
      bytes += weigh(key) + weigh(value);
      if (items.length >= PAGE_ROWS || bytes >= PAGE_BYTES) return { items, next: key };
    }
    return { items };
  }

  create(schema) {
    // The rows go in table by table, in pages: a row may name one that comes later.
    this.ctx.storage.sql.exec("PRAGMA foreign_keys = OFF");
    for (const t of schema.tables) if (!skipped(t.name)) this.ctx.storage.sql.exec(t.sql);
  }

  write(table, rows) {
    if (skipped(table.name) || !rows.length) return;
    this.ctx.storage.sql.exec("PRAGMA foreign_keys = OFF");
    const insert = "INSERT INTO " + q(table.name) + " (" + table.values.map((v) => v.to).join(", ") + ") VALUES ";
    const coded = table.values.flatMap((v, i) => (v.coded ? [i] : []));
    // Many rows a statement: with one each, a file of many small rows took minutes. Those of one statement have their
    // integers in the same places.
    const most = Math.max(1, Math.floor(PARAMS / table.values.length));
    const one = table.values.map(() => "?");
    let marks = "";
    let values = "(" + one.join(", ") + ")";
    let full = insert + Array(most).fill(values).join(", ");
    let batch = [];
    const flush = () => {
      if (batch.length === most) this.ctx.storage.sql.exec(full, ...batch.flat());
      else if (batch.length) this.ctx.storage.sql.exec(insert + Array(batch.length).fill(values).join(", "), ...batch.flat());
      batch = [];
    };
    this.ctx.storage.transactionSync(() => {
      for (const row of rows) {
        let mine = "";
        for (const i of coded) {
          const v = row[i];
          if (typeof v !== "string" || v[0] !== CODE) continue;
          if (v[1] === "i") mine += i + ",";
          row[i] = v.slice(2);
        }
        if (mine !== marks) {
          flush();
          marks = mine;
          const at = mine.split(",");
          values = "(" + one.map((p, i) => (at.includes(String(i)) ? "CAST(? AS INTEGER)" : p)).join(", ") + ")";
          full = insert + Array(most).fill(values).join(", ");
        }
        batch.push(row);
        if (batch.length === most) flush();
      }
      flush();
    });
  }

  put(entries) {
    for (const [key, value] of entries) this.ctx.storage.kv.put(key, value);
  }

  finish(schema) {
    for (const sql of schema.after) this.ctx.storage.sql.exec(sql);
    for (const [name, seq] of schema.sequences) {
      if (skipped(name)) continue;
      this.ctx.storage.sql.exec("DELETE FROM sqlite_sequence WHERE name = ?", name);
      this.ctx.storage.sql.exec("INSERT INTO sqlite_sequence (name, seq) VALUES (?, CAST(? AS INTEGER))", name, seq);
    }
    this.ctx.storage.sql.exec("PRAGMA foreign_keys = ON");
  }

  size() {
    return this.ctx.storage.sql.databaseSize;
  }

  forget(user) {
    return this.#forget((u) => u === user);
  }

  forgetOthers(known) {
    const people = new Set(known);
    return this.#forget((u) => !people.has(u));
  }

  others(user) {
    return this.#all("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type <> 'shadow' AND type <> 'view'").some(({ name }) => {
      // One with no such column says nothing of people. What can't be read throws: no answer is not a no.
      if (!isPrivate(name) || !this.#hasUser(name)) return false;
      return this.#all("SELECT 1 FROM " + q(name) + " WHERE user IS NOT NULL AND user <> '' AND user <> ? LIMIT 1", user).length > 0;
    });
  }

  #hasUser(name) {
    return this.#all("SELECT 1 FROM pragma_table_xinfo(?) WHERE name = 'user' COLLATE NOCASE", name).length > 0;
  }

  // One statement a person: a list of all of them could be more values than a statement takes.
  #forget(goes) {
    let rows = 0;
    let left = 0;
    for (const { name } of this.#all("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type <> 'shadow' AND type <> 'view'")) {
      if (!isPrivate(name)) continue;
      // Any app can name a table so. One with no such column, or whose own trigger fails, keeps nobody's account from going.
      try {
        if (!this.#hasUser(name)) throw new Error("No user column.");
        rows += this.ctx.storage.transactionSync(() => {
          let n = 0;
          for (const { of: user } of this.#all("SELECT DISTINCT user AS of FROM " + q(name))) if (goes(user)) n += this.#all("DELETE FROM " + q(name) + " WHERE user IS ? RETURNING 1", user).length;
          return n;
        });
      } catch {
        left++;
      }
    }
    return { rows, left };
  }
}
`;

/** Copies everything `from` holds into `to` (a facet that holds nothing yet): the schema, the rows page by page, the KV entries. */
export async function copyDatabase(from: CopySource, to: CopySink): Promise<{ tables: number; rows: number; entries: number }> {
  const schema = await from.schema();
  await to.create(schema);
  let rows = 0;
  for (const table of schema.tables) {
    for (let next: number | undefined = 0; next !== undefined; ) {
      const page: CopyPage<unknown[]> = await from.rows(table, next);
      if (page.items.length) await to.write(table, page.items);
      rows += page.items.length;
      next = page.next as number | undefined;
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
