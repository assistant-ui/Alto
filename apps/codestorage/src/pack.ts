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

/** An object's type and bytes: one a delta builds on, or (from `external`) one the repository holds already. */
export type Base = { type: ObjectType; bytes: Uint8Array };

const TYPES: (ObjectType | undefined)[] = [undefined, "commit", "tree", "blob", "tag"];
const OFS_DELTA = 6;
const REF_DELTA = 7;
const enc = new TextEncoder();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
// Sizes in MB to a tenth: an object's rounded up, the limit's down, so one over it never reads as the same.
const mb = (n: number, round: (x: number) => number) => `${round((n / 1024 / 1024) * 10) / 10} MB`;
const bad = (why: string) => new PackError(`bad pack: ${why}`);
const tooBig = (what: string, size: number, max: number) => new PackError(`${what} of ${mb(size, Math.ceil)} is over the ${mb(max, Math.floor)} limit for one object`);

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

/** `delta` applied to `base`: the object, with its git header, never more than `max` bytes. */
function applyDelta(delta: Uint8Array, base: Base, max: number): [Uint8Array, number] {
  const [baseSize, size, start] = deltaSizes(delta);
  if (baseSize !== base.bytes.byteLength) throw bad("a delta's base isn't the size the delta expects");
  if (size > max) throw tooBig("an object made from a delta", size, max);
  let i = start;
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
 * Besides the object being made and its base, objects stay in memory for deltas to build on up to `keep` bytes (default
 * `max`); one let go is inflated again when a delta needs it.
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

  const entries: Entry[] = [];
  const byOffset = new Map<number, Entry>();
  const byOid = new Map<string, Entry>();
  /** Deltas by their base: its offset in the pack (ofs-delta) or its id (ref-delta). */
  const deltasOn = new Map<number | string, Entry[]>();
  const take = (key: number | string) => {
    const deltas = deltasOn.get(key) ?? [];
    deltasOn.delete(key);
    return deltas;
  };

  // Bases held while the deltas below them are made (`held` bytes), and objects kept for a delta that may need them:
  // by offset in the pack, or by id for a thin pack's bases. Together at most `keep` bytes, each kept one counted a
  // kilobyte more for what holding it costs besides its bytes.
  const holding = new Map<number | string, Base>();
  let held = 0;
  const kept = new Map<number | string, Base>();
  let keptBytes = 0;
  const cost = (b: Base) => b.bytes.byteLength + 1024;
  const remember = (key: number | string, b: Base) => {
    kept.set(key, b);
    keptBytes += cost(b);
    for (const [k, old] of kept) {
      if (keptBytes + held <= keep) break;
      kept.delete(k);
      keptBytes -= cost(old);
    }
  };
  const recall = (key: number | string) => {
    const b = kept.get(key);
    if (!b) return holding.get(key);
    kept.delete(key);
    kept.set(key, b);
    return b;
  };

  const inflateDelta = (e: Entry) => {
    const delta = new Uint8Array(e.size);
    inflateInto(pack, e.data, delta, 0);
    return delta;
  };

  /** An object named before: kept, or inflated again (a delta's, from its base's the same way). */
  const objectOf = async (e: Entry): Promise<Base> => {
    const got = recall(e.start);
    if (got) return got;
    let out: Uint8Array;
    let from: number;
    if (e.kind < OFS_DELTA) {
      [out, from] = objectBuffer(e.type!, e.size);
      inflateInto(pack, e.data, out, from);
    } else {
      // The base first, then this delta: inflated before, each delta down a chain being made again would be held at once.
      const base = await baseOf(e);
      [out, from] = applyDelta(inflateDelta(e), base, max);
    }
    const b = { type: e.type!, bytes: out.subarray(from) };
    remember(e.start, b);
    return b;
  };

  /** A delta's base: in this pack (named before it), or, for a thin pack, in the repository. */
  const baseOf = async (e: Entry): Promise<Base> => {
    const inPack = e.base !== undefined ? byOffset.get(e.base) : byOid.get(e.ref!);
    return inPack ? objectOf(inPack) : outside(e.ref!);
  };
  const outside = async (oid: string): Promise<Base> => {
    const got = recall(oid) ?? (await external(oid));
    if (!got) throw bad("a delta's base is missing");
    remember(oid, got);
    return got;
  };

  /** Names an entry's object (`out`, from its git header on) by its id. */
  const name = async (e: Entry, type: ObjectType, out: Uint8Array) => {
    e.type = type;
    e.oid = await sha1(out);
    if (!byOid.has(e.oid)) byOid.set(e.oid, e);
  };

  // Through the pack: each entry's header, its data inflated (to find where it ends, never past `max`), each whole
  // object named; each delta filed under its base, refused already if it says it makes more than `max`.
  let at = 12;
  for (let i = 0; i < count; i++) {
    if (at >= end) throw bad("fewer objects than its header gives");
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
      await name(e, TYPES[kind]!, out);
    } else {
      const delta = new Uint8Array(size);
      at = inflateInto(pack, e.data, delta, 0);
      const made = deltaSizes(delta)[1];
      if (made > max) throw tooBig("an object made from a delta", made, max);
      const key = e.base ?? e.ref!;
      const on = deltasOn.get(key);
      if (on) on.push(e);
      else deltasOn.set(key, [e]);
    }
    e.crc = crc32(pack.subarray(start, at));
    byOffset.set(start, e);
    entries.push(e);
  }
  if (at !== end) throw bad("bytes past its last object");

  /** A delta made from its base, and named; its object, in a box the next descend takes it from. */
  const make = async (e: Entry, base: Base) => {
    const [out, from] = applyDelta(inflateDelta(e), base, max);
    await name(e, base.type, out);
    return { obj: { type: base.type, bytes: out.subarray(from) } as Base | undefined };
  };

  // Each delta made from its base, then the deltas on it, depth first, as git's index-pack does. A base stays in hand
  // while its deltas are made, and while the deltas under one of them are if more of its own are left and there's room;
  // else it's let go (kept under `key`, if there's room) and got `again` for the next.
  const descend = async (deltas: Entry[], key: number | string, again: () => Promise<Base>, hand: { obj?: Base }) => {
    let base = hand.obj;
    hand.obj = undefined;
    for (let i = 0; i < deltas.length; i++) {
      const e = deltas[i];
      base ??= await again();
      const made = await make(e, base);
      const below = take(e.start).concat(take(e.oid!));
      if (!below.length) continue;
      const size = base.bytes.byteLength;
      const hold = i < deltas.length - 1 && held + size <= keep;
      if (!hold) {
        if (i < deltas.length - 1) remember(key, base);
        base = undefined;
      }
      if (hold) holding.set(key, base!), (held += size);
      await descend(below, e.start, () => objectOf(e), made);
      if (hold) holding.delete(key), (held -= size);
    }
  };
  for (const e of entries) {
    if (e.kind >= OFS_DELTA) continue;
    const deltas = take(e.start).concat(take(e.oid!));
    if (deltas.length) await descend(deltas, e.start, () => objectOf(e), { obj: recall(e.start) });
  }
  // A thin pack's deltas on objects the repository holds. (An id the repository lacks may still be a delta's here,
  // made under another of these.)
  for (const key of [...deltasOn.keys()]) {
    if (typeof key !== "string" || byOid.has(key) || !deltasOn.has(key)) continue;
    const base = recall(key) ?? (await external(key));
    if (base) await descend(take(key), key, () => outside(key), { obj: base });
  }
  if (deltasOn.size) throw bad("a delta's base is missing");

  // An object sent twice is indexed once.
  const unique = entries.filter((e) => byOid.get(e.oid!) === e);
  return { idx: await writeIdx(unique, pack.subarray(end)), oids: unique.map((e) => e.oid!).sort() };
}
