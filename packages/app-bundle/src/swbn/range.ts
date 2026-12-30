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
import { equal, hex, sha256, sha256Hex } from "./digest.ts";
import { FormatError, isWebBundle, parseSignedBundle, verifySignatures, type SignedBundle } from "./integrity.ts";
import { decodeResponse } from "./sections.ts";
import { bootManifestInfo, findManifestAsync, type ManifestJson } from "./boot-manifest.ts";
import { releaseError } from "./release.ts";
import { pathOfUrl } from "./wbn.ts";

/** The first read of a bundle: enough for the head of most apps. */
export const HEAD_READ = 64 * 1024;
/** The biggest head accepted. */
export const MAX_HEAD = 16 * 1024 * 1024;

/**
 * A file of the bundle: offset, length and sha256 are its response's ([headers, body]), and status and headers are
 * known once it is read (RangeBundle.file fills them in; until then those the head read, or 200 and none).
 */
export interface FileEntry {
  path: string;
  status: number;
  headers: Record<string, string>;
  offset: number;
  length: number;
  sha256: Uint8Array;
}

interface FileList {
  /** The build's hash (sections.ts): what its signatures sign. */
  hash: Uint8Array;
  version: string;
  build?: number;
  primary: string;
  files: Map<string, FileEntry>;
}

export class BundleRangeError extends Error {
  readonly code: string;
  constructor(message: string, code = "range", options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/**
 * Whether a bundle's host couldn't be read (offline, down, a dropped connection, an answer cut short, a
 * page where the bundle should be), so its check wasn't made. Only a read from its host says so: any other error of reading a bundle is a check that said no, or "gone", a build its host no longer keeps.
 */
export const outage = (error: unknown): boolean => error instanceof BundleRangeError && error.code === "fetch";

/** A range-loaded build's name, the shell's and the sandbox's alike: "range:" and the SHA-256 of its head (RangeHead.block), hex. */
export const rangeHash = async (block: Uint8Array): Promise<string> => `range:${await sha256Hex(block)}`;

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
 * add it, hands them to the app's sandbox (alto:load-range `seed`), whose same reads then cost nothing. A read takes
 * what it holds, or is already reading for another read, from there, and asks `inner` only for the gaps: no byte is
 * read twice, though the head read and the prefetches after it (and beside each other) overlap. Kept bytes are
 * trusted no more than read ones: everything read is checked against the signed file list.
 */
export class KeptSource implements RangeSource {
  #parts: Held[] = [];
  private readonly inner?: RangeSource;

  constructor(inner?: RangeSource, parts: KeptPart[] = []) {
    this.inner = inner;
    for (const p of parts) this.keep(p);
  }

  /** A local copy of a part. RangeBundle still checks the file against its signed digest. */
  keep({ start, bytes }: KeptPart) {
    this.#parts.push({ start, end: start + bytes.length, bytes: Promise.resolve(bytes), got: bytes });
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
      if (!this.inner) throw new BundleRangeError("Those bytes weren't handed over.", "mismatch");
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

/** The start of an ordinary GET. Offsets count bytes after the browser's HTTP decompression. */
class Download {
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
  #left: Uint8Array = new Uint8Array();
  #pending = Promise.resolve<Uint8Array>(this.#left);
  #next = 0;

  constructor(body: ReadableStream<Uint8Array>) {
    this.#reader = body.getReader();
  }

  /** Reserve consecutive reads in order. Leave gaps and unbounded reads to HTTP Range. */
  read(start: number, end: number): Promise<Uint8Array> | undefined {
    if (start !== this.#next || end - start > MAX_HEAD) return;
    this.#next = end;
    this.#pending = this.#pending.then(() => this.#take(end - start));
    return this.#pending;
  }

  async #take(length: number): Promise<Uint8Array> {
    const bytes = new Uint8Array(length);
    let at = 0;
    while (at < length) {
      if (!this.#left.length) {
        const { done, value } = await this.#reader.read();
        if (done) return bytes.slice(0, at);
        this.#left = value;
      }
      const take = Math.min(this.#left.length, length - at);
      bytes.set(this.#left.subarray(0, take), at);
      this.#left = this.#left.subarray(take);
      at += take;
    }
    return bytes;
  }

  /** A parallel seek must leave the first span's in-flight read intact. */
  stop() {
    void this.#pending.then(() => {
      // Give a completed response a chance to report EOF before cancelling the unused tail.
      void this.#reader.read().catch(() => {});
      return this.#reader.cancel();
    }).catch(() => {});
  }
}

/** Cold opens stream the start of a bundle. Head checks and seeks use Range. No cookies, no referrer. Each failure is an `outage`, or "gone". */
export class HttpRangeSource implements RangeSource {
  #download?: Download;
  #whole?: Promise<Uint8Array>;

  readonly url: string;
  private readonly fetcher: typeof fetch;

  constructor(url: string, fetcher: typeof fetch = (input, init) => fetch(input, init)) {
    this.url = url;
    this.fetcher = fetcher;
  }

  /** What a read or a start failed with. */
  #failed(error: unknown): BundleRangeError {
    return error instanceof BundleRangeError ? error : new BundleRangeError(`Could not read ${this.url}: ${error instanceof Error ? error.message : String(error)}`, "fetch");
  }

  async #get(range?: string): Promise<Response> {
    const res = await this.fetcher(this.url, {
      headers: range ? { range } : undefined,
      credentials: "omit",
      // A cached encoded GET can give a later Range the wrong bytes. Cache only verified files (ByteCache).
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    if (res.status === 200 || (range && (res.status === 206 || res.status === 416))) return res;
    void res.body?.cancel().catch(() => {});
    // "gone": the host no longer keeps this build (feeds prune old ones). The shell moves the app to its feed's newest.
    throw new BundleRangeError(`${this.url} answered ${res.status}.`, res.status === 404 || res.status === 410 ? "gone" : "fetch");
  }

  /** Start a plain GET when the head and the files after it are both wanted. */
  async start() {
    const res = await this.#get().catch((e: unknown) => {
      throw this.#failed(e);
    });
    if (!res.body) throw new BundleRangeError(`${this.url} answered with no body.`, "fetch");
    this.#download = new Download(res.body);
  }

  /** A whole response is still open, including when the server ignored a Range for the head. */
  get streaming(): boolean {
    return !!this.#download;
  }

  stop() {
    this.#download?.stop();
    this.#download = undefined;
  }

  /**
   * The whole answer's bytes [start, end). One that failed (a dropped connection) goes, so the next read asks again; so
   * does one that ended before `end` (cut short with a clean end, or a read past a small bundle's end, which then reads
   * it once more).
   */
  async #fromWhole(start: number, end: number): Promise<Uint8Array> {
    const whole = this.#whole!;
    try {
      const bytes = await whole;
      if (bytes.length < end && this.#whole === whole) this.#whole = undefined;
      return bytes.slice(start, end);
    } catch (error) {
      if (this.#whole === whole) this.#whole = undefined;
      throw error;
    }
  }

  read(start: number, end: number): Promise<Uint8Array> {
    return this.#read(start, end).catch((e: unknown) => {
      throw this.#failed(e);
    });
  }

  async #read(start: number, end: number): Promise<Uint8Array> {
    if (end <= start) return new Uint8Array(0);
    if (this.#whole) return this.#fromWhole(start, end);
    if (this.#download) {
      const part = this.#download.read(start, end);
      if (part) return part;
      this.stop();
    }
    const res = await this.#get(`bytes=${start}-${end - 1}`);
    if (res.status === 206) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > end - start) throw new BundleRangeError(`${this.url} answered more bytes than asked for.`, "fetch");
      return bytes;
    }
    if (res.status === 416) {
      void res.body?.cancel().catch(() => {});
      return new Uint8Array(0);
    }
    // A host can ignore a Range for the head and send the whole file. Stream just the prefix now.
    // A contiguous read can keep going on this response, otherwise stop() cancels the unused tail.
    if (start === 0 && end <= MAX_HEAD && res.body && !this.#whole && !this.#download) {
      this.#download = new Download(res.body);
      return this.#download.read(0, end)!;
    }
    // No Range support: keep one whole answer even if several seeks were in flight.
    if (this.#whole) void res.body?.cancel().catch(() => {});
    else this.#whole = res.arrayBuffer().then((b) => new Uint8Array(b));
    return this.#fromWhole(start, end);
  }
}

// --- The head, from one small read

export interface RangeHead {
  signed: SignedBundle;
  list: FileList;
  /** What is kept to check the build again: the head with its primary page and manifest (parseHead reads it back alone). */
  block: Uint8Array;
  /** Where the list's offsets count from: the responses section's start. */
  base: number;
}

/** Whether a head failed to parse because the read stopped short of its end: as it says itself, or readHead's outage. */
export function truncated(error: unknown) {
  const why = error instanceof BundleRangeError ? error.cause : error;
  return why instanceof FormatError && why.truncated;
}

/** The list of a bundle, from its head: every response but the sandbox's own (/__alto/), and the release. */
function appFileList(signed: SignedBundle): FileList {
  const app = signed.app!;
  const manifest = bootManifestInfo(app.manifest);
  if (manifest.buildError) throw new BundleRangeError(manifest.buildError);
  const files = new Map<string, FileEntry>();
  app.index.forEach((e, i) => {
    const path = pathOfUrl(e.url);
    if (path.startsWith("/__alto/") || files.has(path)) return;
    const read = app.read.get(i);
    files.set(path, { path, status: read?.status ?? 200, headers: read?.headers ?? {}, offset: e.offset, length: e.length, sha256: e.sha256 });
  });
  const list: FileList = { hash: app.buildHash, version: manifest.version ?? "0", primary: app.primaryPath, files };
  if (manifest.build !== undefined) list.build = manifest.build;
  const problem = releaseError({ version: list.version, build: list.build });
  if (problem) throw new BundleRangeError(problem);
  return list;
}

/** Parses a signed bundle's head. Signatures are not checked here. */
export function parseHead(bytes: Uint8Array): RangeHead {
  const signed = parseSignedBundle(bytes);
  return { signed, list: appFileList(signed), block: bytes.slice(0, signed.app.end), base: signed.app.base };
}

/**
 * Reads the head with as few reads as it takes: HEAD_READ bytes, then more if the head is bigger. An answer that is no
 * Web Bundle at all (a maintenance page, a proxy's or a hotel network's sign-in), or ends inside the head, is an
 * `outage`: nothing was checked.
 */
export async function readHead(source: RangeSource, first = HEAD_READ): Promise<RangeHead> {
  let want = first;
  // A complete small bundle handed over by the parent can be shorter than HEAD_READ. Do not seek past EOF.
  const seed = source instanceof KeptSource && source.parts.find((p) => p.start === 0);
  if (seed && seed.bytes.length < want) {
    try { return parseHead(seed.bytes); } catch { /* A partial seed still needs the rest of the head. */ }
  }
  for (;;) {
    const bytes = await source.read(0, want);
    if (!isWebBundle(bytes)) throw new BundleRangeError("What its host answered isn't an app bundle.", "fetch");
    try {
      return parseHead(bytes);
    } catch (error) {
      if (!truncated(error)) throw error;
      if (bytes.length < want) throw new BundleRangeError("Its host answered only part of the bundle.", "fetch", { cause: error });
      if (want >= MAX_HEAD) throw error;
      want = Math.min(Math.max(want * 4, (error as FormatError).need ?? 0), MAX_HEAD);
    }
  }
}

/** Checks every signature on the head against the build's hash the list carries. Returns the signing keys. */
export function verifyHead(head: RangeHead): Promise<string[]> {
  return verifySignatures(head.signed);
}

/** The most of a bundle checkAllFiles reads at once. */
const CHECK_READ = 16 * 1024 * 1024;

/**
 * Reads every file of a bundle's head from `source` and checks each against its hash, and that nothing follows
 * but the bundle's length (as verifyBundle checks a whole one): what a store that never holds the bundle whole checks
 * before it keeps it (deploy.ts verifyDeployRange). Files close together are read in one
 * range; one bigger than CHECK_READ is hashed as a stream (DigestStream, in Workers).
 */
export async function checkAllFiles(source: RangeSource, head: RangeHead): Promise<void> {
  const index = head.signed.app.index;
  const entries = [...index].sort((a, b) => a.offset - b.offset);
  const mismatch = (url: string) => new BundleRangeError(`${url} does not match the bundle's signed hashes.`, "mismatch");
  // parseAppBundle checked the responses fill their section after their count. The file ends with its length, right
  // after them: no byte the build hash doesn't name is kept.
  const end = head.signed.app.sections.get("responses")!.end;
  const tail = await source.read(end, end + 10);
  if (tail.length !== 9 || tail[0] !== 0x48 || new DataView(tail.buffer, tail.byteOffset, 9).getBigUint64(1) !== BigInt(end + 9)) {
    throw new BundleRangeError("The bundle's length doesn't match its sections.", "mismatch");
  }
  for (let i = 0; i < entries.length; ) {
    const first = entries[i]!;
    if (first.length > CHECK_READ) {
      const Digest = (crypto as unknown as { DigestStream?: new (alg: string) => WritableStream<Uint8Array> & { digest: Promise<ArrayBuffer> } }).DigestStream;
      if (!Digest) throw new BundleRangeError(`${first.url} is too big to check here.`);
      const digest = new Digest("SHA-256");
      const writer = digest.getWriter();
      for (let at = 0; at < first.length; at += CHECK_READ) {
        const want = Math.min(CHECK_READ, first.length - at);
        const bytes = await source.read(head.base + first.offset + at, head.base + first.offset + at + want);
        if (bytes.length !== want) throw mismatch(first.url);
        await writer.write(bytes);
      }
      await writer.close();
      if (!equal(new Uint8Array(await digest.digest), first.sha256)) throw mismatch(first.url);
      i++;
      continue;
    }
    let j = i;
    let end = first.offset;
    while (j < entries.length && entries[j]!.length <= CHECK_READ && Math.max(end, entries[j]!.offset + entries[j]!.length) - first.offset <= CHECK_READ) {
      end = Math.max(end, entries[j]!.offset + entries[j]!.length);
      j++;
    }
    const bytes = await source.read(head.base + first.offset, head.base + end);
    for (const e of entries.slice(i, j)) {
      const raw = bytes.subarray(e.offset - first.offset, e.offset - first.offset + e.length);
      if (raw.length !== e.length || !equal(await sha256(raw), e.sha256)) throw mismatch(e.url);
    }
    i = j;
  }
}

// --- Serving checked bytes

/**
 * Files of a bundle in one request (AUI-913), from a host that answers it: the store's
 * /api/cloud/bundles/<DID>/<hash>/files?at=<offset>,<offset>,…, which a Worker answers compressed. The files' bytes,
 * in the order asked, back to back; the offsets are the files' in the bundle's signed list. Trusted no more than a
 * range read: each file is checked against the list before it is used.
 */
export type BatchRead = (entries: FileEntry[]) => Promise<Uint8Array[]>;

/** Most files in one batch request, and most bytes. */
export const BATCH_FILES = 256;
export const BATCH_BYTES = 16 * 1024 * 1024;

/** A BatchRead from the batch URL of a bundle (`url`, then ?at=), in requests of BATCH_FILES and BATCH_BYTES at most. */
export function batchRead(url: string, fetcher: typeof fetch = (input, init) => fetch(input, init)): BatchRead {
  return async (entries) => {
    const groups: FileEntry[][] = [];
    let bytes = Infinity;
    for (const e of entries) {
      if (e.length > BATCH_BYTES) throw new BundleRangeError(`${e.path} is too big for one request.`, "fetch");
      if (bytes + e.length > BATCH_BYTES || groups.at(-1)!.length >= BATCH_FILES) {
        groups.push([]);
        bytes = 0;
      }
      groups.at(-1)!.push(e);
      bytes += e.length;
    }
    const out = await Promise.all(
      groups.map(async (group) => {
        const res = await fetcher(`${url}?at=${group.map((e) => e.offset).join(",")}`, { credentials: "omit", referrerPolicy: "no-referrer" });
        if (!res.ok) throw new BundleRangeError(`${url} answered ${res.status}.`, "fetch");
        const body = new Uint8Array(await res.arrayBuffer());
        let at = 0;
        const files = group.map((e) => body.subarray(at, (at += e.length)));
        if (at !== body.length) throw new BundleRangeError(`${url} answered ${body.length} bytes, not ${at}.`, "fetch");
        return files;
      }),
    );
    return out.flat();
  };
}

/**
 * The host's side of BatchRead: the files at `at` (offsets, as asked) of the bundle `source` holds, each checked
 * against its signed list, read in as few ranges as their places allow. Undefined when `at` names no file of it, more
 * than BATCH_FILES or more than BATCH_BYTES.
 */
export async function batchFiles(source: RangeSource, head: RangeHead, at: string): Promise<Uint8Array | undefined> {
  const byOffset = new Map([...head.list.files.values()].map((e) => [e.offset, e]));
  const parts = at.split(",");
  if (!at || parts.length > BATCH_FILES) return undefined;
  const entries: FileEntry[] = [];
  let total = 0;
  for (const p of parts) {
    const e = /^\d{1,15}$/.test(p) ? byOffset.get(Number(p)) : undefined;
    if (!e) return undefined;
    entries.push(e);
    total += e.length;
  }
  if (total > BATCH_BYTES) return undefined;
  const kept = new KeptSource(source);
  const base = head.base;
  const sorted = [...new Set(entries)].sort((a, b) => a.offset - b.offset);
  const spans: FileEntry[][] = [];
  for (const e of sorted) {
    const last = spans.at(-1)?.at(-1);
    if (last && e.offset - (last.offset + last.length) <= PREFETCH_GAP) spans.at(-1)!.push(e);
    else spans.push([e]);
  }
  await Promise.all(spans.map((s) => kept.read(base + s[0]!.offset, base + Math.max(...s.map((e) => e.offset + e.length)))));
  const out = new Uint8Array(total);
  let o = 0;
  for (const e of entries) {
    const body = await kept.read(base + e.offset, base + e.offset + e.length);
    if (body.length !== e.length || !equal(await sha256(body), e.sha256)) throw new BundleRangeError(`${e.path} does not match the bundle's signed file list.`, "mismatch");
    out.set(body, o);
    o += e.length;
  }
  return out;
}

/** Where checked bytes are kept between reads (the service worker's Cache Storage). */
export interface ByteCache {
  get(key: string): Promise<Uint8Array | undefined>;
  put(key: string, bytes: Uint8Array): Promise<void>;
}

interface ByteRange {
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
  // An empty file has no byte to name: it is sent whole.
  if (size === 0) return undefined;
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
/** Files closer than this in the bundle are read in one range, gap and all. */
const PREFETCH_GAP = 64 * 1024;
/** Untrusted parts handed over postMessage (alto:stream-range): capped at 16 MiB. */
const MAX_PARTS = 16 * 1024 * 1024;

/** Sanitizes untrusted `{ start, bytes }` parts received over postMessage into bounded KeptPart slices. */
export function keptParts(raw: unknown): KeptPart[] {
  if (!Array.isArray(raw)) return [];
  const parts: KeptPart[] = [];
  let total = 0;
  for (const p of raw.slice(0, 256) as { start?: unknown; bytes?: unknown }[]) {
    if (!Number.isSafeInteger(p?.start) || (p.start as number) < 0) continue;
    const bytes =
      p.bytes instanceof Uint8Array
        ? p.bytes
        : p.bytes instanceof ArrayBuffer
          ? new Uint8Array(p.bytes)
          : undefined;
    if (!bytes) continue;
    total += bytes.byteLength;
    if (total > MAX_PARTS) break;
    parts.push({ start: p.start as number, bytes });
  }
  return parts;
}

/** Input to stream a bundle's files to EOF into Cache Storage while answering requests as bytes arrive. */
/** The bundle's URL, which the service worker GETs whole itself (the files it holds already it skips past). */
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
  }

  #base() {
    return this.head.base;
  }

  /** The entry for a path (bundlePaths). */
  find(path: string, navigate: boolean): FileEntry | undefined {
    const files = this.head.list.files;
    for (const p of bundlePaths(path, navigate, this.head.list.primary)) {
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
      const prewarmed = warm ? await warm : undefined;
      if (prewarmed) return prewarmed;
      const cached = warm ? undefined : await this.cache?.get(key).catch(() => undefined);
      if (cached && equal(await sha256(cached), hash)) return cached;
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
      const batched = entry && this.batch ? (await this.batch([entry]).catch(() => undefined))?.[0] : undefined;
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

/** The statuses whose Response may carry no body. */
export const NULL_BODY = new Set([101, 103, 204, 205, 304]);

/**
 * How a file of `size` bytes stored with `status` answers a request with `rangeHeader` (one range at most), for the
 * bundle's files and the sandbox's stored ones alike: a status with no body (a no-body status, or 416), 206 with the
 * range, or the whole file. Sets accept-ranges, content-range and content-length on `headers`.
 */
export function rangeAnswer(rangeHeader: string | null, status: number, size: number, headers: Headers): { status: number; body: boolean; range?: ByteRange } {
  headers.set("accept-ranges", "bytes");
  if (NULL_BODY.has(status)) return { status, body: false };
  const range = status === 200 ? parseRangeHeader(rangeHeader, size) : undefined;
  if (range === "unsatisfiable") {
    headers.set("content-range", `bytes */${size}`);
    return { status: 416, body: false };
  }
  if (range) {
    headers.set("content-range", `bytes ${range.start}-${range.end - 1}/${size}`);
    headers.set("content-length", String(range.end - range.start));
    return { status: 206, body: true, range };
  }
  headers.set("content-length", String(size));
  return { status, body: true };
}

/** `path` with its names composed (NFC) or decomposed (NFD), each escaped accent with the letter before it; an escape that is no UTF-8 stays. */
const inForm = (path: string, form: "NFC" | "NFD") =>
  path.replace(/[a-z]?(?:%[89a-f][\da-f])+/gi, (name) => {
    try {
      return encodeURI(decodeURI(name).normalize(form));
    } catch {
      return name;
    }
  });

/**
 * The paths a request for `path` is answered from, in order, for either kind of bundle the sandbox serves (this one, and
 * the sandbox's store.ts lookup): the path, `index.html` under a directory path, for a navigation the primary
 * document, "/" and "/index.html", so client-side routes survive a reload, and last the path as a file is
 * listed, without the escapes encodeURIComponent makes and a URL's pathname doesn't (but %2F, %5C and %25): Next's
 * webpack build asks for `[slug]/page.js` as `%5Bslug%5D/page.js` and for `@modal/page.js` as `%40modal/page.js`.
 * After those, but before a navigation's primary document, comes the path in the other Unicode form: macOS can list a
 * Korean or accented file name decomposed, and a page's typed link to it is composed.
 */
export function bundlePaths(path: string, navigate: boolean, primary: string | undefined): string[] {
  const plain = (p: string) => p.replace(/%(?:24|26|2B|2C|3A|3B|3D|40|5B|5D|7C)/gi, decodeURIComponent);
  const forms = [inForm(path, "NFC"), inForm(path, "NFD")].filter((p) => p !== path);
  const others = new Set(forms.flatMap((p) => (p.endsWith("/") ? [p, `${p}index.html`, plain(p)] : [p, plain(p)])));
  const paths = [path];
  if (path.endsWith("/")) paths.push(`${path}index.html`);
  if (navigate) paths.push(...others, ...[primary, "/", "/index.html"].filter((p): p is string => !!p));
  if (plain(path) !== path) paths.push(plain(path));
  if (!navigate) paths.push(...others);
  return paths;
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
