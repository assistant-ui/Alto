/// <reference lib="es2024.promise" />
/// <reference lib="es2025.iterator" />
// node:sqlite as a Durable Object's SQLite (ctx.storage.sql), for the code that runs Durable Object code off workerd: a
// host's box (box-entry.ts, which loads this file as it is, so it stays TypeScript Node can strip), the app stub
// (scripts/app-stub.mjs) and the bench. Where a Durable Object differs, so must this: it refuses a statement of more than
// 100 bound parameters ("too many SQL variables"; a query of 200 passed on plain node:sqlite and was a 500 on clone in
// workerd, AUI-449), it runs every statement in a query where node:sqlite runs the first alone, it hands back BLOBs as
// ArrayBuffer where node:sqlite hands back Uint8Array, its errors name SQLite's code in their message, and its cursor is
// read once, by next(), iteration, raw(), toArray() or one(). durableStorage is a ctx.storage: that sql, a kv and
// transactionSync, with the writes of one turn in one commit (writeTurns). durableCtx is the ctx around it.
import { constants, type DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import { isAnyArrayBuffer } from "node:util/types";
import { Deserializer, Serializer } from "node:v8";

/** The most bound parameters a Durable Object's SQLite takes in one statement. */
const DO_MAX_BINDINGS = 100;

/** SQLite's names for its primary result codes, and for the extended ones of a constraint and an unknown collation. */
const SQLITE_CODES: Record<number, string> = {
  1: "ERROR", 2: "INTERNAL", 3: "PERM", 4: "ABORT", 5: "BUSY", 6: "LOCKED", 7: "NOMEM", 8: "READONLY", 9: "INTERRUPT",
  10: "IOERR", 11: "CORRUPT", 12: "NOTFOUND", 13: "FULL", 14: "CANTOPEN", 15: "PROTOCOL", 16: "EMPTY", 17: "SCHEMA",
  18: "TOOBIG", 19: "CONSTRAINT", 20: "MISMATCH", 21: "MISUSE", 22: "NOLFS", 23: "AUTH", 24: "FORMAT", 25: "RANGE",
  26: "NOTADB", 257: "ERROR_MISSING_COLLSEQ", 275: "CONSTRAINT_CHECK", 531: "CONSTRAINT_COMMITHOOK",
  787: "CONSTRAINT_FOREIGNKEY", 1043: "CONSTRAINT_FUNCTION", 1299: "CONSTRAINT_NOTNULL", 1555: "CONSTRAINT_PRIMARYKEY",
  1811: "CONSTRAINT_TRIGGER", 2067: "CONSTRAINT_UNIQUE", 2323: "CONSTRAINT_VTAB", 2579: "CONSTRAINT_ROWID",
  2835: "CONSTRAINT_PINNED", 3091: "CONSTRAINT_DATATYPE",
};

/** What `run` returns; an error of SQLite's is thrown as workerd's, its code named in the message and not a property. */
function naming<T>(run: () => T): T {
  try {
    return run();
  } catch (e) {
    // Node's errcode is the extended code, and its low byte the primary one.
    const { message, errcode = 0 } = e as Error & { errcode?: number };
    const code = SQLITE_CODES[errcode & 0xff];
    if (!code) throw e;
    const extended = errcode > 0xff && SQLITE_CODES[errcode];
    throw new Error(`${message}: SQLITE_${code}${extended ? ` (extended: SQLITE_${extended})` : ""}`);
  }
}

type Row = Record<string, unknown>;
interface Cursor extends Iterator<Row>, Iterable<Row>, Disposable {
  [Symbol.iterator](): RawIterator<Row>;
  toArray(): Row[];
  one(): Row;
  close(): void;
  raw(): RawIterator<unknown[]>;
  readonly columnNames: string[];
  readonly rowsRead: number;
  readonly rowsWritten: number;
}
interface DurableSql {
  exec(query: string, ...bindings: unknown[]): Cursor;
  readonly databaseSize: number;
}

interface KvListOptions {
  start?: string;
  startAfter?: string;
  end?: string;
  prefix?: string;
  reverse?: boolean;
  limit?: number;
}

// Workerd has these on every iterator, including the ones returned by the native helpers.
const iteratorHelpers = {
  join(this: IteratorObject<unknown>, separator?: string) {
    let sep: string;
    try {
      sep = separator === undefined ? "," : `${separator}`;
    } catch (e) {
      this.return?.();
      throw e;
    }
    return this.reduce<string>((out, value, i) => `${out}${i ? sep : ""}${value ?? ""}`, "");
  },

  includes<T>(this: IteratorObject<T>, value: T, skip = 0) {
    if (!Number.isInteger(skip) && skip !== Infinity && skip !== -Infinity) {
      this.return?.();
      throw new TypeError("skippedElements argument must be undefined or an integer");
    }
    if (skip < 0) {
      this.return?.();
      throw new RangeError(`${skip} must be positive`);
    }
    return this.some((item, i) => i >= skip && (item === value || Object.is(item, value)));
  },
};
for (const [name, value] of Object.entries(iteratorHelpers)) {
  if (!(name in Iterator.prototype))
    Object.defineProperty(Iterator.prototype, name, { value, writable: true, configurable: true });
}

// Keep the extra types local to storage, including the iterators returned by native helpers.
interface StorageIterator<T> extends IteratorObject<T, undefined> {
  [Symbol.iterator](): StorageIterator<T>;
  map<U>(fn: (value: T, index: number) => U): StorageIterator<U>;
  filter<S extends T>(fn: (value: T, index: number) => value is S): StorageIterator<S>;
  filter(fn: (value: T, index: number) => unknown): StorageIterator<T>;
  take(limit: number): StorageIterator<T>;
  drop(count: number): StorageIterator<T>;
  flatMap<U>(fn: (value: T, index: number) => Iterator<U> | Iterable<U>): StorageIterator<U>;
  join(separator?: string): string;
  includes(value: T, skip?: number): boolean;
}
const StorageIterator = Iterator as unknown as abstract new <T>() => StorageIterator<T>;

class RawIterator<T> extends StorageIterator<T> {
  next: () => IteratorResult<T, undefined>;

  constructor(next: () => IteratorResult<T, undefined>) {
    super();
    this.next = next;
  }
}

/** A Durable Object's cursor over `rows` (each in `columnNames`' order): each row is read once, whichever way. */
function cursor(columnNames: string[], rows: unknown[][], rowsWritten: number): Cursor {
  let at = 0;
  const object = (row: unknown[]): Row => Object.fromEntries(columnNames.map((name, i) => [name, row[i]]));
  const rest = () => rows.slice(at, (at = rows.length));
  const next = () => (at < rows.length ? { done: false as const, value: rows[at++]! } : { done: true as const, value: undefined });
  const close = () => {
    rows.length = 0;
  };
  const self: Cursor = {
    next() {
      const r = next();
      return r.done ? r : { done: false, value: object(r.value) };
    },
    [Symbol.iterator]: () => new RawIterator(self.next),
    toArray: () => rest().map(object),
    one() {
      // As a Durable Object's cursor: exactly one row, else an error.
      const left = rest();
      if (left.length !== 1) throw new Error(left.length ? "Expected exactly one result from SQL query, but got multiple results." : "Expected exactly one result from SQL query, but got no results.");
      return object(left[0]!);
    },
    close,
    [Symbol.dispose]: close,
    raw: () => new RawIterator(next),
    columnNames,
    // Node's SQLite has no counter for rows visited. The numeric fallback counts result rows.
    rowsRead: rows.length,
    rowsWritten,
  };
  return self;
}

// Node doesn't expose sqlite3_bind_parameter_count(). Before the first bind, SQLite expands just the parameters to
// NULL, leaving comments and quoted text intact. Keep the slots with the statement since later expansions contain data.
function parameterSlots({ sourceSQL, expandedSQL }: StatementSync) {
  const slots: (string | undefined)[] = [];
  if (sourceSQL === expandedSQL) return slots;
  // Match only at a substitution. SQLite names can include Tcl's :: and (...) suffixes.
  const parameter = /\?\d*|[:@$#](?:[\w$\u0080-\uffff]|::)+(?:\([^)]*\))?/y;
  for (let i = 0, j = 0; i < sourceSQL.length;) {
    if (sourceSQL[i] === expandedSQL[j]) {
      i++;
      j++;
      continue;
    }
    parameter.lastIndex = i;
    const name = parameter.exec(sourceSQL)?.[0];
    if (!name || !expandedSQL.startsWith("NULL", j))
      throw new Error("Cannot identify SQLite parameter.");
    i = parameter.lastIndex;
    j += "NULL".length;

    // ?NNN can leave gaps or reuse a slot. Each new name and each bare ? takes the next slot.
    if (name === "?") slots.push(undefined);
    else if (name.startsWith("?")) slots.length = Math.max(slots.length, Number(name.slice(1)));
    else if (!slots.includes(name)) slots.push(name);
    if (slots.length > DO_MAX_BINDINGS) throw new Error("too many SQL variables: SQLITE_ERROR");
  }
  return slots;
}

/** `value` as workerd binds it: undefined is NULL, numbers and bytes stay as they are, and the rest is its text. */
function boundValue(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  // Node binds an empty ArrayBuffer as NULL. An empty view binds as a zero-length BLOB.
  if (isAnyArrayBuffer(value)) return new Uint8Array(value);
  if (typeof value === "number" || ArrayBuffer.isView(value)) return value as SQLInputValue;
  if (typeof value === "bigint") throw new TypeError("Cannot convert a BigInt value to a number");
  // Not String(value), which accepts a Symbol.
  return `${value}`;
}

const matcher = (pattern: RegExp) => pattern.exec.bind(pattern);
const PLATFORM = matcher(/^_cf_/i);
const RENAMED_TO_PLATFORM = matcher(/\brename\s+to\s*["'`[]?_cf_/i);
const PLATFORM_PRAGMA = matcher(/^(journal_mode|synchronous|fullfsync|secure_delete)$/i);
const KV_TABLE = matcher(/^_cf_kv$/i);
const apply = Reflect.apply;
/**
 * Whether what SQLite is asked to allow is the platform's, as the cloud refuses it: a table, index, view or trigger of its,
 * a transaction begun or ended in SQL, how commits reach the disk, or whether deleted rows are overwritten (box-entry.ts).
 */
function isPlatforms(query: string, action: number, first: string | null, second: string | null): boolean {
  if (action === constants.SQLITE_TRANSACTION || action === constants.SQLITE_SAVEPOINT) return true;
  if (action === constants.SQLITE_PRAGMA) return !!PLATFORM_PRAGMA(first ?? "");
  // ANALYZE and REINDEX go over every table, and the cloud lets them.
  if (action === constants.SQLITE_ANALYZE || action === constants.SQLITE_REINDEX) return false;
  // SQLite says what table is altered, not its new name.
  if (action === constants.SQLITE_ALTER_TABLE && RENAMED_TO_PLATFORM(query)) return true;
  // An app's own table may have a column of such a name.
  const column = action === constants.SQLITE_READ || action === constants.SQLITE_UPDATE;
  return !!PLATFORM(first ?? "") || (!column && !!PLATFORM(second ?? ""));
}

const MAX_CACHED_STATEMENTS = 1_000;

/**
 * `db` as a Durable Object's `ctx.storage.sql`. `cache`: reuse the most recently used prepared statements.
 * `kvIsEmpty`: whether the kv's table is there with nothing in it, so the app's SQL may read or drop it. Asked before SQL that names it.
 */
export function durableSql(db: DatabaseSync, opts: { cache?: boolean; kvIsEmpty?: () => boolean } = {}): DurableSql {
  const changes = db.prepare("SELECT total_changes() AS n");
  changes.setReadBigInts(true);
  const totalChanges = () => changes.get()!.n as bigint;
  const size = db.prepare("SELECT (page_count - freelist_count) * page_size AS n FROM pragma_page_count, pragma_freelist_count, pragma_page_size");
  const prepared = opts.cache
    ? new Map<string, { st: StatementSync; slots: (string | undefined)[] }>()
    : undefined;
  let newest: string | undefined;
  type Execution = { query: string; usesEmptyKv: boolean };
  let running: Execution | undefined;
  const execute = <T>(execution: Execution, fn: () => T): T => naming(() => {
    const previous = running;
    running = execution;
    try {
      return fn();
    } finally {
      running = previous;
    }
  });
  const prepare = (query: string, execution: Execution) => {
    if (prepared) {
      const cached = prepared.get(query);
      if (cached) {
        // Map iterates in insertion order. Repeated calls to the same query need no move.
        if (query !== newest) {
          prepared.delete(query);
          prepared.set(query, cached);
          newest = query;
        }
        return cached;
      }
    }
    const st = execute(execution, () => db.prepare(query));
    st.setAllowBareNamedParameters(false);
    // Node throws on integers outside the safe range. Read them exactly, then round to numbers as workerd does.
    st.setReadBigInts(true);
    const statement = { st, slots: parameterSlots(st) };
    // Permission to read or drop an empty kv expires as soon as the app puts a value.
    if (prepared && !execution.usesEmptyKv) {
      if (prepared.size === MAX_CACHED_STATEMENTS) prepared.delete(prepared.keys().next().value!);
      prepared.set(query, statement);
      newest = query;
    }
    return statement;
  };
  // The platform keeps the kv in a _cf_ table of the same database, which only the app's SQL is kept from. SQLite asks as
  // it compiles a statement, and again when a changed schema makes it compile one anew as it runs. Node 24.10 and later.
  db.setAuthorizer?.((action, first, second) => {
    if (!running || !isPlatforms(running.query, action, first, second)) return constants.SQLITE_OK;
    // A drop asks to delete the table's rows too.
    const emptyKv = action === constants.SQLITE_DROP_TABLE || action === constants.SQLITE_DELETE || action === constants.SQLITE_READ;
    return running.usesEmptyKv && emptyKv && KV_TABLE(first ?? "") ? constants.SQLITE_OK : constants.SQLITE_DENY;
  });
  const run = (execution: Execution, bindings: SQLInputValue[]) => {
    const { query } = execution;
    if (bindings.length > DO_MAX_BINDINGS) throw new Error("too many SQL variables: SQLITE_ERROR");
    // Each statement runs in turn, and the cursor is the last one's; only it may have parameters. A statement's
    // sourceSQL is its own text, so what follows it is the rest of the query.
    let { st, slots } = prepare(query, execution);
    for (let rest = query.slice(st.sourceSQL.length); rest.trim(); rest = rest.slice(st.sourceSQL.length)) {
      if (slots.length)
        throw new Error(
          "When executing multiple SQL statements in a single call, only the last statement can have parameters.",
        );
      execute(execution, () => st.run());
      ({ st, slots } = prepare(rest, execution));
    }
    if (bindings.length !== slots.length)
      throw new Error("Wrong number of parameter bindings for SQL query.");
    // Workerd binds every slot by position. Node takes the named ones separately, including their prefixes.
    const named: Record<string, SQLInputValue> = Object.create(null);
    const args: [typeof named, ...SQLInputValue[]] = [named];
    for (let i = 0; i < bindings.length; i++) {
      const name = slots[i];
      const value = bindings[i]!;
      if (name) named[name] = value;
      else args.push(value);
    }
    st.setReturnArrays(true);
    // Only the final statement belongs to the cursor. Its change in total_changes() includes writes with RETURNING.
    const before = totalChanges();
    const rows = execute(execution, () => apply(st.all, st, args)) as unknown as unknown[][];
    const rowsWritten = Number(totalChanges() - before);
    // SQLite recompiles a cached statement on execution after a schema change, even if it returns no rows.
    const columnNames = st.columns().map((c) => c.name);
    for (const row of rows) {
      for (let i = 0; i < row.length; i++) {
        const value = row[i];
        if (typeof value === "bigint") row[i] = Number(value);
        else if (value instanceof Uint8Array) row[i] = value.slice().buffer;
      }
    }
    return cursor(columnNames, rows, rowsWritten);
  };
  return {
    exec(query: string, ...values: unknown[]) {
      query = `${query}`;
      const bindings = values.map(boundValue);
      const usesEmptyKv = /_cf_kv/i.test(query) && !!opts.kvIsEmpty?.();
      return run({ query, usesEmptyKv }, bindings);
    },
    /** The bytes in use, as workerd counts them: a delete lowers it, though the file keeps the freed pages for later writes. */
    get databaseSize() {
      return size.get()!.n as number;
    },
  };
}

/** One SELECT, which opens no turn. With a storage quota the rest is in a transaction before it gets here (sealCtx's capped, facet/storage.ts). */
const ONE_SELECT = /^\s*SELECT\b[^;]*;?\s*$/i;

export interface TurnDatabase {
  exec(sql: string): void;
  readonly isTransaction: boolean;
}

/**
 * Puts the writes of one turn of the event loop in one commit, as a Durable Object does (workerd's ImplicitTxn): all that are
 * made with only settled promises awaited between them. A wait for a timer, a fetch or the host ends the turn, and what was
 * written by then is kept, also if the app throws. If a turn can't be kept, all of it is lost and nothing works after it, as
 * what the app holds in memory is no longer what the database has: `onLost` ends the app, and its next start reads the database.
 */
export function writeTurns(db: TurnDatabase, onLost: (why: Error) => void = () => {}) {
  let turn: PromiseWithResolvers<void> | undefined;
  let lost: Error | undefined;
  let depth = 0;
  const lose = (why: unknown) => {
    lost = why as Error;
    turn?.reject(lost);
    turn = undefined;
    onLost(lost);
  };
  const commit = (ending: typeof turn) => {
    if (!ending || turn !== ending) return;
    try {
      naming(() => db.exec("COMMIT"));
      turn = undefined;
      ending.resolve();
    } catch (e) {
      try {
        if (db.isTransaction) db.exec("ROLLBACK");
      } finally {
        lose(e);
      }
    }
  };
  return {
    /** Opens the turn's transaction, before a write. Whether this write is its first. */
    begin(): boolean {
      if (lost) throw lost;
      if (turn || db.isTransaction) return false;
      naming(() => db.exec("BEGIN"));
      const begun = (turn = Promise.withResolvers<void>());
      begun.promise.catch(() => {});
      // Node runs a tick once no promise is left to settle, so this is the turn's end.
      queueMicrotask(() => process.nextTick(commit, begun));
      return true;
    },
    /** Commit the open turn now for a WAL checkpoint, which must run outside a transaction. The next write starts a new turn. */
    end() {
      if (turn && depth) throw new Error("Cannot end a write turn inside transactionSync or a running statement.");
      commit(turn);
      if (lost) throw lost;
    },
    /** Takes the turn's writes back, for the one that was its first. A commit without changes would count as one in the file's header, which a host reads to know the file changed. */
    undo() {
      db.exec("ROLLBACK");
      turn?.resolve();
      turn = undefined;
    },
    /** Runs what reads or writes. SQLite itself undoes the whole turn on some errors: a full disk, OR ROLLBACK. */
    run<T>(fn: () => T): T {
      if (lost) throw lost;
      depth++;
      try {
        return fn();
      } catch (e) {
        if (turn && !db.isTransaction) lose(e);
        throw e;
      } finally {
        depth--;
      }
    },
    /** Settles once all that was written by now is kept. Nothing that tells of it goes out before. */
    kept: (): Promise<void> => (lost ? Promise.reject(lost) : (turn?.promise ?? Promise.resolve())),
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

class ListIterator<T> extends StorageIterator<[string, T]> {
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

  next(): IteratorResult<[string, T], undefined> {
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
 * `db` as a Durable Object's `ctx.storage`: its sql, its synchronous kv and transactionSync, which nests, in the turns of `turns`. The kv is kept
 * in `db`, in workerd's own table for it (_cf_KV), made at the first put, as there: an app that drops every table it finds
 * finds none it may not drop. A value is structured-cloned in V8's own format, as workerd keeps it (not Node's, which
 * writes a typed array its own way), so a Date or a Uint8Array comes back as one, and the file's kv reads the same in
 * workerd.
 */
export function durableStorage(db: DatabaseSync, turns = writeTurns(db), opts: { cache?: boolean } = {}) {
  const encode = (value: unknown) => {
    const s = new Serializer();
    s.writeHeader();
    s.writeValue(value);
    return s.releaseBuffer();
  };
  // A new database gets its first page now: a host takes a file without one for lost.
  if (!db.prepare("PRAGMA page_count").get()!.page_count) db.exec("PRAGMA user_version = 0");
  const made = db.prepare("SELECT 1 FROM sqlite_master WHERE name = '_cf_KV'");
  const prepare = () => ({
    get: db.prepare("SELECT value FROM _cf_KV WHERE key = ?"),
    put: db.prepare("INSERT INTO _cf_KV VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value"),
    remove: db.prepare("DELETE FROM _cf_KV WHERE key = ?"),
  });
  let statements: ReturnType<typeof prepare> | undefined;
  let committed = false;
  /** The kv's statements, while it has its table. One made in a transaction still open may be rolled back, so it is looked for again. */
  const kept = () => {
    if (!committed) {
      if (!made.get()) return;
      committed = !db.isTransaction;
    }
    return (statements ??= prepare());
  };
  let activeList: WeakRef<ListIterator<unknown>> | undefined;
  const sql = durableSql(db, {
    cache: opts.cache,
    // Hosts used to make the table for every file. An app that never used the kv and reads or drops every table it finds
    // may do so with that one, if it is empty: the next put makes it again.
    kvIsEmpty() {
      if (!made.get() || db.prepare("SELECT 1 FROM _cf_KV LIMIT 1").get()) return false;
      committed = false;
      return true;
    },
  });
  return {
    sql: {
      exec(query: string, ...values: unknown[]) {
        query = `${query}`;
        if (!ONE_SELECT.test(query)) turns.begin();
        return turns.run(() => sql.exec(query, ...values));
      },
      get databaseSize() {
        return sql.databaseSize;
      },
    },
    // Each key becomes text first, as in workerd: 7 is "7", and a Symbol throws. Bound as it is, 7 would be kept as "7.0"
    // and an object taken for named parameters.
    kv: {
      get: <T>(k: string) => {
        const key = `${k}`;
        const row = turns.run(() => kept()?.get.get(key)) as { value: Uint8Array } | undefined;
        return row ? decode<T>(row.value) : undefined;
      },
      list<T = unknown>(options?: KvListOptions): StorageIterator<[string, T]> {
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
        if (lower.compare(upper) >= 0 || !kept()) return new ListIterator<T>();

        activeList?.deref()?.invalidate();
        const query = db.prepare(
          `SELECT key, value FROM _cf_KV WHERE key >= CAST(? AS TEXT) AND key < CAST(? AS TEXT) ORDER BY key ${reverse ? "DESC" : "ASC"} LIMIT ?`,
        );
        const result = new ListIterator<T>(query.iterate(lower, upper, count));
        activeList = new WeakRef(result);
        return result;
      },
      put(k: string, v: unknown) {
        const row = [`${k}`, encode(v)] as const;
        turns.begin();
        turns.run(() => {
          let table = kept();
          if (!table) {
            db.exec("CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID");
            table = kept()!;
          }
          table.put.run(...row);
        });
      },
      delete(k: string) {
        const key = `${k}`;
        turns.begin();
        return turns.run(() => Number(kept()?.remove.run(key).changes ?? 0) > 0);
      },
    },
    // A savepoint, so one inside another rolls back only its own writes when it throws, as a Durable Object's does.
    // The turn's earlier writes stay.
    transactionSync<T>(fn: () => T): T {
      const first = turns.begin();
      return turns.run(() => {
        db.exec("SAVEPOINT transaction_sync");
        try {
          const out = fn();
          naming(() => db.exec("RELEASE transaction_sync"));
          return out;
        } catch (e) {
          // SQLite may have rolled it all back itself (run): the error is that one, not a second rollback's.
          if (db.isTransaction) {
            if (first) turns.undo();
            else db.exec("ROLLBACK TO transaction_sync; RELEASE transaction_sync");
          }
          throw e;
        }
      });
    },
  };
}

/** Methods only a Durable Object in the cloud has, each throwing an error that says so. */
const onlyCloud = (of: string, names: string[]) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      () => {
        throw new Error(`${of}.${name}(): this host doesn't have this; the cloud does.`);
      },
    ]),
  );
const CLOUD_CTX = onlyCloud("ctx", ["waitUntil", "blockConcurrencyWhile", "abort", "acceptWebSocket", "getWebSockets", "getTags", "setWebSocketAutoResponse", "getWebSocketAutoResponse", "getWebSocketAutoResponseTimestamp", "setHibernatableWebSocketEventTimeout", "getHibernatableWebSocketEventTimeout"]);
// setAlarm is refused in the cloud too: runtime.ts puts its own refusal over this one.
const CLOUD_STORAGE = onlyCloud("ctx.storage", ["get", "put", "delete", "list", "deleteAll", "transaction", "sync", "setAlarm", "getAlarm", "deleteAlarm", "getCurrentBookmark", "getBookmarkForTime"]);

/** A LiveWorker's ctx over `storage` (durableStorage): what else of a Durable Object's ctx it calls says that only the cloud has it. */
export const durableCtx = (storage: ReturnType<typeof durableStorage>) => ({ ...CLOUD_CTX, storage: { ...CLOUD_STORAGE, ...storage } });
