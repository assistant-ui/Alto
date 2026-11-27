// CodeStorage's own pack indexer (apps/codestorage/src/pack.ts): the index
// stock git's index-pack makes, byte for byte, for packs stock git made; and
// packs it refuses, cleanly and before they fill memory: an object over the
// cap by its header, one whose header lies, a delta that makes too much.
// The same bomb pushed to the real backend: tests/cloud/codestorage-pack.spec.ts.
import "../../apps/codestorage/src/buffer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Zlib, zlibSync } from "fflate";
import { afterAll, describe, expect, it } from "vitest";
import { SqlFs, type Sql } from "../../apps/codestorage/backend/sqlfs";
import { concat, FLUSH, pkt, readLines, receivePack } from "../../apps/codestorage/backend/smart-http";
import { RepoFs } from "../../apps/codestorage/src/fs";
import { GITDIR, OBJECT_MAX, Repo } from "../../apps/codestorage/src/git";
import { indexPack, PackError } from "../../apps/codestorage/src/pack";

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

/** A copy of `length` bytes from `offset` of the base, as one delta instruction. */
function copy(offset: number, length: number): number[] {
  let op = 0x80;
  const args: number[] = [];
  for (let b = 0; b < 4; b++) if ((offset >> (8 * b)) & 0xff) (op |= 1 << b), args.push((offset >> (8 * b)) & 0xff);
  for (let b = 0; b < 3; b++) if ((length >> (8 * b)) & 0xff) (op |= 0x10 << b), args.push((length >> (8 * b)) & 0xff);
  return [op, ...args];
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
        expect(mine.oids, flags.join(" ")).toEqual(git.oids);
        expect(hex(mine.idx), `${flags.join(" ")}, keep ${keep}`).toBe(hex(git.idx));
      }
    }
  });

  it("stores a pack whose objects a repository reads, and a thin pack's deltas on objects it holds already", async () => {
    const repo = await Repo.open(new RepoFs(async () => {}));
    const head = sh(dir, ["rev-parse", "HEAD"]).toString().trim();
    const older = gitPack(dir, "HEAD~10", ["--delta-base-offset"]);
    expect((await repo.storePack(older.pack)).sort()).toEqual(older.oids);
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
    expect(got.oids).toEqual([await blob(one), await blob(two)].sort());
    await expect(indexPack(pack, { max: OBJECT_MAX, external: none })).rejects.toThrow("a delta's base is missing");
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
    expect((await indexPack(ok, { max: 2 * MB, external: none })).oids).toHaveLength(1);
    await expect(indexPack(ok, { max: 2 * MB - 1, external: none })).rejects.toThrow("a blob of 2 MB is over the 1.9 MB limit");
  });

  it("an object whose header lies: refused as it inflates past what the header gives, not after", async () => {
    // Says 100 bytes, inflates to 256 MB.
    const bomb = await packOf([[header(BLOB, 100), zeros(256 * MB)]]);
    expect(bomb.byteLength).toBeLessThan(300 * 1024);
    const before = process.memoryUsage().arrayBuffers;
    let peak = before;
    const watch = setInterval(() => (peak = Math.max(peak, process.memoryUsage().arrayBuffers)), 1);
    const t = performance.now();
    await expect(indexPack(bomb, { max: OBJECT_MAX, external: none })).rejects.toThrow("bad pack: an object inflates past the size its header gives");
    clearInterval(watch);
    // Stopped within a part of output, so at once and holding next to nothing.
    expect(performance.now() - t).toBeLessThan(100);
    expect(peak - before).toBeLessThan(4 * MB);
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
    expect((await indexPack(good, { max: OBJECT_MAX, external: none })).oids).toHaveLength(2);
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

  it("over git's receive-pack: the push fails with git's unpack line and why, and no ref moves", async () => {
    const { fs, repo, first, packs } = await server();
    const bomb = await packOf([[header(BLOB, 256 * MB), zeros(256 * MB)]]);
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
