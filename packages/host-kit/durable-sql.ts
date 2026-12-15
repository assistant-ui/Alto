// node:sqlite as a Durable Object's SQLite (ctx.storage.sql), for the code that runs Durable Object code off workerd: a
// host's box (box-entry.ts, which loads this file as it is, so it stays TypeScript Node can strip), the app stub
// (scripts/app-stub.mjs) and the bench. Where a Durable Object differs, so must this: it refuses a statement of more than
// 100 bound parameters ("too many SQL variables"; a query of 200 passed on plain node:sqlite and was a 500 on clone in
// workerd, AUI-449), it hands back BLOBs as ArrayBuffer where node:sqlite hands back Uint8Array, and its cursor says
// how many rows a statement read and wrote. durableStorage is a whole ctx.storage: that sql, a kv and transactionSync.
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { deserialize, serialize } from "node:v8";

/** The most bound parameters a Durable Object's SQLite takes in one statement. */
const DO_MAX_BINDINGS = 100;

interface DurableSql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[]; one(): Record<string, unknown>; rowsRead: number; rowsWritten: number };
}

/** `db` as a Durable Object's `ctx.storage.sql`. `cache`: each query prepared once (the bench's statements are many). */
export function durableSql(db: DatabaseSync, opts: { cache?: boolean } = {}): DurableSql {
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
      const st = prepare(query);
      let rows: Record<string, unknown>[] = [];
      let rowsWritten = 0;
      if (st.columns().length) rows = st.all(...(bindings as never[])) as Record<string, unknown>[];
      else rowsWritten = Number(st.run(...(bindings as never[])).changes);
      for (const row of rows) for (const k in row) if (row[k] instanceof Uint8Array) row[k] = (row[k] as Uint8Array).slice().buffer;
      const one = () => {
        // As a Durable Object's cursor: exactly one row, else an error.
        if (rows.length !== 1) throw new Error(rows.length ? "Expected exactly one result from SQL query, but got multiple results." : "Expected exactly one result from SQL query, but got no results.");
        return rows[0]!;
      };
      return { toArray: () => rows, one, rowsRead: rows.length, rowsWritten };
    },
  };
}

/**
 * `db` as a Durable Object's `ctx.storage`: its sql, its synchronous kv and transactionSync. The kv is kept in `db`, in
 * workerd's own table for it (_cf_KV), made here rather than at its first use, which a rolled-back transaction would
 * undo; a value is structured-cloned (node:v8), so a Date or a Uint8Array comes back as one.
 */
export function durableStorage(db: DatabaseSync) {
  db.exec("CREATE TABLE IF NOT EXISTS _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID");
  const get = db.prepare("SELECT value FROM _cf_KV WHERE key = ?");
  const put = db.prepare("INSERT INTO _cf_KV VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const remove = db.prepare("DELETE FROM _cf_KV WHERE key = ?");
  return {
    sql: durableSql(db),
    kv: {
      get: <T>(k: string) => {
        const row = get.get(k) as { value: Uint8Array } | undefined;
        return row ? (deserialize(row.value) as T) : undefined;
      },
      put: (k: string, v: unknown) => void put.run(k, serialize(v)),
      delete: (k: string) => Number(remove.run(k).changes) > 0,
    },
    transactionSync<T>(fn: () => T): T {
      db.exec("BEGIN");
      try {
        const out = fn();
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
