// The objects a server repository's packs hold, found by id in its SQLite and read from only the parts of the pack
// their entries are in (sqlfs.ts keeps a file in parts of 1 MB).
//
// isomorphic-git, left to itself, reads a repository's packs as files: every pack a request touches whole, every
// pack's index parsed into a Map of hex ids, every pack's SHA-1 checked over all of it, and every object it made kept
// until the request is done. Twelve pushes of 11 MB made a clone take a minute here, and raise the runtime's memory by
// 2 GB. So git_objects keeps, for each object, the pack and place of its entry, its type, how deep in a chain of
// deltas it is and its delta's base; Repo (src/git.ts) answers isomorphic-git's questions about packs from here; and a
// fetch copies the entries it sends as they're stored (fetch.ts).
//
// What a request reads is counted, as taking in a pack is (src/pack.ts), and bounded: every byte inflated, read or
// made from a delta, each time, and OBJECT_COST an object. A chain of deltas is made from the nearest object made
// already: up to it, then down. An object stored in more than one pack is read from the place it's least deep, so a
// chain never runs from one pack into another (a pack is stored whole) and is never deeper than DEPTH_MAX. The count
// is the request's own (Budget, carried by AsyncLocalStorage to everything the request starts, and by a pack sent as
// it's made to each part of it), so no other request starts it again or uses it up.
//
// The parts and the objects made are kept across requests, by the isolate, within PARTS_KEPT and MADE_KEPT bytes:
// a pack never changes once stored (it's named by its SHA-1), nor does an object.
import { AsyncLocalStorage } from "node:async_hooks";
import { unzlibSync } from "fflate";
import { GITDIR, OBJECT_MAX, type ObjectType, type PackedObjects } from "../src/git";
import { BLOCK_COST, deltaSizes, EntryReader, entryAt, INFLATE_COST, OBJECT_COST, OFS_DELTA, READ_COST, REF_DELTA, TYPES, type PackEntries } from "../src/pack";
import { PART, type Sql, type SqlFs } from "./sqlfs";

const MB = 1024 * 1024;
const PACKS = `${GITDIR}/objects/pack`;

/**
 * The most reading one request may be, counted as PACK_BUDGET is (src/pack.ts): about 3 s of CPU (a request has 5),
 * for a clone reads every commit and tree of the history and sends every object.
 */
export const READ = { budget: 8192 * MB };
/** Pack parts kept by the isolate, for every repository it runs. */
export const PARTS_KEPT = 16 * MB;
/** Objects made kept by the isolate (each at most a quarter of it), for every repository it runs. */
export const MADE_KEPT = 8 * MB;
/** The deepest chain of deltas read: chains stored before DEPTH_MAX may be deeper. */
const CHAIN_MAX = 10_000;
/** Rows whose type their base gives, filled in at a time, and steps of it a request (see #backfill). */
export const TYPE_FILL = { step: 5000, steps: 20 };

/** Reading this request asked for is more work than one request may be. `fatal`: no read takes it for "not there" (src/git.ts). */
export class ReadTooMuch extends Error {
  readonly fatal = true;
  constructor(message = "this repository's objects are more work to read than one request may be") {
    super(message);
  }
}

/**
 * An object too big to make whole here: a blob past OBJECT_MAX, which a push may bring (src/git.ts, BLOB_MAX) and a
 * clone gets as it's stored, but the app doesn't show. `fatal`, as ReadTooMuch: it's there, not missing.
 */
export class TooBigToRead extends Error {
  readonly fatal = true;
  constructor(size: number) {
    super(`this file is ${(Math.ceil((size / MB) * 10) / 10).toFixed(1)} MB, more than CodeStorage shows (${OBJECT_MAX / MB} MB): clone the repository to get it`);
  }
}

/** An object past what a read asked for at most (readUpTo), seen on its header, or its delta's, before it was made. */
class PastMax extends Error {}

/** What one request may read, and what it has. */
export class Budget {
  spent = 0;
  constructor(readonly limit: number) {}

  /** Counts `bytes` and `objects` (OBJECT_COST each), before the work; ReadTooMuch past the limit. */
  spend(bytes: number, objects = 0) {
    this.spent += bytes + objects * OBJECT_COST;
    if (this.spent > this.limit) throw new ReadTooMuch();
  }
}

const requests = new AsyncLocalStorage<Budget>();
/** `fn` (and all it starts) counted against `budget`. */
export const withBudget = <T>(budget: Budget | undefined, fn: () => T): T => (budget ? requests.run(budget, fn) : fn());
/** The budget of the request running now, if it has one. */
export const budgetNow = (): Budget | undefined => requests.getStore();

/** Least recently used first, at most `max` bytes in all; nothing over a quarter of that. */
class Kept<V> {
  #map = new Map<string, [V, number]>();
  #bytes = 0;
  constructor(private max: number) {}

  get bytes() {
    return this.#bytes;
  }

  get(key: string): V | undefined {
    const e = this.#map.get(key);
    if (!e) return undefined;
    this.#map.delete(key);
    this.#map.set(key, e);
    return e[0];
  }

  set(key: string, value: V, size: number) {
    if (size > this.max / 4) return;
    const had = this.#map.get(key);
    if (had) this.#bytes -= had[1];
    this.#map.delete(key);
    this.#map.set(key, [value, size]);
    this.#bytes += size;
    for (const [k, [, s]] of this.#map) {
      if (this.#bytes <= this.max) break;
      this.#map.delete(k);
      this.#bytes -= s;
    }
  }
}
const parts = new Kept<Uint8Array>(PARTS_KEPT);
const made = new Kept<Made>(MADE_KEPT);
/** What the isolate keeps of parts and made objects, in bytes (at most PARTS_KEPT + MADE_KEPT). */
export const keptBytes = () => parts.bytes + made.bytes;
let stores = 0;

/** An object, made. */
export interface Made {
  type: ObjectType;
  bytes: Uint8Array;
}

/** Where an object's entry is: its pack's id, where it starts and how long it is; its type, depth and delta's base. */
interface Row {
  oid: string;
  pack: number;
  at: number;
  len: number;
  type: ObjectType | undefined;
  depth: number;
  base: string | undefined;
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
const NIBBLE = new Uint8Array(128);
for (let i = 0; i < 16; i++) NIBBLE["0123456789abcdef".charCodeAt(i)] = i;
/** A 20-byte id (at `at` of `b`) as hex. */
export const hexOf = (b: Uint8Array, at = 0) => {
  let s = "";
  for (let i = at; i < at + 20; i++) s += HEX[b[i]];
  return s;
};
/** A hex id as its 20 bytes. */
export const bytesOf = (hex: string, out = new Uint8Array(20), at = 0) => {
  for (let i = 0; i < 20; i++) out[at + i] = (NIBBLE[hex.charCodeAt(2 * i)] << 4) | NIBBLE[hex.charCodeAt(2 * i + 1)];
  return out;
};
const blob = (v: unknown) => (v == null ? undefined : v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer));

export class PackObjects implements PackedObjects {
  readonly #id = ++stores;
  readonly #reader = new EntryReader(OBJECT_MAX);
  #paths = new Map<number, string>();
  #ready = false;
  /** Rows a base in another pack would give a type to may be left (#backfill). */
  #typesLeft = false;
  #last?: [string, Row | undefined];
  /** The budget for reads outside any request's (a test's): `budget`, or READ's. */
  #own: Budget;

  constructor(
    private sql: Sql,
    private fs: SqlFs,
    private transaction: <T>(fn: () => T) => T = (fn) => fn(),
    private budget?: number,
  ) {
    this.#own = new Budget(budget ?? READ.budget);
    sql.exec(`CREATE TABLE IF NOT EXISTS git_packs (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL)`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS git_objects (oid BLOB PRIMARY KEY, pack INTEGER NOT NULL, at INTEGER NOT NULL, len INTEGER NOT NULL, type INTEGER, depth INTEGER NOT NULL, base BLOB) WITHOUT ROWID`,
    );
    // The rows still without a type, found without a scan of them all.
    sql.exec(`CREATE INDEX IF NOT EXISTS git_objects_untyped ON git_objects (oid) WHERE type IS NULL`);
  }

  /** The budget reads count against now: the running request's, else the store's own. */
  #budget(): Budget {
    return requests.getStore() ?? this.#own;
  }

  /** What's been read against the budget now. */
  get spent(): number {
    return this.#budget().spent;
  }

  /** Counts `bytes` and `objects` against the budget now, before the work. */
  spend(bytes: number, objects = 0) {
    this.#budget().spend(bytes, objects);
  }

  /** What's left of the budget reads count against now. */
  left(): number {
    const b = this.#budget();
    return b.limit - b.spent;
  }

  /** A request is done: the store's own budget starts again (each request has one of its own), and more types are filled in if some are left. */
  reset() {
    this.#own = new Budget(this.budget ?? READ.budget);
    if (this.#typesLeft) this.#typesLeft = !this.#backfill();
  }

  has(oid: string): boolean {
    return this.row(oid) !== undefined;
  }

  typeOf(oid: string): ObjectType | undefined {
    return this.row(oid)?.type;
  }

  /** `oid`'s size, from its entry's header, if it's stored whole (a delta's is known only once it's made). */
  sizeOf(oid: string): number | undefined {
    const row = this.row(oid);
    if (!row || row.base) return undefined;
    const head = entryAt(this.#range(this.#path(row.pack), row.at, row.at + Math.min(row.len, 32)), 0);
    return head.kind < OFS_DELTA ? head.size : undefined;
  }

  /** Where `oid`'s entry is, if a pack holds it. */
  row(oid: string): Row | undefined {
    if (this.#last?.[0] === oid) return this.#last[1];
    this.#ensure();
    const r = this.sql.exec(`SELECT pack, at, len, type, depth, base FROM git_objects WHERE oid = ?`, bytesOf(oid)).toArray()[0];
    const row = r && this.#rowOf(oid, r);
    this.#last = [oid, row];
    return row;
  }

  /**
   * For each of the ids `idOf(0)` to `idOf(count - 1)` (20 bytes each) a pack holds: `row(k, pack, at, len, base)`,
   * `k` its place. Up to 100 ids a statement, the most a Durable Object's SQLite binds.
   */
  eachRow(count: number, idOf: (k: number) => Uint8Array, row: (k: number, pack: number, at: number, len: number, base: Uint8Array | undefined) => void) {
    this.#ensure();
    for (let i = 0; i < count; i += 100) {
      const some: Uint8Array[] = [];
      const at = new Map<string, number>();
      for (let k = i; k < Math.min(count, i + 100); k++) {
        const id = idOf(k).slice();
        some.push(id);
        at.set(hexOf(id), k);
      }
      for (const r of this.sql.exec(`SELECT oid, pack, at, len, base FROM git_objects WHERE oid IN (${some.map(() => "?").join(",")})`, ...some).toArray()) {
        row(at.get(hexOf(blob(r.oid)!))!, Number(r.pack), Number(r.at), Number(r.len), blob(r.base));
      }
    }
  }

  #rowOf(oid: string, r: Record<string, unknown>): Row {
    const base = blob(r.base);
    return { oid, pack: Number(r.pack), at: Number(r.at), len: Number(r.len), type: TYPES[Number(r.type ?? 0)], depth: Number(r.depth), base: base && hexOf(base) };
  }

  /** `row`'s entry as stored: its header, then its zlib data. */
  entry(row: Pick<Row, "pack" | "at" | "len">): Uint8Array {
    return this.#range(this.#path(row.pack), row.at, row.at + row.len);
  }

  async read(oid: string): Promise<Made> {
    return this.object(oid);
  }

  async readUpTo(oid: string, max: number): Promise<Uint8Array | undefined> {
    try {
      return this.object(oid, false, max).bytes;
    } catch (e) {
      if (e instanceof PastMax) return undefined;
      throw e;
    }
  }

  /**
   * `oid` made: from the nearest object of its chain already made (or whole), down. Throws if no pack holds it. Kept
   * for the next read, with the bases it was made from, unless `once` (a commit a fetch's walk reads, and no other).
   * PastMax if it, or an object it's made from, would be past `max` bytes: seen on each one's header, or its delta's.
   */
  object(oid: string, once = false, max = Infinity): Made {
    const key = `${this.#id}:${oid}`;
    const hit = made.get(key);
    if (hit) return hit;
    const chain: Row[] = [];
    let base: Made | undefined;
    for (let at = oid; ; ) {
      const row = this.row(at);
      if (!row) {
        // A base no pack holds: a loose one (a thin pack stored before packs were stored whole).
        base = chain.length ? this.#loose(at) : undefined;
        if (!base) throw new Error(`${chain.length ? "a delta's base is missing" : "no such object"}: ${at}`);
        break;
      }
      chain.push(row);
      if (!row.base) break;
      if (chain.length > CHAIN_MAX) throw new Error(`a chain of deltas past ${CHAIN_MAX} deep: ${oid}`);
      base = made.get(`${this.#id}:${row.base}`);
      if (base) break;
      at = row.base;
    }
    for (let k = chain.length - 1; k >= 0; k--) {
      const row = chain[k];
      // A blob too big to make is refused on its header, before its entry is read.
      if (!row.base) {
        const size = entryAt(this.#range(this.#path(row.pack), row.at, row.at + Math.min(row.len, 32)), 0).size;
        if (size > max) throw new PastMax();
        if (size > OBJECT_MAX) throw new TooBigToRead(size);
      }
      const entry = this.entry(row);
      const head = entryAt(entry, 0);
      const block = () => this.spend(BLOCK_COST);
      this.spend(INFLATE_COST * head.size + READ_COST * (entry.byteLength - head.data), 1);
      const data = this.#reader.inflate(entry, head.data, head.size, block);
      let next: Made;
      if (head.kind < OFS_DELTA) next = { type: TYPES[head.kind]!, bytes: data };
      else {
        if (!base) throw new Error(`a delta's base is missing: ${row.base}`);
        if (deltaSizes(data)[1] > max) throw new PastMax();
        const bytes = this.#reader.apply(data, base.bytes);
        this.spend(bytes.byteLength);
        next = { type: base.type, bytes };
      }
      if (!(once && k === 0)) made.set(`${this.#id}:${row.oid}`, next, next.bytes.byteLength + 256);
      base = next;
    }
    return base!;
  }

  /** A loose object (as isomorphic-git writes one: zlib of "<type> <size>\0" and its bytes), if there's one. */
  #loose(oid: string): Made | undefined {
    const file = this.fs.readSync(`${GITDIR}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`);
    if (!file) return undefined;
    const raw = unzlibSync(file);
    const nul = raw.indexOf(0);
    const [type] = new TextDecoder().decode(raw.subarray(0, nul)).split(" ");
    this.spend(INFLATE_COST * raw.byteLength, 1);
    return { type: type as ObjectType, bytes: raw.subarray(nul + 1) };
  }

  /**
   * A pack just stored (named `name`), from what indexPack worked out: a row for each of its objects. One a pack held
   * already keeps its row, unless this one holds it less deep.
   */
  added(name: string, e: PackEntries) {
    this.#last = undefined;
    this.transaction(() => {
      const pack = this.#packId(name);
      for (let i = 0; i < e.count; i++) {
        const at = e.starts[i];
        const end = i + 1 < e.count ? e.starts[i + 1] : e.end;
        this.#put(e.ids.slice(i * 20, i * 20 + 20), pack, at, end - at, e.types[i], e.depths[i], e.baseOf(i)?.slice());
      }
    });
  }

  #put(oid: Uint8Array, pack: number, at: number, len: number, type: number, depth: number, base: Uint8Array | undefined) {
    this.sql.exec(
      `INSERT INTO git_objects (oid, pack, at, len, type, depth, base) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (oid) DO UPDATE SET pack = excluded.pack, at = excluded.at, len = excluded.len, type = COALESCE(excluded.type, git_objects.type), depth = excluded.depth, base = excluded.base WHERE excluded.depth < git_objects.depth`,
      oid,
      pack,
      at,
      len,
      type || null,
      depth,
      base ?? null,
    );
  }

  #packId(name: string): number {
    this.sql.exec(`INSERT OR IGNORE INTO git_packs (name) VALUES (?)`, name);
    return Number(this.sql.exec(`SELECT id FROM git_packs WHERE name = ?`, name).toArray()[0].id);
  }

  #path(pack: number): string {
    let path = this.#paths.get(pack);
    if (!path) {
      const name = this.sql.exec(`SELECT name FROM git_packs WHERE id = ?`, pack).toArray()[0]?.name as string | undefined;
      if (!name) throw new Error(`no pack ${pack}`);
      this.#paths.set(pack, (path = `${PACKS}/${name}.pack`));
    }
    return path;
  }

  /** Bytes `from` to `to` of the file at `path`, from its parts. */
  #range(path: string, from: number, to: number): Uint8Array {
    const first = Math.floor(from / PART);
    const last = Math.floor((to - 1) / PART);
    if (first === last) return this.#part(path, first).subarray(from - first * PART, to - first * PART);
    const out = new Uint8Array(to - from);
    for (let i = first; i <= last; i++) {
      const part = this.#part(path, i);
      const lo = Math.max(from, i * PART) - i * PART;
      const hi = Math.min(to, (i + 1) * PART) - i * PART;
      out.set(part.subarray(lo, hi), i * PART + lo - from);
    }
    return out;
  }

  #part(path: string, i: number): Uint8Array {
    const key = `${this.#id}:${path}:${i}`;
    let part = parts.get(key);
    if (!part) {
      const row = this.sql.exec(`SELECT data FROM git_parts WHERE path = ? AND idx = ?`, path, i).toArray()[0];
      if (!row) throw new Error(`${path} has no part ${i}`);
      part = blob(row.data)!;
      parts.set(key, part, part.byteLength);
    }
    return part;
  }

  /** Rows for every pack stored before the store was (from its .idx and its entries' headers), once. */
  #ensure() {
    if (this.#ready) return;
    const known = new Set(this.sql.exec(`SELECT name FROM git_packs`).toArray().map((r) => r.name as string));
    const names = this.fs.listSync(PACKS).flatMap((f) => (f.endsWith(".idx") ? [f.slice(0, -4)] : []));
    const missing = names.filter((n) => !known.has(n) && this.fs.sizeSync(`${PACKS}/${n}.pack`) !== undefined);
    // Each pack's rows in a transaction of its own: one stopped partway is made again next time, whole.
    for (const name of missing) this.transaction(() => this.#fromIdx(name));
    this.#ready = true;
    this.#typesLeft = !this.#backfill();
  }

  /**
   * Types a ref-delta's base in another pack gives (rows made from an index before the pack under them had rows):
   * TYPE_FILL.step rows at a time, at most TYPE_FILL.steps steps a request (once when packs are first indexed, again at the end
   * of each request while some are left); whether none that could be is left. Rows left without one are found later,
   * and read all the same meanwhile (an object's type is its chain's whole object's).
   */
  #backfill(): boolean {
    for (let i = 0; i < TYPE_FILL.steps; i++) {
      const done = this.sql
        .exec(
          `UPDATE git_objects SET type = (SELECT b.type FROM git_objects b WHERE b.oid = git_objects.base) WHERE oid IN (SELECT o.oid FROM git_objects o JOIN git_objects b ON b.oid = o.base WHERE o.type IS NULL AND b.type IS NOT NULL LIMIT ?) RETURNING oid`,
          TYPE_FILL.step,
        )
        .toArray().length;
      if (!done) return true;
    }
    return false;
  }

  /** Rows for pack `name` from its index and the header of each of its entries. */
  #fromIdx(name: string) {
    const idx = this.fs.readSync(`${PACKS}/${name}.idx`)!;
    const path = `${PACKS}/${name}.pack`;
    const end = this.fs.sizeSync(path)! - 20;
    const view = new DataView(idx.buffer, idx.byteOffset, idx.byteLength);
    const n = view.getUint32(8 + 255 * 4);
    const idsAt = 8 + 256 * 4;
    const offsAt = idsAt + n * 24;
    const offs = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const o = view.getUint32(offsAt + i * 4);
      if (o & 0x80000000) throw new Error(`${name} is over 2 GB`);
      offs[i] = o;
    }
    const order = new Uint32Array(n).map((_, i) => i).sort((a, b) => offs[a] - offs[b]);
    const sorted = Uint32Array.from(order, (i) => offs[i]);
    const idOf = (i: number) => idx.subarray(idsAt + i * 20, idsAt + i * 20 + 20);
    /** The entry (its place in the index) whose id is `id`, if this pack holds it: the index is sorted by id. */
    const byId = (id: Uint8Array): number => {
      let lo = 0;
      let hi = n;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        let d = 0;
        for (let k = 0; k < 20 && !d; k++) d = idx[idsAt + mid * 20 + k] - id[k];
        if (d < 0) lo = mid + 1;
        else hi = mid;
      }
      return lo < n && idOf(lo).every((x, k) => x === id[k]) ? lo : -1;
    };
    const types = new Uint8Array(n);
    const depths = new Uint32Array(n);
    const bases = new Int32Array(n).fill(-1);
    const baseIds: (Uint8Array | undefined)[] = new Array(n);
    const lens = new Uint32Array(n);
    for (let k = 0; k < n; k++) {
      const i = order[k];
      const at = offs[i];
      lens[i] = (k + 1 < n ? sorted[k + 1] : end) - at;
      const head = entryAt(this.#range(path, at, at + Math.min(lens[i], 64)), 0);
      if (head.kind === OFS_DELTA) {
        const want = at - head.back;
        let lo = 0;
        let hi = n;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (sorted[mid] < want) lo = mid + 1;
          else hi = mid;
        }
        if (lo < n && sorted[lo] === want) bases[i] = order[lo];
        baseIds[i] = bases[i] >= 0 ? idOf(bases[i]).slice() : undefined;
      } else if (head.kind === REF_DELTA) {
        const ref = this.#range(path, at, at + Math.min(lens[i], 64)).slice(head.ref, head.ref + 20);
        baseIds[i] = ref;
        bases[i] = byId(ref);
      } else types[i] = head.kind;
    }
    // Each delta's type and depth from its base's, a pass at a time until none changes; one on a base elsewhere is
    // counted as deep as a chain may be read, and its type found once every pack has rows.
    for (let changed = true; changed; ) {
      changed = false;
      for (let i = 0; i < n; i++) {
        if (types[i] || !baseIds[i]) continue;
        const b = bases[i];
        if (b < 0) {
          if (!depths[i]) [depths[i], changed] = [CHAIN_MAX, true];
        } else if (types[b]) {
          [types[i], depths[i], changed] = [types[b], depths[b] + 1, true];
        }
      }
    }
    const pack = this.#packId(name);
    for (let i = 0; i < n; i++) this.#put(idOf(i).slice(), pack, offs[i], lens[i], types[i], depths[i] || (baseIds[i] ? CHAIN_MAX : 0), baseIds[i]);
  }
}
