// CodeStorage's own pack indexer (apps/codestorage/src/pack.ts): the index
// stock git's index-pack makes, byte for byte, for packs stock git made; and
// packs it refuses, cleanly and before they fill memory: an object over the
// cap by its header, one whose header lies, a delta that makes too much.
// The same bomb pushed to the real backend: tests/cloud/codestorage-pack.spec.ts.
import "../../apps/codestorage/src/buffer";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import v8 from "node:v8";
import vm from "node:vm";
import { Zlib, zlibSync } from "fflate";
import zlib from "pako/lib/zlib/inflate.js";
import { afterAll, describe, expect, it } from "vitest";
import { PackObjects } from "../../apps/codestorage/backend/objects";
import { SqlFs, type Sql } from "../../apps/codestorage/backend/sqlfs";
import { concat, FLUSH, pkt, readLines, receivePack } from "../../apps/codestorage/backend/smart-http";
import { RepoFs } from "../../apps/codestorage/src/fs";
import { BLOB_MAX, GITDIR, OBJECT_MAX, Repo } from "../../apps/codestorage/src/git";
import { BLOCK_COST, DEPTH_MAX, HASH_COST, INFLATE_COST, indexPack, OBJECT_COST, oidsOf, OUTSIDE_MAX, PACK_BUDGET, PackError, READ_COST } from "../../apps/codestorage/src/pack";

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

/**
 * A blob of `size` bytes, then a chain of `n` deltas on it, each copying all but the last byte of the one before and
 * adding one; with `flat`, each on the blob instead.
 */
function copiesOf(size: number, n: number, flat = false): Promise<Uint8Array> {
  const ops: number[] = [];
  for (let at = 0; at < size - 1; at += 0x10000) ops.push(...copy(at, Math.min(0x10000, size - 1 - at)));
  const deltas = Array.from({ length: n }, (_, d) => ({ bytes: new Uint8Array([...varint(size), ...varint(size), ...ops, 1, d % 256]), base: flat ? 0 : d }));
  return packOfDeltas([{ bytes: new Uint8Array(size).map((_, i) => i % 251) }, ...deltas]);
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
  // Patched by hand (each object is inflated from a reset): a vi.spyOn would keep what it saw.
  const reset = zlib.inflateReset;
  gc();
  const before = process.memoryUsage().arrayBuffers;
  let peak = 0;
  let inflates = 0;
  zlib.inflateReset = (strm) => {
    gc();
    peak = Math.max(peak, process.memoryUsage().arrayBuffers - before);
    inflates++;
    return reset(strm);
  };
  try {
    const got = await fn();
    expect(inflates).toBeGreaterThan(0);
    return [got, peak];
  } finally {
    zlib.inflateReset = reset;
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
  const reset = zlib.inflateReset;
  let n = 0;
  zlib.inflateReset = (strm) => {
    n++;
    return reset(strm);
  };
  try {
    return [await fn(), n];
  } finally {
    zlib.inflateReset = reset;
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

/** The index git's own index-pack makes of `pack`. */
function gitIdx(pack: Uint8Array): Uint8Array {
  const at = tmpDir();
  writeFileSync(join(at, "p.pack"), pack);
  sh(at, ["index-pack", join(at, "p.pack")]);
  return new Uint8Array(readFileSync(join(at, "p.idx")));
}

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

  it("makes the index stock git makes for packs it writes at each compression level, of incompressible files too", async () => {
    const random = tmpDir();
    sh(random, ["init", "--quiet", "-b", "main"]);
    for (let c = 0; c < 12; c++) {
      writeFileSync(join(random, `r${c % 6}.bin`), randomBytes([1, 100, 1500, 40_000, 70_000, 300_000][c % 6]));
      writeFileSync(join(random, "text.txt"), Array.from({ length: 500 + c * 50 }, (_, i) => `line ${i} ${i % (c + 3)}`).join("\n"));
      sh(random, ["add", "."]);
      sh(random, ["commit", "--quiet", "-m", `commit ${c}`]);
    }
    for (const level of [0, 1, 9]) {
      const pack = new Uint8Array(sh(random, ["-c", `pack.compression=${level}`, "pack-objects", "--revs", "--stdout", "-q", "--no-reuse-object"], "HEAD\n"));
      const at = tmpDir();
      writeFileSync(join(at, "p.pack"), pack);
      sh(at, ["index-pack", join(at, "p.pack")]);
      const mine = await indexPack(pack, { max: OBJECT_MAX, external: none });
      expect(hex(mine.idx), `level ${level}`).toBe(hex(new Uint8Array(readFileSync(join(at, "p.idx")))));
    }
  });

  it("stores a pack whose objects a repository reads, and (where one is taken) a thin pack's deltas on objects it holds already, whole", async () => {
    const fs = new RepoFs(async () => {});
    const repo = await Repo.open(fs);
    const head = sh(dir, ["rev-parse", "HEAD"]).toString().trim();
    const older = gitPack(dir, "HEAD~10", ["--delta-base-offset"]);
    expect(oidsOf(await repo.storePack(older.pack))).toEqual(older.oids);
    // On top: a thin pack, its deltas on objects outside it, as `git push` sends to a server that allows them. The
    // server takes none (THIN_MAX); one let through is made whole.
    const thin = packOfRevs(dir, `HEAD\n^HEAD~10`, ["--delta-base-offset", "--thin"]);
    expect(thin.byteLength).toBeLessThan(packOfRevs(dir, `HEAD\n^HEAD~10`, ["--delta-base-offset"]).byteLength);
    await expect(repo.storePack(thin)).rejects.toThrow(new PackError("a thin pack isn't taken here: push it whole (without --thin)"));
    const idx = await repo.storePack(thin, { thinMax: Infinity });
    expect(dec(await repo.read(head, "file1.txt"))).toBe(readFileSync(join(dir, "file1.txt"), "utf8"));
    expect((await repo.readCommit(head)).commit.message).toBe("commit 29\n");
    // Stored whole, as git index-pack --fix-thin stores one: the bases it found here added, so git's index-pack takes
    // it as it is (a thin pack it refuses) and makes the same index.
    const stored = fs.entries().find(([p]) => p.endsWith(".pack") && !p.includes(hex(older.pack.subarray(older.pack.length - 20))))![1];
    expect(oidsOf(idx).length).toBeGreaterThan(Number(sh(dir, ["rev-list", "--objects", "--count", "HEAD", "^HEAD~10"]).toString()));
    const at = tmpDir();
    writeFileSync(join(at, "thin.pack"), thin);
    expect(() => execFileSync("git", ["index-pack", join(at, "thin.pack")], { env: GIT_ENV, stdio: "pipe" })).toThrow(/unresolved deltas/);
    writeFileSync(join(at, "p.pack"), stored);
    sh(at, ["index-pack", join(at, "p.pack")]);
    expect(hex(idx)).toBe(hex(new Uint8Array(readFileSync(join(at, "p.idx")))));
  });

  /** Each delta chain's length (verify-pack's histogram) in a pack: the deepest. */
  const deepest = (pack: Uint8Array) => {
    const at = tmpDir();
    writeFileSync(join(at, "p.pack"), pack);
    sh(at, ["index-pack", join(at, "p.pack")]);
    return Math.max(0, ...[...sh(at, ["verify-pack", "-v", join(at, "p.idx")]).toString().matchAll(/chain length = (\d+):/g)].map((m) => Number(m[1])));
  };

  it("a chain grown a push at a time, each a thin pack on the newest object of the one before: each stored whole, never deeper than DEPTH_MAX", async () => {
    // The review's: 12 pushes of 120 deltas, each on the last, made a chain 1440 deep, and reading its newest object
    // made all 1440 again. 30 pushes of 40 here, each its own blob of 64 KB plus a counter.
    const fs = new SqlFs(sqlite());
    const repo = await Repo.open(fs);
    const size = 64 * 1024;
    let content = new Uint8Array(size).map((_, i) => i % 251);
    const id = async (b: Uint8Array) => sha1(concat([enc(`blob ${b.byteLength}\0`), b]));
    let tip: Uint8Array | undefined;
    for (let p = 0; p < 30; p++) {
      const entries: [number[], Uint8Array][] = [];
      let at = 12;
      let prev = -1;
      for (let k = 0; k < 40; k++) {
        const next = content.slice();
        next.set([p, k], size - 2);
        const delta = new Uint8Array([...varint(size), ...varint(size), ...copy(0, size - 2), 2, p, k]);
        const h = !tip && k === 0 ? header(BLOB, size) : prev < 0 ? [...header(7, delta.byteLength), ...tip!] : [...header(OFS_DELTA, delta.byteLength), ...ofs(at - prev)];
        const data = zlibSync(!tip && k === 0 ? next : delta);
        entries.push([h, data]);
        prev = at;
        at += h.length + data.byteLength;
        content = next;
      }
      tip = await id(content);
      // Thin packs, let through (the server takes none: THIN_MAX).
      await repo.storePack(await packOf(entries), { thinMax: Infinity });
    }
    expect(Buffer.from(await repo.readBlob(hex(tip!))).equals(Buffer.from(content))).toBe(true);
    const packs = (await fs.promises.readdir(`${GITDIR}/objects/pack`)).filter((f) => f.endsWith(".pack"));
    expect(packs).toHaveLength(30);
    // Each pack, as stored, is one git's index-pack takes whole, its chains 40 deep at most.
    for (const p of packs) expect(deepest(fs.readSync(`${GITDIR}/objects/pack/${p}`)!)).toBeLessThanOrEqual(40);
  });

  it("a chain of deltas as deep as DEPTH_MAX (git's pack.depth, which git never goes past) is taken in, one deeper is refused", async () => {
    const chain = (n: number) => {
      const objects: { bytes: Uint8Array; base?: number }[] = [{ bytes: enc("x".repeat(100)) }];
      for (let k = 0; k < n; k++) objects.push({ bytes: new Uint8Array([...varint(100), ...varint(100), ...copy(0, 99), 1, k]), base: k });
      return packOfDeltas(objects);
    };
    const ok = await chain(DEPTH_MAX);
    expect(deepest(ok)).toBe(DEPTH_MAX);
    expect((await indexPack(ok, { max: OBJECT_MAX, external: none })).objects).toBe(DEPTH_MAX + 1);
    await expect(indexPack(await chain(DEPTH_MAX + 1), { max: OBJECT_MAX, external: none })).rejects.toThrow(new PackError(`this pack's deltas chain more than ${DEPTH_MAX} deep: push with git -c pack.depth=${DEPTH_MAX}`));
  });

  it("a thin pack whose bases in the repository come to more than one object may be: refused", async () => {
    const big = new Uint8Array(randomBytes(600 * 1024));
    const other = new Uint8Array(randomBytes(600 * 1024));
    const ids = await Promise.all([big, other].map(async (b) => sha1(concat([enc(`blob ${b.byteLength}\0`), b]))));
    const external = async (oid: string) => ({ type: "blob" as const, bytes: oid === hex(ids[0]) ? big : other });
    const onIt = (base: Uint8Array, k: number): [number[], Uint8Array] => [[...header(7, 6), ...base], zlibSync(new Uint8Array([...varint(600 * 1024), 1, 1, k]))];
    await expect(indexPack(await packOf([onIt(ids[0], 1), onIt(ids[1], 2)]), { max: MB, external })).rejects.toThrow(new PackError("this pack's deltas build on more than 1 MB of objects outside it: push it whole (without --thin)"));
    // One is fine, and stored whole.
    const one = await indexPack(await packOf([onIt(ids[0], 1)]), { max: MB, external });
    expect(oidsOf(one.idx)).toContain(hex(ids[0]));
  });

  it("a thin pack past `thinMax` is refused before any base is looked for: one is held twice over, with its bases (AUI-483)", async () => {
    const base = new Uint8Array(randomBytes(64 * 1024));
    const id = await sha1(concat([enc(`blob ${base.byteLength}\0`), base]));
    let looked = 0;
    const external = async () => (looked++, { type: "blob" as const, bytes: base });
    const onIt: [number[], Uint8Array] = [[...header(7, 6), ...id], zlibSync(new Uint8Array([...varint(base.byteLength), 1, 1, 7]))];
    const filler: [number[], Uint8Array] = [header(BLOB, MB), zlibSync(new Uint8Array(randomBytes(MB)), { level: 0 })];
    const pack = await packOf([filler, onIt]);
    await expect(indexPack(pack, { max: OBJECT_MAX, external, thinMax: MB })).rejects.toThrow(new PackError("a thin pack is at most 1 MB here: push it whole (without --thin)"));
    expect(looked).toBe(0);
    // Up to it, made whole as before; and a whole pack past it is no thin one.
    expect(oidsOf((await indexPack(pack, { max: OBJECT_MAX, external, thinMax: 2 * MB })).idx)).toContain(hex(id));
    expect((await indexPack(await packOf([filler, filler]), { max: OBJECT_MAX, external, thinMax: MB })).objects).toBe(1);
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
    // Stored whole: the object outside is in it now.
    expect(oidsOf(got.idx)).toEqual([await blob(one), await blob(two), id].sort());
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
    expect(hex(mine.idx)).toBe(hex(gitIdx(pack)));
  });

  it("objects of 64 KB and more, with all, some or none of them kept: the index git makes (each buffer reused only once nothing holds it)", async () => {
    // Three files of 80 to 300 KB edited over 20 commits: git stores most of their versions as deltas, some on deltas.
    const big = tmpDir();
    sh(big, ["init", "--quiet", "-b", "main"]);
    const files = [80, 150, 300].map((kb, f) => Array.from({ length: kb * 16 }, (_, i) => `${f}:${i}:${"y".repeat(60)}`.slice(0, 63)));
    for (let c = 0; c < 20; c++) {
      files.forEach((lines, f) => {
        for (let j = 0; j < 30; j++) lines[(c * 997 + j * 131 + f) % lines.length] = `edit ${c} ${j}`;
        writeFileSync(join(big, `f${f}.txt`), lines.join("\n"));
      });
      sh(big, ["add", "."]);
      sh(big, ["commit", "--quiet", "-m", `c${c}`]);
    }
    const git = gitPack(big, "main", ["--delta-base-offset"]);
    expect(git.verify).toMatch(/chain length = 2: \d+ objects/);
    for (const keep of [undefined, 400 * 1024, 100 * 1024, 0]) {
      const mine = await indexPack(git.pack, { max: OBJECT_MAX, external: none, keep });
      expect(hex(mine.idx), `keep ${keep}`).toBe(hex(git.idx));
    }
  });

  it("deltas that each make 4 MB, all on one base or each on the one before: made in a few buffers, not one each", async () => {
    // The review's: 128 deltas that each made a 16 MB object, each in a buffer of its own, raised workerd's memory by a
    // gigabyte (garbage the runtime collects late). 48 of 4 MB here, 192 MB made: the base, the object being made and
    // the one before it, a buffer each.
    for (const flat of [true, false]) {
      const pack = await copiesOf(4 * MB, 48, flat);
      const got = await indexPack(pack, { max: OBJECT_MAX, external: none });
      console.log(`48 deltas making 4 MB each${flat ? ", on one base" : ", a chain"}: ${(got.allocated / MB).toFixed(1)} MB of buffers`);
      expect(got.allocated).toBeLessThan(4 * 4.5 * MB);
      expect(hex(got.idx)).toBe(hex(gitIdx(pack)));
    }
  });
});

describe("a blob too big to hold whole (assistant-ui's 17.4 MB demo.gif, AUI-483)", () => {
  // The size of packages/react/demo.gif in assistant-ui's history: random bytes, as a GIF's are, so they don't compress.
  const GIF = 17_412_537;
  let gif: Uint8Array | undefined;
  const gifBytes = () => (gif ??= new Uint8Array(randomBytes(GIF)));
  const blobId = (b: Uint8Array) => createHash("sha1").update(`blob ${b.byteLength}\0`).update(b).digest("hex");

  it("is named as it inflates, a window at a time: the index git makes, without the blob ever held", async () => {
    // The GIF stored as zlib does random bytes (stored blocks), then a small blob, so something inflates after it.
    const pack = await packOf([
      [header(BLOB, GIF), zlibSync(gifBytes(), { level: 1 })],
      [header(BLOB, 5), zlibSync(enc("after"))],
    ]);
    expect(pack.byteLength).toBeGreaterThan(OBJECT_MAX);
    // Held whole, as before: refused.
    await expect(indexPack(pack, { max: OBJECT_MAX, external: none })).rejects.toThrow("a blob of 16.7 MB is over the 16 MB limit for one object");
    const [mine, live] = await liveAtInflates(() => indexPack(pack, { max: OBJECT_MAX, blobMax: BLOB_MAX, external: none }));
    expect(hex(mine.idx)).toBe(hex(gitIdx(pack)));
    expect(oidsOf(mine.idx)).toContain(blobId(gifBytes()));
    // Its window (256 KB) and the stream's, never its 17 MB; and no buffer of the pool's for it.
    expect(live).toBeLessThan(2 * MB);
    expect(mine.allocated).toBeLessThan(MB);
    // Inflating and hashing it are counted.
    expect(mine.spent).toBeGreaterThan((INFLATE_COST + HASH_COST) * GIF);
  });

  it("as stock git packs a commit holding it: the index git makes", async () => {
    const dir = tmpDir();
    sh(dir, ["init", "--quiet", "-b", "main"]);
    writeFileSync(join(dir, "demo.gif"), gifBytes());
    writeFileSync(join(dir, "README.md"), "# demo\n");
    sh(dir, ["add", "."]);
    sh(dir, ["commit", "--quiet", "-m", "update shop example and readme"]);
    const git = gitPack(dir, "main", ["--delta-base-offset"]);
    const mine = await indexPack(git.pack, { max: OBJECT_MAX, blobMax: BLOB_MAX, external: none });
    expect(hex(mine.idx)).toBe(hex(git.idx));
  });

  it("whose header lies is refused as it inflates past what the header gives, or short of it", async () => {
    // Says 20 MB, inflates to 256 MB: stopped a window past the 20 MB, at once.
    const bomb = await packOf([[header(BLOB, 20 * MB), zeros256()]]);
    const t = performance.now();
    await expect(indexPack(bomb, { max: OBJECT_MAX, blobMax: BLOB_MAX, external: none })).rejects.toThrow("bad pack: an object inflates past the size its header gives");
    expect(performance.now() - t).toBeLessThan(1000);
    const short = await packOf([[header(BLOB, 20 * MB), zeros(18 * MB)]]);
    await expect(indexPack(short, { max: OBJECT_MAX, blobMax: BLOB_MAX, external: none })).rejects.toThrow("inflates to less than its header gives");
    // Past BLOB_MAX by its header: refused before any of it is inflated.
    const over = await packOf([[header(BLOB, BLOB_MAX + 1), new Uint8Array(64)]]);
    await expect(indexPack(over, { max: OBJECT_MAX, blobMax: BLOB_MAX, external: none })).rejects.toThrow(new PackError("a blob of 100.1 MB is over the 100 MB limit for one object"));
    // A tree, commit or tag past OBJECT_MAX is still refused: only a blob is named without being held.
    const tree = await packOf([[header(2, 17 * MB), zeros(17 * MB)]]);
    await expect(indexPack(tree, { max: OBJECT_MAX, blobMax: BLOB_MAX, external: none })).rejects.toThrow(new PackError("a tree of 17 MB is over the 16 MB limit for one object"));
  });

  it("a delta on it is refused, saying how to push it whole: a delta needs its base whole", async () => {
    // A delta copying a kilobyte of the GIF: small itself, but made from 17 MB.
    const delta = new Uint8Array([...varint(GIF), ...varint(1024), ...copy(0, 1024)]);
    const pack = await packOfDeltas([{ bytes: gifBytes() }, { bytes: delta, base: 0 }]);
    await expect(indexPack(pack, { max: OBJECT_MAX, blobMax: BLOB_MAX, external: none })).rejects.toThrow(
      new PackError("a delta builds on a blob of 16.7 MB, over the 16 MB limit for a delta's base: repack with git -c core.bigFileThreshold=16m repack -adF, then push again"),
    );
  });

  it("over git's receive-pack: stored, its ref moved; the object store won't make it whole, but gives its size", async () => {
    const sql = sqlite();
    const fs = new SqlFs(sql);
    const objects = new PackObjects(sql, fs);
    const repo = await Repo.open(fs, undefined, objects);
    const dir = tmpDir();
    sh(dir, ["init", "--quiet", "-b", "main"]);
    writeFileSync(join(dir, "demo.gif"), gifBytes());
    sh(dir, ["add", "."]);
    sh(dir, ["commit", "--quiet", "-m", "gif"]);
    const tip = sh(dir, ["rev-parse", "HEAD"]).toString().trim();
    const pack = packOfRevs(dir, "main", ["--delta-base-offset"]);
    const commands = pkt(`${"0".repeat(40)} ${tip} refs/heads/main\0report-status\n`);
    const res = await receivePack({ repo, fs, objects, transaction: (fn) => fn() }, concat([commands, FLUSH, pack]));
    expect(dec(new Uint8Array(await res.arrayBuffer()))).toContain("unpack ok\n");
    expect(await repo.head("main")).toBe(tip);
    const id = blobId(gifBytes());
    expect(objects.typeOf(id)).toBe("blob");
    expect(objects.sizeOf(id)).toBe(GIF);
    expect(() => objects.object(id)).toThrow("this file is 16.7 MB, more than CodeStorage shows (16 MB): clone the repository to get it");
  });
});

describe("a pack it refuses, having stored nothing", () => {
  /** A repository on SQLite, as the server's is, with one commit already. */
  async function server() {
    const sql = sqlite();
    const fs = new SqlFs(sql);
    const objects = new PackObjects(sql, fs);
    const repo = await Repo.open(fs, undefined, objects);
    const first = await repo.commit({ branch: "main", message: "First", author: { name: "Ada", email: "ada@example.com" }, changes: new Map([["a.txt", enc("a\n")]]) });
    const packs = () => fs.promises.readdir(`${GITDIR}/objects/pack`).catch(() => []);
    return { fs, repo, objects, first, packs };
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
    // delta's object copied (1 MB each), the deltas' few bytes inflated twice, the zlib data read for each of those,
    // BLOCK_COST for the blob's deflate blocks past its first, twice (zlib writes one for 16k symbols or so: at most
    // 64 here), and OBJECT_COST for each of those 42 objects.
    const small = await copiesOf(MB, 20);
    const { objects, spent } = await indexPack(small, { max: OBJECT_MAX, external: none, budget: 64 * MB });
    expect(objects).toBe(21);
    const floor = 2 * INFLATE_COST * MB + 20 * MB + 42 * OBJECT_COST;
    expect(spent).toBeGreaterThan(floor);
    expect(spent).toBeLessThan(floor + 2 * READ_COST * small.byteLength + 2 * 64 * BLOCK_COST + 16 * 1024);
  });

  it("a pack whose deltas make the same tiny objects again and again: each counted OBJECT_COST, so held to the budget too", async () => {
    // 60 times B <- N1 <- … <- N49 and a leaf Lk on each Nk (L49 as deep as a chain may be), after N(k+1) in the pack.
    // With nothing kept, each Lk needs Nk made again from B down: 74k objects of 4 bytes made, from a pack of 100 KB.
    const d = DEPTH_MAX - 1;
    const step = (k: number) => new Uint8Array([...varint(4), ...varint(4), ...copy(0, 3), 1, k % 256]);
    const objects: { bytes: Uint8Array; base?: number }[] = [];
    for (let c = 0; c < 60; c++) {
      const b = objects.length;
      objects.push({ bytes: enc(`b${String(c).padStart(3, "0")}`) });
      for (let k = 0; k < d; k++) objects.push({ bytes: step(k), base: b + k });
      for (let k = 1; k <= d; k++) objects.push({ bytes: new Uint8Array([...varint(4), ...varint(4), ...copy(0, 4)]), base: b + k });
    }
    const pack = await packOfDeltas(objects);
    expect(pack.byteLength).toBeLessThan(120 * 1024);
    const [refused, inflated] = await inflates(() => indexPack(pack, { max: OBJECT_MAX, external: none, keep: 0, budget: 64 * MB }).catch((e: unknown) => e));
    expect(refused).toBeInstanceOf(PackError);
    expect((refused as Error).message).toContain("more work to take in than one push may be");
    // At most one inflate for each OBJECT_COST of the budget.
    expect(inflated).toBeLessThan((64 * MB) / OBJECT_COST + 1);
  });

  /** Bits of a deflate stream, low bit first; whole bytes (a stored block's) once aligned. */
  class Bits {
    bytes: number[] = [];
    cur = 0;
    n = 0;
    put(value: number, count: number) {
      for (let i = 0; i < count; i++) {
        this.cur |= ((value >> i) & 1) << this.n;
        if (++this.n === 8) this.align();
      }
    }
    align() {
      if (this.n) this.bytes.push(this.cur);
      this.cur = 0;
      this.n = 0;
    }
  }
  type Block = "stored" | "fixed" | "dynamic";
  /** An empty deflate block that isn't the last: stored (5 bytes), fixed (10 bits) or dynamic (its tables, 12 bytes). */
  function emptyBlock(b: Bits, kind: Block) {
    b.put(0, 1);
    if (kind === "stored") {
      b.put(0, 2);
      b.align();
      b.bytes.push(0, 0, 0xff, 0xff);
    } else if (kind === "fixed") {
      b.put(1, 2);
      b.put(0, 7);
    } else {
      // 257 length codes and 1 distance code, all of length 0 but end-of-block's and the distance's: (code-length
      // codes for 1 and 18 of one bit each) 138 and 118 zeros, then 1, 1; then end-of-block.
      b.put(2, 2);
      b.put(0, 5);
      b.put(0, 5);
      b.put(14, 4);
      for (const sym of [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1]) b.put(sym === 18 || sym === 1 ? 1 : 0, 3);
      b.put(1, 1);
      b.put(127, 7);
      b.put(1, 1);
      b.put(107, 7);
      b.put(0, 1);
      b.put(0, 1);
      b.put(0, 1);
    }
  }
  /** `data` in stored blocks, the last of them the stream's last if `last`. */
  function storedBlocks(b: Bits, data: Uint8Array, last: boolean) {
    for (let at = 0; at < data.byteLength || (at === 0 && last); at += 65535) {
      const part = data.subarray(at, at + 65535);
      b.put(last && at + 65535 >= data.byteLength ? 1 : 0, 1);
      b.put(0, 2);
      b.align();
      b.bytes.push(part.byteLength & 0xff, part.byteLength >> 8, ~part.byteLength & 0xff, (~part.byteLength >> 8) & 0xff);
      for (const x of part) b.bytes.push(x);
    }
  }
  /** zlib data of `data`, with `pad` empty blocks of `kind` before its byte at `at`: it inflates to `data` all the same. */
  function paddedZlib(data: Uint8Array, pad: number, kind: Block, at = 0): Uint8Array {
    const b = new Bits();
    b.bytes.push(0x78, 0x01);
    if (at) storedBlocks(b, data.subarray(0, at), false);
    for (let i = 0; i < pad; i++) emptyBlock(b, kind);
    storedBlocks(b, data.subarray(at), true);
    b.align();
    let s1 = 1;
    let s2 = 0;
    for (const x of data) (s1 = (s1 + x) % 65521), (s2 = (s2 + s1) % 65521);
    b.bytes.push(s2 >> 8, s2 & 0xff, s1 >> 8, s1 & 0xff);
    return Uint8Array.from(b.bytes);
  }

  it("zlib data longer than it could need for what it makes (empty blocks of any kind): refused as it's walked, at once", async () => {
    // The review's: A (1 MB) <- B (64 KB of A, its 3-byte delta behind empty blocks) <- deltas, each with one on it,
    // so B is made again for each, reading its zlib data again. pako reads empty dynamic blocks (it builds their tables
    // for each) at 11 MB/s: counted by the bytes read, 24 deltas on a B behind 10 MB of them took 25 s and were taken
    // in. Here 200 KB of each kind; any past the 72 bytes 8 bytes could need is refused.
    const sizeA = MB;
    const bDelta = new Uint8Array([...varint(sizeA), ...varint(64 * 1024), 0x80]);
    for (const [kind, pad] of [["stored", 40_000], ["fixed", 160_000], ["dynamic", 16_000]] as const) {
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
      const b = ofsEntry(bDelta, 12, paddedZlib(bDelta, pad, kind));
      for (let i = 0; i < 24; i++) ofsEntry(new Uint8Array([4, 4, 4, 0xff, 0, 0, i]), ofsEntry(new Uint8Array([...varint(64 * 1024), 4, 4, 0, 0, 0, i]), b));
      const pack = await packOf(entries);
      const t = performance.now();
      const [refused, inflated] = await inflates(() => indexPack(pack, { max: OBJECT_MAX, external: none }).catch((e: unknown) => e));
      // B is the walk's second entry: refused there, having read 72 bytes of its zlib data.
      expect(refused, kind).toEqual(new PackError("bad pack: an object's zlib data is longer than its size could need"));
      expect(inflated).toBeLessThan(4);
      expect(performance.now() - t).toBeLessThan(200);
    }
  });

  it("zlib data that runs on without making anything partway: refused, a large object's too", async () => {
    // A blob of 1 MB, 180 KB of empty dynamic blocks halfway through its zlib data. Before it passes the longest its
    // 1 MB could need (1 MB + 144 KB), its data runs ahead of what it has made by more than 145 KB, which stops it.
    const data = new Uint8Array(randomBytes(MB));
    const zlib = paddedZlib(data, 16_000, "dynamic", MB / 2);
    expect(zlib.byteLength - MB).toBeGreaterThan(170 * 1024);
    const pack = await packOf([[header(BLOB, MB), zlib]]);
    await expect(indexPack(pack, { max: OBJECT_MAX, external: none })).rejects.toThrow(new PackError("bad pack: an object's zlib data runs on without making what it reads"));
    // The same with a few empty blocks, as no encoder writes but within what zlib could need: taken in.
    const few = await packOf([[header(BLOB, MB), paddedZlib(data, 100, "dynamic", MB / 2)]]);
    expect((await indexPack(few, { max: OBJECT_MAX, external: none })).objects).toBe(1);
  });

  it("dynamic blocks that each make one 258-byte match, made again for each delta on them: each block counted", async () => {
    // They keep pace with what they read (258 bytes made for 13 read), so the zlib checks let them through; pako
    // builds each one's tables, about 1.1 µs. A blob of 2000 of them (516 KB from 25 KB), with nothing kept, made again
    // for each of 30 deltas on it (each with one on it). Counted by its bytes alone, that's 2 MB each, 60 MB: taken in.
    const b = new Bits();
    b.bytes.push(0x78, 0x01);
    storedBlocks(b, enc("x"), false);
    for (let k = 0; k < 2000; k++) {
      b.put(0, 1);
      b.put(2, 2);
      b.put(29, 5); // 286 length codes
      b.put(0, 5); // 1 distance code
      b.put(14, 4);
      for (const sym of [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1]) b.put(sym === 18 || sym === 1 ? 1 : 0, 3);
      // 0..255 none (138 and 118 zeros), 256 (end of block) 1 bit, 257..284 none, 285 (258 bytes) 1 bit, the distance 1 bit.
      [[1, 1], [127, 7], [1, 1], [107, 7], [0, 1], [1, 1], [17, 7], [0, 1], [0, 1]].forEach(([v, n]) => b.put(v, n));
      b.put(1, 1); // 285: 258 bytes
      b.put(0, 1); // from 1 back
      b.put(0, 1); // end of block
    }
    storedBlocks(b, new Uint8Array(0), true);
    b.align();
    const size = 1 + 258 * 2000;
    let s1 = 1;
    let s2 = 0;
    for (let i = 0; i < size; i++) (s1 = (s1 + 0x78) % 65521), (s2 = (s2 + s1) % 65521);
    b.bytes.push(s2 >> 8, s2 & 0xff, s1 >> 8, s1 & 0xff);
    const entries: [number[], Uint8Array][] = [[header(BLOB, size), Uint8Array.from(b.bytes)]];
    let at = 12 + entries[0][0].length + entries[0][1].byteLength;
    for (let i = 0; i < 30; i++) {
      const start = at;
      const d = new Uint8Array([...varint(size), 5, 0x90, 4, 1, i]);
      entries.push([[...header(OFS_DELTA, d.byteLength), ...ofs(start - 12)], zlibSync(d)]);
      at += entries[entries.length - 1][0].length + entries[entries.length - 1][1].byteLength;
      const e = new Uint8Array([5, 5, 0x90, 5]);
      entries.push([[...header(OFS_DELTA, e.byteLength), ...ofs(at - start)], zlibSync(e)]);
      at += entries[entries.length - 1][0].length + entries[entries.length - 1][1].byteLength;
    }
    const pack = await packOf(entries);
    // Each made again counts 2000 blocks: 8 MB of the 64, so it stops at about the seventh.
    const [refused, inflated] = await inflates(() => indexPack(pack, { max: OBJECT_MAX, external: none, keep: 0, budget: 64 * MB }).catch((e: unknown) => e));
    expect(refused).toEqual(new PackError("this pack is more work to take in than one push may be: push fewer commits at a time"));
    expect(inflated).toBeLessThan(61 + 3 * Math.ceil((64 * MB) / (2000 * BLOCK_COST)));
  });

  it("zlib data as zlib writes it, at every level and strategy, of every size and kind of data: taken in", async () => {
    const { constants, deflateSync } = await import("node:zlib");
    const skewed = (n: number) => new Uint8Array(randomBytes(n)).map((x) => (x < 200 ? x & 0x0f : x));
    const kinds = { zeros: (n: number) => new Uint8Array(n), random: (n: number) => new Uint8Array(randomBytes(n)), skewed };
    // memLevel 8 is zlib's own and git's (and libgit2's, JGit's, go-git's, pako's): random data comes to its size and a
    // thousandth. At memLevel 1 zlib's blocks are so short that even stored ones add 4%.
    const options = [{ level: 0 }, { level: 1 }, { level: 6 }, { level: 9 }, { strategy: constants.Z_HUFFMAN_ONLY }, { strategy: constants.Z_RLE }, { strategy: constants.Z_FIXED }, { level: 1, memLevel: 1 }];
    for (const size of [0, 1, 100, 4095, 4096, 16 * 1024, 40 * 1024, 64 * 1024 + 1, 300 * 1024]) {
      for (const [kind, make] of Object.entries(kinds)) {
        const bytes = make(size);
        const blobs: [number[], Uint8Array][] = options.map((o) => [header(BLOB, size), new Uint8Array(deflateSync(bytes, o))]);
        const pack = await packOf(blobs);
        expect((await indexPack(pack, { max: OBJECT_MAX, external: none })).objects, `${kind} of ${size}`).toBe(1);
      }
    }
  });

  /** `code`'s `n` bits, highest first, as a Huffman code is written. */
  const huffman = (b: Bits, code: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) b.put((code >> i) & 1, 1);
  };
  /** `b`'s stream ended, byte-aligned, with the adler32 of what it makes, `data`. */
  const zlibEnd = (b: Bits, data: Uint8Array) => {
    b.align();
    let s1 = 1;
    let s2 = 0;
    for (const x of data) (s1 = (s1 + x) % 65521), (s2 = (s2 + s1) % 65521);
    b.bytes.push(s2 >> 8, s2 & 0xff, s1 >> 8, s1 & 0xff);
    return Uint8Array.from(b.bytes);
  };

  it("zlib data as zlib-ng writes it at level 1 (every byte a static-Huffman literal, no stored fallback): taken in", async () => {
    // git built with zlib-ng (Fedora 40's, and others) writes this for core.compression=1 or pack.compression=1: bytes
    // from 144 up take 9 bits, so random data comes to 5.5% over its size (zlib-ng allows 12.5% and a little more).
    for (const size of [1500, 68 * 1024, MB]) {
      const data = new Uint8Array(randomBytes(size));
      const b = new Bits();
      b.bytes.push(0x78, 0x01);
      b.put(1, 1);
      b.put(1, 2);
      for (const x of data) x < 144 ? huffman(b, 0x30 + x, 8) : huffman(b, 0x190 + x - 144, 9);
      huffman(b, 0, 7);
      const zlib = zlibEnd(b, data);
      expect(zlib.byteLength).toBeGreaterThan(size * 1.05);
      const { idx, objects } = await indexPack(await packOf([[header(BLOB, size), zlib]]), { max: OBJECT_MAX, external: none });
      expect(objects).toBe(1);
      expect(oidsOf(idx)).toEqual([hex(await sha1(concat([enc(`blob ${size}\0`), data])))]);
    }
  });

  it("the most padding the zlib bounds let through, in front of 1 MB, made again for each of 40 deltas: refused by the budget", async () => {
    // 12k empty dynamic blocks (138 KB): within the longest 1 MB's zlib data may be (1 MB + 144 KB) and how far it may
    // run ahead of what it has made (145 KB). Each counts BLOCK_COST each time the blob is inflated: 50 MB a time.
    const size = MB;
    const zlib = paddedZlib(new Uint8Array(randomBytes(size)), Math.floor(((size >> 3) + (size >> 6)) / 12), "dynamic");
    expect(zlib.byteLength - size).toBeGreaterThan(130 * 1024);
    const entries: [number[], Uint8Array][] = [[header(BLOB, size), zlib]];
    // Alone, it's taken in.
    expect((await indexPack(await packOf(entries), { max: OBJECT_MAX, external: none })).objects).toBe(1);
    let at = 12 + entries[0][0].length + zlib.byteLength;
    const add = (delta: Uint8Array, base: number) => {
      const h = [...header(OFS_DELTA, delta.byteLength), ...ofs(at - base)];
      const data = zlibSync(delta);
      entries.push([h, data]);
      const start = at;
      at += h.length + data.byteLength;
      return start;
    };
    for (let i = 0; i < 40; i++) add(new Uint8Array([4, 4, 0x90, 4]), add(new Uint8Array([...varint(size), 4, 0x90, 3, 1, i]), 12));
    const t = performance.now();
    await expect(indexPack(await packOf(entries), { max: OBJECT_MAX, external: none, keep: 0 })).rejects.toThrow("more work to take in than one push may be");
    expect(performance.now() - t).toBeLessThan(3000);
  });

  it("an object whose first symbol is a match into the object before it: refused, not made from what the stream held", async () => {
    // One zlib stream inflates every object, started again for each: its window must start empty. 40 KB of "A", then a
    // 3-byte object of one match, 3 bytes from 1 back, which only the first object's bytes could fill.
    const b = new Bits();
    b.bytes.push(0x78, 0x01);
    b.put(1, 1);
    b.put(1, 2);
    huffman(b, 0b0000001, 7); // 257: 3 bytes
    huffman(b, 0, 5); // from 1 back
    huffman(b, 0, 7); // end of block
    const pack = await packOf([[header(BLOB, 40_000), zlibSync(new Uint8Array(40_000).fill(0x41))], [header(BLOB, 3), zlibEnd(b, enc("AAA"))]]);
    await expect(indexPack(pack, { max: OBJECT_MAX, external: none })).rejects.toThrow("bad pack: invalid distance too far back");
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
    const { fs, repo, objects, first, packs } = await server();
    expect(PACK_BUDGET).toBe(2048 * MB);
    const pack = await copiesOf(MB, 3000, true);
    const commands = pkt(`${first} ${"1".repeat(40)} refs/heads/main\0report-status side-band-64k\n`);
    const res = await receivePack({ repo, fs, objects, transaction: (fn) => fn() }, concat([commands, FLUSH, pack]));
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
    const { fs, repo, objects, first, packs } = await server();
    const bomb = await packOf([[header(BLOB, 256 * MB), zeros256()]]);
    const commands = pkt(`${first} ${"1".repeat(40)} refs/heads/main\0report-status side-band-64k\n`);
    const res = await receivePack({ repo, fs, objects, transaction: (fn) => fn() }, concat([commands, FLUSH, bomb]));
    const body = new Uint8Array(await res.arrayBuffer());
    // The report, inside side-band 1.
    const report = readLines(concat(readLines(body).lines.flatMap((l) => (l.kind === "data" ? [l.bytes.subarray(1)] : []))));
    expect(report.lines.flatMap((l) => (l.kind === "data" ? [l.text] : []))).toEqual(["unpack a blob of 256 MB is over the 100 MB limit for one object", "ng refs/heads/main unpacker error"]);
    expect(await repo.head("main")).toBe(first);
    expect(await packs()).toEqual([]);
  });
});

describe("a pack of many tiny objects", () => {
  it("is indexed in a few dozen bytes an object: 500k objects in 10 MB, 200k of them deltas in chains as deep as may be", async () => {
    // 300k blobs of 3 bytes, each its own, then 4000 blobs, each with a chain of 50 deltas on it, each delta making 4
    // bytes of its own. Written straight into one buffer, each object's zlib one stored block: quick to make by the
    // hundred thousand.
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
    for (let c = 0; c < 4000; c++) {
      put(header(BLOB, 4), [...enc("base")]);
      for (let k = 0; k < DEPTH_MAX; k++) {
        const delta = [...varint(4), ...varint(4), ...copy(0, 1), 3, ...counter(c * DEPTH_MAX + k)];
        put([...header(OFS_DELTA, delta.length), ...ofs(at - last)], delta);
      }
    }
    body.set(enc("PACK"));
    new DataView(body.buffer).setUint32(4, 2);
    new DataView(body.buffer).setUint32(8, 504_000);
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
