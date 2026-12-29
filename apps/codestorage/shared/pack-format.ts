// Git packfile binary format: entry headers, varint sizes, delta decoding and
// application, bounded block-counted zlib inflation, streaming PackReader,
// CRC-32, cost constants, and EntryReader for reading stored pack entries.
import { ZStream, Z_BLOCK, Z_BUF_ERROR, Z_OK, Z_STREAM_END, zlibInflate, zlibInflateInit2, zlibInflateReset } from "pako";

/** A pack git or a person sent that can't be taken in; the message says why, for git's "unpack" line. */
export class PackError extends Error {}

export type ObjectType = "commit" | "tree" | "blob" | "tag";

/** An object's type and bytes. */
export type Base = { type: ObjectType; bytes: Uint8Array };

export const MB = 1024 * 1024;

/**
 * What one object costs besides its bytes, counted each time it is taken in, made or looked for. In workerd a pack of
 * 500k tiny objects took 2.2 s, 4.4 µs each: about what 8 KB of a large object takes. So a pack of a million tiny
 * objects, or one that makes the same tiny objects again and again, is held to the budget's time too.
 */
export const OBJECT_COST = 8 * 1024;

/** What a byte inflated costs, in bytes a delta copies: pako makes about 1 GB/s of zeros where a copy and its SHA-1 run at 2.9 GB/s. */
export const INFLATE_COST = 3;

/** What a byte of zlib data read costs, in bytes a delta copies: pako reads empty stored blocks at about 370 MB/s. */
export const READ_COST = 8;

/**
 * What a deflate block past an object's first costs besides its bytes, in bytes a delta copies, each time it's
 * inflated: pako builds a dynamic block's tables for it, about 1.2 µs. zlib writes a block for every 16k symbols or so
 * (honest pushes have next to none past the first); blocks that each make one 258-byte match keep pace with
 * what they read, so only their count shows what they cost. In node, a 16 MB blob of 65k of them made again 40 times
 * took 3.9 s and counted 12.6 GB.
 */
export const BLOCK_COST = 4 * 1024;

/** What a byte costs to deflate (fflate: about 90 MB/s of random data): a fetch's pack, made of objects (packOf). */
export const DEFLATE_COST = 32;

/** Parts of the pack held at once (PackReader): the walk reads them in order, and bases are mostly near their deltas. */
const PARTS_HELD = 8;

export const TYPES: (ObjectType | undefined)[] = [undefined, "commit", "tree", "blob", "tag"];
export const BLOB = 3;
export const OFS_DELTA = 6;
export const REF_DELTA = 7;

// Sizes in MB to a tenth: an object's rounded up, the limit's down, so one over it never reads as the same.
export const mb = (n: number, round: (x: number) => number) => `${round((n / MB) * 10) / 10} MB`;
export const bad = (why: string) => new PackError(`bad pack: ${why}`);
export const tooBig = (what: string, size: number, max: number) =>
  new PackError(`${what} of ${mb(size, Math.ceil)} is over the ${mb(max, Math.floor)} limit for one object`);

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
/** A CRC-32 as it runs (from -1), taken on over `b`; its value is (c ^ -1) >>> 0. */
export function crcOn(c: number, b: Uint8Array): number {
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return c;
}

/** A pack's bytes, `size` in all, in parts: part(i) is its bytes from i × `partSize`, `partSize` of them but the last. */
export interface PackSource {
  size: number;
  partSize: number;
  part(i: number): Uint8Array;
}

/** A pack held whole, as one part. */
export const bytesSource = (bytes: Uint8Array): PackSource => ({ size: bytes.byteLength, partSize: Math.max(1, bytes.byteLength), part: () => bytes });

/** A pack's bytes by place, from its source, PARTS_HELD parts held at a time; `fetched` is told of each part fetched, by its size. */
export class PackReader {
  #held = new Map<number, Uint8Array>();
  #last = -1;
  #lastPart: Uint8Array = new Uint8Array();
  readonly size: number;
  readonly partSize: number;
  constructor(
    private source: PackSource,
    private fetched: (bytes: number) => void = () => {},
  ) {
    this.size = source.size;
    this.partSize = source.partSize;
  }

  /** Part `i`. */
  part(i: number): Uint8Array {
    if (i === this.#last) return this.#lastPart;
    let p = this.#held.get(i);
    if (p) this.#held.delete(i);
    else {
      p = this.source.part(i);
      this.fetched(p.byteLength);
      while (this.#held.size >= PARTS_HELD) this.#held.delete(this.#held.keys().next().value!);
    }
    this.#held.set(i, p);
    [this.#last, this.#lastPart] = [i, p];
    return p;
  }

  byte(at: number): number {
    const i = Math.floor(at / this.partSize);
    return this.part(i)[at - i * this.partSize]!;
  }

  /** Bytes `from` to `to`: a view when they're in one part, else a copy. */
  bytes(from: number, to: number): Uint8Array {
    const i = Math.floor(from / this.partSize);
    const j = Math.floor((to - 1) / this.partSize);
    if (i === j || to <= from) return this.part(i).subarray(from - i * this.partSize, to - i * this.partSize);
    const out = new Uint8Array(to - from);
    for (let k = i; k <= j; k++) {
      const lo = Math.max(from, k * this.partSize);
      const hi = Math.min(to, (k + 1) * this.partSize);
      out.set(this.part(k).subarray(lo - k * this.partSize, hi - k * this.partSize), lo - from);
    }
    return out;
  }
}

/** A whole object's entry header: its type and size (4 bits, then 7 a byte). */
export function entryHeader(type: ObjectType, size: number): Uint8Array {
  const out = [(TYPES.indexOf(type) << 4) | (size % 16)];
  for (let rest = Math.floor(size / 16); rest; rest = Math.floor(rest / 128)) {
    out[out.length - 1] |= 0x80;
    out.push(rest % 128);
  }
  return Uint8Array.from(out);
}

/** zlib data given to pako at a time, so how far it has read is checked as it goes. */
const ZLIB_STEP = 4 * 1024;
/** Where inflating goes once its object is full: a byte there means the object inflates past its size. */
const past = new Uint8Array(1);

/**
 * Inflates the zlib data at `at` of `pack` into `out` from `from`, which it must fill exactly, never past it; `block` is called
 * for each deflate block after the first (OBJECT_COST counts one). Where the data ends.
 *
 * Its zlib data may be no longer than any zlib could need for what it makes (`size`): `size`, `size / 8 + size / 64`
 * more and 64 bytes, zlib-ng's own bound (at level 1 it writes every byte as a static-Huffman literal, up to 9 bits,
 * with no stored fallback; git built with it, as Fedora's is, writes incompressible data 5.5% larger); nor may it run
 * ahead of what it has made by more than that and 1 KB (room for a dynamic block's tables, which come before what the
 * block makes). git never pads; more padding than that is refused, and what fits is blocks, counted (BLOCK_COST:
 * pako's own push() inflates to the end, so this drives its inflate() a block at a time, straight into `out`). It
 * reads no further than `end`: in a pack, its trailing checksum.
 *
 * With `sink`, the object is `size` bytes and `out` (from `from`) a window it's made in a part at a time, each part
 * handed to `sink` as the window fills: so an object too big to hold is never held whole. With `crc`, the zlib data
 * read is taken into its CRC-32 (crc.c, as it runs) as it's read, so a pack's entries are read once for both.
 */
export function inflateInto(
  strm: ZStream,
  pack: PackReader,
  at: number,
  out: Uint8Array<ArrayBuffer>,
  from: number,
  block: () => void,
  end = pack.size - 20,
  sink?: { size: number; take(part: Uint8Array): void },
  crc?: { c: number },
): number {
  const size = sink ? sink.size : out.byteLength - from;
  const slack = Math.floor(size / 8) + Math.floor(size / 64);
  const longest = size + slack + 64;
  const ahead = slack + 1024;
  // One stream for the pack, started again for each object: its window and tables made once. zlib's inflateReset
  // leaves the window to be taken up again at its full size; pako's port sizes it only when it makes one, so it's
  // sized here (or a match into an earlier block is "too far back").
  zlibInflateReset(strm);
  if (strm.state.window) Object.assign(strm.state, { wsize: 1 << 15, whave: 0, wnext: 0 });
  // Its input is the part it's in, a step at a time; `base` is where that part starts in the pack. pako takes up a new
  // input on each call (and gives back unused bytes only of the call's own input), so a step may start a new part.
  let base = 0;
  strm.avail_in = 0;
  strm.output = out;
  strm.next_out = from;
  /** What the object makes past the room given so far. */
  let left = size;
  const room = () => {
    const n = Math.min(left, out.byteLength - from);
    left -= n;
    return n;
  };
  strm.avail_out = room();
  // Never past `end`, nor past the longest its data may be.
  const stop = Math.min(end, at + longest);
  let fed = at;
  /** Where the CRC has got to: what zlib read, which is in the part it reads now (it gives back only its own input). */
  let summed = at;
  /** Calls in a row that read, made and ended nothing: twice with nothing more to give it, it needs more than it may have. */
  let idle = 0;
  let boundaries = 0;
  for (;;) {
    if (strm.avail_in === 0 && fed < stop) {
      const i = Math.floor(fed / pack.partSize);
      base = i * pack.partSize;
      const part = pack.part(i);
      const next = Math.min(stop, fed + ZLIB_STEP, base + part.byteLength);
      strm.input = part;
      strm.next_in = fed - base;
      strm.avail_in = next - fed;
      fed = next;
    }
    const [read, made] = [strm.total_in, strm.total_out];
    const status = zlibInflate(strm, Z_BLOCK);
    if (crc && base + strm.next_in > summed) {
      crc.c = crcOn(crc.c, strm.input.subarray(summed - base, strm.next_in));
      summed = base + strm.next_in;
    }
    if (status === Z_STREAM_END) break;
    if (status !== Z_OK && status !== Z_BUF_ERROR) throw bad(strm.msg || "an object's data isn't zlib");
    if (strm.output === past && strm.next_out) throw bad("an object inflates past the size its header gives");
    const ended = (strm.data_type & 128) !== 0;
    // It stops after zlib's header, and at the end of each block, the last one's flagged (64): so the stops between
    // are the blocks after the first.
    if (ended && !(strm.data_type & 64) && boundaries++) block();
    if (strm.total_in > strm.total_out + ahead) throw bad("an object's zlib data runs on without making what it reads");
    if (strm.avail_out === 0) {
      // The window full: to `sink`, and made again from its start while the object has more to make.
      sink?.take(out.subarray(from, strm.next_out));
      if (left) {
        strm.next_out = from;
        strm.avail_out = room();
      } else {
        strm.output = past;
        strm.next_out = 0;
        strm.avail_out = 1;
      }
    }
    idle = ended || strm.total_in !== read || strm.total_out !== made ? 0 : idle + 1;
    if (idle >= 2 && strm.avail_in === 0 && fed >= stop) {
      throw bad(stop < end ? "an object's zlib data is longer than its size could need" : "an object's data is cut off");
    }
  }
  if (strm.output === past && strm.next_out) throw bad("an object inflates past the size its header gives");
  if (strm.total_out !== size) throw bad("an object inflates to less than its header gives");
  // The last of the window, if it ended before the window filled.
  if (sink && strm.output === out) sink.take(out.subarray(from, strm.next_out));
  return base + strm.next_in;
}

/** What a delta starts with: the size of the base it needs, the size it makes, and where its instructions start. */
export function deltaSizes(delta: Uint8Array): [number, number, number] {
  let i = 0;
  const varint = () => {
    let n = 0;
    let c: number;
    let shift = 0;
    do {
      if (i >= delta.byteLength) throw bad("a delta is cut off");
      if (shift >= 64) throw bad("a delta's size is too long");
      c = delta[i++];
      n += (c & 0x7f) * 2 ** shift;
      shift += 7;
    } while (c & 0x80);
    return n;
  };
  return [varint(), varint(), i];
}

/**
 * `delta` applied to `base`: the object, never more than `max` bytes, in the buffer `buffer` sets aside for its size
 * (from where it starts there).
 */
export function applyDelta(delta: Uint8Array, base: Uint8Array, max: number, buffer: (size: number) => [Uint8Array, number]): [Uint8Array, number] {
  const [baseSize, size, start] = deltaSizes(delta);
  if (baseSize !== base.byteLength) throw bad("a delta's base isn't the size the delta expects");
  if (size > max) throw tooBig("an object made from a delta", size, max);
  let i = start;
  const [out, from] = buffer(size);
  let n = from;
  while (i < delta.byteLength) {
    const op = delta[i++];
    if (op & 0x80) {
      // Copy from the base: offset in up to 4 bytes, length in up to 3 (0 is 64 KB), each byte present if its bit is set.
      let offset = 0;
      let length = 0;
      for (let b = 0; b < 4; b++) if (op & (1 << b)) offset += delta[i++] * 2 ** (8 * b);
      for (let b = 0; b < 3; b++) if (op & (0x10 << b)) length += delta[i++] * 2 ** (8 * b);
      if (i > delta.byteLength) throw bad("a delta is cut off");
      length ||= 0x10000;
      if (offset + length > base.byteLength) throw bad("a delta copies from past its base");
      if (n + length > out.byteLength) throw bad("a delta makes more than its header gives");
      out.set(base.subarray(offset, offset + length), n);
      n += length;
    } else if (op) {
      // Insert the next `op` bytes of the delta.
      if (i + op > delta.byteLength) throw bad("a delta is cut off");
      if (n + op > out.byteLength) throw bad("a delta makes more than its header gives");
      out.set(delta.subarray(i, i + op), n);
      n += op;
      i += op;
    } else throw bad("a delta has an unknown instruction");
  }
  if (n !== out.byteLength) throw bad("a delta makes less than its header gives");
  return [out, from];
}

/** A stored pack entry's header: its kind (a whole object's type 1–4, OFS_DELTA or REF_DELTA), the size it gives, an ofs-delta's distance back to its base, a ref-delta's base id (at `ref`), and where its zlib data starts. */
interface EntryHead {
  kind: number;
  size: number;
  back: number;
  ref: number;
  data: number;
}

/** The header of the entry at `at` in `bytes` (one indexPack took in, so well formed, if cut off at the end of `bytes`). */
export function entryAt(bytes: Uint8Array, at: number): EntryHead {
  let c = bytes[at++];
  const kind = (c >> 4) & 7;
  let size = c & 15;
  for (let shift = 4; c & 0x80; shift += 7) {
    if (at >= bytes.byteLength) throw bad("an object's header is cut off");
    c = bytes[at++];
    size += (c & 0x7f) * 2 ** shift;
  }
  let back = 0;
  let ref = -1;
  if (kind === OFS_DELTA) {
    c = bytes[at++];
    back = c & 0x7f;
    while (c & 0x80) {
      if (at >= bytes.byteLength) throw bad("an object's header is cut off");
      c = bytes[at++];
      back = (back + 1) * 128 + (c & 0x7f);
    }
  } else if (kind === REF_DELTA) {
    ref = at;
    at += 20;
  }
  if (at > bytes.byteLength) throw bad("an object's header is cut off");
  return { kind, size, back, ref, data: at };
}

/**
 * Objects out of entries a pack stored, made within the bounds indexPack takes them in by (the same zlib checks, no
 * object over `max`): for reading a repository.
 */
export class EntryReader {
  private strm = new ZStream();
  constructor(private max: number) {
    zlibInflateInit2(this.strm, 15);
  }

  /** The `size` bytes the zlib data at `at` of `bytes` (to its end) inflates to; `block` is called for each deflate block past the first. */
  inflate(bytes: Uint8Array, at: number, size: number, block: () => void = () => {}): Uint8Array {
    if (size > this.max) throw tooBig("an object", size, this.max);
    const out = new Uint8Array(size);
    inflateInto(this.strm, new PackReader(bytesSource(bytes)), at, out, 0, block, bytes.byteLength);
    return out;
  }

  /** `delta` applied to `base`. */
  apply(delta: Uint8Array, base: Uint8Array): Uint8Array {
    return applyDelta(delta, base, this.max, (size) => [new Uint8Array(size), 0])[0];
  }
}
