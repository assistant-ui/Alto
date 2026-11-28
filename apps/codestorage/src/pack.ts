// A packfile's index (git's .idx, version 2), worked out as `git index-pack`
// does: each object inflated as the pack is walked, each delta applied to its
// base, each object's id its SHA-1. No object is held past `max` bytes: an
// object's size is checked in its entry's header before it is inflated, and
// again while it inflates (a header can lie); a delta's result size is checked
// before it is applied, and again while it is. So a pack of a few hundred KB
// that inflates to gigabytes is refused having held at most `max` of it.
// (isomorphic-git's indexPack inflates every object whole first.) A whole
// blob past `max` (up to `blobMax`: a real repository's GIF or video) is
// named as it inflates, a window at a time, never held whole; so nothing may
// build on one, since a delta needs its base whole.
//
// Nor may taking in one pack be more work than `budget` (PACK_BUDGET), counted
// in bytes a delta copies, each time the work is done (an object made again
// for another delta, again): every byte a delta copies, every byte inflated
// (INFLATE_COST), every byte of zlib data read to inflate it (READ_COST),
// every deflate block past an object's first (BLOCK_COST), every base fetched
// from the repository, and OBJECT_COST for each object, for what one costs
// besides its bytes. A few hundred KB of deltas that each copy 16 MB from
// their base would otherwise make hundreds of gigabytes, minutes of CPU. Past
// it the pack is refused, before that work is done. zlib data longer than its
// object could need (padding, which costs more than its bytes) is refused as
// it's read (inflateInto). And its deltas may look for bases in the repository
// (a thin pack's) at most OUTSIDE_MAX times: each look reads every pack index
// the repository has.
//
// A pack is stored whole, as `git index-pack --fix-thin` stores one: a base its
// deltas found in the repository is added to it, a whole object, so no chain of
// deltas runs from one pack into another (pushes would grow one without end,
// each push a little deeper, and reading its newest object would make every one
// of them again). Nor may a chain be more than DEPTH_MAX deltas deep.
//
// What it keeps of each object is in typed arrays, a few dozen bytes each, not
// an object of its own: a 12 MB pack can hold a million tiny objects. Objects
// it makes are made in buffers it gives back once nothing holds them (Pool):
// deltas that each make 16 MB churn a few, not a new one each.
//
// It writes nothing: the caller stores the pack and this index once both are
// known good.
import { zlibSync } from "fflate";
import zlib from "pako/lib/zlib/inflate.js";
import ZStream from "pako/lib/zlib/zstream.js";
import { Sha1 } from "../backend/sha1";

/** A pack git or a person sent that can't be taken in; the message says why, for git's "unpack" line. */
export class PackError extends Error {}

export type ObjectType = "commit" | "tree" | "blob" | "tag";

/** An object's type and bytes: one a delta builds on, or (from `external`) one the repository holds already. */
export type Base = { type: ObjectType; bytes: Uint8Array };

const MB = 1024 * 1024;

/**
 * The most work taking in one pack may be (see the top). A LiveWorker has 5 s of CPU a request (LIMITS.cpuMs,
 * cloud/worker.ts). In workerd on an M-series Mac, the slowest pack taken in took 1.1 s (250k tiny objects), and packs
 * past it (deltas that each copy 1 or 16 MB, 16 MB blobs of zeros, a 16 MB blob of 65k dynamic blocks or behind 2 MB
 * of empty ones made again for each of 40 deltas, 500k tiny objects) were refused within 1 s; the slowest kind, one
 * block of 16 MB of 3-byte matches made again for each of 60 deltas, in 1.9 s. Honest pushes of 11 MB of real
 * histories (27 of them, six repositories, 3.5k to 37k objects each) counted at most 1.0 GB and took at most 0.9 s.
 * (APPOS_PACK_MEMORY=pack:<file> in tests/cloud/codestorage-pack.spec.ts times a pack.)
 */
export const PACK_BUDGET = 2048 * MB;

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
 * (the honest pushes above had next to none past the first); blocks that each make one 258-byte match keep pace with
 * what they read, so only their count shows what they cost. In node, a 16 MB blob of 65k of them made again 40 times
 * took 3.9 s and counted 12.6 GB.
 */
export const BLOCK_COST = 4 * 1024;

/** The most times one pack's deltas may look for a base in the repository. git pushes here whole (no-thin), needing none. */
export const OUTSIDE_MAX = 1000;

/**
 * The deepest a chain of deltas may be: git's own (pack.depth), which pack-objects keeps to even for deltas it reuses,
 * so git never sends deeper. Reading an object at the end of a chain makes each object up it.
 */
export const DEPTH_MAX = 50;

/** What a byte of a base from the repository costs to deflate, to be stored in the pack (fflate: about 90 MB/s of random data). */
export const DEFLATE_COST = 32;

/** What a byte of a blob too big to hold costs to name as it inflates, besides inflating it: sha1.ts runs at about 430 MB/s. */
export const HASH_COST = 7;

/** How much of a blob too big to hold is made at a time. */
const WINDOW = 256 * 1024;

/** Objects in buffers of their own, given back to a Pool once nothing holds them; smaller ones are left to the runtime. */
const POOL_MIN = 64 * 1024;

const TYPES: (ObjectType | undefined)[] = [undefined, "commit", "tree", "blob", "tag"];
const BLOB = 3;
const OFS_DELTA = 6;
const REF_DELTA = 7;
const enc = new TextEncoder();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
// Sizes in MB to a tenth: an object's rounded up, the limit's down, so one over it never reads as the same.
const mb = (n: number, round: (x: number) => number) => `${round((n / MB) * 10) / 10} MB`;
const bad = (why: string) => new PackError(`bad pack: ${why}`);
const tooBig = (what: string, size: number, max: number) => new PackError(`${what} of ${mb(size, Math.ceil)} is over the ${mb(max, Math.floor)} limit for one object`);
const overBudget = () => new PackError("this pack is more work to take in than one push may be: push fewer commits at a time");
const tooBigBase = (size: number, max: number) =>
  new PackError(`a delta builds on a blob of ${mb(size, Math.ceil)}, over the ${mb(max, Math.floor)} limit for a delta's base: repack with git -c core.bigFileThreshold=${Math.floor(max / MB)}m repack -adF, then push again`);

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(b: Uint8Array): number {
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/**
 * Buffers for objects, given back once nothing holds them, so the next of about their size is made in one: the runtime
 * collects a buffer let go late, and counts it against the Worker's memory meanwhile. In local workerd, 128 deltas on
 * one base that each made 16 MB, each in a buffer of its own, raised its memory by 134 MB (the review saw a gigabyte);
 * made in these, by 41 MB. Each is a little larger than the object it was made for, so an object a few bytes larger
 * fits; at most `most` bytes of them wait to be taken again. `allocated` is what it set aside in all.
 */
class Pool {
  private free: ArrayBuffer[] = [];
  private freeBytes = 0;
  private mine = new WeakSet<ArrayBuffer>();
  allocated = 0;
  constructor(private most: number) {}

  /** `n` bytes, not zeroed. */
  take(n: number): Uint8Array {
    if (n < POOL_MIN) return new Uint8Array(n);
    let best = -1;
    for (let i = 0; i < this.free.length; i++) {
      const size = this.free[i].byteLength;
      if (size >= n && size <= n + (n >> 2) && (best < 0 || size < this.free[best].byteLength)) best = i;
    }
    if (best >= 0) {
      const [b] = this.free.splice(best, 1);
      this.freeBytes -= b.byteLength;
      return new Uint8Array(b, 0, n);
    }
    const b = new ArrayBuffer(n + (n >> 4));
    this.mine.add(b);
    this.allocated += b.byteLength;
    return new Uint8Array(b, 0, n);
  }

  /** Lets go of every buffer waiting to be taken again. */
  drain() {
    this.free = [];
    this.freeBytes = 0;
  }

  /** Gives back the buffer `view` is in, if it's one of these and nothing holds it. */
  give(view: Uint8Array) {
    const b = view.buffer as ArrayBuffer;
    if (!this.mine.has(b) || this.free.includes(b) || b.byteLength > this.most) return;
    while (this.free.length && this.freeBytes + b.byteLength > this.most) this.freeBytes -= this.free.shift()!.byteLength;
    this.free.push(b);
    this.freeBytes += b.byteLength;
  }
}

/** A buffer (from `pool`) for an object of `size` bytes with git's "<type> <size>\0" in front (what its id hashes); where the object starts. */
function objectBuffer(pool: Pool, type: ObjectType, size: number): [Uint8Array, number] {
  const head = enc.encode(`${type} ${size}\0`);
  const out = pool.take(head.byteLength + size);
  out.set(head);
  return [out, head.byteLength];
}

/** A whole object's entry header: its type and size (4 bits, then 7 a byte). */
function entryHeader(type: ObjectType, size: number): Uint8Array {
  const out = [(TYPES.indexOf(type) << 4) | (size % 16)];
  for (let rest = Math.floor(size / 16); rest; rest = Math.floor(rest / 128)) {
    out[out.length - 1] |= 0x80;
    out.push(rest % 128);
  }
  return Uint8Array.from(out);
}

/** zlib data given to pako at a time, so how far it has read is checked as it goes. */
const ZLIB_STEP = 4 * 1024;
const Z_OK = 0;
const Z_STREAM_END = 1;
const Z_BUF_ERROR = -5;
/** inflate()'s flush that stops at the end of each deflate block. */
const Z_BLOCK = 5;
/** Where inflating goes once its object is full: a byte there means the object inflates past its size. */
const past = new Uint8Array(1);

/**
 * Inflates the zlib data at `at` into `out` from `from`, which it must fill exactly, never past it; `block` is called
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
 * handed to `sink` as the window fills: so an object too big to hold is never held whole.
 */
function inflateInto(strm: ZStream, pack: Uint8Array, at: number, out: Uint8Array, from: number, block: () => void, end = pack.byteLength - 20, sink?: { size: number; take(part: Uint8Array): void }): number {
  const size = sink ? sink.size : out.byteLength - from;
  const slack = Math.floor(size / 8) + Math.floor(size / 64);
  const longest = size + slack + 64;
  const ahead = slack + 1024;
  // One stream for the pack, started again for each object: its window and tables made once. zlib's inflateReset
  // leaves the window to be taken up again at its full size; pako's port sizes it only when it makes one, so it's
  // sized here (or a match into an earlier block is "too far back").
  zlib.inflateReset(strm);
  if (strm.state.window) Object.assign(strm.state, { wsize: 1 << 15, whave: 0, wnext: 0 });
  strm.input = pack;
  strm.next_in = at;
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
  /** Calls in a row that read, made and ended nothing: twice with nothing more to give it, it needs more than it may have. */
  let idle = 0;
  let boundaries = 0;
  for (;;) {
    if (strm.avail_in === 0 && fed < stop) {
      const next = Math.min(stop, fed + ZLIB_STEP);
      strm.avail_in = next - fed;
      fed = next;
    }
    const [read, made] = [strm.total_in, strm.total_out];
    const status = zlib.inflate(strm, Z_BLOCK);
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
  return strm.next_in;
}

/** What a delta starts with: the size of the base it needs, the size it makes, and where its instructions start. */
function deltaSizes(delta: Uint8Array): [number, number, number] {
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
function applyDelta(delta: Uint8Array, base: Uint8Array, max: number, buffer: (size: number) => [Uint8Array, number]): [Uint8Array, number] {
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
export interface EntryHead {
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

export { OFS_DELTA, REF_DELTA, TYPES, entryHeader };

/**
 * Objects out of entries a pack stored, made within the bounds indexPack takes them in by (the same zlib checks, no
 * object over `max`): for reading a repository.
 */
export class EntryReader {
  private strm = new ZStream();
  constructor(private max: number) {
    zlib.inflateInit2(this.strm, 15);
  }

  /** The `size` bytes the zlib data at `at` of `bytes` (to its end) inflates to; `block` is called for each deflate block past the first. */
  inflate(bytes: Uint8Array, at: number, size: number, block: () => void = () => {}): Uint8Array {
    if (size > this.max) throw tooBig("an object", size, this.max);
    const out = new Uint8Array(size);
    inflateInto(this.strm, bytes, at, out, 0, block, bytes.byteLength);
    return out;
  }

  /** `delta` applied to `base`. */
  apply(delta: Uint8Array, base: Uint8Array): Uint8Array {
    return applyDelta(delta, base, this.max, (size) => [new Uint8Array(size), 0])[0];
  }
}

/** Compares 20-byte ids: `a` at `ai`, `b` at `bi`, from byte `from`. */
function compareIds(a: Uint8Array, ai: number, b: Uint8Array, bi: number, from = 0): number {
  for (let k = from; k < 20; k++) {
    const d = a[ai + k] - b[bi + k];
    if (d) return d;
  }
  return 0;
}

/**
 * `n` entries (each one's 20-byte key in `keys` at `keyAt(i)`) in order of their keys, each key's entries in the order
 * they came: counted out by their keys' first two bytes, then each of those runs sorted. Ids are SHA-1s, so the runs
 * are a handful long; crafted ones are at worst one run, sorted in n log n.
 */
function sortByKey(n: number, keys: Uint8Array, keyAt: (i: number) => number): Uint32Array {
  const runs = new Uint32Array(65537);
  for (let i = 0; i < n; i++) runs[((keys[keyAt(i)] << 8) | keys[keyAt(i) + 1]) + 1]++;
  for (let r = 0; r < 65536; r++) runs[r + 1] += runs[r];
  const order = new Uint32Array(n);
  const next = runs.slice(0, 65536);
  for (let i = 0; i < n; i++) order[next[(keys[keyAt(i)] << 8) | keys[keyAt(i) + 1]]++] = i;
  for (let r = 0; r < 65536; r++) {
    if (runs[r + 1] - runs[r] > 1) order.subarray(runs[r], runs[r + 1]).sort((a, b) => compareIds(keys, keyAt(a), keys, keyAt(b), 2) || a - b);
  }
  return order;
}

/** The object ids an index (git's .idx, version 2) holds, in order. */
export function oidsOf(idx: Uint8Array): string[] {
  const n = new DataView(idx.buffer, idx.byteOffset + 8 + 255 * 4, 4).getUint32(0);
  return Array.from({ length: n }, (_, i) => hex(idx.subarray(8 + 256 * 4 + i * 20, 8 + 256 * 4 + (i + 1) * 20)));
}

/** A growable list of 32-bit numbers. */
class List {
  a = new Uint32Array(64);
  n = 0;
  push(x: number) {
    if (this.n === this.a.length) {
      const b = new Uint32Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = x;
  }
}

/** An object in hand while a pack is indexed: held by `refs` places (the objects kept, those held, the one in hand, a caller); at none, its buffer goes back to the pool. */
type Held = Base & { refs: number; whole?: Uint8Array };

/**
 * The index of `pack`, and the pack to store with it: `pack` as it came, or (a thin pack) with each base its deltas
 * found outside it added at its end, whole. Every object, inflated or made from a delta, is at most `max` bytes, but a
 * whole blob, which may be `blobMax` (default `max`): one past `max` is named as it inflates and never held, so a
 * delta on it is refused. No chain of deltas is deeper than DEPTH_MAX; a larger object, a deeper chain, a pack that
 * makes more than `budget` (see the top), or one that's malformed throws PackError. A thin pack's deltas build on
 * objects `external` finds, at most `max` bytes of them in all, and only in a pack of at most `thinMax` bytes: a thin
 * pack is made whole, so it's held twice over, with its bases besides. Besides the object being made and its base, objects stay in memory for deltas to build on up
 * to `keep` bytes (default `max`); one let go is made again when a delta needs it. `objects` is how many it holds,
 * `spent` what it made, as the budget counts it, and `allocated` the bytes of buffers it set aside for objects of
 * POOL_MIN and more.
 */
export async function indexPack(
  pack: Uint8Array,
  {
    max,
    blobMax = max,
    external,
    thinMax = Infinity,
    keep = max,
    budget = PACK_BUDGET,
  }: { max: number; blobMax?: number; external: (oid: string) => Promise<Base | undefined>; thinMax?: number; keep?: number; budget?: number },
): Promise<{ pack: Uint8Array; idx: Uint8Array; objects: number; spent: number; allocated: number; entries: PackEntries }> {
  if (pack.byteLength < 32 || pack[0] !== 0x50 || pack[1] !== 0x41 || pack[2] !== 0x43 || pack[3] !== 0x4b) throw bad("no PACK header");
  const head = new DataView(pack.buffer, pack.byteOffset, 12);
  const version = head.getUint32(4);
  if (version !== 2 && version !== 3) throw bad(`version ${version}`);
  if (pack.byteLength - 20 >= 2 ** 31) throw bad("over 2 GB");
  const count = head.getUint32(8);
  const end = pack.byteLength - 20;

  let spent = 0;
  /** The zlib stream each object is inflated with, started again for each. */
  const strm = new ZStream();
  zlib.inflateInit2(strm, 15);
  /** Buffers for objects and deltas: two objects, and a delta, are in hand at a time, past what's kept and held. */
  const pool = new Pool(2 * max + (max >> 2));
  const own = (o: Held) => {
    o.refs++;
    return o;
  };
  /** One place lets go of `o`; once none holds it, its buffer is the pool's again. */
  const drop = (o: Held | undefined) => {
    if (o && --o.refs === 0) pool.give(o.whole ?? o.bytes);
  };

  /** Counts `bytes` and `objects` against the budget, before the work. */
  const spend = (bytes: number, objects = 0) => {
    spent += bytes + objects * OBJECT_COST;
    if (spent > budget) throw overBudget();
  };

  // Each entry, by its place in the pack: where it starts, its kind (as its header gives), its base (an entry's place;
  // -1 for none, or a base outside the pack), how many deflate blocks its zlib data has, how deep in a chain of
  // deltas it is (0 for a whole object, and for a base outside the pack, stored whole), and its id once known. An
  // entry takes at least 9 bytes of the pack (a header byte, the least zlib) and OBJECT_COST of the budget, so a count
  // past either is never set aside.
  let cap = Math.max(1, Math.min(count, Math.floor((end - 12) / 9) + 1, Math.floor(budget / OBJECT_COST) + 1));
  let starts = new Uint32Array(cap);
  let kinds = new Uint8Array(cap);
  let bases = new Int32Array(cap);
  let blocks = new Uint32Array(cap);
  let depths = new Uint8Array(cap);
  /** Each object's type, once known (a delta's is its base's). */
  let types = new Uint8Array(cap);
  let ids = new Uint8Array(cap * 20);
  const grow = (to = cap * 2) => {
    cap = to;
    const more = <T extends Uint32Array | Uint8Array | Int32Array>(a: T, size: number): T => {
      const b = new (a.constructor as new (n: number) => T)(size);
      b.set(a);
      return b;
    };
    [starts, kinds, bases, blocks, depths, types, ids] = [more(starts, cap), more(kinds, cap), more(bases, cap), more(blocks, cap), more(depths, cap), more(types, cap), more(ids, cap * 20)];
  };
  /** A ref-delta's base id, as it is in the pack (right before its zlib data). */
  const refs = new List();
  const refAt = new List();

  /** An entry's header at `at` (already walked): its kind, the size it gives, and where its data starts. */
  const headerAt = (at: number): [number, number, number] => {
    let c = pack[at++];
    const kind = (c >> 4) & 7;
    let size = c & 15;
    for (let shift = 4; c & 0x80; shift += 7) {
      c = pack[at++];
      size += (c & 0x7f) * 2 ** shift;
    }
    if (kind === OFS_DELTA) while (pack[at++] & 0x80);
    else if (kind === REF_DELTA) at += 20;
    return [kind, size, at];
  };
  const idOf = (i: number) => ids.subarray(i * 20, i * 20 + 20);
  const refIdOf = (i: number) => {
    const at = headerAt(starts[i])[2] - 20;
    return hex(pack.subarray(at, at + 20));
  };

  /** Names entry `i`'s object (`out`, from its git header on) by its id. */
  const name = async (i: number, out: Uint8Array) => {
    ids.set(new Uint8Array(await crypto.subtle.digest("SHA-1", out as BufferSource)), i * 20);
  };

  // Through the pack: each entry's header, its data inflated (to find where it ends, never past `max`), each whole
  // object named; each delta's base found (an ofs-delta's by its place, a ref-delta's later by its id), refused
  // already if it says it makes more than `max`.
  /** Where a blob too big to hold is made, a part at a time. */
  let window: Uint8Array | undefined;
  let n = 0;
  let deltas = 0;
  let at = 12;
  for (let i = 0; i < count; i++) {
    if (at >= end) throw bad("fewer objects than its header gives");
    if (n === cap) grow();
    const start = at;
    let c = pack[at++];
    const kind = (c >> 4) & 7;
    let size = c & 15;
    for (let shift = 4; c & 0x80; shift += 7) {
      if (at >= end) throw bad("an object's header is cut off");
      // As git's: past 64 bits a size is too long (and in JS would run to Infinity, or NaN, which passes the cap).
      if (shift >= 64) throw bad("an object's size is too long");
      c = pack[at++];
      size += (c & 0x7f) * 2 ** shift;
    }
    starts[n] = start;
    kinds[n] = kind;
    types[n] = kind < OFS_DELTA ? kind : 0;
    bases[n] = -1;
    if (kind === OFS_DELTA) {
      c = pack[at++];
      let back = c & 0x7f;
      while (c & 0x80) {
        if (at >= end) throw bad("an object's header is cut off");
        c = pack[at++];
        back = (back + 1) * 128 + (c & 0x7f);
      }
      // The entry that starts there: entries are in the order they start.
      const base = start - back;
      let lo = 0;
      let hi = n;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (starts[mid] < base) lo = mid + 1;
        else hi = mid;
      }
      if (lo >= n || starts[lo] !== base) throw bad("a delta's base isn't an object in the pack");
      bases[n] = lo;
    } else if (kind === REF_DELTA) {
      if (at + 20 > end) throw bad("an object's header is cut off");
      refs.push(n);
      refAt.push(at);
      at += 20;
    } else if (!TYPES[kind]) throw bad(`an object of unknown type ${kind}`);
    const limit = kind === BLOB ? Math.max(max, blobMax) : max;
    if (size > limit) throw tooBig(kind < OFS_DELTA ? `a ${TYPES[kind]}` : "a delta", size, limit);
    spend(INFLATE_COST * size, 1);
    const data = at;
    // Its blocks counted as they're read, and kept for each time it's inflated again.
    const entry = n;
    const block = () => {
      blocks[entry]++;
      spend(BLOCK_COST);
    };
    // Each inflated into a buffer given back once it's named or checked: the walk keeps none of them. A blob too big to
    // hold is named a window at a time as it inflates.
    if (kind === BLOB && size > max) {
      spend(HASH_COST * size);
      const sha = new Sha1().update(enc.encode(`blob ${size}\0`));
      window ??= new Uint8Array(WINDOW);
      at = inflateInto(strm, pack, at, window, 0, block, end, { size, take: (part) => sha.update(part) });
      ids.set(sha.digest(), n * 20);
    } else if (kind < OFS_DELTA) {
      const [out, from] = objectBuffer(pool, TYPES[kind]!, size);
      at = inflateInto(strm, pack, at, out, from, block);
      await name(n, out);
      pool.give(out);
    } else {
      const delta = pool.take(size);
      at = inflateInto(strm, pack, at, delta, 0, block);
      const made = deltaSizes(delta)[1];
      pool.give(delta);
      if (made > max) throw tooBig("an object made from a delta", made, max);
      deltas++;
    }
    // What it read is known once it's read: the pack's own bytes, once each on this walk.
    spend(READ_COST * (at - data));
    n++;
  }
  if (at !== end) throw bad("bytes past its last object");

  // The deltas on each entry: ofs-deltas by their base's place (kids, kidsAt[i] to kidsAt[i + 1]), ref-deltas by
  // their base's id (sorted by it, so one id's are together, found by halving), each in the order they came.
  const kidsAt = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) if (kinds[i] === OFS_DELTA) kidsAt[bases[i] + 1]++;
  for (let i = 0; i < n; i++) kidsAt[i + 1] += kidsAt[i];
  const kids = new Uint32Array(kidsAt[n]);
  {
    const next = kidsAt.slice(0, n);
    for (let i = 0; i < n; i++) if (kinds[i] === OFS_DELTA) kids[next[bases[i]]++] = i;
  }
  const byRef = sortByKey(refs.n, pack, (k) => refAt.a[k]);
  const refsSorted = new Uint32Array(refs.n);
  const refsAt = new Uint32Array(refs.n);
  for (let k = 0; k < refs.n; k++) [refsSorted[k], refsAt[k]] = [refs.a[byRef[k]], refAt.a[byRef[k]]];
  const refTaken = new Uint8Array(refs.n);
  /** The run of ref-deltas on `id` (20 bytes at `idAt`) not taken yet, taken: [from, to). */
  const takeRefs = (id: Uint8Array, idAt: number): [number, number] => {
    let lo = 0;
    let hi = refs.n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compareIds(pack, refsAt[mid], id, idAt) < 0) lo = mid + 1;
      else hi = mid;
    }
    let to = lo;
    while (to < refs.n && compareIds(pack, refsAt[to], id, idAt) === 0) to++;
    if (lo === to || refTaken[lo]) return [0, 0];
    refTaken.fill(1, lo, to);
    return [lo, to];
  };

  // Bases held while the deltas below them are made (`held` bytes), and objects kept for a delta that may need them:
  // by entry, or by id for a thin pack's bases. Together at most `keep` bytes, each counted a kilobyte more for what
  // holding it costs besides its bytes. Each holds the object it has (Held.refs).
  const holding = new Map<number | string, Held>();
  let held = 0;
  const kept = new Map<number | string, Held>();
  let keptBytes = 0;
  const cost = (b: Base) => b.bytes.byteLength + 1024;
  const remember = (key: number | string, b: Held) => {
    own(b);
    const had = kept.get(key);
    if (had) {
      kept.delete(key);
      keptBytes -= cost(had);
      drop(had);
    }
    kept.set(key, b);
    keptBytes += cost(b);
    for (const [k, old] of kept) {
      if (keptBytes + held <= keep) break;
      kept.delete(k);
      keptBytes -= cost(old);
      drop(old);
    }
  };
  /** The object kept or held for `key`, if any, still theirs: own() it to keep it. */
  const recall = (key: number | string) => {
    const b = kept.get(key);
    if (!b) return holding.get(key);
    kept.delete(key);
    kept.set(key, b);
    return b;
  };

  /** Where entry `i` ends: where the next starts. */
  const endOf = (i: number) => (i + 1 < n ? starts[i + 1] : end);
  /** Counts inflating entry `i` again: what it makes, and all of its zlib data and blocks, read again. */
  const spendInflate = (i: number, size: number, data: number) => spend(INFLATE_COST * size + READ_COST * (endOf(i) - data) + BLOCK_COST * blocks[i], 1);
  /** Its blocks were counted on the walk. */
  const counted = () => {};

  /** Delta `i` inflated and applied to `base`: its object, held by the caller. */
  const madeFrom = (i: number, base: Base): Held => {
    const [, size, data] = headerAt(starts[i]);
    spendInflate(i, size, data);
    const delta = pool.take(size);
    inflateInto(strm, pack, data, delta, 0, counted);
    spend(deltaSizes(delta)[1]);
    const [out, from] = applyDelta(delta, base.bytes, max, (size) => objectBuffer(pool, base.type, size));
    pool.give(delta);
    return { type: base.type, bytes: out.subarray(from), whole: out, refs: 1 };
  };
  let lookups = 0;
  /** Bases from the repository, to be added to the pack whole: each one's entry (its header and zlib data) by id. */
  const fixes = new Map<string, { type: ObjectType; entry: Uint8Array }>();
  let fixedBytes = 0;
  /** `oid` from the repository, if it holds it: at most OUTSIDE_MAX looks a pack, each counted, and at most `max` bytes of what they find. */
  const lookUp = async (oid: string): Promise<Held | undefined> => {
    if (pack.byteLength > thinMax) throw new PackError(`${thinMax ? `a thin pack is at most ${mb(thinMax, Math.floor)} here` : "a thin pack isn't taken here"}: push it whole (without --thin)`);
    if (++lookups > OUTSIDE_MAX) throw new PackError(`this pack's deltas look for objects outside it more than ${OUTSIDE_MAX} times: push it whole (without --thin)`);
    spend(0, 1);
    const got = await external(oid);
    if (!got) return undefined;
    spend(INFLATE_COST * got.bytes.byteLength);
    if (!fixes.has(oid)) {
      fixedBytes += got.bytes.byteLength;
      if (fixedBytes > max) throw new PackError(`this pack's deltas build on more than ${mb(max, Math.floor)} of objects outside it: push it whole (without --thin)`);
      spend(DEFLATE_COST * got.bytes.byteLength);
      const head = entryHeader(got.type, got.bytes.byteLength);
      const data = zlibSync(got.bytes);
      const entry = new Uint8Array(head.byteLength + data.byteLength);
      entry.set(head);
      entry.set(data, head.byteLength);
      fixes.set(oid, { type: got.type, entry });
    }
    return { ...got, refs: 0 };
  };
  /** A base outside the pack (a thin pack's), from the repository, held by the caller. */
  const outside = async (oid: string): Promise<Held> => {
    let got = recall(oid);
    if (!got) {
      got = await lookUp(oid);
      if (!got) throw bad("a delta's base is missing");
    }
    remember(oid, got);
    return own(got);
  };

  /**
   * An object named before, kept or made again, held by the caller: up its chain of bases to one in hand (kept, a
   * whole object, or one outside the pack), then down, each made from the one before. The base first, then its delta:
   * inflated before, each delta down a chain would be held at once.
   */
  const objectOf = async (i: number): Promise<Held> => {
    const got = recall(i);
    if (got) return own(got);
    const chain = new List();
    let base: Held | undefined;
    for (let e = i; ; ) {
      chain.push(e);
      if (kinds[e] < OFS_DELTA) break;
      if (bases[e] < 0) {
        base = await outside(refIdOf(e));
        break;
      }
      e = bases[e];
      base = recall(e);
      if (base) {
        own(base);
        break;
      }
    }
    for (let k = chain.n - 1; k >= 0; k--) {
      const e = chain.a[k];
      let next: Held;
      if (kinds[e] < OFS_DELTA) {
        const [kind, size, data] = headerAt(starts[e]);
        // Only a blob too big to hold is past `max` (the walk refused any other): a delta would need it whole.
        if (size > max) throw tooBigBase(size, max);
        spendInflate(e, size, data);
        const [out, from] = objectBuffer(pool, TYPES[kind]!, size);
        inflateInto(strm, pack, data, out, from, counted);
        next = { type: TYPES[kind]!, bytes: out.subarray(from), whole: out, refs: 1 };
      } else {
        next = madeFrom(e, base!);
        drop(base);
      }
      remember(e, next);
      base = next;
    }
    return base!;
  };

  // Each delta made from its base, then the deltas on it, depth first, as git's index-pack does. A base stays in hand
  // while its deltas are made, and while the deltas under one of them are if more of its own are left and there's room;
  // else it's let go (kept, if there's room) and got again for the next. The way down is a stack of what's left of each
  // base's deltas (from, to: kids, then ref-deltas), in typed arrays too; one whose last delta is being descended into
  // is done, so a chain of deltas a million long is one level of it.
  let made = 0;
  const F = 7; // base (an entry, or -1 for the outside one), kids from/to, ref-deltas from/to, next, held
  let stack = new Int32Array(F * 64);
  const descend = async (root: number, rootKey: number | string, start: Held | undefined, kidsFrom: number, kidsTo: number, refsFrom: number, refsTo: number) => {
    /** The base the next delta is made from, held here. */
    let hand = start && own(start);
    let top = 0;
    const push = (base: number, a: number, b: number, c: number, d: number) => {
      if ((top + 1) * F > stack.length) {
        const more = new Int32Array(stack.length * 2);
        more.set(stack);
        stack = more;
      }
      stack.set([base, a, b, c, d, 0, 0], top * F);
      top++;
    };
    push(root, kidsFrom, kidsTo, refsFrom, refsTo);
    while (top) {
      const f = (top - 1) * F;
      const base = stack[f];
      const key = base < 0 ? rootKey : base;
      const ofsN = stack[f + 2] - stack[f + 1];
      const total = ofsN + stack[f + 4] - stack[f + 3];
      const k = stack[f + 5];
      if (k >= total) {
        top--;
        drop(hand);
        hand = undefined;
        continue;
      }
      if (!hand) {
        if (stack[f + 6]) {
          // Its own again, from what's held.
          hand = holding.get(key)!;
          holding.delete(key);
          held -= cost(hand);
          stack[f + 6] = 0;
        } else hand = base < 0 ? await outside(rootKey as string) : await objectOf(base);
      }
      stack[f + 5] = k + 1;
      const e = k < ofsN ? kids[stack[f + 1] + k] : refsSorted[stack[f + 3] + k - ofsN];
      if (kinds[e] === REF_DELTA) bases[e] = base;
      // A base outside the pack is stored in it whole, at depth 0.
      const depth = (base < 0 ? 0 : depths[base]) + 1;
      if (depth > DEPTH_MAX) throw new PackError(`this pack's deltas chain more than ${DEPTH_MAX} deep: push with git -c pack.depth=${DEPTH_MAX}`);
      depths[e] = depth;
      types[e] = TYPES.indexOf(hand.type);
      const out = madeFrom(e, hand);
      await name(e, out.whole!);
      made++;
      const [rFrom, rTo] = takeRefs(ids, e * 20);
      if (kidsAt[e] === kidsAt[e + 1] && rFrom === rTo) {
        drop(out);
        continue;
      }
      // Down to the deltas on `e`, with its object in hand.
      const last = k + 1 >= total;
      if (last) {
        top--;
        drop(hand);
      } else if (held + cost(hand) <= keep) {
        holding.set(key, hand);
        held += cost(hand);
        stack[f + 6] = 1;
      } else {
        remember(key, hand);
        drop(hand);
      }
      hand = out;
      push(e, kidsAt[e], kidsAt[e + 1], rFrom, rTo);
    }
  };
  for (let i = 0; i < n; i++) {
    if (kinds[i] >= OFS_DELTA) continue;
    const [rFrom, rTo] = takeRefs(ids, i * 20);
    if (kidsAt[i] < kidsAt[i + 1] || rFrom < rTo) await descend(i, i, recall(i), kidsAt[i], kidsAt[i + 1], rFrom, rTo);
  }
  // A thin pack's deltas on objects the repository holds. (An id the repository lacks may still be a delta's here,
  // made under another of these.)
  for (let k = 0; k < refs.n; k++) {
    if (refTaken[k]) continue;
    const oid = hex(pack.subarray(refsAt[k], refsAt[k] + 20));
    const base = recall(oid) ?? (await lookUp(oid));
    if (!base) {
      // Looked for once for all the deltas on it.
      while (k + 1 < refs.n && compareIds(pack, refsAt[k + 1], pack, refsAt[k]) === 0) k++;
      continue;
    }
    const [rFrom, rTo] = takeRefs(pack, refsAt[k]);
    await descend(-1, oid, base, 0, 0, rFrom, rTo);
  }
  if (made !== deltas) throw bad("a delta's base is missing");

  // A thin pack made whole (git index-pack --fix-thin): each base from the repository after its last object, a whole
  // object, and the count and checksum to match.
  let whole = pack;
  let wholeEnd = end;
  if (fixes.size) {
    let size = end;
    for (const { entry } of fixes.values()) size += entry.byteLength;
    whole = new Uint8Array(size + 20);
    whole.set(pack.subarray(0, end));
    new DataView(whole.buffer).setUint32(8, count + fixes.size);
    if (n + fixes.size > cap) grow(n + fixes.size);
    for (const [oid, { type, entry }] of fixes) {
      starts[n] = wholeEnd;
      kinds[n] = types[n] = TYPES.indexOf(type);
      for (let b = 0; b < 20; b++) ids[n * 20 + b] = parseInt(oid.slice(2 * b, 2 * b + 2), 16);
      whole.set(entry, wholeEnd);
      wholeEnd += entry.byteLength;
      n++;
    }
    whole.set(new Uint8Array(await crypto.subtle.digest("SHA-1", whole.subarray(0, wholeEnd) as BufferSource)), wholeEnd);
  }

  // git's .idx, version 2: an object sent twice is indexed once, at its first place.
  const order = sortByKey(n, ids, (i) => i * 20);
  let u = 0;
  for (let k = 0; k < n; k++) if (!u || compareIds(ids, order[k] * 20, ids, order[u - 1] * 20)) order[u++] = order[k];
  const out = new Uint8Array(8 + 256 * 4 + u * 28 + 40);
  const view = new DataView(out.buffer);
  out.set([0xff, 0x74, 0x4f, 0x63, 0, 0, 0, 2]);
  const fanout = new Uint32Array(256);
  for (let k = 0; k < u; k++) fanout[ids[order[k] * 20]]++;
  for (let b = 0, total = 0; b < 256; b++) view.setUint32(8 + b * 4, (total += fanout[b]));
  let w = 8 + 256 * 4;
  for (let k = 0; k < u; k++, w += 20) out.set(idOf(order[k]), w);
  for (let k = 0; k < u; k++, w += 4) {
    const i = order[k];
    view.setUint32(w, crc32(whole.subarray(starts[i], i + 1 < n ? starts[i + 1] : wholeEnd)));
  }
  for (let k = 0; k < u; k++, w += 4) view.setUint32(w, starts[order[k]]);
  out.set(whole.subarray(wholeEnd), w);
  out.set(new Uint8Array(await crypto.subtle.digest("SHA-1", out.subarray(0, w + 20))), w + 20);
  const entries: PackEntries = {
    count: n,
    ids,
    starts,
    end: wholeEnd,
    types,
    depths,
    baseOf: (i) => {
      if (kinds[i] === OFS_DELTA) return ids.subarray(bases[i] * 20, bases[i] * 20 + 20);
      if (kinds[i] !== REF_DELTA) return undefined;
      const at = headerAt(starts[i])[2] - 20;
      return whole.subarray(at, at + 20);
    },
  };
  // What the pool and the walk hold goes now: `entries` lives on while the pack is stored, and with it everything this
  // call's closures share: the pool's free buffers (up to 2 × `max`), the objects kept and held for deltas (up to
  // `keep`), a thin pack's bases from the repository, the window.
  pool.drain();
  kept.clear();
  holding.clear();
  fixes.clear();
  window = undefined;
  return { pack: whole, idx: out, objects: u, spent, allocated: pool.allocated, entries };
}

/** Each entry of a pack indexPack took in, by its place: what a server's object store keeps of each (backend/objects.ts). */
export interface PackEntries {
  count: number;
  /** Each one's object id, 20 bytes each. */
  ids: Uint8Array;
  /** Where each one starts; each ends where the next starts, the last at `end` (where the pack's checksum starts). */
  starts: Uint32Array;
  end: number;
  /** Each object's type, 1 to 4 (commit, tree, blob, tag): a delta's is its base's. */
  types: Uint8Array;
  /** How deep in a chain of deltas each is: 0 for a whole object. */
  depths: Uint8Array;
  /** A delta's base id, 20 bytes; undefined for a whole object. */
  baseOf(i: number): Uint8Array | undefined;
}
