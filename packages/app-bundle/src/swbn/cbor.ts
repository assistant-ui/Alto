// A small, strict CBOR reader and writer: just what Web Bundles and their
// integrity sections need. Runs in the browser, the sandbox, workers and Node.
//
// The reader only takes deterministic-looking input: definite lengths,
// shortest-form integers and lengths, no tags, no floats, no duplicate map
// keys. Signatures cover the raw bytes, so the reader reports where every
// item starts and ends instead of re-encoding anything.

export type CborValue =
  | number
  | bigint
  | boolean
  | null
  | string
  | Uint8Array
  | CborValue[]
  | Map<CborValue, CborValue>;

export interface CborItem {
  value: CborValue;
  start: number;
  end: number;
  /** For arrays and maps: the items inside, with their byte ranges. Always set, so every item has one shape. */
  items: CborItem[] | undefined;
}

const MAX_DEPTH = 16;

export class CborError extends Error {
  /** The data ended before the item did: more bytes might parse. */
  readonly truncated: boolean;
  constructor(message: string, truncated = false) {
    super(message);
    this.truncated = truncated;
  }
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

/**
 * An item's first bytes at `at`: its major type, its argument, and where what follows starts. `arg` is a number, exact up
 * to Number.MAX_SAFE_INTEGER; readItem reads bigger integers again as BigInt (big).
 */
export function cborHead(bytes: Uint8Array, at: number): { major: number; arg: number; next: number } {
  if (at >= bytes.length) throw new CborError("CBOR: unexpected end of data", true);
  const first = bytes[at];
  const major = first >> 5;
  const info = first & 31;
  if (info < 24) return { major, arg: info, next: at + 1 };
  const size = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : 0;
  if (size === 0) {
    throw new CborError(
      info === 31 ? "CBOR: indefinite lengths are not allowed" : "CBOR: reserved additional info",
    );
  }
  if (at + 1 + size > bytes.length) throw new CborError("CBOR: unexpected end of data", true);
  let arg = 0;
  for (let i = 0; i < size; i++) arg = arg * 256 + bytes[at + 1 + i];
  // Shortest form only: a value that fits a smaller encoding must use it.
  const min = size === 1 ? 24 : 2 ** ((size / 2) * 8);
  if (arg < min) throw new CborError("CBOR: non-minimal integer encoding");
  return { major, arg, next: at + 1 + size };
}

/** The exact 64-bit argument of the item at `at`, for integers past Number.MAX_SAFE_INTEGER. */
const big = (bytes: Uint8Array, at: number) => new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(at + 1);

function length(arg: number, bytes: Uint8Array, at: number): number {
  if (arg > bytes.length - at) throw new CborError("CBOR: length runs past the end", true);
  return arg;
}

function readItem(bytes: Uint8Array, at: number, depth: number): CborItem {
  if (depth > MAX_DEPTH) throw new CborError("CBOR: nested too deeply");
  const { major, arg, next } = cborHead(bytes, at);
  switch (major) {
    case 0:
      return { value: arg <= Number.MAX_SAFE_INTEGER ? arg : big(bytes, at), start: at, end: next, items: undefined };
    case 1:
      return { value: arg < Number.MAX_SAFE_INTEGER ? -1 - arg : -1n - big(bytes, at), start: at, end: next, items: undefined };
    case 2: {
      const len = length(arg, bytes, next);
      return { value: bytes.slice(next, next + len), start: at, end: next + len, items: undefined };
    }
    case 3: {
      const len = length(arg, bytes, next);
      let text: string;
      try {
        text = utf8.decode(bytes.subarray(next, next + len));
      } catch {
        throw new CborError("CBOR: text is not valid UTF-8");
      }
      return { value: text, start: at, end: next + len, items: undefined };
    }
    case 4: {
      const count = length(arg, bytes, next);
      const items: CborItem[] = [];
      let pos = next;
      for (let i = 0; i < count; i++) {
        const item = readItem(bytes, pos, depth + 1);
        items.push(item);
        pos = item.end;
      }
      return { value: items.map((i) => i.value), start: at, end: pos, items };
    }
    case 5: {
      const count = length(arg, bytes, next);
      const items: CborItem[] = [];
      const map = new Map<CborValue, CborValue>();
      const seen = new Set<string>();
      let pos = next;
      for (let i = 0; i < count; i++) {
        const k = readItem(bytes, pos, depth + 1);
        const v = readItem(bytes, k.end, depth + 1);
        // A key is its encoding: shortest form only, so two keys are equal exactly when their bytes are. The map tells
        // primitive keys apart by value already, which is as unique; byte strings, arrays and maps go by their bytes.
        const byBytes = typeof k.value === "object" && k.value !== null;
        const id = byBytes ? bytes.subarray(k.start, k.end).join(",") : "";
        if (byBytes ? seen.has(id) : map.has(k.value)) throw new CborError("CBOR: duplicate map key");
        if (byBytes) seen.add(id);
        map.set(k.value, v.value);
        items.push(k, v);
        pos = v.end;
      }
      return { value: map, start: at, end: pos, items };
    }
    case 6:
      throw new CborError("CBOR: tags are not allowed");
    default: {
      // Major type 7: only false, true and null.
      const info = bytes[at] & 31;
      if (info === 20) return { value: false, start: at, end: at + 1, items: undefined };
      if (info === 21) return { value: true, start: at, end: at + 1, items: undefined };
      if (info === 22) return { value: null, start: at, end: at + 1, items: undefined };
      throw new CborError("CBOR: floats and other simple values are not allowed");
    }
  }
}

/** Reads one CBOR item at `offset`. Trailing bytes are left alone. */
export function readCbor(bytes: Uint8Array, offset = 0): CborItem {
  return readItem(bytes, offset, 0);
}

/** Decodes a whole buffer that must hold exactly one CBOR item. */
export function decodeCbor(bytes: Uint8Array): CborValue {
  const item = readCbor(bytes);
  if (item.end !== bytes.length) throw new CborError("CBOR: trailing bytes");
  return item.value;
}

function writeHead(out: number[], major: number, n: number | bigint) {
  const v = BigInt(n);
  if (v < 0n) throw new CborError("CBOR: negative length");
  const m = major << 5;
  if (v < 24n) out.push(m | Number(v));
  else if (v < 0x100n) out.push(m | 24, Number(v));
  else if (v < 0x10000n) out.push(m | 25, Number(v >> 8n), Number(v & 0xffn));
  else if (v < 0x100000000n) {
    out.push(m | 26);
    for (let s = 24n; s >= 0n; s -= 8n) out.push(Number((v >> s) & 0xffn));
  } else {
    out.push(m | 27);
    for (let s = 56n; s >= 0n; s -= 8n) out.push(Number((v >> s) & 0xffn));
  }
}

function write(out: number[], value: CborValue) {
  if (typeof value === "number" || typeof value === "bigint") {
    if (typeof value === "number" && !Number.isInteger(value)) throw new CborError("CBOR: floats are not supported");
    const v = BigInt(value);
    if (v >= 0n) writeHead(out, 0, v);
    else writeHead(out, 1, -1n - v);
  } else if (value === false) out.push(0xf4);
  else if (value === true) out.push(0xf5);
  else if (value === null) out.push(0xf6);
  else if (typeof value === "string") {
    const b = encoder.encode(value);
    writeHead(out, 3, b.length);
    for (const x of b) out.push(x);
  } else if (value instanceof Uint8Array) {
    writeHead(out, 2, value.length);
    for (const x of value) out.push(x);
  } else if (Array.isArray(value)) {
    writeHead(out, 4, value.length);
    for (const v of value) write(out, v);
  } else if (value instanceof Map) {
    // Deterministic CBOR (RFC 8949 §4.2.1): keys sorted by their encoding.
    const entries = [...value].map(([k, v]) => {
      const kb: number[] = [];
      write(kb, k);
      return { kb, v };
    });
    entries.sort((a, b) => compareBytes(a.kb, b.kb));
    writeHead(out, 5, entries.length);
    for (const { kb, v } of entries) {
      out.push(...kb);
      write(out, v);
    }
  } else {
    throw new CborError("CBOR: unsupported value");
  }
}

function compareBytes(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

/** The head of an item of `major` type with argument `n` (an array's count, a byte string's length): what precedes its contents. */
export function encodeHead(major: number, n: number): Uint8Array {
  const out: number[] = [];
  writeHead(out, major, n);
  return Uint8Array.from(out);
}

/** Encodes a value as deterministic CBOR. */
export function encodeCbor(value: CborValue): Uint8Array {
  const out: number[] = [];
  write(out, value);
  return Uint8Array.from(out);
}
