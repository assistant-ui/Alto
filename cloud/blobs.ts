// Blob storage for LiveWorkers: env.appos.blobs, the same on every host (docs/host-contract.md, "Blobs").
//
// For what doesn't belong in a LiveWorker's SQLite: files people attach. One implementation of the rules, used by the
// cloud's supervisor (worker.ts) and, through the host kit, by any other host. A host gives it two things:
//   - a SQLite to keep its index in (`exec`: the supervisor's own, never the app's);
//   - an object store for the bytes (`objects`): R2 in the cloud, plain files on a Mac.
//
// A blob is written in parts of at most 1 MB (the size of a request body an app can receive), appended in order,
// up to 1 GB; it is read back part by part, so no host has to pass a stream between processes. A blob belongs to
// one LiveWorker: its key is the LiveWorker's own name for it, and no other LiveWorker can name it.

/** Runs one statement and returns its rows (empty for a write). */
export type BlobExec = (sql: string, ...params: (string | number | null)[]) => Record<string, unknown>[];

/** Where the bytes go: named objects, written whole. The host scopes the names to one LiveWorker. */
export interface BlobObjects {
  put(name: string, bytes: Uint8Array): Promise<void>;
  get(name: string): Promise<Uint8Array | null>;
  delete(names: string[]): Promise<void>;
}

export const BLOB_LIMITS = {
  /** One put: a part. */
  partBytes: 1024 * 1024,
  /** One blob, all its parts: 1 GB, the most one file on a message may be (the board protocol's MAX_ATTACHMENT_BYTES). */
  blobBytes: 1024 * 1024 * 1024,
  /** Every blob of one LiveWorker. */
  totalBytes: 1024 * 1024 * 1024,
  /** Blobs per LiveWorker. */
  count: 10_000,
} as const;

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
  readonly code: "bad-key" | "too-big" | "full" | "no-blob" | "bad-part";
  constructor(code: BlobError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export class Blobs {
  readonly #exec: BlobExec;
  readonly #objects: BlobObjects;
  readonly #now: () => number;

  constructor(runtime: { exec: BlobExec; objects: BlobObjects; now?: () => number }) {
    this.#exec = runtime.exec;
    this.#objects = runtime.objects;
    this.#now = runtime.now ?? Date.now;
    runtime.exec(`CREATE TABLE IF NOT EXISTS blobs (key TEXT PRIMARY KEY, size INTEGER NOT NULL, type TEXT NOT NULL, parts INTEGER NOT NULL, at INTEGER NOT NULL)`);
  }

  #row(key: string): BlobInfo | null {
    const r = this.#exec(`SELECT key, size, type, parts, at FROM blobs WHERE key = ?`, key)[0];
    return r ? { key: r.key as string, size: r.size as number, type: r.type as string, parts: r.parts as number, at: r.at as number } : null;
  }

  /**
   * Writes a blob's first part, or with `append` its next one. Without `append` an existing blob of that key is
   * replaced. Each part is at most 1 MB; the parts of one blob at most 1 GB.
   */
  async put(key: unknown, bytes: Uint8Array, options: { type?: unknown; append?: unknown } = {}): Promise<BlobInfo> {
    if (typeof key !== "string" || !BLOB_KEY.test(key)) throw new BlobError("bad-key", "A blob's key is 1 to 128 letters, digits, dots, dashes or underscores.");
    if (!(bytes instanceof Uint8Array)) throw new BlobError("bad-part", "blobs.put(key, bytes): bytes is a Uint8Array or an ArrayBuffer.");
    if (bytes.byteLength > BLOB_LIMITS.partBytes) throw new BlobError("too-big", "One put is at most 1 MB; append the rest in further parts.");
    const existing = this.#row(key);
    const append = options.append === true;
    if (append && !existing) throw new BlobError("no-blob", "Nothing to append to: write the first part without append.");
    const base = append ? existing! : null;
    const size = (base?.size ?? 0) + bytes.byteLength;
    if (size > BLOB_LIMITS.blobBytes) throw new BlobError("too-big", `A blob is at most ${BLOB_LIMITS.blobBytes >> 30} GB.`);
    const used = this.#exec(`SELECT coalesce(sum(size), 0) AS n, count(*) AS c FROM blobs WHERE key != ?`, key)[0]!;
    if ((used.n as number) + size > BLOB_LIMITS.totalBytes) throw new BlobError("full", `This file's attachments are over ${BLOB_LIMITS.totalBytes >> 30} GB.`);
    if (!existing && (used.c as number) >= BLOB_LIMITS.count) throw new BlobError("full", `At most ${BLOB_LIMITS.count} blobs.`);
    const type = typeof options.type === "string" && TYPE.test(options.type) && options.type.length <= 100 ? options.type : (base?.type ?? "application/octet-stream");
    const part = base ? base.parts : 0;
    // The bytes first, the index after: a part the index doesn't count is never read.
    await this.#objects.put(`${key}/${part}`, bytes);
    if (existing && !append && existing.parts > 1) await this.#objects.delete(Array.from({ length: existing.parts - 1 }, (_, i) => `${key}/${i + 1}`));
    const at = base?.at ?? this.#now();
    this.#exec(`INSERT INTO blobs (key, size, type, parts, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET size = excluded.size, type = excluded.type, parts = excluded.parts, at = excluded.at`, key, size, type, part + 1, at);
    return { key, size, type, parts: part + 1, at };
  }

  head(key: unknown): BlobInfo | null {
    return typeof key === "string" ? this.#row(key) : null;
  }

  /** One part's bytes (0 is the first); null past the last, or for no such blob. */
  async part(key: unknown, n: unknown): Promise<Uint8Array | null> {
    if (typeof key !== "string" || typeof n !== "number" || !Number.isInteger(n) || n < 0) return null;
    const info = this.#row(key);
    if (!info || n >= info.parts) return null;
    return this.#objects.get(`${key}/${n}`);
  }

  async delete(key: unknown): Promise<boolean> {
    if (typeof key !== "string") return false;
    const info = this.#row(key);
    if (!info) return false;
    this.#exec(`DELETE FROM blobs WHERE key = ?`, key);
    await this.#objects.delete(Array.from({ length: info.parts }, (_, i) => `${key}/${i}`));
    return true;
  }

  list(): BlobInfo[] {
    return this.#exec(`SELECT key, size, type, parts, at FROM blobs ORDER BY at`).map((r) => ({ key: r.key as string, size: r.size as number, type: r.type as string, parts: r.parts as number, at: r.at as number }));
  }

  /** Deletes every blob (the LiveWorker was deleted for good). */
  async clear(): Promise<void> {
    const all = this.list();
    this.#exec(`DELETE FROM blobs`);
    for (const b of all) await this.#objects.delete(Array.from({ length: b.parts }, (_, i) => `${b.key}/${i}`));
  }
}

/** An object store in memory, for tests. */
export function memoryBlobObjects(): BlobObjects & { names(): string[] } {
  const all = new Map<string, Uint8Array>();
  return {
    put: async (name, bytes) => void all.set(name, bytes.slice()),
    get: async (name) => all.get(name)?.slice() ?? null,
    delete: async (names) => names.forEach((n) => all.delete(n)),
    names: () => [...all.keys()].sort(),
  };
}
