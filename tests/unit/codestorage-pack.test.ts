// CodeStorage's own pack indexer (apps/codestorage/src/pack.ts): the index
// stock git's index-pack makes, byte for byte, for packs stock git made; and
// packs it refuses, cleanly and before they fill memory: an object over the
// cap by its header, one whose header lies, a delta that makes too much.
// The same bomb pushed to the real backend: tests/cloud/codestorage-pack.spec.ts.
import "../../apps/codestorage/src/buffer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import v8 from "node:v8";
import vm from "node:vm";
import { Zlib, zlibSync } from "fflate";
import pako from "pako";
import { afterAll, describe, expect, it } from "vitest";
import { SqlFs, type Sql } from "../../apps/codestorage/backend/sqlfs";
import { concat, FLUSH, pkt, readLines, receivePack } from "../../apps/codestorage/backend/smart-http";
import { RepoFs } from "../../apps/codestorage/src/fs";
import { GITDIR, OBJECT_MAX, Repo } from "../../apps/codestorage/src/git";
import { INFLATE_COST, indexPack, OBJECT_COST, oidsOf, OUTSIDE_MAX, PACK_BUDGET, PackError, READ_COST } from "../../apps/codestorage/src/pack";

const MB = 1024 * 1024;
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b?: Uint8Array) => (b ? new TextDecoder().decode(b) : undefined);
const sha1 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-1", b as BufferSource));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const none = async () => undefined;

const tmp: string[] = [];
const tmpDir = () => {
  const d = mkdtempSync(join(tmpdir(), "codestorage-pack-"));
  tmp.push(d);
  return d;
};
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Grace", GIT_AUTHOR_EMAIL: "grace@example.com", GIT_COMMITTER_NAME: "Grace", GIT_COMMITTER_EMAIL: "grace@example.com" };
const sh = (cwd: string, args: string[], input?: string | Uint8Array) => execFileSync("git", args, { cwd, env: GIT_ENV, input, maxBuffer: 64 * MB });

function sqlite(): Sql {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...bindings: unknown[]) {
      const st = db.prepare(query);
      const rows = st.columns().length ? (st.all(...(bindings as never[])) as Record<string, unknown>[]) : (st.run(...(bindings as never[])), []);
      return { toArray: () => rows };
    },
  };
}

// --- Packs by hand

const BLOB = 3;
const OFS_DELTA = 6;

/** An entry's header: its type and the size it gives (4 bits, then 7 a byte). */
function header(kind: number, size: number): number[] {
  const out = [(kind << 4) | (size % 16)];
  for (let rest = Math.floor(size / 16); rest; rest = Math.floor(rest / 128)) {
    out[out.length - 1] |= 0x80;
    out.push(rest % 128);
  }
  return out;
}
/** A delta's sizes: 7 bits a byte, low first. */
const varint = (n: number) => {
  const out = [];
  for (; n >= 0x80; n = Math.floor(n / 128)) out.push((n % 128) | 0x80);
  return [...out, n];
};
/** An ofs-delta's distance back to its base: 7 bits a byte, high first, each continuation one more. */
const ofs = (n: number) => {
  const out = [n & 0x7f];
  for (n >>= 7; n; n >>= 7) out.unshift(0x80 | (--n & 0x7f));
  return out;
};

/** A pack of these entries (each its header bytes and its zlib data), with its trailing checksum. */
async function packOf(entries: [number[], Uint8Array][]): Promise<Uint8Array> {
  const head = new Uint8Array(12);
  head.set(enc("PACK"));
  new DataView(head.buffer).setUint32(4, 2);
  new DataView(head.buffer).setUint32(8, entries.length);
  const body = concat([head, ...entries.flatMap(([h, data]) => [new Uint8Array(h), data])]);
  return concat([body, await sha1(body)]);
}

/** zlib data of `n` zero bytes, made a megabyte at a time: a 256 MB bomb is about 255 KB. */
function zeros(n: number): Uint8Array {
  const parts: Uint8Array[] = [];
  const z = new Zlib({ level: 9 }, (d) => parts.push(d));
  const mb = new Uint8Array(MB);
  for (let left = n; left > 0; left -= MB) z.push(left > MB ? mb : mb.subarray(0, left), left <= MB);
  return concat(parts);
}
let bombData: Uint8Array | undefined;
const zeros256 = () => (bombData ??= zeros(256 * MB));

/** A copy of `length` bytes from `offset` of the base, as one delta instruction. */
function copy(offset: number, length: number): number[] {
  let op = 0x80;
  const args: number[] = [];
  for (let b = 0; b < 4; b++) if ((offset >> (8 * b)) & 0xff) (op |= 1 << b), args.push((offset >> (8 * b)) & 0xff);
  for (let b = 0; b < 3; b++) if ((length >> (8 * b)) & 0xff) (op |= 0x10 << b), args.push((length >> (8 * b)) & 0xff);
  return [op, ...args];
}

/** A pack of these objects, each a blob or an ofs-delta on an earlier one (by its place in the list). */
async function packOfDeltas(objects: { bytes: Uint8Array; base?: number }[]): Promise<Uint8Array> {
  const starts: number[] = [];
  let at = 12;
  const entries = objects.map(({ bytes, base }): [number[], Uint8Array] => {
    starts.push(at);
    const h = base === undefined ? header(BLOB, bytes.byteLength) : [...header(OFS_DELTA, bytes.byteLength), ...ofs(at - starts[base])];
    const z = zlibSync(bytes, { level: 9 });
    at += h.length + z.byteLength;
    return [h, z];
  });
  return packOf(entries);
}

/** A delta of only inserts: `n` of 127 bytes of `fill`, on a base of `baseSize`. */
function inserts(baseSize: number, n: number, fill: number): Uint8Array {
  const head = [...varint(baseSize), ...varint(n * 127)];
  const d = new Uint8Array(head.length + n * 128);
  d.set(head);
  for (let j = 0, at = head.length; j < n; j++, at += 128) {
    d[at] = 127;
    d.fill(fill, at + 1, at + 128);
  }
  return d;
}

/** The most ArrayBuffer memory alive (after a full GC) at the start of any inflate while `fn` runs. */
async function liveAtInflates<T>(fn: () => Promise<T>): Promise<[T, number]> {
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc") as () => void;
  // Patched by hand: a vi.spyOn would keep each Inflate it saw, and with it the buffer it inflated into.
  const { prototype } = pako.Inflate;
  const push = prototype.push;
  gc();
  const before = process.memoryUsage().arrayBuffers;
  let peak = 0;
  let inflates = 0;
  prototype.push = function (data, mode) {
    gc();
    peak = Math.max(peak, process.memoryUsage().arrayBuffers - before);
    inflates++;
    return push.call(this, data, mode);
  };
  try {
    const got = await fn();
    expect(inflates).toBeGreaterThan(0);
    return [got, peak];
  } finally {
    prototype.push = push;
  }
}

/** `fn`'s result, and how many times it hashed (once for each object it named, once for the index). */
async function hashes<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const subtle = crypto.subtle;
  const digest = subtle.digest;
  let n = 0;
  subtle.digest = function (algorithm: AlgorithmIdentifier, data: BufferSource) {
    n++;
    return digest.call(subtle, algorithm, data);
  } as typeof digest;
  try {
    return [await fn(), n];
  } finally {
    subtle.digest = digest;
  }
}

/** `fn`'s result, and how many times it inflated something. */
async function inflates<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const { prototype } = pako.Inflate;
  const push = prototype.push;
  let n = 0;
  prototype.push = function (data, mode) {
    n++;
    return push.call(this, data, mode);
  };
  try {
    return [await fn(), n];
  } finally {
    prototype.push = push;
  }
}

/**
 * The most memory alive (the JS heap and array buffers, after a full GC) while `fn` runs: looked at every `every`
 * objects it hashes, and when it hashes the index.
 */
async function liveWhileHashing<T>(fn: () => Promise<T>, every: number): Promise<[T, number]> {
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc") as () => void;
  const live = () => {
    gc();
    const m = process.memoryUsage();
    return m.heapUsed + m.arrayBuffers;
  };
  // What building the pack left behind, gone first (array buffers are freed a moment after a GC).
  for (let i = 0; i < 3; i++) {
    gc();
    await new Promise((r) => setTimeout(r, 50));
  }
  const before = live();
  let peak = 0;
  const [got, n] = await hashes(async () => {
    const subtle = crypto.subtle;
    const digest = subtle.digest;
    let seen = 0;
    subtle.digest = function (algorithm: AlgorithmIdentifier, data: BufferSource) {
      if (++seen % every === 0 || data.byteLength > MB) peak = Math.max(peak, live() - before);
      return digest.call(subtle, algorithm, data);
    } as typeof digest;
    try {
      return await fn();
    } finally {
      subtle.digest = digest;
    }
  });
  expect(n).toBeGreaterThan(every);
  return [got, peak];
}

// --- Packs stock git made

/** A repository with three files edited over 30 commits, so git stores most of their versions as deltas. */
function history(): string {
  const dir = tmpDir();
  sh(dir, ["init", "--quiet", "-b", "main"]);
  const lines = (seed: number, n: number) => Array.from({ length: n }, (_, i) => `line ${i} of file ${seed}: ${"x".repeat((i * 7 + seed) % 50)}`);
  const files = [lines(1, 120), lines(2, 200), lines(3, 80)];
  for (let c = 0; c < 30; c++) {
    files.forEach((f, i) => {
      f[(c * 13 + i) % f.length] = `edited in commit ${c}`;
      if (c % 5 === i) f.push(`added in commit ${c}`);
      writeFileSync(join(dir, `file${i}.txt`), f.join("\n"));
    });
    sh(dir, ["add", "."]);
    sh(dir, ["commit", "--quiet", "-m", `commit ${c}`]);
  }
  return dir;
}

/** The pack git makes of `revs` (lines for --revs). */
const packOfRevs = (dir: string, revs: string, flags: string[]) => new Uint8Array(sh(dir, ["pack-objects", "--revs", "--stdout", "--no-reuse-delta", ...flags], `${revs}\n`));

/** The pack git makes of `revs`, and the index git's own index-pack makes of it. */
function gitPack(dir: string, revs: string, flags: string[]): { pack: Uint8Array; idx: Uint8Array; oids: string[]; verify: string } {
  const pack = packOfRevs(dir, revs, flags);
  const at = tmpDir();
  writeFileSync(join(at, "p.pack"), pack);
  sh(at, ["index-pack", join(at, "p.pack")]);
  const idx = new Uint8Array(readFileSync(join(at, "p.idx")));
  const verify = sh(at, ["verify-pack", "-v", join(at, "p.idx")]).toString();
  const oids = sh(at, ["show-index", "--object-format=sha1"], idx)
    .toString()
    .trim()
    .split("\n")
    .map((l) => l.split(" ")[1])
    .sort();
  return { pack, idx, oids, verify };
}

describe("indexing a pack", () => {
  const dir = history();

  it("makes the index stock git makes, with deltas on offsets or on ids, whether it keeps bases in memory or inflates them again", async () => {
    for (const flags of [["--delta-base-offset"], []]) {
      const git = gitPack(dir, "main", flags);
      // Most versions are deltas, some on deltas.
      expect(git.verify).toMatch(/chain length = 2: \d+ objects/);
      // Room for all it needs, for a few files' versions, for none.
      for (const keep of [undefined, 20_000, 0]) {
        const mine = await indexPack(git.pack, { max: OBJECT_MAX, external: none, keep });
        expect(oidsOf(mine.idx), flags.join(" ")).toEqual(git.oids);
        expect(hex(mine.idx), `${flags.join(" ")}, keep ${keep}`).toBe(hex(git.idx));
      }
    }
  });

  it("stores a pack whose objects a repository reads, and a thin pack's deltas on objects it holds already", async () => {
    const repo = await Repo.open(new RepoFs(async () => {}));
    const head = sh(dir, ["rev-parse", "HEAD"]).toString().trim();
    const older = gitPack(dir, "HEAD~10", ["--delta-base-offset"]);
    expect(oidsOf(await repo.storePack(older.pack))).toEqual(older.oids);
    // On top: a thin pack, its deltas on objects outside it, as `git push` sends to a server that allows them.
    const thin = packOfRevs(dir, `HEAD\n^HEAD~10`, ["--delta-base-offset", "--thin"]);
    expect(thin.byteLength).toBeLessThan(packOfRevs(dir, `HEAD\n^HEAD~10`, ["--delta-base-offset"]).byteLength);
    await repo.storePack(thin);
    expect(dec(await repo.read(head, "file1.txt"))).toBe(readFileSync(join(dir, "file1.txt"), "utf8"));
    expect((await repo.readCommit(head)).commit.message).toBe("commit 29\n");
  });

  it("makes a delta on an id that a later delta in the pack makes, from an object outside it", async () => {
    const outside = enc("hello, world\n".repeat(10));
    const blob = async (b: Uint8Array) => hex(await sha1(concat([enc(`blob ${b.byteLength}\0`), b])));
    const one = concat([outside, enc("one\n")]);
    const two = concat([one, enc("two\n")]);
    const refDelta = async (base: Uint8Array, ops: number[]): Promise<[number[], Uint8Array]> => {
      const delta = new Uint8Array([...varint(base.byteLength), ...varint(base.byteLength + 4), ...copy(0, base.byteLength), ...ops]);
      return [[...header(7, delta.byteLength), ...Buffer.from(await blob(base), "hex")], zlibSync(delta)];
    };
    // `two` first, on `one`'s id; then `one`, on the object outside.
    const pack = await packOf([await refDelta(one, [4, ...enc("two\n")]), await refDelta(outside, [4, ...enc("one\n")])]);
    const id = await blob(outside);
    const got = await indexPack(pack, { max: OBJECT_MAX, external: async (oid) => (oid === id ? { type: "blob", bytes: outside } : undefined) });
    expect(oidsOf(got.idx)).toEqual([await blob(one), await blob(two)].sort());
    await expect(indexPack(pack, { max: OBJECT_MAX, external: none })).rejects.toThrow("a delta's base is missing");
  });

  it("makes a long chain of deltas again holding one delta of it at a time, not the whole chain", async () => {
    // B0 <- P, Q; P <- D1 <- … <- D32; D32 <- X, Y; X <- Z. Each delta, and each object one makes, is just under a
    // 1 MB cap, so there's no room to keep D32 while Z is made under X: Y gets D32 made again, from B0 down the chain.
    const max = MB;
    const n = 8000; // inserts: a delta of 1,024,000 bytes making an object of 1,016,000
    const b0 = 64 * 1024;
    const objects: { bytes: Uint8Array; base?: number }[] = [{ bytes: new Uint8Array(b0) }];
    objects.push({ bytes: inserts(b0, n, 1), base: 0 }); // P
    objects.push({ bytes: new Uint8Array([...varint(b0), ...varint(4096), ...copy(0, 4096)]), base: 0 }); // Q
    for (let d = 1; d <= 32; d++) objects.push({ bytes: inserts(n * 127, n, 1 + d), base: objects.length - (d === 1 ? 2 : 1) });
    const top = objects.length - 1;
    objects.push({ bytes: new Uint8Array([...varint(n * 127), ...varint(65536), ...copy(0, 65536)]), base: top }); // X
    objects.push({ bytes: new Uint8Array([...varint(n * 127), ...varint(4096), ...copy(4096, 4096)]), base: top }); // Y
    objects.push({ bytes: new Uint8Array([...varint(65536), ...varint(100), ...copy(0, 100)]), base: top + 1 }); // Z
    const pack = await packOfDeltas(objects);
    expect(pack.byteLength).toBeLessThan(300 * 1024);

    const [mine, live] = await liveAtInflates(() => indexPack(pack, { max, external: none }));
    // A few objects at any depth (3 MB here, more when the runtime is slow to free what's done). Inflating each delta
    // down the chain before its base was made again held all 32 at once (32 MB here; with 16 MB objects, a 12 MB push
    // holds a chain hundreds deep).
    expect(live).toBeLessThan(8 * max);
    // And it's the index git makes.
    const at = tmpDir();
    writeFileSync(join(at, "p.pack"), pack);
    sh(at, ["index-pack", join(at, "p.pack")]);
    expect(hex(mine.idx)).toBe(hex(new Uint8Array(readFileSync(join(at, "p.idx")))));
  });
});

describe("a pack it refuses, having stored nothing", () => {
  /** A repository on SQLite, as the server's is, with one commit already. */
  async function server() {
    const fs = new SqlFs(sqlite());
    const repo = await Repo.open(fs);
    const first = await repo.commit({ branch: "main", message: "First", author: { name: "Ada", email: "ada@example.com" }, changes: new Map([["a.txt", enc("a\n")]]) });
    const packs = () => fs.promises.readdir(`${GITDIR}/objects/pack`).catch(() => []);
    return { fs, repo, first, packs };
  }

  it("an object over the cap by its header: refused before any of it is inflated", async () => {
    // The data isn't even zlib: refused on the header alone.
    const pack = await packOf([[header(BLOB, 256 * MB), new Uint8Array(64)]]);
    await expect(indexPack(pack, { max: OBJECT_MAX, external: none })).rejects.toThrow(new PackError("a blob of 256 MB is over the 16 MB limit for one object"));
    const { repo, packs } = await server();
    await expect(repo.storePack(pack)).rejects.toBeInstanceOf(PackError);
    expect(await packs()).toEqual([]);
    // Up to the cap is fine.
    const ok = await packOf([[header(BLOB, 2 * MB), zeros(2 * MB)]]);
    expect((await indexPack(ok, { max: 2 * MB, external: none })).objects).toBe(1);
    await expect(indexPack(ok, { max: 2 * MB - 1, external: none })).rejects.toThrow("a blob of 2 MB is over the 1.9 MB limit");
  });

  it("an object whose header lies: refused as it inflates past what the header gives, not after", async () => {
    // Says 100 bytes, inflates to 256 MB.
    const bomb = await packOf([[header(BLOB, 100), zeros256()]]);
    expect(bomb.byteLength).toBeLessThan(300 * 1024);
    const t = performance.now();
    await expect(indexPack(bomb, { max: OBJECT_MAX, external: none })).rejects.toThrow("bad pack: an object inflates past the size its header gives");
    // Stopped a kilobyte past the 100 bytes, at once (inflating all 256 MB takes a second or more).
    expect(performance.now() - t).toBeLessThan(500);
    // And a header that says more than the data holds.
    const short = await packOf([[header(BLOB, 1000), zlibSync(new Uint8Array(10))]]);
    await expect(indexPack(short, { max: OBJECT_MAX, external: none })).rejects.toThrow("inflates to less than its header gives");
  });

  it("a delta that makes too much: by its header before it is applied, or as it is when its header lies", async () => {
    const base = enc("base!".repeat(20));
    const blob = [header(BLOB, base.byteLength), zlibSync(base)] as [number[], Uint8Array];
    const deltaEntry = (ops: number[]): [number[], Uint8Array] => {
      // Its base is the blob, the pack's first entry.
      return [[...header(OFS_DELTA, ops.length), ...ofs(blob[0].length + blob[1].byteLength)], zlibSync(new Uint8Array(ops))];
    };
    // A good delta: the base's first 10 bytes, twice.
    const good = await packOf([blob, deltaEntry([...varint(base.byteLength), ...varint(20), ...copy(0, 10), ...copy(0, 10)])]);
    expect((await indexPack(good, { max: OBJECT_MAX, external: none })).objects).toBe(2);
    // Says it makes 256 MB: refused before anything is made.
    const big = await packOf([blob, deltaEntry([...varint(base.byteLength), ...varint(256 * MB), ...copy(0, 10)])]);
    await expect(indexPack(big, { max: OBJECT_MAX, external: none })).rejects.toThrow("an object made from a delta of 256 MB is over the 16 MB limit for one object");
    // Says 20 bytes, then copies the whole base 4096 times: refused at the first copy past 20 bytes.
    const lying = await packOf([blob, deltaEntry([...varint(base.byteLength), ...varint(20), ...Array.from({ length: 4096 }, () => copy(0, 100)).flat()])]);
    await expect(indexPack(lying, { max: OBJECT_MAX, external: none })).rejects.toThrow("a delta makes more than its header gives");
    // A copy past the end of its base.
    const past = await packOf([blob, deltaEntry([...varint(base.byteLength), ...varint(20), ...copy(90, 20)])]);
    await expect(indexPack(past, { max: OBJECT_MAX, external: none })).rejects.toThrow("a delta copies from past its base");
    const lyingInserts = await packOf([blob, deltaEntry([...varint(base.byteLength), ...varint(20), ...Array.from({ length: 300 }, () => [100, ...new Array(100).fill(7)]).flat()])]);
    await expect(indexPack(lyingInserts, { max: OBJECT_MAX, external: none })).rejects.toThrow("a delta makes more than its header gives");
  });

  it("a size longer than git allows, an object's or a delta's: refused as malformed", async () => {
    // Its size runs on for 200 bytes of zeros: in JS, 0 × 2 ** 1404 is NaN, which no cap stops.
    const refused = (pack: Uint8Array) => indexPack(pack, { max: OBJECT_MAX, external: none }).catch((e: unknown) => e);
    const blob = await packOf([[[(BLOB << 4) | 0x80, ...new Array(200).fill(0x80), 0], zlibSync(new Uint8Array(0))]]);
    expect(await refused(blob)).toEqual(new PackError("bad pack: an object's size is too long"));
    expect(await refused(blob)).toBeInstanceOf(PackError);
    const base = enc("base");
    const first: [number[], Uint8Array] = [header(BLOB, base.byteLength), zlibSync(base)];
    const delta = new Uint8Array([...varint(base.byteLength), ...new Array(200).fill(0x80), 0, ...copy(0, 4)]);
    const onIt = await packOf([first, [[...header(OFS_DELTA, delta.byteLength), ...ofs(first[0].length + first[1].byteLength)], zlibSync(delta)]]);
    expect(await refused(onIt)).toEqual(new PackError("bad pack: a delta's size is too long"));
    expect(await refused(onIt)).toBeInstanceOf(PackError);
  });

  /** A blob of `size` bytes, then a chain of `n` deltas on it, each copying all but the last byte of the one before and adding one. */
  function copiesOf(size: number, n: number): Promise<Uint8Array> {
    const ops: number[] = [];
    for (let at = 0; at < size - 1; at += 0x10000) ops.push(...copy(at, Math.min(0x10000, size - 1 - at)));
    const deltas = Array.from({ length: n }, (_, d) => ({ bytes: new Uint8Array([...varint(size), ...varint(size), ...ops, 1, d % 256]), base: d }));
    return packOfDeltas([{ bytes: new Uint8Array(size).map((_, i) => i % 251) }, ...deltas]);
  }

  it("a pack whose deltas make more than the budget: refused at the object that would pass it, before it's made", async () => {
    // 3000 deltas of a few dozen bytes, each making 1 MB: 3 GB from 140 KB, about 1.3 s here.
    const pack = await copiesOf(MB, 3000);
    expect(pack.byteLength).toBeLessThan(200 * 1024);
    // Against 64 MB: the 3001 entries walked (each OBJECT_COST, 23 MB), then some 30 objects made, of 3000.
    const [refused, hashed] = await hashes(() => indexPack(pack, { max: OBJECT_MAX, external: none, budget: 64 * MB }).catch((e: unknown) => e));
    expect(refused).toEqual(new PackError("this pack is more work to take in than one push may be: push fewer commits at a time"));
    expect(refused).toBeInstanceOf(PackError);
    expect(hashed).toBeLessThan(1 + 64 * MB / (MB + OBJECT_COST));
    // A chain that fits is fine. What it counts: the blob inflated twice (walked, then again as the chain's base), each
    // delta's object copied (1 MB each), the deltas' few bytes inflated twice, the zlib data read for each of those, and
    // OBJECT_COST for each of those 42 objects.
    const small = await copiesOf(MB, 20);
    const { objects, spent } = await indexPack(small, { max: OBJECT_MAX, external: none, budget: 64 * MB });
    expect(objects).toBe(21);
    const floor = 2 * INFLATE_COST * MB + 20 * MB + 42 * OBJECT_COST;
    expect(spent).toBeGreaterThan(floor);
    expect(spent).toBeLessThan(floor + 2 * READ_COST * small.byteLength + 16 * 1024);
  });

  it("a pack whose deltas make the same tiny objects again and again: each counted OBJECT_COST, so held to the budget too", async () => {
    // B <- N1 <- … <- N2000 and a leaf Lk on each Nk, after N(k+1) in the pack. With nothing kept, each Lk needs Nk
    // made again from B down: 2 million objects of 4 bytes made, from a pack of 60 KB.
    const d = 2000;
    const base = enc("base");
    const step = (k: number) => new Uint8Array([...varint(4), ...varint(4), ...copy(0, 3), 1, k % 256]);
    const objects = [{ bytes: base }, ...Array.from({ length: d }, (_, k) => ({ bytes: step(k), base: k }))];
    for (let k = 1; k <= d; k++) objects.push({ bytes: new Uint8Array([...varint(4), ...varint(4), ...copy(0, 4)]), base: k });
    const pack = await packOfDeltas(objects);
    expect(pack.byteLength).toBeLessThan(64 * 1024);
    const [refused, inflated] = await inflates(() => indexPack(pack, { max: OBJECT_MAX, external: none, keep: 0, budget: 64 * MB }).catch((e: unknown) => e));
    expect(refused).toBeInstanceOf(PackError);
    expect((refused as Error).message).toContain("more work to take in than one push may be");
    // At most one inflate for each OBJECT_COST of the budget.
    expect(inflated).toBeLessThan((64 * MB) / OBJECT_COST + 1);
  });

  /** zlib data of `data` behind `pad` empty stored blocks: it inflates to `data`, and reading it reads all of them. */
  function paddedZlib(data: Uint8Array, pad: number): Uint8Array {
    const out = new Uint8Array(2 + pad * 5 + 5 + data.byteLength + 4);
    out.set([0x78, 0x01]);
    let w = 2;
    for (let i = 0; i < pad; i++, w += 5) out.set([0x00, 0x00, 0x00, 0xff, 0xff], w);
    out.set([0x01, data.byteLength & 0xff, data.byteLength >> 8, ~data.byteLength & 0xff, (~data.byteLength >> 8) & 0xff], w);
    out.set(data, (w += 5));
    let a = 1;
    let b = 0;
    for (const x of data) (a = (a + x) % 65521), (b = (b + a) % 65521);
    new DataView(out.buffer).setUint32(w + data.byteLength, ((b << 16) | a) >>> 0);
    return out;
  }

  it("a delta whose zlib data is a megabyte of empty stored blocks, made again for each delta on it: every byte read counted", async () => {
    // A (1 MB) <- B (64 KB of A, its 3-byte delta behind 200k empty stored blocks) <- 100 deltas, each with one on it,
    // then a last delta on A. A is held while B's deltas are made; B doesn't fit beside it, so each of B's deltas needs B
    // made again, reading its megabyte of zlib data again. Counted by what it makes (64 KB), that was 100 MB read, and
    // more (8 KB counted for each 10 MB read, 15 ms; the review's 400 took 5.6 s in workerd and were taken in).
    const sizeA = MB;
    const sizeB = 64 * 1024;
    const blobA = [header(BLOB, sizeA), zlibSync(new Uint8Array(sizeA))] as [number[], Uint8Array];
    const entries: [number[], Uint8Array][] = [blobA];
    let at = 12 + blobA[0].length + blobA[1].byteLength;
    const ofsEntry = (delta: Uint8Array, base: number, data: Uint8Array = zlibSync(delta)): number => {
      const start = at;
      const h = [...header(OFS_DELTA, delta.byteLength), ...ofs(start - base)];
      entries.push([h, data]);
      at += h.length + data.byteLength;
      return start;
    };
    const bDelta = new Uint8Array([...varint(sizeA), ...varint(sizeB), 0x80]);
    const b = ofsEntry(bDelta, 12, paddedZlib(bDelta, 200_000));
    for (let i = 0; i < 100; i++) {
      const bi = ofsEntry(new Uint8Array([...varint(sizeB), 4, 4, 0, 0, 0, i]), b);
      ofsEntry(new Uint8Array([4, 4, 4, 0xff, 0, 0, i]), bi);
    }
    ofsEntry(new Uint8Array([...varint(sizeA), 1, 1, 0x41]), 12);
    const pack = await packOf(entries);
    const [refused, inflated] = await inflates(() => indexPack(pack, { max: OBJECT_MAX, external: none, keep: sizeA + 2048, budget: 64 * MB }).catch((e: unknown) => e));
    expect(refused).toEqual(new PackError("this pack is more work to take in than one push may be: push fewer commits at a time"));
    // The walk inflates each of the 203 entries once, then A and B are made; each of B's deltas after that is three
    // inflates (B again, it, the one on it), and B's megabyte read again is 8 MB of the 64. Taken in, it's 505.
    expect(inflated).toBeLessThan(203 + 2 + 3 * ((64 * MB) / (READ_COST * MB)) + 3);

    // And a whole object behind the same megabyte, inflated again for each of 100 deltas on it, with nothing kept.
    const blob = [header(BLOB, 1), paddedZlib(enc("x"), 200_000)] as [number[], Uint8Array];
    const onBlob: [number[], Uint8Array][] = [blob];
    let next = 12 + blob[0].length + blob[1].byteLength;
    const starts: number[] = [];
    for (let i = 0; i < 100; i++) {
      starts.push(next);
      const h = [...header(OFS_DELTA, 4), ...ofs(next - 12)];
      const data = zlibSync(new Uint8Array([1, 1, 1, i]));
      onBlob.push([h, data]);
      next += h.length + data.byteLength;
    }
    // Each of those with a delta on it, so the blob is let go between them.
    for (let i = 0; i < 100; i++) {
      const h = [...header(OFS_DELTA, 4), ...ofs(next - starts[i])];
      const data = zlibSync(new Uint8Array([1, 1, 0x90, 1]));
      onBlob.push([h, data]);
      next += h.length + data.byteLength;
    }
    const wholeAgain = await packOf(onBlob);
    await expect(indexPack(wholeAgain, { max: OBJECT_MAX, external: none, keep: 0, budget: 64 * MB })).rejects.toThrow("more work to take in than one push may be");
  });

  it("a thin pack whose deltas look for more than OUTSIDE_MAX bases in the repository: refused at the limit", async () => {
    // Each look reads every pack index the repository has: 130k of them took 18.5 s on a repository of 300 packs.
    const delta = zlibSync(new Uint8Array([1, 1, 1, 0x41]));
    const refs = Array.from({ length: 1500 }, (): [number[], Uint8Array] => [[...header(7, 4), ...crypto.getRandomValues(new Uint8Array(20))], delta]);
    const pack = await packOf([[header(BLOB, 1), zlibSync(enc("x"))], ...refs]);
    let looks = 0;
    const external = async () => void looks++;
    await expect(indexPack(pack, { max: OBJECT_MAX, external })).rejects.toThrow(new PackError(`this pack's deltas look for objects outside it more than ${OUTSIDE_MAX} times: push it whole (without --thin)`));
    expect(looks).toBe(OUTSIDE_MAX);
  });

  it("a header that says it holds 4 billion objects: no more set aside for them than the budget could take in", async () => {
    // One blob, then 10 MB the walk refuses at once. What's set aside for the entries is there when the blob is named.
    v8.setFlagsFromString("--expose-gc");
    const gc = vm.runInNewContext("gc") as () => void;
    const pack = await packOf([[header(BLOB, 1), zlibSync(enc("x"))], [[], new Uint8Array(10 * MB)]]);
    new DataView(pack.buffer).setUint32(8, 0xffffffff);
    for (let i = 0; i < 3; i++) {
      gc();
      await new Promise((r) => setTimeout(r, 50));
    }
    const before = process.memoryUsage().arrayBuffers;
    let grew = 0;
    const subtle = crypto.subtle;
    const digest = subtle.digest;
    subtle.digest = function (algorithm: AlgorithmIdentifier, data: BufferSource) {
      grew ||= process.memoryUsage().arrayBuffers - before;
      return digest.call(subtle, algorithm, data);
    } as typeof digest;
    try {
      await expect(indexPack(pack, { max: OBJECT_MAX, external: none })).rejects.toThrow("bad pack: an object of unknown type 0");
    } finally {
      subtle.digest = digest;
    }
    // PACK_BUDGET / OBJECT_COST entries of 29 bytes: 7.6 MB. Sized by the pack alone (an entry in every 9 bytes): 34 MB.
    expect(grew).toBeLessThan(12 * MB);
  });

  it("over git's receive-pack, a pack past PACK_BUDGET: git's unpack line says why, and no ref moves", async () => {
    const { fs, repo, first, packs } = await server();
    expect(PACK_BUDGET).toBe(2048 * MB);
    const pack = await copiesOf(MB, 3000);
    const commands = pkt(`${first} ${"1".repeat(40)} refs/heads/main\0report-status side-band-64k\n`);
    const res = await receivePack({ repo, fs, transaction: (fn) => fn() }, concat([commands, FLUSH, pack]));
    const body = new Uint8Array(await res.arrayBuffer());
    const report = readLines(concat(readLines(body).lines.flatMap((l) => (l.kind === "data" ? [l.bytes.subarray(1)] : []))));
    expect(report.lines.flatMap((l) => (l.kind === "data" ? [l.text] : []))).toEqual([
      "unpack this pack is more work to take in than one push may be: push fewer commits at a time",
      "ng refs/heads/main unpacker error",
    ]);
    expect(await repo.head("main")).toBe(first);
    expect(await packs()).toEqual([]);
  });

  it("over git's receive-pack: the push fails with git's unpack line and why, and no ref moves", async () => {
    const { fs, repo, first, packs } = await server();
    const bomb = await packOf([[header(BLOB, 256 * MB), zeros256()]]);
    const commands = pkt(`${first} ${"1".repeat(40)} refs/heads/main\0report-status side-band-64k\n`);
    const res = await receivePack({ repo, fs, transaction: (fn) => fn() }, concat([commands, FLUSH, bomb]));
    const body = new Uint8Array(await res.arrayBuffer());
    // The report, inside side-band 1.
    const report = readLines(concat(readLines(body).lines.flatMap((l) => (l.kind === "data" ? [l.bytes.subarray(1)] : []))));
    expect(report.lines.flatMap((l) => (l.kind === "data" ? [l.text] : []))).toEqual(["unpack a blob of 256 MB is over the 16 MB limit for one object", "ng refs/heads/main unpacker error"]);
    expect(await repo.head("main")).toBe(first);
    expect(await packs()).toEqual([]);
  });
});

describe("a pack of many tiny objects", () => {
  it("is indexed in a few dozen bytes an object: 500k objects in 10 MB, a chain of deltas 200k long among them", async () => {
    // 300k blobs of 3 bytes, each its own, then a blob and a chain of 200k deltas on it, each making 4 bytes of its own.
    // Written straight into one buffer, each object's zlib one stored block: quick to make by the hundred thousand.
    const stored = (bytes: number[]) => {
      let a = 1;
      let b = 0;
      for (const x of bytes) (a = (a + x) % 65521), (b = (b + a) % 65521);
      const n = bytes.length;
      return [0x78, 0x01, 1, n, 0, ~n & 0xff, 0xff, ...bytes, b >> 8, b & 0xff, a >> 8, a & 0xff];
    };
    const counter = (k: number) => [k & 0xff, (k >> 8) & 0xff, (k >> 16) & 0xff];
    const body = new Uint8Array(12 * MB);
    let at = 12;
    let last = 0;
    const put = (head: number[], data: number[]) => {
      last = at;
      body.set(head, at);
      body.set(stored(data), (at += head.length));
      at += data.length + 11;
    };
    for (let k = 0; k < 300_000; k++) put(header(BLOB, 3), counter(k));
    put(header(BLOB, 4), [...enc("base")]);
    for (let k = 0; k < 200_000; k++) {
      const delta = [...varint(4), ...varint(4), ...copy(0, 1), 3, ...counter(k)];
      put([...header(OFS_DELTA, delta.length), ...ofs(at - last)], delta);
    }
    body.set(enc("PACK"));
    new DataView(body.buffer).setUint32(4, 2);
    new DataView(body.buffer).setUint32(8, 500_001);
    const pack = concat([body.subarray(0, at), await sha1(body.subarray(0, at))]);
    // Under what one push may bring.
    expect(pack.byteLength).toBeLessThan(10 * MB);
    const [got, live] = await liveWhileHashing(() => indexPack(pack, { max: OBJECT_MAX, external: none, budget: Infinity }), 20_000);
    expect(got.objects).toBe(500_001);
    // The index is 28 bytes an object (14 MB), what's kept to make it about 40 more; about 50 MB here, some of it
    // buffers node frees a moment after a GC. With an object each, and the chain made in a promise each, one inside
    // the next, this pack held 264 MB (and 500k blobs alone 135 MB, a million 271 MB).
    console.log(`500k tiny objects: ${(live / MB).toFixed(1)} MB alive at most`);
    expect(live).toBeLessThan(64 * MB);
    // PACK_BUDGET counts each OBJECT_COST: past 2 GB at about 260k of them, so a push of these is refused.
    await expect(indexPack(pack, { max: OBJECT_MAX, external: none })).rejects.toThrow("more work to take in than one push may be");
  }, 60_000);
});
