// Blob storage for LiveWorkers: env.alto.blobs, the same on every host.
//
// For what doesn't belong in a LiveWorker's SQLite: files people attach. One implementation of the rules, used by the
// cloud's supervisor (runtime/runner/app-runner.ts) and, through the host kit, by any other host. A host gives it two things:
//   - a SQLite to keep its index in (`exec`: the supervisor's own, never the app's);
//   - an object store for the bytes (`objects`): R2 in the cloud, plain files on a Mac.
//
// A blob is written in parts of at most 1 MB (the size of a request body an app can receive), appended in order,
// up to 1 GB; it is read back part by part, so no host has to pass a stream between processes. A blob belongs to
// one LiveWorker: its key is the LiveWorker's own name for it, and no other LiveWorker can name it.
//
// Room: every LiveWorker has 1 GB and 10,000 blobs. Its owner can give it more, up to what its host offers (`most`),
// through Alto's own prompt; the grant is kept here, beside the index.
// Taking it back deletes nothing: puts past the room fail `full` until the app deletes enough.
//
// Blobs owns the order of every write and the recovery from one cut off midway; a host's objects only store bytes,
// and nothing about a write depends on how or when a host's object store commits. The rules:
//   - A part the index names is never overwritten. A replace writes its first part beside the one in use (<key>/0
//     or <key>/0b, whichever the blob isn't on: blob_first says which), commits the row that names it, and only
//     then deletes the old parts.
//   - Every object no row names is listed in blob_trash, from before it is written until it is gone: a write that
//     throws or is cut off at any step leaves trash, never a row that names bytes it doesn't have. Each write's key
//     and every start delete the trash; a name a row names again (written by an older build) is kept.
//   - Blobs written before blob_first have every part at <key>/<n>, as do those whose part 0 never moved, and read
//     as they are. A build from before it (a Durable Object runs one for minutes after a deploy and after a revert)
//     replaces at <key>/0 with a new `at`, so blob_first counts only for the `at` it was written with.

import type { R2BucketLike } from "../../platform/config";

/** Runs one statement and returns its rows (empty for a write). */
export type BlobExec = (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[];

/** Where the bytes go: named objects, written whole. The host scopes the names to one LiveWorker. */
export interface BlobObjects {
  put(name: string, bytes: Uint8Array): Promise<void>;
  get(name: string): Promise<Uint8Array | null>;
  delete(names: string[]): Promise<void>;
  /**
   * Optional: moves bytes kept in an older layout, given every blob the index holds. Blobs runs it before its first
   * use of the store, and again on the next use if it threw.
   */
  migrate?(blobs: { key: string; parts: number; size: number }[]): Promise<void>;
}

export const BLOB_LIMITS = {
  /** One put: a part. */
  partBytes: 1024 * 1024,
  /** One blob, all its parts: 1 GB, the most one file on a message may be (the board protocol's MAX_ATTACHMENT_BYTES). */
  blobBytes: 1024 * 1024 * 1024,
  /** Every blob of one LiveWorker, before its owner gives it more room. */
  totalBytes: 1024 * 1024 * 1024,
  /** Blobs per LiveWorker for that much room; more room allows as many more per GB. */
  count: 10_000,
  /** The most blobs one list() answers. */
  page: 1000,
} as const;

/** A LiveWorker's room for blobs: what it may hold now, and the most its host would give it. */
export interface BlobRoom {
  /** Bytes it may hold in all. */
  bytes: number;
  /** Blobs it may hold. */
  blobs: number;
  /** The most bytes its host gives one LiveWorker; equal to `bytes` before any grant on a host that gives none. */
  most: number;
}

export const BLOB_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const TYPE = /^[\w.+-]+\/[\w.+-]+(?:;\s*charset=[\w-]+)?$/;

export interface BlobInfo {
  key: string;
  size: number;
  type: string;
  parts: number;
  /** When its first part was written (ms). */
  at: number;
}

/**
 * What Blobs tells its host: `blob-trash-kept`, objects it couldn't delete (kept for the next sweep). Fixed codes and
 * counts only: an error's text can hold a key, which an app may have named after what someone wrote.
 */
export type BlobLog = (event: "blob-trash-kept", fields: { objects: number; error: string }) => void;

/** An error's kind for a log: its code (ENOENT, EACCES) when it has one, else its name. */
function errorKind(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(code)) return code;
  return e instanceof Error && /^\w{1,40}$/.test(e.name) ? e.name : "unknown";
}

export class BlobError extends Error {
  readonly code: "bad-key" | "too-big" | "full" | "no-blob" | "bad-part" | "host-limit";
  constructor(code: BlobError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/** Where a replace puts a first part when the blob's is at <key>/0. */
const BESIDE = "0b";

/** A replace or delete by an older build can leave a first part outside the trash. */
const STALE_FIRSTS = `FROM blob_first f LEFT JOIN blobs b ON b.key = f.key WHERE b.key IS NULL OR b.at != f.at`;

// Hosts forward only blobHead(key) and blobPart(key, n). A stream carries its version in the key argument
// so it survives both hops. Ordinary keys are always strings.
function isBlobRead(key: unknown): key is { read: string; version?: unknown } {
  return typeof key === "object" && key !== null && "read" in key && typeof key.read === "string";
}

export class Blobs {
  readonly #exec: BlobExec;
  readonly #objects: BlobObjects;
  readonly #now: () => number;
  readonly #most: number;
  readonly #atomic: (fn: () => void) => void;
  readonly #log: BlobLog;
  readonly #admit?: (bytes: number, admitted: () => void) => Promise<string | undefined>;

  /**
   * `most`: the most room, in bytes, this host gives one LiveWorker when its owner allows it (the cloud: 20 GB; a host
   * that keeps files on its own disk: what its disk allows). Absent, the host gives none past the 1 GB every
   * LiveWorker has. `atomic`: runs `fn`'s statements as one transaction, all or nothing (Durable Objects:
   * transactionSync). `log`: where Blobs reports trash it couldn't delete (the host's own log, once per sweep).
   * `admit`: asked before a put that adds `bytes` writes them: why they may not be added (the cloud: its owner's storage
   * is full), which the put fails `full` with; undefined when they may, and then it called `admitted`, from which on
   * counted() has them.
   */
  constructor(runtime: { exec: BlobExec; objects: BlobObjects; now?: () => number; most?: number; atomic: (fn: () => void) => void; log?: BlobLog; admit?: (bytes: number, admitted: () => void) => Promise<string | undefined> }) {
    this.#exec = runtime.exec;
    this.#objects = runtime.objects;
    this.#now = runtime.now ?? Date.now;
    this.#most = Math.max(BLOB_LIMITS.totalBytes, runtime.most ?? 0);
    this.#atomic = runtime.atomic;
    this.#log = runtime.log ?? (() => {});
    this.#admit = runtime.admit;
    runtime.exec(`CREATE TABLE IF NOT EXISTS blobs (key TEXT PRIMARY KEY, size INTEGER NOT NULL, type TEXT NOT NULL, parts INTEGER NOT NULL, at INTEGER NOT NULL)`);
    runtime.exec(`CREATE TABLE IF NOT EXISTS blob_room (id INTEGER PRIMARY KEY CHECK (id = 1), bytes INTEGER NOT NULL)`);
    // list() pages in this order.
    runtime.exec(`CREATE INDEX IF NOT EXISTS blobs_at ON blobs (at, key)`);
    // The index's totals, so a put checks the room without summing every row. Written in the same synchronous turn as
    // the row they count (one transaction on Durable Objects). Counted once from the index where they are missing (a
    // LiveWorker with blobs from before them).
    runtime.exec(`CREATE TABLE IF NOT EXISTS blob_totals (id INTEGER PRIMARY KEY CHECK (id = 1), bytes INTEGER NOT NULL, count INTEGER NOT NULL)`);
    if (!runtime.exec(`SELECT 1 FROM blob_totals WHERE id = 1`).length) {
      runtime.exec(`INSERT INTO blob_totals (id, bytes, count) SELECT 1, coalesce(sum(size), 0), count(*) FROM blobs`);
    }
    // A blob's part 0 when it isn't <key>/0: only while the blob's `at` is still `at` (the header says why).
    runtime.exec(`CREATE TABLE IF NOT EXISTS blob_first (key TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL)`);
    // Objects no row names, to delete.
    runtime.exec(`CREATE TABLE IF NOT EXISTS blob_trash (name TEXT PRIMARY KEY, key TEXT NOT NULL)`);
    runtime.exec(`CREATE INDEX IF NOT EXISTS blob_trash_key ON blob_trash (key)`);
  }

  /** Every blob's bytes and how many there are. */
  #totals(): { bytes: number; count: number } {
    const r = this.#exec(`SELECT bytes, count FROM blob_totals WHERE id = 1`)[0]!;
    return { bytes: r.bytes as number, count: r.count as number };
  }
  #addToTotals(bytes: number, count: number) {
    this.#exec(`UPDATE blob_totals SET bytes = bytes + ?, count = count + ? WHERE id = 1`, bytes, count);
  }
  /**
   * What puts still writing their bytes will add: the totals count a put only once its bytes are written, and puts to
   * other keys check the room meanwhile. Kept in memory (a put cut off mid-write holds nothing after), so a host gives
   * each LiveWorker one Blobs, as #serial needs too.
   */
  #held = { bytes: 0, count: 0 };
  /** The part of #held.bytes that `admit` let in: a put still waiting for its answer isn't among them. */
  #admitted = 0;
  /** Every blob's bytes, those of admitted puts still writing too. */
  counted(): number {
    return this.#totals().bytes + this.#admitted;
  }

  // One version per opened key, shared by all its readers. Part names are reused and two replacements can have
  // the same millisecond. Forget the version only after a replacement or deletion commits. An append keeps it.
  #versions = new Map<string, string>();

  /** The room this LiveWorker has now: its owner's grant, within what the host gives today, or the base. */
  room(): BlobRoom {
    const granted = this.#exec(`SELECT bytes FROM blob_room WHERE id = 1`)[0]?.bytes as number | undefined;
    const bytes = Math.max(BLOB_LIMITS.totalBytes, Math.min(granted ?? 0, this.#most));
    return { bytes, blobs: Math.floor((BLOB_LIMITS.count * bytes) / BLOB_LIMITS.totalBytes), most: this.#most };
  }

  /**
   * Its owner's answer (the host's own call, never the app's): room for `bytes` in all. More than the host gives
   * throws `host-limit`; the base or less goes back to the base. Lowering it deletes nothing: what is over the new
   * room stays readable, and puts fail `full` until the app deletes enough.
   */
  setRoom(bytes: number): BlobRoom {
    if (bytes > this.#most) throw new BlobError("host-limit", `This host gives a file at most ${gb(this.#most)} for its files.`);
    if (bytes <= BLOB_LIMITS.totalBytes) this.#exec(`DELETE FROM blob_room`);
    else this.#exec(`INSERT INTO blob_room (id, bytes) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET bytes = excluded.bytes`, bytes);
    return this.room();
  }

  /** Writes to the same key wait for each other, including trash cleanup. */
  #queues = new Map<string, Promise<unknown>>();
  #serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.#queues.get(key) ?? Promise.resolve()).then(async () => {
      // Even the per-key sweep must wait for a successful migration.
      await this.#ready();
      try {
        return await fn();
      } finally {
        await this.#sweep(key);
      }
    });
    const tail = run.catch(() => {});
    this.#queues.set(key, tail);
    void tail.then(() => {
      if (this.#queues.get(key) === tail) this.#queues.delete(key);
    });
    return run;
  }

  /** Wait for startup and writes before closing the index. Their callers handle any failures. */
  async idle(): Promise<void> {
    if (this.#readied) await Promise.allSettled([this.#readied]);
    while (this.#queues.size) await Promise.all(this.#queues.values());
  }

  /** A host can reopen a file without ever reading a part. Keep migration lazy unless cleanup is pending. */
  async retryTrashOnOpen(): Promise<void> {
    const objects = this.#exec(`SELECT count(*) AS n FROM (
      SELECT name FROM blob_trash UNION SELECT f.name ${STALE_FIRSTS}
    )`)[0]!.n as number;
    if (!objects) return;
    try {
      await this.#ready();
    } catch (e) {
      // Migration failed before the sweep. The next use of the store retries it.
      this.#log("blob-trash-kept", { objects, error: errorKind(e) });
    }
  }

  /** The store's migrate, then the trash, once they have run without throwing. */
  #readied?: Promise<void>;
  #ready(): Promise<void> {
    this.#readied ??= (async () => {
      await this.#objects.migrate?.(this.#exec(`SELECT key, parts, size FROM blobs`) as { key: string; parts: number; size: number }[]);
      this.#atomic(() => {
        for (const f of this.#exec(`SELECT f.key, f.name ${STALE_FIRSTS}`)) {
          this.#trash(f.key as string, [f.name as string]);
          this.#exec(`DELETE FROM blob_first WHERE key = ?`, f.key as string);
        }
      });
      await this.#sweep();
    })().catch((e) => {
      this.#readied = undefined;
      throw e;
    });
    return this.#readied;
  }

  #row(key: string): BlobInfo | null {
    const r = this.#exec(`SELECT key, size, type, parts, at FROM blobs WHERE key = ?`, key)[0];
    return r ? { key: r.key as string, size: r.size as number, type: r.type as string, parts: r.parts as number, at: r.at as number } : null;
  }

  /** The object that holds part `n` of a blob (by its `key` and `at`): the fork copy reads it from the other side. */
  partName(info: Pick<BlobInfo, "key" | "at">, n: number): string {
    if (n > 0) return `${info.key}/${n}`;
    return (this.#exec(`SELECT name FROM blob_first WHERE key = ? AND at = ?`, info.key, info.at)[0]?.name as string | undefined) ?? `${info.key}/0`;
  }
  #names(info: BlobInfo): string[] {
    return Array.from({ length: info.parts }, (_, i) => this.partName(info, i));
  }
  /** Whether a row names the object now. */
  #named(key: string, name: string): boolean {
    const info = this.#row(key);
    if (!info) return false;
    const n = name.slice(key.length + 1);
    return /^[1-9]\d*$/.test(n) ? Number(n) < info.parts : name === this.partName(info, 0);
  }

  #trash(key: string, names: string[]) {
    for (const name of names) this.#exec(`INSERT OR IGNORE INTO blob_trash (name, key) VALUES (?, ?)`, name, key);
  }
  /** Deletes the trash (one key's, or all). What fails stays for the next write to that key, or start. */
  async #sweep(key?: string): Promise<void> {
    let rows: { name: string; key: string }[] = [];
    try {
      rows = (key === undefined ? this.#exec(`SELECT name, key FROM blob_trash`) : this.#exec(`SELECT name, key FROM blob_trash WHERE key = ?`, key)) as typeof rows;
      if (!rows.length) return;
      const names: string[] = [];
      for (const r of rows) {
        if (this.#named(r.key, r.name)) this.#exec(`DELETE FROM blob_trash WHERE name = ?`, r.name);
        else names.push(r.name);
      }
      await this.#drop(names);
    } catch (e) {
      // Kept: trash takes room on the host, never in the LiveWorker's.
      this.#log("blob-trash-kept", { objects: rows.length, error: errorKind(e) });
    }
  }
  /** Deletes these objects of the trash, and then their names. What fails stays for the next sweep. */
  async #drop(names: string[]): Promise<void> {
    if (!names.length) return;
    try {
      await this.#objects.delete(names);
      this.#atomic(() => {
        for (const name of names) this.#exec(`DELETE FROM blob_trash WHERE name = ?`, name);
      });
    } catch (e) {
      // Kept: trash takes room on the host, never in the LiveWorker's.
      this.#log("blob-trash-kept", { objects: names.length, error: errorKind(e) });
    }
  }

  /**
   * Writes a blob's first part, or with `append` its next one. Without `append` an existing blob of that key is
   * replaced. Each part is at most 1 MB; the parts of one blob at most 1 GB.
   */
  async put(key: unknown, data: unknown, options: { type?: unknown; append?: unknown } = {}): Promise<BlobInfo> {
    if (typeof key !== "string" || !BLOB_KEY.test(key)) throw new BlobError("bad-key", "A blob's key is 1 to 128 letters, digits, dots, dashes or underscores, starting with a letter or digit.");
    // Checked here, as the app's isolate sent it, before anything is copied or made of it: the app's own check runs
    // with globals it can replace.
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    if (!(bytes instanceof Uint8Array)) throw new BlobError("bad-part", "blobs.put(key, bytes): bytes is a Uint8Array or an ArrayBuffer.");
    if (bytes.byteLength > BLOB_LIMITS.partBytes) throw new BlobError("too-big", "One put is at most 1 MB; append the rest in further parts.");
    return this.#serial(key, () => this.#put(key, bytes, options));
  }

  async #put(key: string, bytes: Uint8Array, options: { type?: unknown; append?: unknown }): Promise<BlobInfo> {
    const existing = this.#row(key);
    const append = options.append === true;
    if (append && !existing) throw new BlobError("no-blob", "Nothing to append to: write the first part without append.");
    const base = append ? existing! : null;
    const size = (base?.size ?? 0) + bytes.byteLength;
    if (size > BLOB_LIMITS.blobBytes) throw new BlobError("too-big", `A blob is at most ${BLOB_LIMITS.blobBytes >> 30} GB.`);
    // Every other blob: the totals less this key's own, plus what other keys' puts hold while their bytes go.
    const totals = this.#totals();
    const room = this.room();
    if (totals.bytes + this.#held.bytes - (existing?.size ?? 0) + size > room.bytes) throw new BlobError("full", `This file's attachments would be over its room of ${gb(room.bytes)}.`);
    if (!existing && totals.count + this.#held.count >= room.blobs) throw new BlobError("full", `At most ${room.blobs} blobs.`);
    // Taken in the check's turn, let go in the totals' turn: puts to other keys check against it while the bytes go.
    const hold = { bytes: Math.max(0, size - (existing?.size ?? 0)), count: existing ? 0 : 1 };
    this.#held.bytes += hold.bytes;
    this.#held.count += hold.count;
    let admitted = 0;
    try {
      const no = hold.bytes ? await this.#admit?.(hold.bytes, () => (admitted ||= ((this.#admitted += hold.bytes), hold.bytes))) : undefined;
      if (no) throw new BlobError("full", no);
      const type = typeof options.type === "string" && TYPE.test(options.type) && options.type.length <= 100 ? options.type : (base?.type ?? "application/octet-stream");
      const part = base ? base.parts : 0;
      // A replace's first part goes beside the one in use: never over a part the row names.
      const name = base ? `${key}/${part}` : existing && this.partName(existing, 0) === `${key}/0` ? `${key}/${BESIDE}` : `${key}/0`;
      // Trash until its row commits: cut off before that, it is deleted.
      this.#trash(key, [name]);
      await this.#objects.put(name, bytes);
      const at = base?.at ?? this.#now();
      this.#atomic(() => {
        const was = this.#row(key);
        if (!base) {
          // What the row named before is trash once this one commits.
          const old = [...(was ? this.#names(was) : []), ...this.#exec(`SELECT name FROM blob_first WHERE key = ?`, key).map((r) => r.name as string)];
          this.#trash(key, old.filter((n) => n !== name));
          this.#exec(`DELETE FROM blob_first WHERE key = ?`, key);
          if (name !== `${key}/0`) this.#exec(`INSERT INTO blob_first (key, name, at) VALUES (?, ?, ?)`, key, name, at);
        }
        this.#addToTotals(size - (was?.size ?? 0), was ? 0 : 1);
        this.#exec(`INSERT INTO blobs (key, size, type, parts, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET size = excluded.size, type = excluded.type, parts = excluded.parts, at = excluded.at`, key, size, type, part + 1, at);
        this.#exec(`DELETE FROM blob_trash WHERE name = ?`, name);
      });
      if (!base) this.#versions.delete(key);
      return { key, size, type, parts: part + 1, at };
    } finally {
      this.#held.bytes -= hold.bytes;
      this.#admitted -= admitted;
      this.#held.count -= hold.count;
    }
  }

  head(key: unknown): (BlobInfo & { version?: string }) | null {
    if (typeof key === "string") return this.#row(key);
    if (!isBlobRead(key)) return null;
    const info = this.#row(key.read);
    if (!info) return null;
    let version = this.#versions.get(info.key);
    if (!version) {
      version = crypto.randomUUID();
      this.#versions.set(info.key, version);
    }
    return { ...info, version };
  }

  #checkVersion(key: string, version: unknown) {
    if (typeof version !== "string" || this.#versions.get(key) !== version) {
      throw new Error("The attachment changed during the read. Open it again.");
    }
  }

  /** One part's bytes (0 is the first); null past the last, or for no such blob. */
  async part(key: unknown, n: unknown): Promise<Uint8Array | null> {
    if (!isBlobRead(key)) return this.#part(key, n);
    const { read, version } = key;
    this.#checkVersion(read, version);
    const bytes = await this.#part(read, n);
    // A replacement can reuse the name while the object store is reading it.
    this.#checkVersion(read, version);
    return bytes;
  }

  async #part(key: unknown, n: unknown): Promise<Uint8Array | null> {
    if (typeof key !== "string" || typeof n !== "number" || !Number.isInteger(n) || n < 0) return null;
    if (!this.#row(key)) return null;
    await this.#ready();
    // The row as it is once the store is ready.
    const info = this.#row(key);
    if (!info || n >= info.parts) return null;
    return this.#objects.get(this.partName(info, n));
  }

  async delete(key: unknown): Promise<boolean> {
    if (typeof key !== "string") return false;
    return this.#serial(key, () => this.#delete(key));
  }

  async #delete(key: string): Promise<boolean> {
    const info = this.#row(key);
    if (!info) return false;
    // The row goes, its parts become trash (deleted after, by #serial).
    this.#atomic(() => {
      this.#trash(key, this.#names(info));
      this.#exec(`DELETE FROM blob_first WHERE key = ?`, key);
      this.#exec(`DELETE FROM blobs WHERE key = ?`, key);
      this.#addToTotals(-info.size, -1);
    });
    this.#versions.delete(key);
    return true;
  }

  /**
   * One page of blobs, oldest first (by `at`, then key): at most `limit` (1,000 unless asked, 1,000 at most). The
   * cursor is the last blob of a page: pass it as `after` for the next one (only its `at` and `key` are read). A page
   * shorter than `limit` is the last.
   */
  list(options: { after?: unknown; limit?: unknown } = {}): BlobInfo[] {
    const n = options.limit;
    const limit = typeof n === "number" && Number.isInteger(n) && n >= 1 ? Math.min(n, BLOB_LIMITS.page) : BLOB_LIMITS.page;
    const after = options.after as { at?: unknown; key?: unknown } | null | undefined;
    const rows =
      after && typeof after === "object" && typeof after.at === "number" && typeof after.key === "string"
        ? this.#exec(`SELECT key, size, type, parts, at FROM blobs WHERE (at, key) > (?, ?) ORDER BY at, key LIMIT ?`, after.at, after.key, limit)
        : this.#exec(`SELECT key, size, type, parts, at FROM blobs ORDER BY at, key LIMIT ?`, limit);
    return rows.map((r) => ({ key: r.key as string, size: r.size as number, type: r.type as string, parts: r.parts as number, at: r.at as number }));
  }

  /**
   * A fork's copy (AppRunner platformForkBlobs): one part's bytes as they are in the file forked from, then the blob's
   * row once every part is there. The host's own calls, never the app's: nothing is checked against the room, which
   * the fork has from that file too.
   */
  async adoptPart(key: string, part: number, bytes: Uint8Array): Promise<void> {
    await this.#ready();
    await this.#objects.put(`${key}/${part}`, bytes);
  }
  adopt(info: BlobInfo): void {
    if (this.#row(info.key)) return;
    this.#exec(`INSERT INTO blobs (key, size, type, parts, at) VALUES (?, ?, ?, ?, ?)`, info.key, info.size, info.type, info.parts, info.at);
    this.#addToTotals(info.size, 1);
  }
  /** Drops parts written for a blob that never got its row (its original went while it was copied). */
  async dropParts(key: string, parts: number): Promise<void> {
    if (!this.#row(key) && parts > 0) await this.#objects.delete(Array.from({ length: parts }, (_, i) => `${key}/${i}`));
  }
}

/** "20 GB", "1.5 GB", "512 MB": an amount of room for a message or a prompt. */
export function gb(bytes: number): string {
  if (bytes < 1024 ** 3) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.round((bytes / 1024 ** 3) * 10) / 10} GB`;
}

/** One LiveWorker's objects in the bucket: under a prefix only its supervisor knows how to name. */
export function r2Objects(bucket: R2BucketLike, prefix: string): BlobObjects {
  return {
    put: async (name, bytes) => void (await bucket.put(`${prefix}/${name}`, bytes)),
    get: async (name) => {
      const o = await bucket.get(`${prefix}/${name}`);
      return o ? new Uint8Array(await o.arrayBuffer()) : null;
    },
    delete: async (names) => {
      for (let i = 0; i < names.length; i += 500) await bucket.delete(names.slice(i, i + 500).map((n) => `${prefix}/${n}`));
    },
  };
}

/** Deletes everything one LiveWorker has in the bucket, a page of at most 1,000 at a time. */
export async function deleteAllUnder(bucket: R2BucketLike, prefix: string): Promise<void> {
  for (;;) {
    const { objects } = await bucket.list({ prefix: `${prefix}/` });
    if (!objects.length) return;
    await bucket.delete(objects.map((o) => o.key));
  }
}

/** An object store in memory (pnpm app:stub, and hosts that keep blobs in memory). */
export function memoryBlobObjects(): BlobObjects & { names(): string[] } {
  const all = new Map<string, Uint8Array>();
  return {
    put: async (name, bytes) => void all.set(name, bytes.slice()),
    get: async (name) => all.get(name)?.slice() ?? null,
    delete: async (names) => names.forEach((n) => all.delete(n)),
    names: () => [...all.keys()].sort(),
  };
}
