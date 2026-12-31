export const STORAGE = String.raw`
// The storage quota, or null on a host without one. A unit of writing that ends over it with the SQLite file bigger
// is rolled back and throws storage-full, however far under it started; one that keeps or shrinks it (a delete, a
// shorter value) goes through, so a full file can be opened and cleaned up. A unit is one call into the facet's storage
// (every method of storage, storage.sql and storage.kv but the ones that only read or remove, and an exec of one
// SELECT), or a whole storage.transaction(), checked as it ends.
const STORAGE_BYTES = __STORAGE_BYTES__;
const STORAGE_FULL = "storage-full: This live file is over its " + ((STORAGE_BYTES / 1048576) | 0) + " MB storage quota. Remove something from it first.";
// What a guest's draft says in place of that: it has a limit of its own (__altoMost).
const GUEST_FULL = "storage-full: " + __GUEST_FULL__;
const GUEST_FAST = "guest-fast: This draft changes too fast. Try again in a moment.";
const COMMAND_ROW = /^\s*INSERT\s+INTO\s+statewire_clients\b/i;
/**
 * Whether an exec's query is one write to Statewire's own table of pages and nothing after it (a ; only at its end): the
 * number of a page's last command, or old ones cleared (@alto-os/sdk's statewire-serve.ts fileClients). Such rows count
 * as written like any other; only the file's date leaves them out (given.own, platform.ts __altoDated).
 */
const CLIENTS_ONLY = /^\s*(?:INSERT\s+INTO|DELETE\s+FROM)\s+statewire_clients\b[^;]*;?\s*$/i;
// How big the file may grow while its owner's storage is full (person-storage.ts): small ones still can.
const SMALL_BYTES = 1048576;

/**
 * A stand-in for one of the runtime's objects (ctx, storage, sql, kv, a transaction): each of its methods and accessors,
 * forwarded by a closure that holds the real one. Nothing on it leads back: no prototype but Object's, no constructor,
 * and a method's this is never the real object. A name in over is that value instead (a function, or { get }); one
 * over sets to null is left out. call(fn, real, name) makes each forwarding closure.
 */
function seal(real, over, call) {
  const out = {};
  for (let p = real; p !== null && p !== OBJECT_PROTO; p = getPrototypeOf(p)) {
    const keys = ownKeys(p);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k !== "string" || k === "constructor" || hasOwn(out, k)) continue;
      if (hasOwn(over, k)) {
        const o = over[k];
        if (o !== null) defineProperty(out, k, typeof o === "function" ? { __proto__: null, value: o, enumerable: true } : { __proto__: null, get: o.get, enumerable: true });
        continue;
      }
      // Each read is of an own property, and each descriptor has no prototype: no getter the app set on Object's runs.
      const d = getOwnPropertyDescriptor(p, k);
      const value = hasOwn(d, "value") ? d.value : undefined;
      const get = hasOwn(d, "get") ? d.get : undefined;
      if (typeof value === "function") defineProperty(out, k, { __proto__: null, value: call(value, real, k), enumerable: true });
      else if (typeof get === "function") defineProperty(out, k, { __proto__: null, get: () => apply(get, real, []), enumerable: true });
      else if (hasOwn(d, "value")) defineProperty(out, k, { __proto__: null, get: () => real[k], enumerable: true });
    }
  }
  return freeze(out);
}
const forward = (fn, real) => (...args) => apply(fn, real, args);
/** The storage, SQL and KV methods that only read or remove: nothing they do grows the file. */
const READS = { __proto__: null, get: true, list: true, delete: true, deleteAll: true, getAlarm: true, deleteAlarm: true, sync: true, getCurrentBookmark: true, getBookmarkForTime: true };
// The storage method app code never gets: a rewind. A facet's history is its whole Durable Object's, so a restore it
// schedules rewinds its supervisor's storage too, who may open the file among it, at that object's next restart (on
// Cloudflare, Dec 13).
const NO_REWIND = { __proto__: null, onNextSessionRestoreBookmark: null };
// Nor an alarm: it would run app code with no word to the supervisor. Cloudflare refuses one in a facet today ("Facets
// currently cannot set alarms"); this holds on every host, whatever the runtime comes to allow. The app has schedules.
const NO_ALARM = { __proto__: null, setAlarm: () => { throw new ERROR("A LiveWorker sets no alarm: use env.alto.schedule(when, data)."); } };
/** Whether an exec's query is one SELECT and nothing after it (a ; only at its end), which writes nothing. */
const SELECT_ONLY = /^\s*SELECT\b[^;]*;?\s*$/i;
const oneSelect = (query) => typeof query === "string" && matches(SELECT_ONLY, query);
/** sql.databaseSize, read with the getter as it was when the facet started. */
function sizeReader(sql) {
  for (let p = sql; p !== null; p = getPrototypeOf(p)) {
    const d = getOwnPropertyDescriptor(p, "databaseSize");
    if (d) {
      const get = hasOwn(d, "get") ? d.get : undefined;
      return typeof get === "function" ? () => apply(get, sql, []) : () => sql.databaseSize;
    }
  }
  return () => sql.databaseSize;
}

/**
 * A cursor read to its end: its rows, column names and counts, as a cursor over them (next, the iterator, toArray,
 * one, raw, close, Symbol.dispose, columnNames, rowsRead, rowsWritten).
 */
function readCursor(cursor) {
  const columnNames = cursor.columnNames;
  const raw = apply(ITERATOR_TO_ARRAY, cursor.raw(), []);
  const rowsRead = cursor.rowsRead;
  const rowsWritten = cursor.rowsWritten;
  const rows = [];
  for (let i = 0; i < raw.length; i++) {
    const row = {};
    for (let j = 0; j < columnNames.length; j++) row[columnNames[j]] = raw[i][j];
    rows[i] = row;
  }
  // Only the iterators have workerd's helpers. They all share the cursor's position.
  let at = 0;
  const next = (list) => (at < list.length ? { done: false, value: list[at++] } : { done: true, value: undefined });
  const over = (list) => ({ __proto__: ITERATOR_PROTO, next: () => next(list), columnNames, rowsRead, rowsWritten });
  const close = () => {
    raw.length = 0;
    rows.length = 0;
    at = 0;
  };
  return {
    next: () => next(rows),
    [SYMBOL_ITERATOR]: () => over(rows),
    raw: () => over(raw),
    toArray: () => {
      const rest = [];
      while (at < rows.length) rest[rest.length] = rows[at++];
      return rest;
    },
    one: () => {
      const remaining = rows.length - at;
      at = rows.length;
      if (remaining !== 1) throw new ERROR(remaining ? "Expected exactly one result from SQL query, but got multiple results." : "Expected exactly one result from SQL query, but got no results.");
      return rows[at - 1];
    },
    close,
    [SYMBOL_DISPOSE]: close,
    columnNames,
    rowsRead,
    rowsWritten,
  };
}

/**
 * Has Alto say it to the person whose call it is, in its own words (AppRunner platformRefused): the app may have none
 * for it. A call of nobody Alto knows (a visitor of a file open to the web, a webhook) says nothing: a stranger must not
 * reach its owner so. A schedule runs as the owner, who gets one notice until a write like it is saved again: nobody else would know.
 */
function sayFull(state, what, attachment = false, store = current(), size) {
  const p = state.platform;
  const user = store ? own(store, "user") : undefined;
  if (user && p && typeof p.refused === "function") p.refused(what, user, own(store, "scheduled") !== undefined, attachment, size).catch(() => {});
}
/**
 * The ctx the app's class gets: ctx with storage as a sealed, capped stand-in (seal), so the app never holds the real
 * storage, and so can't write around the quota (quota(): its bytes now; full(): why it may not grow at all past SMALL_BYTES, if so;
 * most(): a guest's draft's own limit, if it is one; given: what a guest's draft may write;
 * refused(what) hears which limit a write hit, and answers what to call with the file's size once that is settled). ctx.facets is left out: a facet's own facets
 * would be storage of their own, outside it.
 */
function sealCtx(ctx, acceptWebSocket, quota, full, refused, most, given) {
  const storage = ctx.storage;
  const sql = storage.sql;
  const size = sizeReader(sql);
  // A refused write is reported once the outermost transaction it was in has ended: only then is the file's size what is
  // really kept, whether the refusal rolled all of it back or the app caught it and kept the rest.
  let depth = 0;
  let report = null;
  const ended = () => {
    if (--depth || !report) return;
    const now = report;
    report = null;
    now(size());
  };
  const check = (before) => {
    if (size() <= before) return;
    if (size() > (most() ?? size())) {
      // Its supervisor asks again what the guest's other drafts leave it.
      report = refused("file");
      throw new ERROR(GUEST_FULL);
    }
    if (size() > quota()) {
      report = refused("file");
      throw new ERROR(STORAGE_FULL);
    }
    const why = full();
    if (why && size() > SMALL_BYTES) {
      report = refused("owner");
      throw new ERROR("storage-full: " + why);
    }
  };
  const transactionSync = storage.transactionSync;
  const transaction = storage.transaction;
  const exec = sql.exec;
  /** SQLite's count of rows changed since this facet started. */
  const changes = () => readCursor(apply(exec, sql, ["SELECT total_changes() AS n"])).one().n;
  // One call that may write: in a transaction the check can roll back. The KV API's async methods answer the refusal
  // as a rejection. An exec's cursor is read to its end inside it (a write with RETURNING runs as its rows are read,
  // and a cursor still open keeps the transaction from ending), and answered as one over its rows. A call that only
  // reads or removes, and an exec of one SELECT (it streams its rows), runs as it is.
  const capped = (async, name) => (fn, real) => (...args) => {
    if (READS[name] === true || (fn === exec && oneSelect(args[0]))) return apply(fn, real, args);
    depth++;
    try {
      given.before(fn === exec ? args[0] : undefined);
      return apply(transactionSync, storage, [
        () => {
          const before = size();
          const noted = fn === exec && typeof args[0] === "string" && matches(CLIENTS_ONLY, args[0]) ? changes() : undefined;
          let out = apply(fn, real, args);
          if (fn === exec) out = readCursor(out);
          if (noted !== undefined) given.own(changes() - noted);
          // A KV write is a row and its index.
          given.after(fn === exec ? out.rowsWritten : 2);
          check(before);
          return out;
        },
      ]);
    } catch (e) {
      if (async) return apply(REJECT, PROMISE, [e]);
      throw e;
    } finally {
      ended();
    }
  };
  const none = create(null);
  const sealedSql = seal(sql, { __proto__: null, Cursor: null, Statement: null }, (fn, real, name) => capped(false, name)(fn, real));
  const kv = hasOwn(storage, "kv") ? storage.kv : undefined;
  const sealedKv = kv && seal(kv, none, (fn, real, name) => capped(false, name)(fn, real));
  const sealedStorage = seal(
    storage,
    {
      __proto__: null,
      ...NO_REWIND,
      ...NO_ALARM,
      sql: { get: () => sealedSql },
      kv: { get: () => sealedKv },
      // A transaction is one unit: whatever it wrote (txn.put, sql.exec, …) is checked as it ends, and rolled back with it.
      transaction: async (fn, options) => {
        depth++;
        try {
          return await apply(transaction, storage, [
            async (txn) => {
              const before = size();
              const out = await fn(seal(txn, none, forward));
              check(before);
              return out;
            },
            options,
          ]);
        } finally {
          ended();
        }
      },
    },
    (fn, real, name) => capped(name !== "transactionSync", name)(fn, real),
  );
  const waitUntil = (work) => (given.wait(work), call("waitUntil", ctx, "waitUntil", [work]));
  return seal(ctx, { __proto__: null, storage: { get: () => sealedStorage }, facets: null, acceptWebSocket, waitUntil }, forward);
}

/**
 * The parent of the app's class in place of DurableObject, whose constructor takes only the runtime's own ctx. The
 * app's constructor passes the sealed one up; this gives DurableObject the real one, held in
 * unsealing while the wrapped class is being made, and taken once. DurableObject stores it with an assignment
 * (this.ctx = ctx), which a setter the app put on its prototypes would see, so it makes the object on a prototype with
 * none (Bare), and the object then takes the app's prototype and the sealed ctx.
 */
let unsealing = null;
function Bare() {}
Bare.prototype = create(null);
class SealedBase extends DurableObject {
  constructor(_ctx, env) {
    const pair = unsealing;
    unsealing = null;
    if (pair === null) throw new ERROR("alto: a LiveWorker's class is made by the platform only.");
    const self = construct(DurableObject, [pair.real, env], Bare);
    setPrototypeOf(self, new.target.prototype);
    defineProperty(self, "ctx", { __proto__: null, value: pair.sealed, writable: true, configurable: true, enumerable: true });
    return self;
  }
}
/** Puts SealedBase in place of DurableObject among Base's parents, once (two classes may share them). */
function reparent(Base) {
  for (let c = Base; typeof c === "function"; c = getPrototypeOf(c)) {
    const parent = getPrototypeOf(c);
    if (parent === SealedBase) return;
    if (parent === DurableObject) {
      if (!setPrototypeOf(c, SealedBase) || !setPrototypeOf(c.prototype, SealedBase.prototype)) throw new ERROR("alto: the backend's class can't be sealed.");
      return;
    }
  }
}
`;
