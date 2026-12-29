// Alto bundles (AUI-846): a plain Web Bundle (version b2) with two more sections, so every file checks on its own,
// read by range, and the bundle's name survives adding a signature. Other Web Bundle readers skip both sections.
//
//   integrity = [
//     sections:  { + tstr => bstr .size 32 },   ; SHA-256 of each listed section: "index", and "primary" when there is one
//     responses: bstr                           ; SHA-256 of each response ([headers, body], the bytes the index points
//   ]                                           ;   at), 32 bytes per index entry, in index order
//   signature = [ + [ key: tstr, sig: bstr ] ]  ; a multikey ("z6Mk…") and its signature; absent when unsigned
//
// The build hash is the SHA-256 of the integrity section's bytes. Each signature signs SIGNED_LINE + the build hash.
// Sections come in this order: primary, index, integrity, signature, responses. The head is everything before the
// responses; index offsets count from the responses section's start. Whatever changes when a signature is added (the
// section table, the signature section, the total length) is signed by nothing and only says where things are: a
// wrong one makes a hash fail, never wrong bytes pass. A later section joins the build by being listed in
// integrity.sections.
//
// Shared by the writer (pack.ts, Mint) and every reader (integrity.ts, range.ts). Synchronous SHA-256 (sha256.ts),
// so the head parses where WebCrypto can't wait.
import { cborHead, CborError, decodeCbor, encodeCbor, encodeHead, readCbor, type CborValue } from "./cbor.ts";
import { sha256Sync } from "./sha256.ts";
import { VerifyError } from "./verify-error.ts";

/** Web Bundle magic "🌐📦" and version "b2": the first 15 bytes of every b2 bundle, this one's included. */
const WBN_MAGIC = [0xf0, 0x9f, 0x8c, 0x90, 0xf0, 0x9f, 0x93, 0xa6];
const HEADER = Uint8Array.from([0x85, 0x48, ...WBN_MAGIC, 0x44, 0x62, 0x32, 0x00, 0x00]);
/** What a signature signs, before the build hash. */
const SIGNED_LINE = "appos-bundle-integrity\n"; // signed into every bundle, so its "appos" stays
/** The lines a signature may sign: SIGNED_LINE, and its Alto name, which readers take before signers move to it. */
export const SIGNED_LINES = [SIGNED_LINE, "alto-bundle-integrity\n"] as const;
const MAX_SIGNATURES = 8;
/** The Web Bundle spec's cap on the section table. */
const MAX_TABLE = 8192;

/** A head that doesn't parse, or whose page or manifest was changed. `need`: the bytes stopped short; this many from the start would hold what it wants. */
export class FormatError extends VerifyError {
  readonly truncated: boolean;
  readonly need?: number;
  constructor(message: string, truncated = false, need?: number) {
    super(`Not a valid signed bundle: ${message}`);
    this.truncated = truncated;
    this.need = need;
  }
}

const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** True if the bytes start as a b2 Web Bundle (either kind: with the sections below, or without). */
export function isB2(bytes: Uint8Array): boolean {
  return bytes.length >= HEADER.length && equalBytes(bytes.subarray(0, HEADER.length), HEADER);
}

/** The section names a b2 bundle's table lists, from its first bytes; undefined when they end before the table does. */
export function sectionNames(bytes: Uint8Array): string[] | undefined {
  if (!isB2(bytes)) return undefined;
  try {
    const table = readCbor(bytes, HEADER.length);
    const lengths = table.value instanceof Uint8Array ? decodeCbor(table.value) : undefined;
    return Array.isArray(lengths) ? lengths.filter((_, i) => i % 2 === 0).map(String) : undefined;
  } catch {
    return undefined;
  }
}

export interface IndexEntry {
  /** The URL as the index writes it. */
  url: string;
  /** The response's place, from the responses section's start. */
  offset: number;
  length: number;
  /** SHA-256 of the response's bytes. */
  sha256: Uint8Array;
}

export interface AppBundleHead {
  /** Each section's [start, end) in the file, in the order written. */
  sections: Map<string, { start: number; end: number }>;
  /** Where the responses section starts: the head's length, and what index offsets count from. */
  base: number;
  /** The primary URL, if the bundle has one. */
  primary?: string;
  /** The index, in index order, each entry with its hash. */
  index: IndexEntry[];
  /** SHA-256 of the integrity section: the build's name, the same signed or not. */
  buildHash: Uint8Array;
  /** The signature section's pairs, as written: none when unsigned. */
  signatures: { key: string; sig: Uint8Array }[];
}

const uint = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/**
 * The head of an Alto bundle from its first bytes, checked: the section table, every listed section's hash, the
 * index against the response hashes, all decoded strictly (deterministic CBOR only). Signatures are read, not checked
 * (the caller checks them against `buildHash`). Undefined for a b2 bundle with no integrity section (a plain .wbn).
 */
export function parseAppBundle(bytes: Uint8Array): AppBundleHead | undefined {
  const short = (need?: number) => new FormatError("the bytes end inside the bundle's head", true, need);
  const bad = (why: string) => new FormatError(why);
  if (bytes.length < HEADER.length) throw short(HEADER.length);
  if (!isB2(bytes)) throw bad("not a b2 Web Bundle");
  let table: ReturnType<typeof readCbor>;
  try {
    table = readCbor(bytes, HEADER.length);
  } catch (e) {
    throw e instanceof CborError && e.truncated ? short() : bad("bad section table");
  }
  if (!(table.value instanceof Uint8Array) || table.value.length >= MAX_TABLE) throw bad("bad section table");
  let lengths: CborValue;
  try {
    lengths = decodeCbor(table.value);
  } catch {
    throw bad("bad section table");
  }
  if (!Array.isArray(lengths) || lengths.length === 0 || lengths.length % 2) throw bad("bad section table");
  if (bytes.length <= table.end) throw short(table.end + 9);
  let at: number;
  try {
    const h = cborHead(bytes, table.end);
    if (h.major !== 4 || h.arg !== lengths.length / 2) throw bad("the sections don't match their table");
    at = h.next;
  } catch (e) {
    if (e instanceof FormatError) throw e;
    throw e instanceof CborError && e.truncated ? short(table.end + 9) : bad("bad sections");
  }
  const sections = new Map<string, { start: number; end: number }>();
  for (let i = 0; i < lengths.length; i += 2) {
    const [name, length] = [lengths[i], lengths[i + 1]];
    if (typeof name !== "string" || !uint(length)) throw bad("bad section table");
    if (sections.has(name)) throw bad(`the section ${name} is repeated`);
    sections.set(name, { start: at, end: at + length });
    at += length;
  }
  const names = [...sections.keys()];
  if (names.at(-1) !== "responses" || !sections.has("index")) throw bad("a bundle needs an index, and its responses last");
  if (!sections.has("integrity")) return undefined;
  const base = sections.get("responses")!.start;
  if (bytes.length < base) throw short(base);
  const raw = (name: string) => {
    const s = sections.get(name)!;
    return bytes.subarray(s.start, s.end);
  };
  // Strict: one encoding per value, so the bytes hashed are the bytes read.
  const decode = (name: string): CborValue => {
    let v: CborValue;
    try {
      v = decodeCbor(raw(name));
    } catch {
      throw bad(`the ${name} section isn't one CBOR item`);
    }
    if (!equalBytes(encodeCbor(v), raw(name))) throw bad(`the ${name} section isn't deterministic CBOR`);
    return v;
  };

  const integrity = decode("integrity");
  const [listed, hashes] = Array.isArray(integrity) ? integrity : [];
  if (!(listed instanceof Map) || !(hashes instanceof Uint8Array)) throw bad("bad integrity section");
  if (!listed.has("index") || listed.has("primary") !== sections.has("primary")) throw bad("the integrity section must list index, and primary when there is one");
  for (const [name, hash] of listed) {
    if (typeof name !== "string" || !(hash instanceof Uint8Array) || hash.length !== 32) throw bad("bad integrity section");
    if (name === "integrity" || name === "signature" || name === "responses") throw bad(`the integrity section can't list ${name}`);
    if (!sections.has(name)) throw bad(`the bundle has no ${name} section`);
    if (!equalBytes(sha256Sync(raw(name)), hash)) throw bad(`the ${name} section doesn't match its hash`);
  }

  // Only the sections the format defines, and any other only as the integrity section lists it: no byte of the head
  // is outside what is hashed but the table and the signatures.
  for (const name of sections.keys()) {
    if (!["primary", "index", "integrity", "signature", "responses"].includes(name) && !listed.has(name)) throw bad(`the section ${name} isn't hashed`);
  }

  const index = decode("index");
  if (!(index instanceof Map) || hashes.length !== index.size * 32) throw bad("the index doesn't match its hashes");
  const entries: IndexEntry[] = [];
  let i = 0;
  for (const [url, place] of index) {
    const [offset, length] = Array.isArray(place) && place.length === 2 ? place : [];
    if (typeof url !== "string" || !uint(offset) || !uint(length)) throw bad("bad index entry");
    entries.push({ url, offset, length, sha256: hashes.slice(i * 32, i * 32 + 32) });
    i++;
  }
  // The responses section is exactly the responses the index lists, back to back: its count, then each one once.
  const responses = sections.get("responses")!;
  const count = encodeHead(4, entries.length);
  if (bytes.length < base + count.length) throw short(base + count.length);
  if (!equalBytes(bytes.subarray(base, base + count.length), count)) throw bad("the responses aren't the index's");
  let next = count.length;
  for (const e of [...entries].sort((a, b) => a.offset - b.offset)) {
    if (e.offset !== next) throw bad("the responses aren't the index's, back to back");
    next += e.length;
  }
  if (next !== responses.end - responses.start) throw bad("the responses aren't the index's, back to back");

  let primary: string | undefined;
  if (sections.has("primary")) {
    const p = decode("primary");
    if (typeof p !== "string") throw bad("bad primary section");
    primary = p;
  }

  const signatures: AppBundleHead["signatures"] = [];
  if (sections.has("signature")) {
    const list = decode("signature");
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_SIGNATURES) throw bad("bad signature section");
    for (const pair of list) {
      const [key, sig] = Array.isArray(pair) && pair.length === 2 ? pair : [];
      if (typeof key !== "string" || !(sig instanceof Uint8Array)) throw bad("bad signature");
      signatures.push({ key, sig });
    }
  }
  return { sections, base, primary, index: entries, buildHash: sha256Sync(raw("integrity")), signatures };
}

/** The bytes a signature signs: SIGNED_LINE (or `line`, one of SIGNED_LINES), then the build hash. */
export function signedText(buildHash: Uint8Array, signedLine: string = SIGNED_LINE): Uint8Array {
  const line = new TextEncoder().encode(signedLine);
  const out = new Uint8Array(line.length + buildHash.length);
  out.set(line);
  out.set(buildHash, line.length);
  return out;
}

/** A response, decoded: what it answers with. `body` is a view into the bytes given. */
export interface DecodedResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

/** A response's bytes ([headers, body], as the index points at them) decoded, strictly. */
export function decodeResponse(bytes: Uint8Array): DecodedResponse {
  const bad = () => new FormatError("bad response");
  try {
    const top = cborHead(bytes, 0);
    if (top.major !== 4 || top.arg !== 2) throw bad();
    const h = cborHead(bytes, top.next);
    const hEnd = h.next + h.arg;
    if (h.major !== 2 || hEnd > bytes.length) throw bad();
    const b = cborHead(bytes, hEnd);
    if (b.major !== 2 || b.next + b.arg !== bytes.length) throw bad();
    const fields = decodeCbor(bytes.subarray(h.next, hEnd));
    if (!(fields instanceof Map)) throw bad();
    const text = new TextDecoder();
    const headers: Record<string, string> = {};
    let status: number | undefined;
    for (const [k, v] of fields) {
      if (!(k instanceof Uint8Array) || !(v instanceof Uint8Array)) throw bad();
      const name = text.decode(k);
      if (name === ":status") status = /^[1-5]\d\d$/.test(text.decode(v)) ? Number(text.decode(v)) : undefined;
      else headers[name] = text.decode(v);
    }
    if (status === undefined) throw bad();
    return { status, headers, body: bytes.subarray(b.next) };
  } catch (e) {
    throw e instanceof FormatError ? e : bad();
  }
}

/** One file to write: its URL, status, headers and body. */
export interface Exchange {
  url: string;
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

function encodeResponse({ status, headers, body }: Exchange): Uint8Array[] {
  const fields = new Map<CborValue, CborValue>([[utf8(":status"), utf8(String(status))]]);
  for (const [k, v] of Object.entries(headers)) fields.set(utf8(k), utf8(v));
  const h = encodeCbor(fields);
  return [encodeHead(4, 2), encodeHead(2, h.length), h, encodeHead(2, body.length), body];
}

const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
}

/**
 * The whole file from its sections, each as its parts (the last, "responses", never copied whole first): the b2
 * envelope, the section table, and the total length at the end.
 */
function assemble(sections: [string, Uint8Array[]][]): Uint8Array {
  const size = (parts: Uint8Array[]) => parts.reduce((n, p) => n + p.length, 0);
  const table = encodeCbor(sections.flatMap(([name, parts]) => [name, size(parts)]));
  const head = [HEADER, encodeHead(2, table.length), table, encodeHead(4, sections.length)];
  const total = size(head) + sections.reduce((n, [, parts]) => n + size(parts), 0) + 9;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of [...head, ...sections.flatMap(([, parts]) => parts)]) {
    out.set(p, at);
    at += p.length;
  }
  out[at] = 0x48;
  new DataView(out.buffer).setBigUint64(at + 1, BigInt(total));
  return out;
}

/**
 * An unsigned Alto bundle of `exchanges`, laid out in the order given, opening on `primary`. Same input, same bytes.
 * A URL given twice is refused.
 */
export function writeAppBundle(exchanges: Exchange[], primary?: string): Uint8Array {
  const responses = exchanges.map(encodeResponse);
  const count = encodeHead(4, responses.length);
  const index = new Map<CborValue, CborValue>();
  const hashOf = new Map<string, Uint8Array>();
  let offset = count.length;
  exchanges.forEach((ex, i) => {
    if (index.has(ex.url)) throw new Error(`${ex.url} is in the bundle twice.`);
    const bytes = concat(responses[i]!);
    responses[i] = [bytes];
    index.set(ex.url, [offset, bytes.length]);
    hashOf.set(ex.url, sha256Sync(bytes));
    offset += bytes.length;
  });
  // Index order is deterministic CBOR's: keys by their encoding.
  const order = [...index.keys()].map((u) => ({ u: u as string, k: encodeCbor(u) })).sort((a, b) => compareBytes(a.k, b.k));
  const hashes = concat(order.map(({ u }) => hashOf.get(u)!));
  const indexBytes = encodeCbor(index);
  const primaryBytes = primary === undefined ? undefined : encodeCbor(primary);
  const listed = new Map<CborValue, CborValue>([["index", sha256Sync(indexBytes)]]);
  if (primaryBytes) listed.set("primary", sha256Sync(primaryBytes));
  const integrity = encodeCbor([listed, hashes]);
  return assemble([
    ...(primaryBytes ? ([["primary", [primaryBytes]]] as [string, Uint8Array[]][]) : []),
    ["index", [indexBytes]],
    ["integrity", [integrity]],
    ["responses", [count, ...responses.flat()]],
  ]);
}

/**
 * Where a bundle's bytes go once its signature section is `signatures` (none: unsigned): the new head, then the old
 * file's bytes from `from` up to its last 9 (the total length), then `trailer`. For a signer that holds only the head
 * (Mint's signing in parts). `head` must reach the responses section.
 */
export function resignedLayout(head: Uint8Array, size: number, signatures: [string, Uint8Array][]): { head: Uint8Array; from: number; to: number; trailer: Uint8Array; size: number } {
  const parsed = parseAppBundle(head);
  if (!parsed) throw new FormatError("it has no integrity section");
  const kept: [string, Uint8Array[]][] = [];
  for (const [name, { start, end }] of parsed.sections) {
    if (name === "signature" || name === "responses") continue;
    kept.push([name, [head.subarray(start, end)]]);
  }
  if (signatures.length) kept.push(["signature", [encodeCbor(signatures)]]);
  const { start, end } = parsed.sections.get("responses")!;
  if (end + 9 !== size) throw new FormatError("the bundle's length doesn't match its sections");
  // The responses' bytes stay where the caller has them: only their length goes in the table.
  const table = encodeCbor([...kept.flatMap(([name, parts]) => [name, parts.reduce((n, p) => n + p.length, 0)]), "responses", end - start]);
  const prefix = concat([HEADER, encodeHead(2, table.length), table, encodeHead(4, kept.length + 1), ...kept.flatMap(([, parts]) => parts)]);
  const total = prefix.length + (end - start) + 9;
  const trailer = new Uint8Array(9);
  trailer[0] = 0x48;
  new DataView(trailer.buffer).setBigUint64(1, BigInt(total));
  return { head: prefix, from: start, to: end, trailer, size: total };
}

/** The whole bundle with its signature section set to `signatures` (none: unsigned). The build hash doesn't move. */
export function withSignatures(bytes: Uint8Array, signatures: [string, Uint8Array][]): Uint8Array {
  const layout = resignedLayout(bytes, bytes.length, signatures);
  return concat([layout.head, bytes.subarray(layout.from, layout.to), layout.trailer]);
}
