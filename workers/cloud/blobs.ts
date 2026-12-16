// Blob storage for LiveWorkers: env.appos.blobs, the same on every host.
//
// For what doesn't belong in a LiveWorker's SQLite: files people attach. One implementation of the rules, used by the
// cloud's supervisor (worker.ts) and, through the host kit, by any other host. A host gives it two things:
//   - a SQLite to keep its index in (`exec`: the supervisor's own, never the app's);
//   - an object store for the bytes (`objects`): R2 in the cloud, plain files on a Mac.
//
// A blob is written in parts of at most 1 MB (the size of a request body an app can receive), appended in order,
// up to 1 GB; it is read back part by part, so no host has to pass a stream between processes. A blob belongs to
// one LiveWorker: its key is the LiveWorker's own name for it, and no other LiveWorker can name it.
//
// Room: every LiveWorker has 1 GB and 10,000 blobs. Its owner can give it more, up to what its host offers (`most`),
// through appOS's own prompt; the grant is kept here, beside the index.
// Taking it back deletes nothing: puts past the room fail `full` until the app deletes enough.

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

export class BlobError extends Error {
  readonly code: "bad-key" | "too-big" | "full" | "no-blob" | "bad-part" | "host-limit";
  constructor(code: BlobError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export class Blobs {
  readonly #exec: BlobExec;
  readonly #objects: BlobObjects;
  readonly #now: () => number;
  readonly #most: number;

  /**
   * `most`: the most room, in bytes, this host gives one LiveWorker when its owner allows it (the cloud: 20 GB; a host
   * that keeps files on its own disk: what its disk allows). Absent, the host gives none past the 1 GB every
   * LiveWorker has.
   */
  constructor(runtime: { exec: BlobExec; objects: BlobObjects; now?: () => number; most?: number }) {
    this.#exec = runtime.exec;
    this.#objects = runtime.objects;
    this.#now = runtime.now ?? Date.now;
    this.#most = Math.max(BLOB_LIMITS.totalBytes, runtime.most ?? 0);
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

  /** Each key's writes, one at a time: a replace, an append or a delete that overlapped another left parts no row counts. */
  #queues = new Map<string, Promise<unknown>>();
  #serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.#queues.get(key) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => {});
    this.#queues.set(key, tail);
    void tail.then(() => {
      if (this.#queues.get(key) === tail) this.#queues.delete(key);
    });
    return run;
  }

  /** The store's migrate, once it has run without throwing. */
  #migrated?: Promise<void>;
  #ready(): Promise<void> {
    if (!this.#objects.migrate) return Promise.resolve();
    this.#migrated ??= this.#objects.migrate(this.#exec(`SELECT key, parts, size FROM blobs`) as { key: string; parts: number; size: number }[]).catch((e) => {
      this.#migrated = undefined;
      throw e;
    });
    return this.#migrated;
  }

  #row(key: string): BlobInfo | null {
    const r = this.#exec(`SELECT key, size, type, parts, at FROM blobs WHERE key = ?`, key)[0];
    return r ? { key: r.key as string, size: r.size as number, type: r.type as string, parts: r.parts as number, at: r.at as number } : null;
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
    await this.#ready();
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
    try {
      const type = typeof options.type === "string" && TYPE.test(options.type) && options.type.length <= 100 ? options.type : (base?.type ?? "application/octet-stream");
      const part = base ? base.parts : 0;
      // The bytes first, the index after: a part the index doesn't count is never read.
      await this.#objects.put(`${key}/${part}`, bytes);
      if (existing && !append && existing.parts > 1) await this.#objects.delete(Array.from({ length: existing.parts - 1 }, (_, i) => `${key}/${i + 1}`));
      const at = base?.at ?? this.#now();
      // The row as it is now (clear() may have run while the bytes went), so the totals move by what changes.
      const was = this.#row(key);
      this.#addToTotals(size - (was?.size ?? 0), was ? 0 : 1);
      this.#exec(`INSERT INTO blobs (key, size, type, parts, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET size = excluded.size, type = excluded.type, parts = excluded.parts, at = excluded.at`, key, size, type, part + 1, at);
      return { key, size, type, parts: part + 1, at };
    } finally {
      this.#held.bytes -= hold.bytes;
      this.#held.count -= hold.count;
    }
  }

  head(key: unknown): BlobInfo | null {
    return typeof key === "string" ? this.#row(key) : null;
  }

  /** One part's bytes (0 is the first); null past the last, or for no such blob. */
  async part(key: unknown, n: unknown): Promise<Uint8Array | null> {
    if (typeof key !== "string" || typeof n !== "number" || !Number.isInteger(n) || n < 0) return null;
    const info = this.#row(key);
    if (!info || n >= info.parts) return null;
    await this.#ready();
    return this.#objects.get(`${key}/${n}`);
  }

  async delete(key: unknown): Promise<boolean> {
    if (typeof key !== "string") return false;
    return this.#serial(key, () => this.#delete(key));
  }

  async #delete(key: string): Promise<boolean> {
    await this.#ready();
    const info = this.#row(key);
    if (!info) return false;
    this.#exec(`DELETE FROM blobs WHERE key = ?`, key);
    this.#addToTotals(-info.size, -1);
    await this.#objects.delete(Array.from({ length: info.parts }, (_, i) => `${key}/${i}`));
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

  /** Deletes every blob and its room (the LiveWorker was deleted for good). */
  async clear(): Promise<void> {
    await this.#ready();
    const all = this.#exec(`SELECT key, parts FROM blobs`) as { key: string; parts: number }[];
    this.#exec(`DELETE FROM blobs`);
    this.#exec(`UPDATE blob_totals SET bytes = 0, count = 0`);
    this.#exec(`DELETE FROM blob_room`);
    for (const b of all) await this.#objects.delete(Array.from({ length: b.parts }, (_, i) => `${b.key}/${i}`));
  }
}

/** "20 GB", "1.5 GB", "512 MB": an amount of room for a message or a prompt. */
export function gb(bytes: number): string {
  if (bytes < 1024 ** 3) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.round((bytes / 1024 ** 3) * 10) / 10} GB`;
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
