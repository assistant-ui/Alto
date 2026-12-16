// Range-loaded bundles: a signed .swbn on any static host that answers GET
// and HTTP Range requests, served file by file without keeping it whole,
// and without trusting that host (AUI-745). A cold read streams one GET from
// the start and reads only the gaps it skips by range; a warm one reads by
// range.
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
//     ? "startupEnd": uint,   ; prefetch only files before this offset in the .wbn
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
// An appOS bundle (sections.ts, AUI-846) needs no list: its head hashes every response, in index order. Its head is
// read into the same RangeHead and FileList, each file a response ([headers, body]) checked whole, then decoded
// (FileEntry.response). The list and the apposFiles attribute go once every published app is signed so.
//
// WebCrypto only: the sandbox's boot page and service worker, the dashboard
// and Node share this file.
import { equal, hex, sha256, sha256Hex, sha512 } from "./digest.ts";
import { type CborValue } from "./cbor.ts";
import { FormatError, isSwbn, parseSignedBundle, verifySignatures, type SignedBundle } from "./integrity.ts";
import { decodeResponse } from "./sections.ts";
import { bootManifestInfo, findManifestAsync, findWbnManifest, type ManifestJson } from "./boot-manifest.ts";
import { releaseError } from "./release.ts";
import { CHUNK_CUTOFF, CHUNK_SIZE, CHUNKS_PREFIX, STARTUP_MARKER, chunkTable } from "./chunks.ts";
import { pathOfUrl, primaryPath, readWbn } from "./wbn.ts";


export const FILES_ATTRIBUTE = "apposFiles";
/** The first read of a bundle: enough for the integrity block of most apps. */
export const HEAD_READ = 64 * 1024;
/** The biggest integrity block accepted. */
export const MAX_HEAD = 16 * 1024 * 1024;
const MAX_FILES = 100_000;

interface FileTable {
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
  /**
   * An appOS bundle's file: offset, length and sha256 are its response's ([headers, body]), and status and headers are
   * known once it is read (RangeBundle.file fills them in; until then 200 and none).
   */
  response?: true;
}

interface FileList {
  /** The build's hash: a .swbn's SHA-512 of its .wbn, an appOS bundle's build hash (sections.ts). */
  hash: Uint8Array;
  version: string;
  build?: number;
  primary: string;
  startupEnd?: number;
  files: Map<string, FileEntry>;
}

export class BundleRangeError extends Error {
  readonly code: string;
  constructor(message: string, code = "range") {
    super(message);
    this.code = code;
  }
}

/** A range-loaded build's name, the shell's and the sandbox's alike: "range:" and the SHA-256 of its integrity block, hex. */
export const rangeHash = async (block: Uint8Array): Promise<string> => `range:${await sha256Hex(block)}`;

// --- Building the list (sign time)

/**
 * The apposFiles attribute for a .wbn: every file but the sandbox's own
 * (CHUNKS_PREFIX), with its hash and headers, and a big file's chunk table
 * when the bundle has one (checked against the file here, so a stale table
 * fails at sign time, not in someone's browser). `wbnHash`: the .wbn's SHA-512, when the caller has it.
 */
export async function buildFileList(wbn: Uint8Array, wbnHash?: Uint8Array): Promise<Map<string, CborValue>> {
  let read: ReturnType<typeof readWbn>;
  try {
    read = readWbn(wbn);
  } catch (e) {
    throw new BundleRangeError(e instanceof Error ? e.message : String(e));
  }
  const { responses, byPath } = read;
  const manifest = bootManifestInfo(findWbnManifest(wbn, read));
  const version = manifest.version ?? "0";
  const startupEnd = byPath.get(STARTUP_MARKER)?.offset;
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
    ["wbn", wbnHash ?? (await sha512(wbn))],
    ["version", version],
    ...(manifest.build !== undefined ? ([["build", manifest.build]] as [string, CborValue][]) : []),
    ["primary", primaryPath(read)],
    ...(startupEnd !== undefined ? ([["startupEnd", startupEnd]] as [string, CborValue][]) : []),
    ["files", files],
  ]);
}

// --- Reading the list back (strict: it decides what is served)

const uint = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** The list from an integrity block's attributes, checked for shape. Undefined if it has none. */
function decodeFileList(attributes: Map<CborValue, CborValue>): FileList | undefined {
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
  const startupEnd = m.get("startupEnd");
  const files = m.get("files");
  if (!(wbn instanceof Uint8Array) || wbn.length !== 64) bad("wbn");
  if (typeof version !== "string") bad("version");
  if (build !== undefined && !uint(build)) bad("build");
  if (typeof primary !== "string" || !primary.startsWith("/")) bad("primary");
  if (startupEnd !== undefined && !uint(startupEnd)) bad("startupEnd");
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
  const list: FileList = { hash: wbn as Uint8Array, version: version as string, primary: primary as string, files: out };
  if (build !== undefined) list.build = build as number;
  if (startupEnd !== undefined) list.startupEnd = startupEnd as number;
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

/** Cold opens stream the start of a bundle. Head checks and seeks use Range. No cookies, no referrer. */
export class HttpRangeSource implements RangeSource {
  #download?: Download;
  #whole?: Promise<Uint8Array>;

  readonly url: string;
  private readonly fetcher: typeof fetch;

  constructor(url: string, fetcher: typeof fetch = (input, init) => fetch(input, init)) {
    this.url = url;
    this.fetcher = fetcher;
  }

  async #get(range?: string): Promise<Response> {
    const res = await this.fetcher(this.url, {
      headers: range ? { range } : undefined,
      credentials: "omit",
      // A cached encoded GET can give a later Range the wrong bytes. Cache only verified files and chunks (ByteCache).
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
    const res = await this.#get();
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

  async read(start: number, end: number): Promise<Uint8Array> {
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
      if (bytes.length > end - start) throw new BundleRangeError(`${this.url} answered more bytes than asked for.`);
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

// --- The head: integrity block and list, from one small read

export interface RangeHead {
  signed: SignedBundle;
  list: FileList;
  /**
   * What is kept to check the build again: a .swbn's integrity block, or an appOS bundle's head with its primary page
   * and manifest (parseHead reads it back alone).
   */
  block: Uint8Array;
  /** Where the list's offsets count from: after a .swbn's block, an appOS bundle's responses section. */
  base: number;
}

/** Whether a head failed to parse because the read stopped short of its end. */
export function truncated(error: unknown) {
  return error instanceof FormatError && error.truncated;
}

/** The list of an appOS bundle, from its head: every response but the sandbox's own (/__appos/), and the release. */
function appFileList(signed: SignedBundle): FileList {
  const app = signed.app!;
  const manifest = bootManifestInfo(app.manifest);
  if (manifest.buildError) throw new BundleRangeError(manifest.buildError);
  const files = new Map<string, FileEntry>();
  let startupEnd: number | undefined;
  app.index.forEach((e, i) => {
    const path = pathOfUrl(e.url);
    if (path === STARTUP_MARKER) startupEnd = e.offset;
    if (path.startsWith("/__appos/") || files.has(path)) return;
    const read = app.read.get(i);
    files.set(path, { path, status: read?.status ?? 200, headers: read?.headers ?? {}, offset: e.offset, length: e.length, sha256: e.sha256, response: true });
  });
  const list: FileList = { hash: app.buildHash, version: manifest.version ?? "0", primary: app.primaryPath, files };
  if (manifest.build !== undefined) list.build = manifest.build;
  if (startupEnd !== undefined) list.startupEnd = startupEnd;
  const problem = releaseError({ version: list.version, build: list.build });
  if (problem) throw new BundleRangeError(problem);
  return list;
}

/** Parses an integrity block that carries a file list, or an appOS bundle's head. Signatures are not checked here. */
export function parseHead(bytes: Uint8Array): RangeHead {
  const signed = parseSignedBundle(bytes);
  if (signed.app) return { signed, list: appFileList(signed), block: bytes.slice(0, signed.app.end), base: signed.app.base };
  const list = decodeFileList(signed.blockAttributes);
  if (!list) throw new BundleRangeError("This bundle has no signed file list, so it can't be loaded from its URL. Sign it again with a current appos.", "no-list");
  return { signed, list, block: bytes.slice(0, signed.blockLength), base: signed.blockLength };
}

/**
 * The head of a whole .swbn in memory. One signed without a file list (before AUI-745) gets the list its .wbn would
 * have been signed with: it carries the .wbn's SHA-512, which the signatures cover, so verifyHead proves it the same
 * way. Only from the whole bundle: kept, it must be kept whole (the sandbox's stored .swbn).
 */
export async function wholeHead(swbn: Uint8Array): Promise<RangeHead> {
  if (!isSwbn(swbn)) return parseHead(swbn);
  const signed = parseSignedBundle(swbn);
  const list =
    decodeFileList(signed.blockAttributes) ??
    decodeFileList(new Map([[FILES_ATTRIBUTE, await buildFileList(swbn.subarray(signed.blockLength))]]))!;
  return { signed, list, block: swbn.slice(0, signed.blockLength), base: signed.blockLength };
}

/** Reads the head with as few reads as it takes: HEAD_READ bytes, then more if the block is bigger. */
export async function readHead(source: RangeSource, first = HEAD_READ): Promise<RangeHead> {
  let want = first;
  // A complete small bundle handed over by the parent can be shorter than HEAD_READ. Do not seek past EOF.
  const seed = source instanceof KeptSource && source.parts.find((p) => p.start === 0);
  if (seed && seed.bytes.length < want) {
    try { return parseHead(seed.bytes); } catch { /* A partial seed still needs the rest of the head. */ }
  }
  for (;;) {
    const bytes = await source.read(0, want);
    try {
      return parseHead(bytes);
    } catch (error) {
      if (!truncated(error) || bytes.length < want || want >= MAX_HEAD) throw error;
      want = Math.min(Math.max(want * 4, (error as FormatError).need ?? 0), MAX_HEAD);
    }
  }
}

/** Checks every signature on the head against the build's hash the list carries. Returns the signing keys. */
export function verifyHead(head: RangeHead): Promise<string[]> {
  return verifySignatures(head.signed, head.list.hash);
}

/** The most of a bundle checkAllFiles reads at once. */
const CHECK_READ = 16 * 1024 * 1024;

/**
 * Reads every file of an appOS bundle's head from `source` and checks each against its hash, and that nothing follows
 * but the bundle's length (as verifyBundle checks a whole one): what a store that never holds the bundle whole checks
 * before it keeps it (deploy.ts verifyDeployRange). Files close together are read in one
 * range; one bigger than CHECK_READ is hashed as a stream (DigestStream, in Workers).
 */
export async function checkAllFiles(source: RangeSource, head: RangeHead): Promise<void> {
  const index = head.signed.app?.index;
  if (!index) throw new BundleRangeError("Not an appOS bundle.");
  const entries = [...index].sort((a, b) => a.offset - b.offset);
  const mismatch = (url: string) => new BundleRangeError(`${url} does not match the bundle's signed hashes.`, "mismatch");
  // parseAppBundle checked the responses fill their section after their count. The file ends with its length, right
  // after them: no byte the build hash doesn't name is kept.
  const end = head.signed.app!.sections.get("responses")!.end;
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
 * than BATCH_FILES, more than BATCH_BYTES or a chunked one.
 */
export async function batchFiles(source: RangeSource, head: RangeHead, at: string): Promise<Uint8Array | undefined> {
  const byOffset = new Map([...head.list.files.values()].filter((e) => !e.table).map((e) => [e.offset, e]));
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

/** A chunked file's checked table, and its chunk `index`, checked against it. */
interface CheckedChunk {
  table: Uint8Array;
  index: number;
  bytes: Uint8Array;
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
const tableKey = (e: FileEntry) => `t/${hex(e.table!.sha256)}`;
/** Chunk `i` of a big file: the file's hash fixes every chunk's bytes. */
const chunkKey = (e: FileEntry, i: number) => `c/${hex(e.sha256)}/${i}`;

/** The cache keys a build's files are kept under (fileKey, tableKey, chunkKey): what keeping only it keeps. */
export function cacheKeys(head: RangeHead): { exact: Set<string>; prefixes: Set<string> } {
  const exact = new Set<string>();
  const prefixes = new Set<string>();
  for (const e of head.list.files.values()) {
    exact.add(fileKey(e));
    if (e.table) {
      exact.add(tableKey(e));
      prefixes.add(`c/${hex(e.sha256)}/`);
    }
  }
  return { exact, prefixes };
}

/** How many chunks a stream reads beyond the one it is sending. */
const READ_AHEAD = 4;

/** What a first open reads in one go (prefetch): the app's small files, up to this many bytes. */
const PREFETCH_BYTES = 4 * 1024 * 1024;
/** Files closer than this in the bundle are read in one range, gap and all. */
const PREFETCH_GAP = 64 * 1024;
/** Untrusted seed parts handed over a postMessage boundary (appos:load-range, appos:warm-range): capped at 16 MiB. */
export const MAX_SEED = 16 * 1024 * 1024;

/** Sanitizes untrusted `{ start, bytes }` parts received over postMessage into bounded KeptPart slices. */
export function seedParts(raw: unknown): KeptPart[] {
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
    if (total > MAX_SEED) break;
    parts.push({ start: p.start as number, bytes });
  }
  return parts;
}

export type WaitUntil = (promise: Promise<unknown>) => void;

/**
 * A response body outlives its fetch event: once respondWith settles, a waitUntil from a later read throws (and failed
 * that read, AUI-900). So a stream takes one waitUntil as it is made, while the event is live, and hands its reads a
 * `keep` that adds to it and never throws; it lets go when the body ends or is cancelled, after the writes it kept.
 */
function bodyLifetime(waitUntil: WaitUntil): { keep: WaitUntil; release: () => void } {
  const kept: Promise<unknown>[] = [];
  let release!: () => void;
  const ended = new Promise<void>((resolve) => (release = resolve));
  waitUntil(
    ended.then(async () => {
      for (let n = 0; n < kept.length; ) {
        const batch = kept.slice(n);
        n = kept.length;
        await Promise.allSettled(batch);
      }
    }),
  );
  return { keep: (p) => void kept.push(p), release };
}

/** A verified bundle at a URL: each file read on demand and checked before use. */
export class RangeBundle {
  /** Checked bytes of prefetched and recently served small files, by offset (bounded by PREFETCH_BYTES). */
  #memo = new Map<number, Uint8Array>();
  #memoBytes = 0;
  /** Concurrent reads of the same file, table, or chunk share one check and source read. */
  #inflight = new Map<string, Promise<Uint8Array>>();
  /** In-flight Cache Storage checks started by `warmCachedStartup()`, shared with `#checked()`. */
  #cacheWarm = new Map<string, Promise<Uint8Array | undefined>>();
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

  /**
   * Reads many files at once: those `want` picks (by default the small startup files,
   * or all small files without a startup boundary), up to `maxBytes`, as few ranges as their places in
   * the bundle allow, all read in parallel. Each file is checked like any
   * other read and kept (in the cache, and here) for the reads that follow.
   * So a first open costs about one round trip, not one per file.
   */
  async prefetch({ want, maxBytes = PREFETCH_BYTES, required, skipCachePut, fromCache = true }: {
    want?: (e: FileEntry) => boolean;
    maxBytes?: number;
    /** A queued update must be usable before it replaces the installed build. */
    required?: boolean;
    /** Keep verified files in `#memo` without awaiting Cache Storage writes (when handing spans to the service worker). */
    skipCachePut?: boolean;
    /** Skip files the cache holds already (default). False reads them too, as one span with the files around them. */
    fromCache?: boolean;
  } = {}): Promise<void> {
    const { startupEnd } = this.head.list;
    want ??= (e) => !e.table && (startupEnd === undefined || e.offset + e.length <= startupEnd);
    const picked: FileEntry[] = [];
    let total = 0;
    const seen = new Set<number>();
    // Only new bundles have an intentional packing order. Preserve the previous selection on older builds.
    const entries = this.head.list.files.values();
    const files = startupEnd === undefined ? entries : [...entries].sort((a, b) => a.offset - b.offset);
    for (const e of files) {
      if (!want(e) || seen.has(e.offset) || total + e.length > maxBytes) continue;
      seen.add(e.offset);
      picked.push(e);
      total += e.length;
    }
    if (startupEnd === undefined) picked.sort((a, b) => a.offset - b.offset);
    // Skip files already verified in cache (e.g. when a bundle moved URLs or a previous boot was cut off).
    const missing = this.cache && fromCache
      ? (
          await Promise.all(
            picked.map(async (e) => {
              const cached = await this.cache!.get(fileKey(e)).catch(() => undefined);
              if (cached && cached.length === e.length && equal(await sha256(cached), e.sha256)) {
                this.#remember(e.offset, cached);
                return undefined;
              }
              return e;
            }),
          )
        ).filter((e): e is FileEntry => e !== undefined)
      : picked;
    const take = async (e: FileEntry, body: Uint8Array) => {
      // Optional prefetch leaves a mismatch for the file's own read, which reports it.
      if (body.length !== e.length || !equal(await sha256(body), e.sha256)) {
        if (required) throw new BundleRangeError(`${e.path} does not match the bundle's signed file list.`, "mismatch");
        return;
      }
      this.#remember(e.offset, body);
      if (!skipCachePut) await this.cache?.put(fileKey(e), body).catch(() => {});
    };
    // The files missing here in one compressed request, where the host answers one (BatchRead); else by range.
    if (this.batch && missing.length) {
      const bodies = await this.batch(missing).catch(() => undefined);
      if (bodies) {
        await Promise.all(missing.map((e, i) => take(e, bodies[i]!)));
        return;
      }
    }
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
        await Promise.all(span.map((e) => take(e, bytes.slice(e.offset - start, e.offset - start + e.length))));
      }),
    );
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
      const base = this.#base();
      // A whole file comes compressed where the host answers BatchRead; by range where it doesn't, or failed.
      const batched = entry && this.batch ? (await this.batch([entry]).catch(() => undefined))?.[0] : undefined;
      const bytes = batched ?? (await this.source.read(base + start, base + end));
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
   * A whole file, checked against its hash. A chunked one (an HTML page of CHUNK_CUTOFF or more) from its checked chunks.
   * An appOS bundle's response is checked whole, then its status and headers go on `entry` and its body is answered.
   */
  async file(entry: FileEntry, waitUntil?: WaitUntil): Promise<Uint8Array> {
    if (entry.response) {
      const res = decodeResponse(await this.#raw(entry, waitUntil));
      entry.status = res.status;
      entry.headers = res.headers;
      return res.body;
    }
    return this.#raw(entry, waitUntil);
  }

  /** A file's bytes as its hash covers them. */
  async #raw(entry: FileEntry, waitUntil?: WaitUntil): Promise<Uint8Array> {
    const memo = this.#memo.get(entry.offset);
    if (memo) return memo;
    // Stored as its table and chunks (storeAll), never whole: read the same way.
    if (entry.table && entry.length > 0) {
      const table = await this.table(entry, waitUntil);
      const chunks = await Promise.all(Array.from({ length: Math.ceil(entry.length / CHUNK_SIZE) }, (_, i) => this.chunk(entry, table, i, waitUntil)));
      const bytes = new Uint8Array(entry.length);
      chunks.forEach((c, i) => bytes.set(c, i * CHUNK_SIZE));
      return bytes;
    }
    const bytes = await this.#checked(fileKey(entry), entry.offset, entry.offset + entry.length, entry.sha256, entry.path, waitUntil, entry);
    this.#remember(entry.offset, bytes);
    return bytes;
  }

  /** A big file's chunk hashes, from its checked table. */
  async table(entry: FileEntry, waitUntil?: WaitUntil): Promise<Uint8Array> {
    const t = entry.table!;
    return this.#checked(tableKey(entry), t.offset, t.offset + t.length, t.sha256, `The chunk table of ${entry.path}`, waitUntil);
  }

  /** Chunk `i` of a big file, checked against its table. */
  chunk(entry: FileEntry, table: Uint8Array, i: number, waitUntil?: WaitUntil): Promise<Uint8Array> {
    const start = entry.offset + i * CHUNK_SIZE;
    const end = Math.min(entry.offset + entry.length, start + CHUNK_SIZE);
    return this.#checked(chunkKey(entry, i), start, end, table.subarray(i * 32, i * 32 + 32), `${entry.path} (chunk ${i})`, waitUntil);
  }

  /**
   * Bytes [start, end) of a chunked file as a stream that never carries an
   * unchecked byte: read chunk by chunk (a few ahead), each checked, then
   * trimmed. A mismatch errors the stream. Any other file comes to respond
   * whole (`preloaded`).
   */
  stream(entry: FileEntry, { start, end }: ByteRange = { start: 0, end: entry.length }, checked?: CheckedChunk, waitUntil?: WaitUntil): ReadableStream<Uint8Array> {
    const life = waitUntil && bodyLifetime(waitUntil);
    const keep = life?.keep;
    const until = async (c: ReadableStreamDefaultController<Uint8Array>, pull: () => Promise<boolean>) => {
      try {
        if (await pull()) {
          c.close();
          life?.release();
        }
      } catch (error) {
        life?.release();
        throw error;
      }
    };
    let table = checked?.table;
    let i = Math.floor(start / CHUNK_SIZE);
    const last = Math.floor((end - 1) / CHUNK_SIZE);
    // The chunks after the one being sent are read meanwhile (READ_AHEAD of them): a cold read of a big file is then
    // a few round trips, not one per chunk. Each is still checked before it is sent.
    const ahead = new Map<number, Promise<Uint8Array>>();
    if (checked) ahead.set(checked.index, Promise.resolve(checked.bytes));
    const read = (t: Uint8Array) => {
      for (let j = i; j <= Math.min(last, i + READ_AHEAD); j++) {
        if (ahead.has(j)) continue;
        const bytes = this.chunk(entry, t, j, keep);
        bytes.catch(() => {});
        ahead.set(j, bytes);
      }
      const next = ahead.get(i)!;
      ahead.delete(i);
      return next;
    };
    return new ReadableStream({
      pull: (c) =>
        until(c, async () => {
          if (end <= start || i > last) return true;
          table ??= await this.table(entry, keep);
          const bytes = await read(table);
          const from = i * CHUNK_SIZE;
          c.enqueue(bytes.slice(Math.max(0, start - from), Math.min(bytes.length, end - from)));
          return ++i > last;
        }),
      cancel: () => life?.release(),
    });
  }

  /**
   * Verifies startup files held in `parts` straight into `#memo` so immediate navigations and subresources hit memory,
   * and returns the background write that persists those checked files to `this.cache`.
   */
  async warmFromParts(parts: KeptPart[]): Promise<() => Promise<void>> {
    if (!parts.length) return async () => {};
    this.#warmedFromCache = true;
    const kept = new KeptSource(undefined, parts);
    const { startupEnd } = this.head.list;
    const base = this.#base();
    const seen = new Set<number>();
    const toWrite: [FileEntry, Uint8Array][] = [];
    const entries = [...this.head.list.files.values()].filter((e) => {
      if (e.table || (startupEnd !== undefined && e.offset + e.length > startupEnd) || seen.has(e.offset) || this.#memo.has(e.offset)) return false;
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
   * Warms already-cached startup scripts, stylesheets, and manifests into `#memo` when a service worker wakes from
   * idle, without issuing network reads on cache misses. Concurrent subresource fetches join `#cacheWarm`.
   */
  async warmCachedStartup(): Promise<void> {
    if (this.#warmedFromCache || !this.cache) return;
    this.#warmedFromCache = true;
    const { startupEnd } = this.head.list;
    const seen = new Set<number>();
    let total = 0;
    const tasks: Promise<unknown>[] = [];
    for (const e of this.head.list.files.values()) {
      if (e.table || e.length === 0 || seen.has(e.offset)) continue;
      if (startupEnd !== undefined && e.offset + e.length > startupEnd) continue;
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

  /** Restore checked startup files when an approved key change cleared the cache they came from. */
  async storePrefetched(cache: ByteCache): Promise<void> {
    const byOffset = new Map([...this.head.list.files.values()].map((e) => [e.offset, e]));
    await Promise.all(
      Array.from(this.#memo, ([offset, bytes]) => {
        const e = byOffset.get(offset);
        return e ? cache.put(fileKey(e), bytes).catch(() => {}) : undefined;
      }),
    );
  }

  /**
   * Checks and caches every file (and chunked file's table and chunks) from a complete .swbn buffer in memory.
   * Used when a signed bundle is installed whole (appos:load / appos:stage) so the service worker serves it from ByteCache.
   */
  async storeAll(swbn: Uint8Array, cache: ByteCache): Promise<void> {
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
          await cache.put(tableKey(e), tableBytes);
          const count = Math.ceil(e.length / CHUNK_SIZE);
          for (let i = 0; i < count; i++) {
            const start = e.offset + i * CHUNK_SIZE;
            const end = Math.min(e.offset + e.length, start + CHUNK_SIZE);
            const chunk = swbn.subarray(base + start, base + end);
            if (chunk.length !== end - start || !equal(await sha256(chunk), tableBytes.subarray(i * 32, i * 32 + 32))) {
              throw new BundleRangeError(`${e.path} (chunk ${i}) does not match the bundle's signed file list.`, "mismatch");
            }
            await cache.put(chunkKey(e, i), chunk);
          }
          return;
        }
        const body = swbn.subarray(base + e.offset, base + e.offset + e.length);
        if (body.length !== e.length || !equal(await sha256(body), e.sha256)) {
          throw new BundleRangeError(`${e.path} does not match the bundle's signed file list.`, "mismatch");
        }
        this.#memo.set(e.offset, body);
        await cache.put(fileKey(e), body);
      }),
    );
  }

  /**
   * The response for a request of `entry`, honoring a single Range. Headers come from the signed list. Pass `preloaded`
   * (the whole file, already checked) or, for a chunked file, `checked` (its table and the chunk the answer starts in)
   * to skip reading them again.
   */
  respond(entry: FileEntry, rangeHeader: string | null, preloaded?: Uint8Array, checked?: CheckedChunk, waitUntil?: WaitUntil): Response {
    const headers = new Headers(entry.headers);
    const answer = rangeAnswer(rangeHeader, entry.status, preloaded?.length ?? entry.length, headers);
    if (!answer.body) return new Response(null, { status: answer.status, headers });
    const { range } = answer;
    const body = preloaded ? (range ? preloaded.subarray(range.start, range.end) : preloaded) : this.stream(entry, range, checked, waitUntil);
    return new Response(body as BodyInit, { status: answer.status, headers });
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

/**
 * The paths a request for `path` is answered from, in order, for either kind of bundle the sandbox serves (this one, and
 * the sandbox's store.ts lookup): the path, `index.html` under a directory path, and for a navigation the primary
 * document, "/" and "/index.html", so client-side routes survive a reload.
 */
export function bundlePaths(path: string, navigate: boolean, primary: string | undefined): string[] {
  const paths = [path];
  if (path.endsWith("/")) paths.push(`${path}index.html`);
  if (navigate) paths.push(...[primary, "/", "/index.html"].filter((p): p is string => !!p));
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
      // An appOS bundle's status is known once read.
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
