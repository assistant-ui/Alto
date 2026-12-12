// Range-loaded bundles: a signed .swbn on any static host that answers HTTP
// Range requests, served file by file without downloading it whole, and
// without trusting that host (AUI-745).
//
// The signer adds one attribute to the bundle's integrity block, next to
// webBundleId:
//
//   "apposFiles": {
//     "v": 1,
//     "wbn": bstr,            ; SHA-512 of the .wbn: what the signatures cover
//     "version": tstr,        ; the manifest's version ("0" if none)
//     ? "build": uint,        ; appos.build
//     "primary": tstr,        ; the path the app opens on
//     "files": { path: [status, headers, offset, length, sha256, ? table] }
//   }
//   table = [offset, length, sha256]   ; files of CHUNK_CUTOFF bytes or more
//
// Offsets are from the start of the .wbn (the bytes after the integrity
// block). A file's sha256 covers its payload; its headers (content type
// included) come from this list, never from the host. A big file's chunk
// table is a resource of its own in the bundle (CHUNKS_PREFIX + path,
// written by pack.ts): one SHA-256 per CHUNK_SIZE bytes, so a file streams
// and seeks one checked chunk at a time.
//
// The signatures already cover the integrity block with an empty signature
// list (integrity.ts), so this attribute is signed by the same signature:
// no second file, no second key. They also cover the .wbn's SHA-512, which a
// reader that never downloads the .wbn takes from this list. So one small
// read (the integrity block) proves who signed which files, and every later
// read is checked against its hash before a byte of it is used. Readers that
// don't know the attribute ignore it: the install path is unchanged.
//
// WebCrypto only: the sandbox's boot page and service worker, the dashboard,
// Node and the tests share this file.
import { CborError, type CborValue } from "./cbor.ts";
import { parseSignedBundle, verifySignatures, type SignedBundle } from "./integrity.ts";
import { findManifestAsync, readBootManifest, type ManifestJson } from "./boot-manifest.ts";
import { releaseError } from "./release.ts";
import { CHUNK_CUTOFF, CHUNK_SIZE, CHUNKS_PREFIX, chunkTable } from "./chunks.ts";
import { pathOfUrl, readWbn, type WbnResponse } from "./wbn.ts";

export { CHUNK_CUTOFF, CHUNK_SIZE, CHUNKS_PREFIX, chunkTable } from "./chunks.ts";
export { pathOfUrl, type WbnResponse } from "./wbn.ts";

export const FILES_ATTRIBUTE = "apposFiles";
/** The first read of a bundle: enough for the integrity block of most apps. */
export const HEAD_READ = 64 * 1024;
/** The first read when cold (nothing stored yet): brings the head and small apps in one round trip. */
export const COLD_HEAD_READ = 1024 * 1024;
/** The biggest integrity block accepted. */
export const MAX_HEAD = 16 * 1024 * 1024;
const MAX_FILES = 100_000;

export interface FileTable {
  offset: number;
  length: number;
  sha256: Uint8Array;
}

export interface FileEntry {
  path: string;
  status: number;
  headers: Record<string, string>;
  offset: number;
  length: number;
  sha256: Uint8Array;
  table?: FileTable;
}

export interface FileList {
  /** SHA-512 of the .wbn. */
  wbn: Uint8Array;
  version: string;
  build?: number;
  primary: string;
  files: Map<string, FileEntry>;
}

export class BundleRangeError extends Error {
  readonly code: string;
  constructor(message: string, code = "range") {
    super(message);
    this.code = code;
  }
}

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

function equal(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// --- Where each response sits in a .wbn (version b2)

/** Every response of a b2 .wbn with its payload's position, and the primary path. */
export function wbnResponses(wbn: Uint8Array): { primary?: string; responses: WbnResponse[] } {
  try {
    const { primary, responses } = readWbn(wbn);
    return { primary, responses };
  } catch (e) {
    throw new BundleRangeError(e instanceof Error ? e.message : String(e));
  }
}

// --- Building the list (sign time)

/**
 * The apposFiles attribute for a .wbn: every file but the sandbox's own
 * (CHUNKS_PREFIX), with its hash and headers, and a big file's chunk table
 * when the bundle has one (checked against the file here, so a stale table
 * fails at sign time, not in someone's browser).
 */
export async function buildFileList(wbn: Uint8Array): Promise<Map<string, CborValue>> {
  const { primary, responses } = wbnResponses(wbn);
  const manifest = readBootManifest(wbn);
  const version = manifest.version ?? "0";
  const byPath = new Map(responses.map((r) => [r.path, r]));
  const files = new Map<CborValue, CborValue>();
  for (const r of responses) {
    if (r.path.startsWith("/__appos/")) continue;
    const body = wbn.subarray(r.offset, r.offset + r.length);
    const entry: CborValue[] = [r.status, new Map(Object.entries(r.headers)), r.offset, r.length, await sha256(body)];
    const t = byPath.get(CHUNKS_PREFIX + r.path);
    if (t && r.length >= CHUNK_CUTOFF) {
      const table = wbn.subarray(t.offset, t.offset + t.length);
      if (!equal(table, chunkTable(body))) throw new BundleRangeError(`The chunk table for ${r.path} does not match the file.`);
      entry.push([t.offset, t.length, await sha256(table)]);
    }
    files.set(r.path, entry);
  }
  return new Map<string, CborValue>([
    ["v", 1],
    ["wbn", new Uint8Array(await crypto.subtle.digest("SHA-512", wbn as BufferSource))],
    ["version", version],
    ...(manifest.build !== undefined ? ([["build", manifest.build]] as [string, CborValue][]) : []),
    ["primary", primary ?? (byPath.has("/") ? "/" : "/index.html")],
    ["files", files],
  ]);
}

// --- Reading the list back (strict: it decides what is served)

const uint = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** The list from an integrity block's attributes, checked for shape. Undefined if it has none. */
export function decodeFileList(attributes: Map<CborValue, CborValue>): FileList | undefined {
  const raw = attributes.get(FILES_ATTRIBUTE);
  if (raw === undefined) return undefined;
  const bad = (why: string): never => {
    throw new BundleRangeError(`The bundle's file list is malformed: ${why}.`);
  };
  if (!(raw instanceof Map)) bad("not a map");
  const m = raw as Map<CborValue, CborValue>;
  if (m.get("v") !== 1) bad("unknown list version");
  const wbn = m.get("wbn");
  const version = m.get("version");
  const build = m.get("build");
  const primary = m.get("primary");
  const files = m.get("files");
  if (!(wbn instanceof Uint8Array) || wbn.length !== 64) bad("wbn");
  if (typeof version !== "string") bad("version");
  if (build !== undefined && !uint(build)) bad("build");
  if (typeof primary !== "string" || !primary.startsWith("/")) bad("primary");
  if (!(files instanceof Map) || files.size > MAX_FILES) bad("files");
  const out = new Map<string, FileEntry>();
  for (const [path, e] of files as Map<CborValue, CborValue>) {
    if (typeof path !== "string" || !path.startsWith("/") || !Array.isArray(e) || (e.length !== 5 && e.length !== 6)) bad("an entry");
    const [status, headers, offset, length, hash, table] = e as CborValue[];
    if (!uint(status) || status < 100 || status > 599 || !(headers instanceof Map) || !uint(offset) || !uint(length)) bad(String(path));
    if (!(hash instanceof Uint8Array) || hash.length !== 32) bad(String(path));
    const h: Record<string, string> = {};
    for (const [k, v] of headers as Map<CborValue, CborValue>) {
      if (typeof k !== "string" || typeof v !== "string") bad(`${String(path)} headers`);
      h[k as string] = v as string;
    }
    let t: FileTable | undefined;
    if (table !== undefined) {
      const [to, tl, th] = Array.isArray(table) ? table : [];
      if (!uint(to) || !uint(tl) || !(th instanceof Uint8Array) || th.length !== 32) bad(`${String(path)} table`);
      if (tl !== Math.ceil((length as number) / CHUNK_SIZE) * 32) bad(`${String(path)} table size`);
      t = { offset: to as number, length: tl as number, sha256: th as Uint8Array };
    }
    out.set(path as string, {
      path: path as string,
      status: status as number,
      headers: h,
      offset: offset as number,
      length: length as number,
      sha256: hash as Uint8Array,
      ...(t ? { table: t } : {}),
    });
  }
  const list: FileList = { wbn: wbn as Uint8Array, version: version as string, primary: primary as string, files: out };
  if (build !== undefined) list.build = build as number;
  const problem = releaseError({ version: list.version, build: list.build });
  if (problem) bad(problem);
  return list;
}

// --- Where the bytes come from

/** Reads bytes [start, end) of the bundle. May return fewer at the end of the file. */
export interface RangeSource {
  read(start: number, end: number): Promise<Uint8Array>;
}

/** Bytes of a bundle, by where they start in it. */
export interface KeptPart {
  start: number;
  bytes: Uint8Array;
}

/** A part a KeptSource holds or is reading: [start, end), the end where its answer ends once it has it. */
interface Held {
  start: number;
  end: number;
  bytes: Promise<Uint8Array>;
  got?: Uint8Array;
}

/**
 * A source that keeps what it reads, and answers from it: so the shell, which reads an app's head and small files to
 * add it, hands them to the app's sandbox (appos:load-range `seed`), whose same reads then cost nothing. A read takes
 * what it holds, or is already reading for another read, from there, and asks `inner` only for the gaps: no byte is
 * read twice, though the head read and the prefetches after it (and beside each other) overlap. Kept bytes are
 * trusted no more than read ones: everything read is checked against the signed file list.
 */
export class KeptSource implements RangeSource {
  #parts: Held[] = [];
  private readonly inner?: RangeSource;

  constructor(inner?: RangeSource, parts: KeptPart[] = []) {
    this.inner = inner;
    for (const p of parts) this.#parts.push({ start: p.start, end: p.start + p.bytes.length, bytes: Promise.resolve(p.bytes), got: p.bytes });
  }

  /** The bytes it holds. */
  get parts(): KeptPart[] {
    return this.#parts.flatMap((p) => (p.got ? [{ start: p.start, bytes: p.got }] : []));
  }

  async read(start: number, end: number): Promise<Uint8Array> {
    const pieces: { want: number; bytes: Promise<Uint8Array> }[] = [];
    for (let at = start; at < end; ) {
      const held = this.#parts.find((p) => p.start <= at && at < p.end);
      if (held) {
        const from = at - held.start;
        const to = Math.min(end, held.end) - held.start;
        pieces.push({ want: to - from, bytes: held.bytes.then((b) => b.subarray(from, to)) });
        at = held.start + to;
        continue;
      }
      if (!this.inner) throw new BundleRangeError("Those bytes weren't handed over.", "fetch");
      const next = Math.min(end, ...this.#parts.filter((p) => p.start > at).map((p) => p.start));
      pieces.push({ want: next - at, bytes: this.#read(at, next) });
      at = next;
    }
    const got = await Promise.all(pieces.map((p) => p.bytes));
    // Fewer bytes than asked: the end of the file. Nothing after it.
    const short = got.findIndex((b, i) => b.length < pieces[i]!.want);
    const parts = short < 0 ? got : got.slice(0, short + 1);
    const out = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
    let o = 0;
    for (const b of parts) out.set(b, (o += b.length) - b.length);
    return out;
  }

  /** Reads [start, end) from `inner`, kept, and counted as held while in flight; dropped again if it fails. */
  #read(start: number, end: number): Promise<Uint8Array> {
    const part: Held = { start, end, bytes: this.inner!.read(start, end) };
    this.#parts.push(part);
    part.bytes.then(
      (b) => {
        part.got = b;
        part.end = start + b.length;
      },
      () => this.#parts.splice(this.#parts.indexOf(part), 1),
    );
    return part.bytes;
  }

  /** How many bytes it keeps. */
  get size(): number {
    return this.parts.reduce((n, p) => n + p.bytes.length, 0);
  }
}

/**
 * A bundle at a URL, read with Range requests. A host that answers 200 (no
 * Range support) is read whole once, and every later read is a slice of
 * that. No cookies, no referrer.
 */
export class HttpRangeSource implements RangeSource {
  #whole?: Promise<Uint8Array>;
  /** False once the host answered a Range request with the whole file (200): it has no Range support. */
  ranged = true;

  readonly url: string;
  private readonly fetcher: typeof fetch;

  constructor(url: string, fetcher: typeof fetch = (input, init) => fetch(input, init)) {
    this.url = url;
    this.fetcher = fetcher;
  }

  async read(start: number, end: number): Promise<Uint8Array> {
    if (end <= start) return new Uint8Array(0);
    if (this.#whole) return (await this.#whole).slice(start, end);
    const res = await this.fetcher(this.url, {
      headers: { range: `bytes=${start}-${end - 1}` },
      credentials: "omit",
      // Revalidate: a new version may have replaced the file. Checked bytes are cached apart (ByteCache).
      cache: "no-cache",
      referrerPolicy: "no-referrer",
    });
    if (res.status === 206) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > end - start) throw new BundleRangeError(`${this.url} answered more bytes than asked for.`);
      return bytes;
    }
    if (res.status === 200) {
      // No Range support: this one answer is the whole file.
      this.ranged = false;
      this.#whole ??= res.arrayBuffer().then((b) => new Uint8Array(b));
      return (await this.#whole).slice(start, end);
    }
    if (res.status === 416) return new Uint8Array(0);
    // "gone": the host no longer keeps this build (feeds prune old ones). The shell moves the app to its feed's newest.
    throw new BundleRangeError(`${this.url} answered ${res.status}.`, res.status === 404 || res.status === 410 ? "gone" : "fetch");
  }
}

// --- The head: integrity block and list, from one small read

export interface RangeHead {
  signed: SignedBundle;
  list: FileList;
  /** The integrity block's bytes; offsets in the list start after it. */
  block: Uint8Array;
}

/** Whether a head failed to parse because the read stopped short of its end. */
export function truncated(error: unknown) {
  return error instanceof CborError || /unexpected end|runs past the end/.test(String((error as Error)?.message));
}

/** Parses an integrity block that carries a file list. Signatures are not checked here. */
export function parseHead(bytes: Uint8Array): RangeHead {
  const signed = parseSignedBundle(bytes);
  const list = decodeFileList(signed.blockAttributes);
  if (!list) throw new BundleRangeError("This bundle has no signed file list, so it can't be loaded from its URL. Sign it again with a current appos.", "no-list");
  return { signed, list, block: bytes.slice(0, signed.blockLength) };
}

/**
 * The head of a whole .swbn in memory. One signed without a file list (before AUI-745) gets the list its .wbn would
 * have been signed with: it carries the .wbn's SHA-512, which the signatures cover, so verifyHead proves it the same
 * way. Only from the whole bundle: kept, it must be kept whole (the sandbox's stored .swbn).
 */
export async function wholeHead(swbn: Uint8Array): Promise<RangeHead> {
  const signed = parseSignedBundle(swbn);
  const list =
    decodeFileList(signed.blockAttributes) ??
    decodeFileList(new Map([[FILES_ATTRIBUTE, await buildFileList(swbn.subarray(signed.blockLength))]]))!;
  return { signed, list, block: swbn.slice(0, signed.blockLength) };
}

/** Reads the head with as few reads as it takes: `initialRead` bytes (HEAD_READ by default), then more if the block is bigger. */
export async function readHead(source: RangeSource, initialRead = HEAD_READ): Promise<RangeHead> {
  let want = Math.max(HEAD_READ, Math.min(initialRead, MAX_HEAD));
  for (;;) {
    const bytes = await source.read(0, want);
    try {
      return parseHead(bytes);
    } catch (error) {
      if (!truncated(error) || bytes.length < want || want >= MAX_HEAD) throw error;
      want = Math.min(want * 4, MAX_HEAD);
    }
  }
}

/** Checks every signature on the head against the .wbn hash the list carries. Returns the signing keys. */
export function verifyHead(head: RangeHead): Promise<string[]> {
  return verifySignatures(head.signed, head.list.wbn);
}

// --- Serving checked bytes

/** Where checked bytes are kept between reads (the service worker's Cache Storage). */
export interface ByteCache {
  get(key: string): Promise<Uint8Array | undefined>;
  put(key: string, bytes: Uint8Array): Promise<void>;
}

export interface ByteRange {
  start: number;
  /** Exclusive. */
  end: number;
}

/**
 * One Range header against a file of `size` bytes: the range, "unsatisfiable",
 * or undefined (no header, or one this doesn't serve, such as several ranges:
 * the whole file is sent).
 */
export function parseRangeHeader(value: string | null, size: number): ByteRange | "unsatisfiable" | undefined {
  const m = value && /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!m || (m[1] === "" && m[2] === "")) return undefined;
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0) return "unsatisfiable";
    return { start: Math.max(0, size - n), end: size };
  }
  const start = Number(m[1]);
  const end = m[2] === "" ? size : Math.min(size, Number(m[2]) + 1);
  if (start >= size || end <= start) return "unsatisfiable";
  return { start, end };
}

/** What a bundle's cached bytes are filed under: its hash. */
export const bundleKey = (head: RangeHead): string => hex(head.list.wbn).slice(0, 32);

/** What a first open reads in one go (prefetch): the app's small files, up to this many bytes. */
export const PREFETCH_BYTES = 4 * 1024 * 1024;
/** Files closer than this in the bundle are read in one range, gap and all. */
const PREFETCH_GAP = 64 * 1024;

/** A verified bundle at a URL: each file read on demand and checked before use. */
export class RangeBundle {
  /** Checked bytes of prefetched files, by offset. */
  #memo = new Map<number, Uint8Array>();

  readonly source: RangeSource;
  readonly head: RangeHead;
  readonly cache?: ByteCache;

  constructor(source: RangeSource, head: RangeHead, cache?: ByteCache) {
    this.source = source;
    this.head = head;
    this.cache = cache;
  }

  /**
   * Reads many files at once: those `want` picks (by default every file
   * without a chunk table), up to `maxBytes`, as few ranges as their places in
   * the bundle allow, all read in parallel. Each file is checked like any
   * other read and kept (in the cache, and here) for the reads that follow.
   * So a first open costs about one round trip, not one per file.
   */
  async prefetch({ want = (e: FileEntry) => !e.table, maxBytes = PREFETCH_BYTES }: { want?: (e: FileEntry) => boolean; maxBytes?: number } = {}): Promise<void> {
    const picked: FileEntry[] = [];
    let total = 0;
    const seen = new Set<number>();
    for (const e of this.head.list.files.values()) {
      if (!want(e) || seen.has(e.offset) || total + e.length > maxBytes) continue;
      seen.add(e.offset);
      picked.push(e);
      total += e.length;
    }
    picked.sort((a, b) => a.offset - b.offset);
    // Skip files already verified in cache (e.g. when a bundle moved URLs or a previous boot was cut off).
    const missing = this.cache
      ? (
          await Promise.all(
            picked.map(async (e) => {
              const cached = await this.cache!.get(`${this.key}/f/${e.offset}`).catch(() => undefined);
              if (cached && cached.length === e.length && equal(await sha256(cached), e.sha256)) {
                this.#memo.set(e.offset, cached);
                return undefined;
              }
              return e;
            }),
          )
        ).filter((e): e is FileEntry => e !== undefined)
      : picked;
    const spans: FileEntry[][] = [];
    for (const e of missing) {
      const last = spans.at(-1)?.at(-1);
      if (last && e.offset - (last.offset + last.length) <= PREFETCH_GAP) spans.at(-1)!.push(e);
      else spans.push([e]);
    }
    const base = this.#base();
    await Promise.all(
      spans.map(async (span) => {
        const start = span[0].offset;
        const end = Math.max(...span.map((e) => e.offset + e.length));
        const bytes = await this.source.read(base + start, base + end);
        await Promise.all(
          span.map(async (e) => {
            const body = bytes.slice(e.offset - start, e.offset - start + e.length);
            // A file that doesn't check out is left for its own read, which reports it.
            if (body.length !== e.length || !equal(await sha256(body), e.sha256)) return;
            this.#memo.set(e.offset, body);
            await this.cache?.put(`${this.key}/f/${e.offset}`, body).catch(() => {});
          }),
        );
      }),
    );
  }

  /** The cache key prefix: the bundle's hash. */
  get key(): string {
    return bundleKey(this.head);
  }

  #base() {
    return this.head.block.length;
  }

  /** The entry for a path, as the sandbox serves stored bundles (store.ts lookup). */
  find(path: string, navigate: boolean): FileEntry | undefined {
    const files = this.head.list.files;
    const hit = files.get(path) ?? (path.endsWith("/") ? files.get(`${path}index.html`) : undefined);
    if (hit || !navigate) return hit;
    for (const p of [this.head.list.primary, "/", "/index.html"]) {
      const f = files.get(p);
      if (f) return f;
    }
    return undefined;
  }

  async #checked(key: string, start: number, end: number, hash: Uint8Array, what: string): Promise<Uint8Array> {
    const cached = await this.cache?.get(key).catch(() => undefined);
    if (cached && equal(await sha256(cached), hash)) return cached;
    const base = this.#base();
    const bytes = await this.source.read(base + start, base + end);
    if (bytes.length !== end - start || !equal(await sha256(bytes), hash)) {
      throw new BundleRangeError(`${what} does not match the bundle's signed file list. The bundle at its URL may have changed or been tampered with.`, "mismatch");
    }
    await this.cache?.put(key, bytes).catch(() => {});
    return bytes;
  }

  /** A whole file, checked against its hash. */
  file(entry: FileEntry): Promise<Uint8Array> {
    const memo = this.#memo.get(entry.offset);
    if (memo) return Promise.resolve(memo);
    return this.#checked(`${this.key}/f/${entry.offset}`, entry.offset, entry.offset + entry.length, entry.sha256, entry.path);
  }

  /** A big file's chunk hashes, from its checked table. */
  async table(entry: FileEntry): Promise<Uint8Array> {
    const t = entry.table!;
    return this.#checked(`${this.key}/t/${t.offset}`, t.offset, t.offset + t.length, t.sha256, `The chunk table of ${entry.path}`);
  }

  /** Chunk `i` of a big file, checked against its table. */
  chunk(entry: FileEntry, table: Uint8Array, i: number): Promise<Uint8Array> {
    const start = entry.offset + i * CHUNK_SIZE;
    const end = Math.min(entry.offset + entry.length, start + CHUNK_SIZE);
    return this.#checked(`${this.key}/c/${entry.offset}/${i}`, start, end, table.subarray(i * 32, i * 32 + 32), `${entry.path} (chunk ${i})`);
  }

  /**
   * Bytes [start, end) of a file as a stream that never carries an unchecked
   * byte: a chunked file is read chunk by chunk, each checked, then trimmed;
   * any other file is read whole and checked first. A mismatch errors the
   * stream.
   */
  stream(entry: FileEntry, { start, end }: ByteRange = { start: 0, end: entry.length }): ReadableStream<Uint8Array> {
    if (!entry.table) {
      return new ReadableStream({
        pull: async (c) => {
          c.enqueue((await this.file(entry)).slice(start, end));
          c.close();
        },
      });
    }
    let table: Uint8Array | undefined;
    let i = Math.floor(start / CHUNK_SIZE);
    const last = Math.floor((end - 1) / CHUNK_SIZE);
    return new ReadableStream({
      pull: async (c) => {
        if (end <= start || i > last) {
          c.close();
          return;
        }
        table ??= await this.table(entry);
        const bytes = await this.chunk(entry, table, i);
        const from = i * CHUNK_SIZE;
        c.enqueue(bytes.slice(Math.max(0, start - from), Math.min(bytes.length, end - from)));
        if (++i > last) c.close();
      },
    });
  }

  /**
   * Checks and caches every file (and chunked file's table and chunks) from a complete .swbn buffer in memory.
   * Used when a signed bundle is installed whole (appos:load / appos:stage) so the service worker serves it from ByteCache.
   */
  async storeAll(swbn: Uint8Array): Promise<void> {
    if (!this.cache) return;
    const base = this.#base();
    const seen = new Set<number>();
    const entries = [...this.head.list.files.values()].filter((e) => {
      if (seen.has(e.offset)) return false;
      seen.add(e.offset);
      return true;
    });
    await Promise.all(
      entries.map(async (e) => {
        if (e.table) {
          const t = e.table;
          const tableBytes = swbn.subarray(base + t.offset, base + t.offset + t.length);
          if (tableBytes.length !== t.length || !equal(await sha256(tableBytes), t.sha256)) {
            throw new BundleRangeError(`The chunk table of ${e.path} does not match the bundle's signed file list.`, "mismatch");
          }
          await this.cache!.put(`${this.key}/t/${t.offset}`, tableBytes);
          const count = Math.ceil(e.length / CHUNK_SIZE);
          for (let i = 0; i < count; i++) {
            const start = e.offset + i * CHUNK_SIZE;
            const end = Math.min(e.offset + e.length, start + CHUNK_SIZE);
            const chunk = swbn.subarray(base + start, base + end);
            if (chunk.length !== end - start || !equal(await sha256(chunk), tableBytes.subarray(i * 32, i * 32 + 32))) {
              throw new BundleRangeError(`${e.path} (chunk ${i}) does not match the bundle's signed file list.`, "mismatch");
            }
            await this.cache!.put(`${this.key}/c/${e.offset}/${i}`, chunk);
          }
          return;
        }
        const body = swbn.subarray(base + e.offset, base + e.offset + e.length);
        if (body.length !== e.length || !equal(await sha256(body), e.sha256)) {
          throw new BundleRangeError(`${e.path} does not match the bundle's signed file list.`, "mismatch");
        }
        this.#memo.set(e.offset, body);
        await this.cache!.put(`${this.key}/f/${e.offset}`, body);
      }),
    );
  }

  /** The response for a request of `entry`, honoring a single Range. Headers come from the signed list. Pass `preloaded` (already checked) to skip re-reading. */
  respond(entry: FileEntry, rangeHeader: string | null, preloaded?: Uint8Array): Response {
    const headers = new Headers(entry.headers);
    headers.set("accept-ranges", "bytes");
    if (NULL_BODY.has(entry.status)) return new Response(null, { status: entry.status, headers });
    const range = entry.status === 200 ? parseRangeHeader(rangeHeader, entry.length) : undefined;
    if (range === "unsatisfiable") {
      headers.set("content-range", `bytes */${entry.length}`);
      return new Response(null, { status: 416, headers });
    }
    if (range) {
      headers.set("content-range", `bytes ${range.start}-${range.end - 1}/${entry.length}`);
      headers.set("content-length", String(range.end - range.start));
      return new Response(
        preloaded ? (preloaded.subarray(range.start, range.end) as BodyInit) : this.stream(entry, range),
        { status: 206, headers },
      );
    }
    headers.set("content-length", String(entry.length));
    return new Response(preloaded ? (preloaded as BodyInit) : this.stream(entry), { status: entry.status, headers });
  }
}

const NULL_BODY = new Set([101, 103, 204, 205, 304]);

/** The primary document's text, checked (or "" if it has none). */
export async function primaryHtml(bundle: RangeBundle): Promise<string> {
  const e = bundle.find(bundle.head.list.primary, true);
  return e ? new TextDecoder().decode(await bundle.file(e)) : "";
}

/** The bundle's manifest (findManifest), from its checked files. */
export function rangeManifest(bundle: RangeBundle): Promise<ManifestJson | undefined> {
  const read = async (path: string) => {
    const e = bundle.head.list.files.get(path);
    return e?.status === 200 ? new TextDecoder().decode(await bundle.file(e)) : undefined;
  };
  return findManifestAsync(read, bundle.head.list.primary);
}
