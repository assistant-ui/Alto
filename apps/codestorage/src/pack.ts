// A packfile's index (git's .idx, version 2), worked out as `git index-pack`
// does: each object inflated as the pack is walked, each delta applied to its
// base, each object's id its SHA-1. No object is held past `max` bytes: an
// object's size is checked in its entry's header before it is inflated, and
// again while it inflates (a header can lie); a delta's result size is checked
// before it is applied, and again while it is. So a pack of a few hundred KB
// that inflates to gigabytes is refused having held at most `max` of it.
// (isomorphic-git's indexPack inflates every object whole first.)
//
// It writes nothing: the caller stores the pack and this index once both are
// known good.
import pako from "pako";

/** A pack git or a person sent that can't be taken in; the message says why, for git's "unpack" line. */
export class PackError extends Error {}

export type ObjectType = "commit" | "tree" | "blob" | "tag";

/** An object the repository holds already, for a thin pack's deltas. */
export type Base = { type: ObjectType; bytes: Uint8Array };

const TYPES: (ObjectType | undefined)[] = [undefined, "commit", "tree", "blob", "tag"];
const OFS_DELTA = 6;
const REF_DELTA = 7;
const enc = new TextEncoder();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const mb = (n: number) => `${+(n / 1024 / 1024).toFixed(1)} MB`;
const bad = (why: string) => new PackError(`bad pack: ${why}`);
const tooBig = (what: string, size: number, max: number) => new PackError(`${what} of ${mb(size)} is over the ${mb(max)} limit for one object`);

interface Entry {
  /** Where its header starts in the pack, and where its zlib data does. */
  start: number;
  data: number;
  kind: number;
  /** The size its header gives: the object's, or a delta's own. */
  size: number;
  /** A delta's base: the entry at this offset (ofs-delta), or the object with this id (ref-delta). */
  base?: number;
  ref?: string;
  crc: number;
  type?: ObjectType;
  oid?: string;
}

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

const sha1 = async (b: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest("SHA-1", b as BufferSource)));

/** A buffer for an object of `size` bytes with git's "<type> <size>\0" in front (what its id hashes); where the object starts. */
function objectBuffer(type: ObjectType, size: number): [Uint8Array, number] {
  const head = enc.encode(`${type} ${size}\0`);
  const out = new Uint8Array(head.byteLength + size);
  out.set(head);
  return [out, head.byteLength];
}

/** Inflates the zlib data at `at` into `out` from `from`, which it must fill exactly, never past it. Where the data ends. */
function inflateInto(pack: Uint8Array, at: number, out: Uint8Array, from: number): number {
  // Output in parts of at most 64 KB; one part holds a small object and one byte more, which tells it ran past.
  const z = new pako.Inflate({ windowBits: 15, chunkSize: Math.min(64 * 1024, Math.max(1024, out.byteLength - from + 1)) });
  let n = from;
  let status: number | undefined;
  z.onData = (chunk) => {
    if (n + chunk.byteLength > out.byteLength) throw bad("an object inflates past the size its header gives");
    out.set(chunk, n);
    n += chunk.byteLength;
  };
  z.onEnd = (s) => {
    status = s;
  };
  // Never into the pack's trailing checksum.
  const input = pack.subarray(at, pack.byteLength - 20);
  z.push(input, false);
  if (!z.ended || status !== 0) throw bad(z.strm.msg || "an object's data is cut off");
  if (n !== out.byteLength) throw bad("an object inflates to less than its header gives");
  return at + input.byteLength - z.strm.avail_in;
}

/** `delta` applied to `base`: the object, with its git header, never more than `max` bytes. */
function applyDelta(delta: Uint8Array, base: Base, max: number): [Uint8Array, number] {
  let i = 0;
  const varint = () => {
    let n = 0;
    let c: number;
    let shift = 0;
    do {
      if (i >= delta.byteLength) throw bad("a delta is cut off");
      c = delta[i++];
      n += (c & 0x7f) * 2 ** shift;
      shift += 7;
    } while (c & 0x80);
    return n;
  };
  if (varint() !== base.bytes.byteLength) throw bad("a delta's base isn't the size the delta expects");
  const size = varint();
  if (size > max) throw tooBig(`a ${base.type} made from a delta`, size, max);
  const [out, from] = objectBuffer(base.type, size);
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
      if (offset + length > base.bytes.byteLength) throw bad("a delta copies from past its base");
      if (n + length > out.byteLength) throw bad("a delta makes more than its header gives");
      out.set(base.bytes.subarray(offset, offset + length), n);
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

/** git's .idx (version 2) for these objects of a pack whose checksum is `packSum`. */
async function writeIdx(entries: Entry[], packSum: Uint8Array): Promise<Uint8Array> {
  const sorted = [...entries].sort((a, b) => (a.oid! < b.oid! ? -1 : 1));
  const n = sorted.length;
  const out = new Uint8Array(8 + 256 * 4 + n * 28 + 40);
  const view = new DataView(out.buffer);
  out.set([0xff, 0x74, 0x4f, 0x63, 0, 0, 0, 2]);
  const fanout = new Uint32Array(256);
  for (const e of sorted) fanout[parseInt(e.oid!.slice(0, 2), 16)]++;
  for (let i = 0, total = 0; i < 256; i++) view.setUint32(8 + i * 4, (total += fanout[i]));
  let at = 8 + 256 * 4;
  for (const e of sorted) {
    for (let j = 0; j < 20; j++) out[at++] = parseInt(e.oid!.slice(j * 2, j * 2 + 2), 16);
  }
  for (const e of sorted) view.setUint32((at += 4) - 4, e.crc);
  for (const e of sorted) view.setUint32((at += 4) - 4, e.start);
  out.set(packSum, at);
  out.set(new Uint8Array(await crypto.subtle.digest("SHA-1", out.subarray(0, at + 20))), at + 20);
  return out;
}

/**
 * The index of `pack` and its objects' ids, sorted. Every object, inflated or made from a delta, is at most `max` bytes;
 * a larger one, or a pack that's malformed, throws PackError. A thin pack's deltas build on objects `external` finds.
 * Resolved objects are kept for later deltas up to `keep` bytes (default `max`), the most recently used first.
 */
export async function indexPack(
  pack: Uint8Array,
  { max, external, keep = max }: { max: number; external: (oid: string) => Promise<Base | undefined>; keep?: number },
): Promise<{ idx: Uint8Array; oids: string[] }> {
  if (pack.byteLength < 32 || pack[0] !== 0x50 || pack[1] !== 0x41 || pack[2] !== 0x43 || pack[3] !== 0x4b) throw bad("no PACK header");
  const head = new DataView(pack.buffer, pack.byteOffset, 12);
  const version = head.getUint32(4);
  if (version !== 2 && version !== 3) throw bad(`version ${version}`);
  if (pack.byteLength - 20 >= 2 ** 31) throw bad("over 2 GB");
  const count = head.getUint32(8);
  const end = pack.byteLength - 20;

  const byOffset = new Map<number, Entry>();
  const byOid = new Map<string, Entry>();
  const entries: Entry[] = [];

  // Objects resolved lately, for deltas on them: by pack offset, or by id for a thin pack's bases.
  const kept = new Map<number | string, Base>();
  let keptBytes = 0;
  const remember = (key: number | string, b: Base) => {
    kept.set(key, b);
    keptBytes += b.bytes.byteLength;
    for (const [k, old] of kept) {
      if (keptBytes <= keep) break;
      kept.delete(k);
      keptBytes -= old.bytes.byteLength;
    }
  };
  const recall = (key: number | string) => {
    const b = kept.get(key);
    if (b) kept.delete(key), kept.set(key, b);
    return b;
  };

  /** An entry's object, from memory or inflated again (and its base's, for a delta). */
  const objectOf = async (e: Entry): Promise<Base> => {
    const got = recall(e.start);
    if (got) return got;
    if (e.kind < OFS_DELTA) {
      const [out, from] = objectBuffer(e.type!, e.size);
      inflateInto(pack, e.data, out, from);
      const b = { type: e.type!, bytes: out.subarray(from) };
      remember(e.start, b);
      return b;
    }
    const base = await baseOf(e);
    const delta = new Uint8Array(e.size);
    inflateInto(pack, e.data, delta, 0);
    const [out, from] = applyDelta(delta, base!, max);
    const b = { type: base!.type, bytes: out.subarray(from) };
    remember(e.start, b);
    return b;
  };

  /** A delta's base, when it's resolved already: in this pack, or (a thin pack's) in the repository. */
  const baseOf = async (e: Entry): Promise<Base | undefined> => {
    const inPack = e.base !== undefined ? byOffset.get(e.base) : byOid.get(e.ref!);
    if (inPack) return inPack.oid ? objectOf(inPack) : undefined;
    const got = recall(e.ref!);
    if (got) return got;
    const found = await external(e.ref!);
    if (found) remember(e.ref!, found);
    return found;
  };

  /** Names an entry's object (`out`, from its git header) by its id. */
  const name = async (e: Entry, type: ObjectType, out: Uint8Array, from: number) => {
    e.type = type;
    e.oid = await sha1(out);
    if (!byOid.has(e.oid)) byOid.set(e.oid, e);
    remember(e.start, { type, bytes: out.subarray(from) });
  };

  /** Resolves a delta whose base is resolved, from its delta (inflated here if not given). */
  const resolve = async (e: Entry, base: Base, delta?: Uint8Array) => {
    if (!delta) inflateInto(pack, e.data, (delta = new Uint8Array(e.size)), 0);
    const [out, from] = applyDelta(delta, base, max);
    await name(e, base.type, out, from);
  };

  let pending: Entry[] = [];
  let at = 12;
  for (let i = 0; i < count; i++) {
    if (at >= end) throw bad("fewer objects than its header gives");
    const start = at;
    let c = pack[at++];
    const kind = (c >> 4) & 7;
    let size = c & 15;
    for (let shift = 4; c & 0x80; shift += 7) {
      if (at >= end) throw bad("an object's header is cut off");
      c = pack[at++];
      size += (c & 0x7f) * 2 ** shift;
    }
    const e: Entry = { start, data: at, kind, size, crc: 0 };
    if (kind === OFS_DELTA) {
      c = pack[at++];
      let back = c & 0x7f;
      while (c & 0x80) {
        if (at >= end) throw bad("an object's header is cut off");
        c = pack[at++];
        back = (back + 1) * 128 + (c & 0x7f);
      }
      e.base = start - back;
      if (!byOffset.has(e.base)) throw bad("a delta's base isn't an object in the pack");
    } else if (kind === REF_DELTA) {
      if (at + 20 > end) throw bad("an object's header is cut off");
      e.ref = hex(pack.subarray(at, (at += 20)));
    } else if (!TYPES[kind]) throw bad(`an object of unknown type ${kind}`);
    e.data = at;
    if (size > max) throw tooBig(kind < OFS_DELTA ? `a ${TYPES[kind]}` : "a delta", size, max);

    if (kind < OFS_DELTA) {
      const [out, from] = objectBuffer(TYPES[kind]!, size);
      at = inflateInto(pack, e.data, out, from);
      await name(e, TYPES[kind]!, out, from);
    } else {
      const delta = new Uint8Array(size);
      at = inflateInto(pack, e.data, delta, 0);
      const base = await baseOf(e);
      if (base) await resolve(e, base, delta);
      else pending.push(e);
    }
    e.crc = crc32(pack.subarray(start, at));
    byOffset.set(start, e);
    entries.push(e);
  }
  if (at !== end) throw bad("bytes past its last object");

  // Deltas whose base came later in the pack (or is another such delta), in rounds until none is left.
  while (pending.length) {
    const left: Entry[] = [];
    for (const e of pending) {
      const base = await baseOf(e);
      if (base) await resolve(e, base);
      else left.push(e);
    }
    if (left.length === pending.length) throw bad(`${left.length === 1 ? "a delta's base is" : `${left.length} deltas' bases are`} missing`);
    pending = left;
  }

  // An object sent twice is indexed once.
  const unique = entries.filter((e) => byOid.get(e.oid!) === e);
  return { idx: await writeIdx(unique, pack.subarray(end)), oids: unique.map((e) => e.oid!).sort() };
}
