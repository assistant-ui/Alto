// node:sqlite as a Durable Object's SQLite (ctx.storage.sql), for tests and the bench that run Durable Object code off
// workerd. Where a Durable Object differs, so must this: it refuses a statement of more than 100 bound parameters
// ("too many SQL variables"; a query of 200 passed every unit test on plain node:sqlite and was a 500 on clone in
// workerd, AUI-449), it hands back BLOBs as ArrayBuffer where node:sqlite hands back Uint8Array, and its cursor says
// how many rows a statement read and wrote.
import type { DatabaseSync, StatementSync } from "node:sqlite";

/** The most bound parameters a Durable Object's SQLite takes in one statement. */
export const DO_MAX_BINDINGS = 100;

export interface DurableSql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[]; rowsRead: number; rowsWritten: number };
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
      return { toArray: () => rows, rowsRead: rows.length, rowsWritten };
    },
  };
}
