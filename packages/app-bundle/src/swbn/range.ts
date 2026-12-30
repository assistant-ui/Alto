// Range-loaded bundles: a signed bundle (sections.ts) on any static host that answers GET and HTTP Range requests,
// served file by file without keeping it whole, and without trusting that host (AUI-745). A cold read streams one GET
// from the start and reads only the gaps it skips by range; a warm one reads by range.
//
// The bundle's head hashes every response, in index order, and its signatures sign that (integrity.ts). So one small
// read (the head) proves who signed which files, and every later read is checked against its hash before a byte of it
// is used. Each file is a response ([headers, body]) checked whole, then decoded (RangeBundle.file): a big one too,
// downloaded whole once and answered by range from there.
//
// WebCrypto only: the sandbox's boot page and service worker, the dashboard
// and Node share this file.
import { equal, hex, sha256 } from "./digest.ts";
import { decodeResponse } from "./sections.ts";
import { findManifestAsync, type ManifestJson } from "./boot-manifest.ts";
import { BundleRangeError, KeptSource, type KeptPart, type RangeSource } from "./range-source.ts";
import type { FileEntry, RangeHead } from "./range-head.ts";
import { batchMisses, type BatchRead } from "./range-batch.ts";
import { bundlePaths, rangeAnswer } from "./range-response.ts";

export * from "./range-source.ts";
export * from "./range-head.ts";
export { batchFiles, batchRead, BATCH_BYTES, BATCH_FILES, type BatchRead } from "./range-batch.ts";
export * from "./range-response.ts";

/** Where checked bytes are kept between reads (the service worker's Cache Storage). */
export interface ByteCache {
  get(key: string): Promise<Uint8Array | undefined>;
  put(key: string, bytes: Uint8Array): Promise<void>;
}

/**
 * Where checked bytes are kept (ByteCache): by their hash, not by build, so a new build reads only the files whose
 * hash its device hasn't kept, and builds that share a file keep one copy. Every hit is checked against the signed
 * list again before it is used, as any read is.
 */
export const fileKey = (e: FileEntry) => `f/${hex(e.sha256)}`;

/** The cache keys a build's files are kept under (fileKey): what keeping only it keeps. */
export function cacheKeys(head: RangeHead): Set<string> {
  return new Set([...head.list.files.values()].map(fileKey));
}

/** Memory budget for recently served small files and stream-ahead joins. */
const PREFETCH_BYTES = 4 * 1024 * 1024;
/** How many big files (over PREFETCH_BYTES) a RangeBundle keeps checked in memory. */
const BIG_KEPT = 2;

/**
 * What streaming a bundle's files into Cache Storage takes, while requests are answered as bytes arrive: its URL, which
 * the service worker GETs whole itself (the files it holds already it skips past).
 */
export type BackgroundStream = { url: string };

interface StreamWaiter {
  promise: Promise<Uint8Array>;
  resolve: (bytes: Uint8Array) => void;
  reject: (error: unknown) => void;
  settled: boolean;
}

export type WaitUntil = (promise: Promise<unknown>) => void;

/** A verified bundle at a URL: each file read on demand and checked before use. */
export class RangeBundle {
  /** Checked bytes of recently served small files, by offset (bounded by PREFETCH_BYTES). */
  #memo = new Map<number, Uint8Array>();
  #memoBytes = 0;
  /**
   * Checked big files (over PREFETCH_BYTES), by offset: read whole once, then answered by range from here, so a file
   * read a piece at a time (the Code app's disk image) is read and hashed once per service worker, not once a read.
   */
  #big = new Map<number, Uint8Array>();
  /** Concurrent reads of the same file share one check and source read. */
  #inflight = new Map<string, Promise<Uint8Array>>();
  #cacheReads = 0;
  #batchMiss?: ReturnType<typeof batchMisses>;
  /** In-flight Cache Storage checks started by `warmCachedStartup()`, shared with `#checked()`. */
  #cacheWarm = new Map<string, Promise<Uint8Array | undefined>>();
  /** Files that an active background GET stream will deliver, by response offset. */
  #streaming = new Map<number, StreamWaiter>();
  #streamCursor = 0;
  #warmedFromCache = false;

  #remember(offset: number, bytes: Uint8Array) {
    if (this.#memo.has(offset) || bytes.byteLength > PREFETCH_BYTES) return;
    while (this.#memoBytes + bytes.byteLength > PREFETCH_BYTES && this.#memo.size > 0) {
      const oldest = this.#memo.keys().next().value!;
      this.#memoBytes -= this.#memo.get(oldest)!.byteLength;
      this.#memo.delete(oldest);
    }
    this.#memo.set(offset, bytes);
    this.#memoBytes += bytes.byteLength;
  }

  readonly source: RangeSource;
  readonly head: RangeHead;
  readonly cache?: ByteCache;
  /** Where the host answers one: files this bundle lacks, read in one request (BatchRead). */
  readonly batch?: BatchRead;

  constructor(source: RangeSource, head: RangeHead, cache?: ByteCache, batch?: BatchRead) {
    this.source = source;
    this.head = head;
    this.cache = cache;
    this.batch = batch;
    if (batch) this.#batchMiss = batchMisses(batch, () => this.#cacheReads > 0);
  }

  #base() {
    return this.head.base;
  }

  /** The entry for a path (bundlePaths). */
  find(path: string, navigate: boolean, html = true): FileEntry | undefined {
    const files = this.head.list.files;
    for (const p of bundlePaths(path, navigate, this.head.list.primary, html)) {
      const f = files.get(p);
      if (f) return f;
    }
    return undefined;
  }

  #checked(key: string, start: number, end: number, hash: Uint8Array, what: string, waitUntil?: WaitUntil, entry?: FileEntry): Promise<Uint8Array> {
    const existing = this.#inflight.get(key);
    if (existing) return existing;
    let run: Promise<Uint8Array> | undefined;
    run = (async () => {
      const warm = this.#cacheWarm.get(key);
      this.#cacheReads++;
      try {
        const cached = await (warm ?? this.cache?.get(key).catch(() => undefined));
        if (cached && (warm || equal(await sha256(cached), hash))) return cached;
      } finally {
        this.#cacheReads--;
      }
      // The background stream may have completed this file while cache.get() was in flight.
      const justStreamed = entry ? this.#memo.get(entry.offset) : undefined;
      if (justStreamed) return justStreamed;
      const base = this.#base();
      const waiter = entry ? this.#streaming.get(entry.offset) : undefined;
      if (waiter && base + entry!.offset - this.#streamCursor <= PREFETCH_BYTES) {
        const streamed = await waiter.promise.catch(() => undefined);
        if (streamed) return streamed;
      }
      // A whole file comes compressed where the host answers BatchRead; by range where it doesn't, or failed.
      const batched = entry && this.#batchMiss ? await this.#batchMiss(entry).catch(() => undefined) : undefined;
      const bytes = batched ?? (await this.source.read(base + start, base + end));
      if (bytes.length < end - start) throw new BundleRangeError(`Its host answered only part of ${what}.`, "fetch");
      if (bytes.length !== end - start || !equal(await sha256(bytes), hash)) {
        throw new BundleRangeError(`${what} does not match the bundle's signed file list. The bundle at its URL may have changed or been tampered with.`, "mismatch");
      }
      if (this.cache) {
        const write = this.cache.put(key, bytes).catch(() => {});
        if (waitUntil) waitUntil(write);
        else await write;
      }
      return bytes;
    })().finally(() => {
      if (this.#inflight.get(key) === run) this.#inflight.delete(key);
    });
    this.#inflight.set(key, run);
    return run;
  }

  /**
   * A file's body, checked whole against its hash; its status and headers go on `entry`. `once`: a big one isn't kept
   * in memory for the next read.
   */
  async file(entry: FileEntry, waitUntil?: WaitUntil, once = false): Promise<Uint8Array> {
    const res = decodeResponse(await this.#raw(entry, waitUntil, once));
    entry.status = res.status;
    entry.headers = res.headers;
    return res.body;
  }

  /** A file's bytes as its hash covers them. */
  async #raw(entry: FileEntry, waitUntil?: WaitUntil, once = false): Promise<Uint8Array> {
    const memo = this.#memo.get(entry.offset) ?? this.#big.get(entry.offset);
    if (memo) return memo;
    const bytes = await this.#checked(fileKey(entry), entry.offset, entry.offset + entry.length, entry.sha256, entry.path, waitUntil, entry);
    if (bytes.byteLength <= PREFETCH_BYTES) this.#remember(entry.offset, bytes);
    else if (!once) {
      // The last BIG_KEPT big files.
      this.#big.delete(entry.offset);
      this.#big.set(entry.offset, bytes);
      while (this.#big.size > BIG_KEPT) this.#big.delete(this.#big.keys().next().value!);
    }
    return bytes;
  }

  /**
   * Verifies any complete files held in `parts` straight into `#memo` so immediate navigations hit memory,
   * and returns the background write that persists those checked files to `this.cache`.
   */
  async warmFromParts(parts: KeptPart[]): Promise<() => Promise<void>> {
    if (!parts.length) return async () => {};
    this.#warmedFromCache = true;
    const kept = new KeptSource(undefined, parts);
    const maxEnd = Math.max(...parts.map((p) => p.start + p.bytes.length));
    const base = this.#base();
    const seen = new Set<number>();
    const toWrite: [FileEntry, Uint8Array][] = [];
    const entries = [...this.head.list.files.values()].filter((e) => {
      if (base + e.offset + e.length > maxEnd || seen.has(e.offset) || this.#memo.has(e.offset)) return false;
      seen.add(e.offset);
      return true;
    });
    await Promise.all(
      entries.map(async (e) => {
        if (e.length === 0) {
          const empty = new Uint8Array(0);
          if (equal(await sha256(empty), e.sha256)) {
            this.#remember(e.offset, empty);
            toWrite.push([e, empty]);
          }
          return;
        }
        const body = await kept.read(base + e.offset, base + e.offset + e.length).catch(() => undefined);
        if (!body || body.length !== e.length || !equal(await sha256(body), e.sha256)) return;
        this.#remember(e.offset, body);
        toWrite.push([e, body]);
      }),
    );
    return async () => {
      if (!this.cache || !toWrite.length) return;
      await Promise.all(toWrite.map(([e, bytes]) => this.cache!.put(fileKey(e), bytes).catch(() => {})));
    };
  }

  /**
   * Drains a single compressed GET of the bundle to EOF in the background, verifying each file against its signed
   * hash, waking any fetch waiting on it in `#streaming`, and persisting it to `this.cache` for offline use.
   * Registers upcoming entries in `#streaming` synchronously before returning so navigations that follow immediately
   * join the stream instead of issuing duplicate Range requests. Resolves with how many files it didn't reach (the GET
   * failed or ended early): those are read on demand, one by one, and the app doesn't open offline until they are.
   */
  streamInBackground(input: BackgroundStream): Promise<number> {
    if (this.#streaming.size > 0) return Promise.resolve(0);
    const base = this.#base();
    const seen = new Set<number>();
    const upcoming: FileEntry[] = [];
    for (const e of this.head.list.files.values()) {
      if (seen.has(e.offset)) continue;
      seen.add(e.offset);
      if (!this.#memo.has(e.offset)) upcoming.push(e);
    }
    upcoming.sort((a, b) => a.offset - b.offset);
    if (!upcoming.length) return Promise.resolve(0);
    this.#streamCursor = 0;
    for (const e of upcoming) {
      let resolve!: (bytes: Uint8Array) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<Uint8Array>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      promise.catch(() => {});
      this.#streaming.set(e.offset, { promise, resolve, reject, settled: false });
    }
    return (async () => {
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      let left: Uint8Array = new Uint8Array(0);
      let unreached = 0;
      let cursor = 0;
      const pendingWrites = new Set<Promise<void>>();
      let writeBytes = 0;

      const flushWrites = async () => {
        if (pendingWrites.size) await Promise.all(pendingWrites);
      };
      const queueWrite = async (key: string, bytes: Uint8Array) => {
        if (!this.cache) return;
        if (writeBytes + bytes.byteLength > PREFETCH_BYTES) await flushWrites();
        writeBytes += bytes.byteLength;
        const p = this.cache.put(key, bytes).catch(() => {}).finally(() => {
          pendingWrites.delete(p);
          writeBytes -= bytes.byteLength;
        });
        pendingWrites.add(p);
      };
      const skip = async (n: number): Promise<boolean> => {
        let rem = n;
        while (rem > 0) {
          if (!left.length) {
            const { done, value } = await reader!.read();
            if (done) return false;
            left = value;
          }
          const take = Math.min(left.length, rem);
          left = left.subarray(take);
          rem -= take;
          cursor += take;
          this.#streamCursor = cursor;
        }
        return true;
      };
      const readInto = async (dst: Uint8Array, at: number, length: number): Promise<boolean> => {
        let pos = at;
        let rem = length;
        while (rem > 0) {
          if (!left.length) {
            const { done, value } = await reader!.read();
            if (done) return false;
            left = value;
          }
          const take = Math.min(left.length, rem);
          dst.set(left.subarray(0, take), pos);
          left = left.subarray(take);
          pos += take;
          rem -= take;
          cursor += take;
          this.#streamCursor = cursor;
        }
        return true;
      };

      try {
        const res = await fetch(input.url, { credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
        if (!res.ok || !res.body) throw new BundleRangeError(`${input.url} answered ${res.status}.`, "fetch");
        reader = res.body.getReader();

        for (const e of upcoming) {
          const absStart = base + e.offset;
          const waiter = this.#streaming.get(e.offset);
          // One that starts before the stream's place (it overlaps the one before): read on demand instead.
          if (absStart < cursor) {
            if (waiter && !waiter.settled) {
              waiter.settled = true;
              waiter.reject(new BundleRangeError("Skipped in stream", "fetch"));
              this.#streaming.delete(e.offset);
            }
            continue;
          }
          const buf = new Uint8Array(e.length);
          if (absStart > cursor && !(await skip(absStart - cursor))) break;
          if (!(await readInto(buf, 0, e.length))) break;
          if (equal(await sha256(buf), e.sha256)) {
            this.#remember(e.offset, buf);
            if (waiter && !waiter.settled) {
              waiter.settled = true;
              waiter.resolve(buf);
              this.#streaming.delete(e.offset);
            }
            await queueWrite(fileKey(e), buf);
          } else if (waiter && !waiter.settled) {
            waiter.settled = true;
            waiter.reject(new BundleRangeError(`${e.path} does not match the bundle's signed file list.`, "mismatch"));
            this.#streaming.delete(e.offset);
          }
        }
        await reader.cancel().catch(() => {});
        await flushWrites();
      } catch {
        await reader?.cancel().catch(() => {});
      } finally {
        for (const [offset, waiter] of this.#streaming) {
          if (!waiter.settled) {
            waiter.settled = true;
            unreached++;
            waiter.reject(new BundleRangeError("Background stream ended", "fetch"));
          }
          this.#streaming.delete(offset);
        }
      }
      return unreached;
    })();
  }

  /**
   * Warms already-cached startup scripts, stylesheets, and manifests into `#memo` when a service worker wakes from
   * idle, without issuing network reads on cache misses. Concurrent subresource fetches join `#cacheWarm`.
   */
  async warmCachedStartup(): Promise<void> {
    if (this.#warmedFromCache || !this.cache) return;
    this.#warmedFromCache = true;
    const seen = new Set<number>();
    let total = 0;
    const tasks: Promise<unknown>[] = [];
    const sorted = [...this.head.list.files.values()].sort((a, b) => a.offset - b.offset);
    for (const e of sorted) {
      if (e.length === 0 || seen.has(e.offset)) continue;
      const type = Object.entries(e.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
      if (
        !/^\s*(?:text\/(?:javascript|css)|application\/(?:javascript|ecmascript|(?:manifest\+)?json))\b/i.test(type) &&
        !/\.(?:[cm]?js|css|webmanifest)$/i.test(e.path)
      ) {
        continue;
      }
      if (total + e.length > PREFETCH_BYTES) continue;
      seen.add(e.offset);
      total += e.length;
      if (this.#memo.has(e.offset)) continue;
      const key = fileKey(e);
      if (this.#inflight.has(key) || this.#cacheWarm.has(key)) continue;
      let run: Promise<Uint8Array | undefined> | undefined;
      run = (async () => {
        const cached = await this.cache!.get(key).catch(() => undefined);
        if (cached && cached.length === e.length && equal(await sha256(cached), e.sha256)) {
          this.#remember(e.offset, cached);
          return cached;
        }
        return undefined;
      })().finally(() => {
        if (this.#cacheWarm.get(key) === run) this.#cacheWarm.delete(key);
      });
      this.#cacheWarm.set(key, run);
      tasks.push(run);
    }
    await Promise.all(tasks);
  }

  /**
   * Checks and caches every file from a complete signed bundle in memory.
   * Used when a signed bundle is installed whole (alto:load / alto:stage) so the service worker serves it from ByteCache.
   */
  async storeAll(bundle: Uint8Array, cache: ByteCache): Promise<void> {
    const base = this.#base();
    const seen = new Set<number>();
    const entries = [...this.head.list.files.values()].filter((e) => {
      if (seen.has(e.offset)) return false;
      seen.add(e.offset);
      return true;
    });
    await Promise.all(
      entries.map(async (e) => {
        const body = bundle.subarray(base + e.offset, base + e.offset + e.length);
        if (body.length !== e.length || !equal(await sha256(body), e.sha256)) {
          throw new BundleRangeError(`${e.path} does not match the bundle's signed file list.`, "mismatch");
        }
        this.#remember(e.offset, body);
        await cache.put(fileKey(e), body);
      }),
    );
  }

  /** The response for a request of `entry`, its body (checked, from `file`), honoring a single Range. */
  respond(entry: FileEntry, rangeHeader: string | null, body: Uint8Array): Response {
    const headers = new Headers(entry.headers);
    const answer = rangeAnswer(rangeHeader, entry.status, body.length, headers);
    if (!answer.body) return new Response(null, { status: answer.status, headers });
    const { range } = answer;
    return new Response((range ? body.subarray(range.start, range.end) : body) as BodyInit, { status: answer.status, headers });
  }
}

const manifests = new WeakMap<RangeBundle, Promise<ManifestJson | undefined>>();

/** The bundle's manifest (findManifest), from its checked files, memoized per RangeBundle instance. */
export function rangeManifest(bundle: RangeBundle): Promise<ManifestJson | undefined> {
  let cached = manifests.get(bundle);
  if (!cached) {
    const read = async (path: string) => {
      const e = bundle.head.list.files.get(path);
      if (e?.status !== 200) return undefined;
      const body = await bundle.file(e);
      // An Alto bundle's status is known once read.
      return e.status === 200 ? new TextDecoder().decode(body) : undefined;
    };
    const promise = findManifestAsync(read, bundle.head.list.primary).catch((error) => {
      if (manifests.get(bundle) === promise) manifests.delete(bundle);
      throw error;
    });
    cached = promise;
    manifests.set(bundle, cached);
  }
  return cached;
}
