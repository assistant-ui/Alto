/// <reference lib="es2025.iterator" />
// node:sqlite as a Durable Object's SQLite (ctx.storage.sql), for the code that runs Durable Object code off workerd: a
// host's box (box-entry.ts, which loads this file as it is, so it stays TypeScript Node can strip), the app stub
// (scripts/app-stub.mjs) and the bench. Where a Durable Object differs, so must this: it refuses a statement of more than
// 100 bound parameters ("too many SQL variables"; a query of 200 passed on plain node:sqlite and was a 500 on clone in
// workerd, AUI-449), it runs every statement in a query where node:sqlite runs the first alone, it hands back BLOBs as
// ArrayBuffer where node:sqlite hands back Uint8Array, and its cursor is read once, by next(), iteration, raw(),
// toArray() or one(). durableStorage is a whole ctx.storage: that sql, a kv and transactionSync.
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { Deserializer, Serializer } from "node:v8";

/** The most bound parameters a Durable Object's SQLite takes in one statement. */
const DO_MAX_BINDINGS = 100;

type Row = Record<string, unknown>;
interface Cursor extends Iterator<Row>, Iterable<Row> {
  toArray(): Row[];
  one(): Row;
  raw(): Iterator<unknown[]> & Iterable<unknown[]> & { toArray(): unknown[][] };
  readonly columnNames: string[];
  readonly rowsRead: number;
  readonly rowsWritten: number;
}
interface DurableSql {
  exec(query: string, ...bindings: unknown[]): Cursor;
}

interface KvListOptions {
  start?: string;
  startAfter?: string;
  end?: string;
  prefix?: string;
  reverse?: boolean;
  limit?: number;
}

/** A Durable Object's cursor over `rows` (each in `columnNames`' order): each row is read once, whichever way. */
function cursor(columnNames: string[], rows: unknown[][], rowsWritten: number): Cursor {
  let at = 0;
  const object = (row: unknown[]) => {
    const o: Row = {};
    for (let i = 0; i < columnNames.length; i++) o[columnNames[i]!] = row[i];
    return o;
  };
  const rest = () => rows.slice(at, (at = rows.length));
  const next = () => (at < rows.length ? { done: false as const, value: rows[at++]! } : { done: true as const, value: undefined });
  const raw = { next, toArray: rest, [Symbol.iterator]: () => raw };
  const self: Cursor = {
    next() {
      const r = next();
      return r.done ? r : { done: false, value: object(r.value) };
    },
    [Symbol.iterator]: () => self,
    toArray: () => rest().map(object),
    one() {
      // As a Durable Object's cursor: exactly one row, else an error.
      const left = rest();
      if (left.length !== 1) throw new Error(left.length ? "Expected exactly one result from SQL query, but got multiple results." : "Expected exactly one result from SQL query, but got no results.");
      return object(left[0]!);
    },
    raw: () => raw,
    columnNames,
    // Node's SQLite has no counter for rows visited. The numeric fallback counts result rows.
    rowsRead: rows.length,
    rowsWritten,
  };
  return self;
}

/** `db` as a Durable Object's `ctx.storage.sql`. `cache`: each query prepared once (the bench's statements are many). */
export function durableSql(db: DatabaseSync, opts: { cache?: boolean } = {}): DurableSql {
  const changes = db.prepare("SELECT total_changes() AS n");
  changes.setReadBigInts(true);
  const totalChanges = () => changes.get()!.n as bigint;
  const prepared = new Map<string, StatementSync>();
  const prepare = (query: string) => {
    if (!opts.cache) return db.prepare(query);
    let st = prepared.get(query);
    if (!st) prepared.set(query, (st = db.prepare(query)));
    return st;
  };
  return {
    exec(query: string, ...bindings: unknown[]) {
      if (bindings.length > DO_MAX_BINDINGS) throw new Error("too many SQL variables: SQLITE_ERROR");
      // Each statement runs in turn, and the cursor is the last one's; only it may have parameters. A statement's
      // sourceSQL is its own text, so what follows it is the rest of the query.
      let st = prepare(query);
      for (let rest = query.slice(st.sourceSQL.length); rest.trim(); rest = rest.slice(st.sourceSQL.length)) {
        if (st.expandedSQL !== st.sourceSQL) throw new Error("When executing multiple SQL statements in a single call, only the last statement can have parameters.");
        st.run();
        st = prepare(rest);
      }
      st.setReturnArrays(true);
      const columnNames = st.columns().map((c) => c.name);
      // Only the final statement belongs to the cursor. Its change in total_changes() includes writes with RETURNING.
      const before = totalChanges();
      const rows = st.all(...(bindings as never[])) as unknown as unknown[][];
      const rowsWritten = Number(totalChanges() - before);
      for (const row of rows) for (let i = 0; i < row.length; i++) if (row[i] instanceof Uint8Array) row[i] = (row[i] as Uint8Array).slice().buffer;
      return cursor(columnNames, rows, rowsWritten);
    },
  };
}

function decode<T>(bytes: Uint8Array): T {
  const d = new Deserializer(bytes);
  d.readHeader();
  return d.readValue() as T;
}

type KvRows = ReturnType<StatementSync["iterate"]>;
// This byte sorts after every UTF-8 key, including when appended to a prefix.
const KV_END = Buffer.from([0xff]);

class ListIterator<T> extends Iterator<[string, T]> {
  #rows: KvRows | undefined;
  #first: ReturnType<KvRows["next"]> | undefined;
  #invalidated = false;

  constructor(rows?: KvRows) {
    super();
    this.#rows = rows;
    // workerd positions the cursor at list() time. Later rows can reflect writes between calls to next().
    this.#first = rows?.next();
  }

  get [Symbol.toStringTag]() {
    return "ListIterator";
  }

  invalidate() {
    if (!this.#rows) return;
    this.#rows.return?.();
    this.#rows = undefined;
    this.#first = undefined;
    this.#invalidated = true;
  }

  next(): IteratorResult<[string, T]> {
    if (this.#invalidated)
      throw new Error(
        "kv.list() iterator was invalidated because a new call to kv.list() was started. Only one kv.list() iterator can exist at a time.",
      );
    const row = this.#first ?? this.#rows?.next();
    this.#first = undefined;
    if (!row || row.done) {
      this.#rows = undefined;
      return { done: true, value: undefined };
    }
    return {
      done: false,
      value: [row.value.key as string, decode<T>(row.value.value as Uint8Array)],
    };
  }
}

/**
 * `db` as a Durable Object's `ctx.storage`: its sql, its synchronous kv and transactionSync, which nests. The kv is kept
 * in `db`, in workerd's own table for it (_cf_KV), made here rather than at its first use, which a rolled-back transaction
 * would undo. A value is structured-cloned in V8's own format, as workerd keeps it (not Node's, which writes a typed array
 * its own way), so a Date or a Uint8Array comes back as one, and the file's kv reads the same in workerd.
 */
export function durableStorage(db: DatabaseSync) {
  const encode = (value: unknown) => {
    const s = new Serializer();
    s.writeHeader();
    s.writeValue(value);
    return s.releaseBuffer();
  };
  db.exec("CREATE TABLE IF NOT EXISTS _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID");
  const get = db.prepare("SELECT value FROM _cf_KV WHERE key = ?");
  const put = db.prepare("INSERT INTO _cf_KV VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const remove = db.prepare("DELETE FROM _cf_KV WHERE key = ?");
  let activeList: WeakRef<ListIterator<unknown>> | undefined;
  return {
    sql: durableSql(db),
    kv: {
      get: <T>(k: string) => {
        const row = get.get(k) as { value: Uint8Array } | undefined;
        return row ? decode<T>(row.value) : undefined;
      },
      list<T = unknown>(options?: KvListOptions): Iterable<[string, T]> {
        if (options != null && typeof options !== "object" && typeof options !== "function") {
          throw new TypeError(
            "Failed to execute 'list' on 'SyncKvStorage': parameter 1 is not of type 'ListOptions'.",
          );
        }
        const { start, startAfter, end, prefix, reverse, limit } = options ?? {};
        const numericLimit = limit === undefined ? -1 : +limit;
        const count = Number.isFinite(numericLimit) ? Math.trunc(numericLimit) : 0;
        if (count < -2147483648 || count > 2147483647)
          throw new TypeError(
            "Value out of range. Must be between -2147483648 and 2147483647 (inclusive).",
          );
        if (start !== undefined && startAfter !== undefined)
          throw new TypeError("list() cannot be called with both start and startAfter values.");
        if (limit !== undefined && count <= 0) throw new TypeError("List limit must be positive.");

        // Intersect the ranges in SQLite's UTF-8 byte order. Appending NUL steps past exactly one key.
        let lower = Buffer.from(start === undefined ? "" : `${start}`);
        if (startAfter !== undefined) lower = Buffer.from(`${startAfter}\0`);
        let upper = end === undefined ? KV_END : Buffer.from(`${end}`);
        if (prefix !== undefined && prefix !== "") {
          const bytes = Buffer.from(`${prefix}`);
          if (bytes.compare(lower) > 0) lower = bytes;
          const after = Buffer.concat([bytes, KV_END]);
          if (after.compare(upper) < 0) upper = after;
        }
        if (lower.compare(upper) >= 0) return new ListIterator<T>();

        activeList?.deref()?.invalidate();
        const query = db.prepare(
          `SELECT key, value FROM _cf_KV WHERE key >= CAST(? AS TEXT) AND key < CAST(? AS TEXT) ORDER BY key ${reverse ? "DESC" : "ASC"} LIMIT ?`,
        );
        const result = new ListIterator<T>(query.iterate(lower, upper, count));
        activeList = new WeakRef(result);
        return result;
      },
      put: (k: string, v: unknown) => void put.run(k, encode(v)),
      delete: (k: string) => Number(remove.run(k).changes) > 0,
    },
    // A savepoint, so one inside another rolls back only its own writes when it throws, as a Durable Object's does.
    // The outermost one rolls the whole transaction back rather than releasing it, which would commit (and count as a
    // change in the file's SQLite header, which a host reads to know the file changed).
    transactionSync<T>(fn: () => T): T {
      const outer = !db.isTransaction;
      db.exec("SAVEPOINT transaction_sync");
      try {
        const out = fn();
        db.exec("RELEASE transaction_sync");
        return out;
      } catch (e) {
        db.exec(outer ? "ROLLBACK" : "ROLLBACK TO transaction_sync; RELEASE transaction_sync");
        throw e;
      }
    },
  };
}
