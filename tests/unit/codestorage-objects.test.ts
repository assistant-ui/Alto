// CodeStorage's object store and fetch (apps/codestorage/backend/objects.ts, fetch.ts), through the LiveWorker's own
// fetch on node:sqlite: what a clone or a fetch gets, checked by stock git (index-pack, fsck); packs stored before
// the store, read from their indexes; and reading counted and bounded, chains rebuilt included. Stock git over HTTP
// against the real platform: tests/cloud/codestorage-git.spec.ts.
import "../../apps/codestorage/src/buffer";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import v8 from "node:v8";
import vm from "node:vm";
import { zlibSync } from "fflate";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { FETCH } from "../../apps/codestorage/backend/fetch";
import { GIT_PUSH_MAX } from "../../apps/codestorage/backend/body";
import { HEAVY, heavy, pushes, sending } from "../../apps/codestorage/backend/gate";
import { keptBytes, PackObjects, READ, ReadTooMuch, TYPE_FILL } from "../../apps/codestorage/backend/objects";
import { CHECKPOINT } from "../../apps/codestorage/backend/reach";
import { Sha1 } from "../../apps/codestorage/backend/sha1";
import { concat, DELIM, FLUSH, pkt, readLines } from "../../apps/codestorage/backend/smart-http";
import { SqlFs, type Sql } from "../../apps/codestorage/backend/sqlfs";
import { durableSql, durableStorage } from "./durable-sql";
import { COUNT_MAX, GITDIR, Repo as GitRepo, ZERO_OID } from "../../apps/codestorage/src/git";
import { EntryReader, OBJECT_COST } from "../../apps/codestorage/src/pack";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
const { Repo } = await import("../../apps/codestorage/backend/index");
v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc") as () => void;

const MB = 1024 * 1024;
const PACKS = `${GITDIR}/objects/pack`;
const tmp: string[] = [];
const tmpDir = () => {
  const d = mkdtempSync(join(tmpdir(), "codestorage-objects-"));
  tmp.push(d);
  return d;
};
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
const sh = (cwd: string, args: string[], input?: string | Uint8Array) => execFileSync("git", args, { cwd, env: GIT_ENV, input, maxBuffer: 256 * MB });
const text = (cwd: string, ...args: string[]) => sh(cwd, args).toString().trim();
const blobId = (b: Uint8Array) => createHash("sha1").update(`blob ${b.byteLength}\0`).update(b).digest("hex");

const sqlOf = (db: DatabaseSync): Sql => durableSql(db);

/** A repository's LiveWorker on node:sqlite (`db`, as after a restart), its owner calling. */
function liveWorker(db = new DatabaseSync(":memory:")) {
  const storage = durableStorage(db);
  const env = { appos: { caller: () => ({ user: "ada", roles: ["owner"] }), members: async () => ({ owner: "ada", members: [], roles: {} }) } };
  const worker = new Repo({ storage } as never, env as never);
  const call = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://repo.local${path}`, init));
  const rows = (query: string) => db.prepare(query).all() as Record<string, unknown>[];
  return { db, call, rows };
}
type Worker = ReturnType<typeof liveWorker>;

/** Pushes `to` to refs/heads/`ref` (from `from`) as stock git packs it for a server that has `has`; git's report. */
async function push(w: Worker, src: string, from: string, to: string, has: string[], ref = "main", flags: string[] = []): Promise<string> {
  const pack = () => new Uint8Array(sh(src, ["pack-objects", "--revs", "--stdout", "-q", "--delta-base-offset", ...flags], `${to}\n${has.map((h) => `^${h}\n`).join("")}`));
  const body = concat([pkt(`${from} ${to} refs/heads/${ref}\0report-status delete-refs\n`), FLUSH, ...(to === ZERO_OID ? [] : [pack()])]);
  return (await w.call("/git-receive-pack", { method: "POST", body: body as BodyInit })).text();
}

/** A fetch (protocol v2) of `wants` by a client that has `haves`: its pack, out of side-band 1, and what came on 2 and 3. */
async function fetchPack(
  w: Worker,
  wants: string[],
  haves: string[] = [],
  args: string[] = [],
  read: (res: Response) => Promise<Uint8Array> = async (res) => new Uint8Array(await res.arrayBuffer()),
) {
  const lines = [...wants.map((o) => `want ${o}`), ...haves.map((o) => `have ${o}`), ...args, "done"];
  const body = concat([pkt("command=fetch\n"), pkt("agent=git/2.50\n"), DELIM, ...lines.map((a) => pkt(`${a}\n`)), FLUSH]);
  const all = await read(await w.call("/git-upload-pack", { method: "POST", body: body as BodyInit }));
  const bands: Uint8Array[][] = [[], [], [], []];
  let inPack = false;
  for (let at = 0; at < all.byteLength; ) {
    const { lines: got, end } = readLines(all, at);
    at = end;
    for (const l of got) {
      if (l.kind !== "data") continue;
      if (inPack) bands[l.bytes[0]].push(l.bytes.subarray(1));
      else if (l.text === "packfile") inPack = true;
    }
  }
  const dec = (parts: Uint8Array[]) => new TextDecoder().decode(concat(parts));
  return { pack: concat(bands[1]), progress: dec(bands[2]), error: dec(bands[3]), said: new TextDecoder().decode(all.subarray(0, 200)) };
}

/** `pack` taken in by stock git: into a new repository, or (--fix-thin) into `into`. The ids it holds, and how many came as deltas. */
function gitTakes(pack: Uint8Array, into?: string): { dir: string; oids: Set<string>; deltas: number } {
  const dir = into ?? tmpDir();
  if (!into) sh(dir, ["init", "-q", "--bare"]);
  const before = new Set(readdirSync(join(dir, "objects/pack")));
  sh(dir, ["index-pack", "--stdin", ...(into ? ["--fix-thin"] : [])], pack);
  const idx = readdirSync(join(dir, "objects/pack")).find((f) => f.endsWith(".idx") && !before.has(f))!;
  const verify = sh(dir, ["verify-pack", "-v", join(dir, "objects/pack", idx)]).toString();
  const oids = new Set([...verify.matchAll(/^([0-9a-f]{40}) /gm)].map((m) => m[1]));
  return { dir, oids, deltas: [...verify.matchAll(/^[0-9a-f]{40} \w+ +\d+ \d+ \d+ \d+ [0-9a-f]{40}$/gm)].length };
}

/** A repository whose three files change over `commits` commits, so git stores most versions as deltas. */
function history(commits: number): string {
  const dir = tmpDir();
  sh(dir, ["init", "-q", "-b", "main"]);
  const files = [120, 200, 80].map((n, f) => Array.from({ length: n }, (_, i) => `line ${i} of file ${f}: ${"x".repeat((i * 7 + f) % 50)}`));
  for (let c = 0; c < commits; c++) {
    files.forEach((lines, i) => {
      lines[(c * 13 + i) % lines.length] = `edited in commit ${c}`;
      if (c % 5 === i) lines.push(`added in commit ${c}`);
      writeFileSync(join(dir, `file${i}.txt`), lines.join("\n"));
    });
    sh(dir, ["add", "."]);
    sh(dir, ["commit", "-q", "-m", `commit ${c}`]);
  }
  return dir;
}

/** A file just past what the object store makes whole (OBJECT_MAX, src/git.ts). */
const OBJECT_MAX_PLUS = 16 * MB + 1;

const objectsOf = (dir: string, ...revs: string[]) => new Set(text(dir, "rev-list", "--objects", ...revs).split("\n").map((l) => l.split(" ")[0]).filter(Boolean));

/** A history of `n` commits made by git fast-import, each a commit of its own (one file, once), pushed in parts of 20k. Its commits, oldest first. */
async function tiny(n: number) {
  const dir = tmpDir();
  sh(dir, ["init", "-q", "-b", "main"]);
  const lines: string[] = ["blob", "mark :1", "data 2", "x", ""];
  for (let c = 0; c < n; c++) lines.push("commit refs/heads/main", `committer A <a@x> ${1_700_000_000 + c} +0000`, `data ${String(c).length}`, String(c), ...(c === 0 ? ["M 100644 :1 f"] : []), "");
  sh(dir, ["fast-import", "--quiet"], lines.join("\n"));
  const revs = text(dir, "rev-list", "--reverse", "main").split("\n");
  const w = liveWorker();
  let prev = ZERO_OID;
  for (let at = 19_999; ; at += 20_000) {
    const to = revs[Math.min(at, revs.length - 1)];
    expect(await push(w, dir, prev, to, prev === ZERO_OID ? [] : [prev])).toContain("ok refs/heads/main");
    prev = to;
    if (at >= revs.length - 1) break;
  }
  return { w, dir, head: prev, revs };
}

/**
 * `pack` stored as the server stored packs before the store: the pack and an index, no rows. Its index is git's, for
 * the objects in it (a thin pack's too: git indexes it whole against `base`, then the bases it added are left out).
 */
async function storedBefore(fs: SqlFs, pack: Uint8Array, base?: string) {
  const at = base ?? tmpDir();
  if (!base) sh(at, ["init", "-q", "--bare"]);
  const name = `pack-${Buffer.from(pack.subarray(pack.length - 20)).toString("hex")}`;
  const before = new Set(readdirSync(join(at, "objects/pack")));
  sh(at, ["index-pack", "--stdin", "--fix-thin"], pack);
  const idx = readdirSync(join(at, "objects/pack")).find((f) => f.endsWith(".idx") && !before.has(f))!;
  const end = pack.byteLength - 20;
  const entries = sh(at, ["show-index"], readFileSync(join(at, "objects/pack", idx)))
    .toString()
    .trim()
    .split("\n")
    .map((l) => /^(\d+) ([0-9a-f]{40}) \(([0-9a-f]{8})\)$/.exec(l)!)
    .map(([, off, oid, crc]) => ({ off: Number(off), oid, crc }))
    .filter((e) => e.off < end)
    .sort((a, b) => (a.oid < b.oid ? -1 : 1));
  const n = entries.length;
  const out = new Uint8Array(8 + 1024 + n * 28 + 40);
  const view = new DataView(out.buffer);
  out.set([0xff, 0x74, 0x4f, 0x63, 0, 0, 0, 2]);
  for (let b = 0; b < 256; b++) view.setUint32(8 + b * 4, entries.filter((e) => parseInt(e.oid.slice(0, 2), 16) <= b).length);
  entries.forEach((e, i) => {
    out.set(Buffer.from(e.oid, "hex"), 1032 + i * 20);
    view.setUint32(1032 + n * 20 + i * 4, parseInt(e.crc, 16));
    view.setUint32(1032 + n * 24 + i * 4, e.off);
  });
  out.set(pack.subarray(end), 1032 + n * 28);
  out.set(createHash("sha1").update(out.subarray(0, 1032 + n * 28 + 20)).digest(), 1032 + n * 28 + 20);
  await fs.promises.writeFile(`${PACKS}/${name}.pack`, pack);
  await fs.promises.writeFile(`${PACKS}/${name}.idx`, out);
  return at;
}

describe("a clone", () => {
  it("gets every object its wants reach and none they don't (a deleted branch's secret blob), deltas as stored", { timeout: 60_000 }, async () => {
    const src = history(30);
    const w = liveWorker();
    const mid = text(src, "rev-parse", "HEAD~12");
    const head = text(src, "rev-parse", "HEAD");
    expect(await push(w, src, ZERO_OID, mid, [])).toContain("ok refs/heads/main");
    expect(await push(w, src, mid, head, [mid])).toContain("ok refs/heads/main");
    // A branch with a secret, pushed and deleted: the repository still holds its objects, unreachable.
    sh(src, ["checkout", "-q", "-b", "oops"]);
    writeFileSync(join(src, "secret.txt"), `token ${randomBytes(16).toString("hex")}\n`);
    sh(src, ["add", "."]);
    sh(src, ["commit", "-q", "-m", "oops"]);
    const oops = text(src, "rev-parse", "HEAD");
    const secret = text(src, "rev-parse", "HEAD:secret.txt");
    expect(await push(w, src, ZERO_OID, oops, [head], "oops")).toContain("ok refs/heads/oops");
    expect(await push(w, src, oops, ZERO_OID, [], "oops")).toContain("ok refs/heads/oops");

    const { pack, progress } = await fetchPack(w, [head]);
    expect(progress).toMatch(/codestorage: \d+ objects/);
    const got = gitTakes(pack);
    expect(got.oids).toEqual(objectsOf(src, head));
    expect(got.oids.has(secret)).toBe(false);
    expect(got.oids.has(oops)).toBe(false);
    // Its deltas came as git stored them, not made whole again.
    expect(got.deltas).toBeGreaterThan(30);
    sh(got.dir, ["update-ref", "refs/heads/main", head]);
    sh(got.dir, ["fsck", "--strict", "--no-dangling"]);
  });

  it("of packs stored before the store (no rows): rows made from each pack's index, a thin one's types from the pack it builds on", { timeout: 60_000 }, async () => {
    const src = history(20);
    const head = text(src, "rev-parse", "HEAD");
    const db = new DatabaseSync(":memory:");
    const fs = new SqlFs(sqlOf(db));
    await GitRepo.open(fs);
    const base = await storedBefore(fs, new Uint8Array(sh(src, ["pack-objects", "--revs", "--stdout", "-q", "--delta-base-offset"], `${head}~8\n`)));
    // A thin one too, as that server stored them: deltas on objects in the first pack.
    const thin = new Uint8Array(sh(src, ["pack-objects", "--revs", "--stdout", "-q", "--thin"], `${head}\n^${head}~8\n`));
    await storedBefore(fs, thin, base);
    fs.writeSync(`${GITDIR}/refs/heads/main`, `${head}\n`);
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'git_objects'`).all()).toEqual([]);

    // Rows made the first time an object is looked for.
    const w = liveWorker(db);
    expect(await (await w.call("/api/refs")).json()).toMatchObject({ branches: { main: head } });
    expect(await (await w.call(`/api/file?commit=${head}&path=file1.txt`)).text()).toBe(readFileSync(join(src, "file1.txt"), "utf8"));
    expect(Number(w.rows(`SELECT COUNT(*) AS n FROM git_objects`)[0].n)).toBe(objectsOf(src, head).size);
    expect(Number(w.rows(`SELECT COUNT(*) AS n FROM git_objects WHERE type IS NULL`)[0].n)).toBe(0);
    expect(gitTakes((await fetchPack(w, [head])).pack).oids).toEqual(objectsOf(src, head));
  });
});

describe("a history with a file past what's held whole (assistant-ui's 17.4 MB demo.gif, AUI-483)", () => {
  /** A repository whose first commit is small and whose second adds `size` random bytes (a GIF's don't compress) at `name`. */
  function withBig(size: number, name = "packages/react/demo.gif") {
    const src = history(5);
    const before = text(src, "rev-parse", "HEAD");
    sh(src, ["checkout", "-q", "-b", "big"]);
    writeFileSync(join(src, name.replace(/\//g, "-")), randomBytes(size));
    sh(src, ["add", "."]);
    sh(src, ["commit", "-q", "-m", "update shop example and readme"]);
    return { src, before, tip: text(src, "rev-parse", "HEAD") };
  }

  it("is pushed, cloned back whole, and its pages answer", { timeout: 60_000 }, async () => {
    const { src, before, tip } = withBig(17_412_537);
    const w = liveWorker();
    expect(await push(w, src, ZERO_OID, before, [])).toContain("ok refs/heads/main");
    // The push that failed once: a 16.6 MB pack holding a blob past the 16 MB one could.
    const report = await push(w, src, before, tip, [before]);
    expect(report).toContain("unpack ok");
    expect(report).toContain("ok refs/heads/main");
    expect(pushes.size).toBe(0);
    // A clone gets it as it's stored, a part at a time (never its 17 MB entry whole, nor copies of it), and stock git
    // finds the history whole. What's alive past what was before, less the isolate's caches and what's been taken in.
    let taken = 0;
    const alive = () => process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers - keptBytes() - taken;
    gc();
    const base = alive();
    let peak = 0;
    const look = () => {
      gc();
      peak = Math.max(peak, alive() - base);
    };
    const takeIn = async (res: Response) => {
      const parts: Uint8Array[] = [];
      for (const reader = res.body!.getReader(); ; ) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        taken += value.byteLength;
        look();
      }
      return concat(parts);
    };
    // Looked at as each part of the pack is hashed, before it's sent, too.
    const update = Sha1.prototype.update;
    Sha1.prototype.update = function (this: Sha1, data: Uint8Array) {
      look();
      return update.call(this, data);
    };
    let pack: Uint8Array;
    try {
      ({ pack } = await fetchPack(w, [tip], [], [], takeIn));
    } finally {
      Sha1.prototype.update = update;
    }
    // Copied whole, its 17 MB was held at once (more, for a moment, as it was copied and sliced to be sent).
    expect(peak).toBeLessThan(4 * MB);
    const got = gitTakes(pack);
    expect(got.oids).toEqual(objectsOf(src, tip));
    sh(got.dir, ["update-ref", "refs/heads/main", tip]);
    sh(got.dir, ["fsck", "--strict", "--no-dangling"]);
    // The app's pages: the file is too big to show, said so; the commit's other calls answer as for any commit.
    const file = await w.call(`/api/file?commit=${tip}&path=packages-react-demo.gif`);
    expect(file.status).toBe(413);
    expect(await file.json()).toEqual({ error: "too-big", message: "this file is 16.7 MB, more than CodeStorage shows (16 MB): clone the repository to get it" });
    for (const page of ["/api/languages", "/api/activity", "/api/last", "/api/tree"]) expect((await w.call(`${page}?commit=${tip}`)).status, page).toBe(200);
    expect((await w.call(`/api/changes/${tip}`)).status).toBe(200);
  });

  it("a tag on it, or a tree's entry naming it as a folder, doesn't stop a clone: a blob is sent as stored, never read", { timeout: 60_000 }, async () => {
    // The review's: both made every clone of the repository fail ("ERR this file is 16.1 MB…").
    const { src, before, tip } = withBig(OBJECT_MAX_PLUS);
    const id = text(src, "rev-parse", `${tip}:packages-react-demo.gif`);
    const w = liveWorker();
    expect(await push(w, src, ZERO_OID, tip, [])).toContain("ok refs/heads/main");
    const tag = concat([pkt(`${ZERO_OID} ${id} refs/tags/gif\0report-status\n`), FLUSH, new Uint8Array(sh(src, ["pack-objects", "--stdout", "-q"], ""))]);
    expect(await (await w.call("/git-receive-pack", { method: "POST", body: tag as BodyInit })).text()).toContain("ok refs/tags/gif");
    const both = await fetchPack(w, [tip, id]);
    expect(both.error).toBe("");
    expect(gitTakes(both.pack).oids).toEqual(objectsOf(src, tip));
    // A tree whose "folder" is the blob (git mktree refuses it; hash-object --literally makes it).
    const entry = concat([new TextEncoder().encode("40000 dir\0"), Buffer.from(id, "hex")]);
    const tree = sh(src, ["hash-object", "-t", "tree", "-w", "--literally", "--stdin"], entry).toString().trim();
    const odd = sh(src, ["commit-tree", tree, "-p", tip, "-m", "odd"]).toString().trim();
    const body = concat([pkt(`${tip} ${odd} refs/heads/main\0report-status\n`), FLUSH, new Uint8Array(sh(src, ["pack-objects", "--stdout", "-q"], `${odd}\n${tree}\n`))]);
    expect(await (await w.call("/git-receive-pack", { method: "POST", body: body as BodyInit })).text()).toContain("ok refs/heads/main");
    const clone = await fetchPack(w, [odd]);
    expect(clone.error).toBe("");
    expect(gitTakes(clone.pack).oids).toEqual(new Set([...objectsOf(src, tip), odd, tree]));
    void before;
  });

  it("a language's file past it counts by its size, not refused: the language bar of a commit holding one answers", { timeout: 60_000 }, async () => {
    const { src, tip } = withBig(OBJECT_MAX_PLUS, "bundle.js");
    const w = liveWorker();
    expect(await push(w, src, ZERO_OID, tip, [])).toContain("ok refs/heads/main");
    const langs = (await (await w.call(`/api/languages?commit=${tip}`)).json()) as { name: string; bytes: number }[];
    expect(langs.find((l) => l.name === "JavaScript")?.bytes).toBe(OBJECT_MAX_PLUS);
  });

  it("a push's pack streams into storage as it comes: a 64 MB one holds a fraction of it, and is cloned back whole", { timeout: 120_000 }, async () => {
    const src = history(2);
    const before = text(src, "rev-parse", "HEAD");
    for (let i = 0; i < 8; i++) writeFileSync(join(src, `big-${i}.bin`), randomBytes(8 * MB));
    sh(src, ["add", "."]);
    sh(src, ["commit", "-q", "-m", "64 MB"]);
    const tip = text(src, "rev-parse", "HEAD");
    const w = liveWorker();
    expect(await push(w, src, ZERO_OID, before, [])).toContain("ok refs/heads/main");
    const pack = new Uint8Array(sh(src, ["pack-objects", "--revs", "--stdout", "-q", "--delta-base-offset"], `${tip}\n^${before}\n`));
    expect(pack.byteLength).toBeGreaterThan(64 * MB);
    const head = concat([pkt(`${before} ${tip} refs/heads/main\0report-status\n`), FLUSH]);
    // Sent a megabyte at a time, as a request's body comes. What's alive past what was before (the pack here, held by
    // the test, among it), less the isolate's caches, looked at as each part is stored and as each is read back.
    const alive = () => process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers - keptBytes();
    gc();
    const base = alive();
    let peak = 0;
    let looks = 0;
    const look = () => {
      if (looks++ % 4) return;
      gc();
      peak = Math.max(peak, alive() - base);
    };
    const write = SqlFs.prototype.writePartSync;
    const read = SqlFs.prototype.partSync;
    SqlFs.prototype.writePartSync = function (this: SqlFs, ...args: Parameters<typeof write>) {
      look();
      return write.apply(this, args);
    };
    SqlFs.prototype.partSync = function (this: SqlFs, ...args: Parameters<typeof read>) {
      look();
      return read.apply(this, args);
    };
    let report: string;
    try {
      let at = -1;
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          if (at < 0) c.enqueue(head);
          else if (at < pack.byteLength) c.enqueue(pack.slice(at, at + MB));
          else c.close();
          at = at < 0 ? 0 : at + MB;
        },
      });
      report = await (await w.call("/git-receive-pack", { method: "POST", body, duplex: "half" } as RequestInit)).text();
    } finally {
      SqlFs.prototype.writePartSync = write;
      SqlFs.prototype.partSync = read;
    }
    expect(report).toContain("unpack ok");
    expect(report).toContain("ok refs/heads/main");
    // Held whole, it would be 64 MB and more; streamed, it's a few parts and what indexing an 8 MB object holds.
    expect(looks).toBeGreaterThan(128);
    expect(peak).toBeLessThan(40 * MB);
    // In storage whole: one pack file, its parts all a file's.
    expect(w.rows(`SELECT COUNT(*) AS n FROM git_parts WHERE path NOT IN (SELECT path FROM git_files)`)[0]!.n).toBe(0);
    const clone = await fetchPack(w, [tip]);
    expect(clone.error).toBe("");
    expect(gitTakes(clone.pack).oids).toEqual(objectsOf(src, tip));
  });

  it("a push past GIT_PUSH_MAX: refused in git's words, nothing moved, nothing kept", { timeout: 120_000 }, async () => {
    const huge = withBig(GIT_PUSH_MAX + MB);
    const w2 = liveWorker();
    expect(await push(w2, huge.src, ZERO_OID, huge.before, [])).toContain("ok refs/heads/main");
    const big = await push(w2, huge.src, huge.before, huge.tip, [huge.before]);
    expect(big).toContain(`unpack this push is over ${GIT_PUSH_MAX / MB} MB, the most one may bring here: push fewer commits at a time`);
    expect(big).toContain("ng refs/heads/main too big");
    expect(((await (await w2.call("/api/refs")).json()) as { branches: Record<string, string> }).branches.main).toBe(huge.before);
    expect(w2.rows(`SELECT COUNT(*) AS n FROM git_parts WHERE path NOT IN (SELECT path FROM git_files)`)[0]!.n).toBe(0);
    expect(pushes.size).toBe(0);
  });
});

describe("a pack made as it's sent", () => {
  const limits = { ...HEAVY };
  afterEach(() => Object.assign(HEAVY, limits));

  it("is planned in a turn at the gate, then sent outside it from a place of its own, which an answer left unread loses", { timeout: 60_000 }, async () => {
    // The review's: a clone read slowly held the gate 2 minutes, and every other push and clone was "busy" meanwhile.
    const src = history(10);
    const w = liveWorker();
    const head = text(src, "rev-parse", "HEAD");
    expect(await push(w, src, ZERO_OID, head, [])).toContain("ok refs/heads/main");
    const ask = () => {
      const body = concat([pkt("command=fetch\n"), DELIM, pkt(`want ${head}\n`), pkt("done\n"), FLUSH]);
      return w.call("/git-upload-pack", { method: "POST", body: body as BodyInit });
    };
    const res = await ask();
    expect([heavy.busy, sending.size]).toEqual([false, 1]);
    await res.arrayBuffer();
    expect(sending.size).toBe(0);
    // Not read: cut off once it's gone HEAVY.streamIdleMs unread, and its place freed.
    HEAVY.streamIdleMs = 100;
    const stalled = await ask();
    expect(sending.size).toBe(1);
    await new Promise((r) => setTimeout(r, 200));
    expect(sending.size).toBe(0);
    await expect(stalled.arrayBuffer()).rejects.toThrow("This answer wasn't read for too long.");
  });

  it("as a bundle out: the repository whole, which stock git clones", { timeout: 60_000 }, async () => {
    const src = history(12);
    const w = liveWorker();
    const head = text(src, "rev-parse", "HEAD");
    expect(await push(w, src, ZERO_OID, head, [])).toContain("ok refs/heads/main");
    sh(src, ["tag", "-a", "v1", "-m", "One", "HEAD~3"]);
    const tag = text(src, "rev-parse", "v1");
    const pack = new Uint8Array(sh(src, ["pack-objects", "--revs", "--stdout", "-q"], `${tag}\n^${head}\n`));
    const tagged = concat([pkt(`${ZERO_OID} ${tag} refs/tags/v1\0report-status\n`), FLUSH, pack]);
    expect(await (await w.call("/git-receive-pack", { method: "POST", body: tagged as BodyInit })).text()).toContain("ok refs/tags/v1");
    const bundle = new Uint8Array(await (await w.call("/api/bundle")).arrayBuffer());
    const dir = tmpDir();
    writeFileSync(join(dir, "repo.bundle"), bundle);
    sh(dir, ["clone", "-q", join(dir, "repo.bundle"), "out"]);
    expect(text(join(dir, "out"), "rev-parse", "HEAD")).toBe(head);
    expect(text(join(dir, "out"), "rev-parse", "v1")).toBe(tag);
    sh(join(dir, "out"), ["fsck", "--strict"]);
  });
});

describe("a fetch", () => {
  it("gets what the client lacks: thin on what it has when it asks, whole otherwise, and git takes either", { timeout: 60_000 }, async () => {
    const src = history(30);
    const w = liveWorker();
    const mid = text(src, "rev-parse", "HEAD~6");
    const head = text(src, "rev-parse", "HEAD");
    expect(await push(w, src, ZERO_OID, mid, [])).toContain("ok refs/heads/main");
    expect(await push(w, src, mid, head, [mid])).toContain("ok refs/heads/main");
    const client = gitTakes((await fetchPack(w, [mid])).pack).dir;
    const lacks = objectsOf(src, head, `^${mid}`);
    // Whole: stock git takes it on its own, and it holds all the client lacks, and not the commit it has.
    const whole = await fetchPack(w, [head], [mid]);
    const alone = gitTakes(whole.pack);
    for (const oid of lacks) expect(alone.oids.has(oid), oid).toBe(true);
    expect(alone.oids.has(mid)).toBe(false);
    // Thin when asked: whole once git adds what the client has.
    const thin = await fetchPack(w, [head], [mid], ["thin-pack"]);
    gitTakes(thin.pack, client);
    for (const oid of lacks) expect(text(client, "cat-file", "-t", oid)).toMatch(/commit|tree|blob/);
  });
});

/** An entry's header, a delta's sizes, an ofs-delta's distance back, a copy from the base. */
function header(kind: number, size: number): number[] {
  const out = [(kind << 4) | (size % 16)];
  for (let rest = Math.floor(size / 16); rest; rest = Math.floor(rest / 128)) {
    out[out.length - 1] |= 0x80;
    out.push(rest % 128);
  }
  return out;
}
const varint = (n: number) => {
  const out = [];
  for (; n >= 0x80; n = Math.floor(n / 128)) out.push((n % 128) | 0x80);
  return [...out, n];
};
const ofs = (n: number) => {
  const out = [n & 0x7f];
  for (n >>= 7; n; n >>= 7) out.unshift(0x80 | (--n & 0x7f));
  return out;
};
function copy(offset: number, length: number): number[] {
  let op = 0x80;
  const args: number[] = [];
  for (let b = 0; b < 4; b++) if ((offset >> (8 * b)) & 0xff) (op |= 1 << b), args.push((offset >> (8 * b)) & 0xff);
  for (let b = 0; b < 3; b++) if ((length >> (8 * b)) & 0xff) (op |= 0x10 << b), args.push((length >> (8 * b)) & 0xff);
  return [op, ...args];
}

/** A pack of a blob of `size` bytes and a chain of `n` deltas on it, each changing its last two bytes; each one's id. */
function chainPack(size: number, n: number): { pack: Uint8Array; ids: string[] } {
  let content = new Uint8Array(size).map((_, i) => i % 251);
  const ids = [blobId(content)];
  const entries: Uint8Array[] = [];
  let at = 12;
  let prev = 12;
  const put = (h: number[], data: Uint8Array) => {
    const e = concat([new Uint8Array(h), zlibSync(data)]);
    prev = at;
    at += e.byteLength;
    entries.push(e);
  };
  put(header(3, size), content);
  const ops: number[] = [];
  for (let o = 0; o < size - 2; o += 0x10000) ops.push(...copy(o, Math.min(0x10000, size - 2 - o)));
  for (let k = 0; k < n; k++) {
    const delta = new Uint8Array([...varint(size), ...varint(size), ...ops, 2, k & 0xff, k >> 8]);
    put([...header(6, delta.byteLength), ...ofs(at - prev)], delta);
    content = content.slice();
    content.set([k & 0xff, k >> 8], size - 2);
    ids.push(blobId(content));
  }
  const head = new Uint8Array([0x50, 0x41, 0x43, 0x4b, 0, 0, 0, 2, 0, 0, 0, 0]);
  new DataView(head.buffer).setUint32(8, n + 1);
  const body = concat([head, ...entries]);
  return { pack: concat([body, createHash("sha1").update(body).digest()]), ids };
}

describe("reading", () => {
  const budget = READ.budget;
  afterEach(() => void (READ.budget = budget));

  it("counts each chain rebuilt: the tip of a chain 400 deep (stored before DEPTH_MAX) past the budget is refused, within it made", async () => {
    // 400 deltas making 64 KB each: its tip makes all 400 again, 26 MB copied and more inflated.
    const { pack, ids } = chainPack(64 * 1024, 400);
    const db = new DatabaseSync(":memory:");
    const sql = sqlOf(db);
    const fs = new SqlFs(sql);
    await storedBefore(fs, pack);
    const tip = ids[ids.length - 1];
    const small = new PackObjects(sql, fs, (fn) => fn(), 16 * MB);
    expect(() => small.object(tip)).toThrow(ReadTooMuch);
    expect(small.spent).toBeLessThan(17 * MB);
    const store = new PackObjects(sql, fs);
    expect(blobId(store.object(tip).bytes)).toBe(tip);
    expect(store.spent).toBeGreaterThan(400 * 64 * 1024);
    // Through the app's call, a request's budget: refused with 413 and why; within it, the file. (The tip in a
    // commit on main, so a ref reaches it.)
    const commit = await (await GitRepo.open(fs, undefined, store)).commit({ branch: "main", message: "Tip", author: { name: "Ada", email: "ada@example.com" }, changes: new Map([["tip.bin", { oid: tip }]]) });
    const w = liveWorker(db);
    READ.budget = 16 * MB;
    const refused = await w.call(`/api/file?commit=${commit}&path=tip.bin`);
    expect(refused.status).toBe(413);
    expect(await refused.json()).toEqual({ error: "too-much", message: "this repository's objects are more work to read than one request may be" });
    READ.budget = budget;
    expect((await (await w.call(`/api/file?commit=${commit}&path=tip.bin`)).arrayBuffer()).byteLength).toBe(64 * 1024);
  });

  it("an object two packs hold is read from the one it's least deep in: a chain grown a push at a time stays a push deep; a thin push is refused", { timeout: 60_000 }, async () => {
    const w = liveWorker();
    const src = tmpDir();
    sh(src, ["init", "-q", "-b", "main"]);
    let from = ZERO_OID;
    const pushed: string[] = [];
    // 8 pushes of 10 commits each changing one 30 KB file, each a whole pack (a thin one is refused, AUI-483).
    const lines = Array.from({ length: 1000 }, (_, i) => `line ${i} ${"y".repeat(20)}`);
    for (let p = 0; p < 8; p++) {
      for (let c = 0; c < 10; c++) {
        lines[(p * 10 + c) * 7] = `changed ${p} ${c}`;
        writeFileSync(join(src, "f.txt"), lines.join("\n"));
        sh(src, ["add", "."]);
        sh(src, ["commit", "-q", "-m", `${p}.${c}`]);
      }
      const head = text(src, "rev-parse", "HEAD");
      if (pushed.length) {
        const thin = await push(w, src, from, head, pushed, "main", ["--thin"]);
        expect(thin).toContain("unpack a thin pack isn't taken here: push it whole (without --thin)");
        expect(thin).toContain("ng refs/heads/main unpacker error");
      }
      expect(await push(w, src, from, head, pushed, "main")).toContain("ok refs/heads/main");
      pushed.push((from = head));
    }
    expect(Number(w.rows(`SELECT MAX(depth) AS d FROM git_objects`)[0].d)).toBeLessThanOrEqual(10);
    expect(await (await w.call(`/api/file?commit=${from}&path=f.txt`)).text()).toBe(lines.join("\n"));
  });
});

/**
 * A pack of whole blobs `wholes`, then `base` whole and a delta on it making `base` `times` over (a blob whose size
 * only its delta's header says); each blob's id, the delta's last.
 */
function countPack(wholes: Uint8Array[], base: Uint8Array, times: number): { pack: Uint8Array; ids: string[] } {
  const entries: Uint8Array[] = [];
  let at = 12;
  const put = (h: number[], data: Uint8Array) => {
    const e = concat([new Uint8Array(h), zlibSync(data)]);
    at += e.byteLength;
    entries.push(e);
  };
  for (const w of wholes) put(header(3, w.byteLength), w);
  const baseAt = at;
  put(header(3, base.byteLength), base);
  const delta = new Uint8Array([...varint(base.byteLength), ...varint(base.byteLength * times), ...Array.from({ length: times }, () => copy(0, base.byteLength)).flat()]);
  put([...header(6, delta.byteLength), ...ofs(at - baseAt)], delta);
  const head = new Uint8Array([0x50, 0x41, 0x43, 0x4b, 0, 0, 0, 2, 0, 0, 0, 0]);
  new DataView(head.buffer).setUint32(8, wholes.length + 2);
  const body = concat([head, ...entries]);
  const made = new Uint8Array(base.byteLength * times);
  for (let k = 0; k < times; k++) made.set(base, k * base.byteLength);
  return { pack: concat([body, createHash("sha1").update(body).digest()]), ids: [...wholes.map(blobId), blobId(base), blobId(made)] };
}

describe("a commit's lines counted on the server (AUI-766)", () => {
  it("stops at the file that would pass COUNT_MAX, refused on its size (its header, or its delta's) before it's made", async () => {
    const enc = (t: string) => new TextEncoder().encode(t);
    const lines = (word: string, bytes: number) => enc(`${word}\n`.repeat(Math.ceil(bytes / (word.length + 1))).slice(0, bytes));
    // 15 text files of 2 MB fill COUNT_MAX to under 2 MB from its end; then a 2 MB file, whole or a delta, crosses it.
    const wholes = Array.from({ length: 16 }, (_, k) => lines(`line of file ${k}`, 2 * MB));
    const base = lines("base line", 1024);
    const { pack, ids } = countPack(wholes, base, 2048);
    const db = new DatabaseSync(":memory:");
    const sql = sqlOf(db);
    const fs = new SqlFs(sql);
    await storedBefore(fs, pack);
    const store = new PackObjects(sql, fs);
    const repo = await GitRepo.open(fs, undefined, store);
    const ada = { name: "Ada", email: "ada@example.com" };
    const files = (crossing: string) => new Map([...ids.slice(0, 15).map((oid, k) => [`a${String(k).padStart(2, "0")}.txt`, { oid }] as const), ["b.txt", { oid: crossing }], ["c.txt", { oid: ids[16] }]]);
    const made = vi.spyOn(EntryReader.prototype, "inflate");
    const applied = vi.spyOn(EntryReader.prototype, "apply");
    const read = vi.spyOn(store, "readUpTo");
    try {
      for (const [crossing, how] of [[ids[15], "whole"], [ids[17], "a delta"]] as const) {
        const c = await repo.commit({ branch: how === "whole" ? "w" : "d", message: how, author: ada, changes: files(crossing) });
        made.mockClear();
        applied.mockClear();
        read.mockClear();
        const changes = await repo.changesIn(c);
        expect(changes.filter((f) => f.path.startsWith("a")).every((f) => f.add! > 100_000 && f.del === 0)).toBe(true);
        expect(changes.find((f) => f.path === "b.txt")!.add).toBeUndefined();
        // Nothing read after it: the small file past it is left uncounted too.
        expect(changes.find((f) => f.path === "c.txt")!.add).toBeUndefined();
        // What was made stayed within COUNT_MAX: the crossing blob was never inflated or applied.
        const results = await Promise.all(read.mock.results.map((r) => r.value as Promise<Uint8Array | undefined>));
        expect(results.reduce((n, b) => n + (b ? b.byteLength + OBJECT_COST : 0), 0)).toBeLessThanOrEqual(COUNT_MAX);
        expect(made.mock.calls.filter(([, , size]) => size === 2 * MB)).toHaveLength(15);
        expect(applied).not.toHaveBeenCalled();
      }
      // The delta was refused on its size alone: it's made whole when asked for without a limit.
      expect(blobId((await store.readUpTo(ids[17]!, Infinity))!)).toBe(ids[17]);
    } finally {
      made.mockRestore();
      applied.mockRestore();
      read.mockRestore();
    }
  });
});

describe("what no ref reaches (from the review of AUI-449)", () => {
  it("a deleted branch's commit and secret blob, wanted by id or asked for by the app: refused; what a ref reaches, served", { timeout: 60_000 }, async () => {
    const src = history(5);
    const w = liveWorker();
    const head = text(src, "rev-parse", "HEAD");
    expect(await push(w, src, ZERO_OID, head, [])).toContain("ok refs/heads/main");
    sh(src, ["checkout", "-q", "-b", "oops"]);
    writeFileSync(join(src, "secret.txt"), `token ${randomBytes(16).toString("hex")}\n`);
    sh(src, ["add", "."]);
    sh(src, ["commit", "-q", "-m", "oops"]);
    const oops = text(src, "rev-parse", "HEAD");
    const secret = text(src, "rev-parse", "HEAD:secret.txt");
    expect(await push(w, src, ZERO_OID, oops, [head], "oops")).toContain("ok refs/heads/oops");
    expect(await push(w, src, oops, ZERO_OID, [], "oops")).toContain("ok refs/heads/oops");
    // By git, by id: git's "not our ref".
    for (const want of [oops, secret]) expect((await fetchPack(w, [want], [head])).said).toContain(`ERR upload-pack: not our ref ${want}`);
    // By the app's calls about that commit, or that blob.
    for (const path of [`/api/blob/${secret}?commit=${oops}`, `/api/file?commit=${oops}&path=secret.txt`, `/api/commit/${oops}`, `/api/changes/${oops}`, `/api/tree?commit=${oops}`, `/api/last?commit=${oops}`]) {
      expect((await w.call(path)).status, path).toBe(404);
    }
    expect((await w.call(`/api/blob/${secret}`)).status).toBe(400);
    expect((await w.call("/api/branch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "back", from: oops }) })).status).toBe(404);
    // A commit main reaches but isn't its tip: wanted, and asked about, as before.
    const older = text(src, "rev-parse", "main~2");
    const got = gitTakes((await fetchPack(w, [older])).pack);
    expect(got.oids).toEqual(objectsOf(src, older));
    expect((await w.call(`/api/commit/${older}`)).status).toBe(200);
    const change = ((await (await w.call(`/api/changes/${head}`)).json()) as { after?: string }[]).find((c) => c.after)!;
    expect((await w.call(`/api/blob/${change.after}?commit=${head}`)).status).toBe(200);
    // A blob of a commit main reaches, but not one of its changes: refused (the commit names what may be read).
    expect((await w.call(`/api/blob/${secret}?commit=${head}`)).status).toBe(404);
  });
});

describe("the read budget, a request's own (from the review of AUI-449)", () => {
  const was = READ.budget;
  afterEach(() => void (READ.budget = was));

  it("a clone past it is refused in git's words, the next one too (not a 500), requests between its reads don't start it again", { timeout: 60_000 }, async () => {
    const dir = tmpDir();
    sh(dir, ["init", "-q", "-b", "main"]);
    for (let c = 0; c < 20; c++) {
      writeFileSync(join(dir, `r${c}.bin`), randomBytes(200 * 1024));
      sh(dir, ["add", "."]);
      sh(dir, ["commit", "-q", "-m", `c${c}`]);
    }
    const head = text(dir, "rev-parse", "HEAD");
    const w = liveWorker();
    expect(await push(w, dir, ZERO_OID, head, [])).toContain("ok refs/heads/main");
    // A pack of 4 MB, some 32 MB of budget to send.
    READ.budget = 16 * MB;
    const clone = async (between: boolean) => {
      const body = concat([pkt("command=fetch\n"), DELIM, pkt(`want ${head}\n`), pkt("done\n"), FLUSH]);
      const res = await w.call("/git-upload-pack", { method: "POST", body: body as BodyInit });
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const parts: Uint8Array[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        if (between) await (await w.call("/api/refs")).text();
      }
      return new TextDecoder().decode(concat(parts));
    };
    for (const between of [false, false, true]) expect(await clone(between)).toContain("this repository's objects are more work to read than one request may be");
    READ.budget = was;
    expect(await clone(true)).not.toContain("more work to read");
    expect(gitTakes((await fetchPack(w, [head])).pack).oids).toEqual(objectsOf(dir, head));
  });
});

describe("a clone of many objects (from the review of AUI-449)", () => {
  const was = { ...FETCH };
  afterEach(() => Object.assign(FETCH, was));

  it("holds under 10 MB for 40k objects while they're worked out and sent, and past FETCH.objects is refused in git's words", { timeout: 120_000 }, async () => {
    // The review's: 300k tiny commits took 7.7 s and held 178 MB more, the walk's sets of hex ids some 600 bytes a commit.
    const { w, dir, head } = await tiny(40_000);
    // What's alive past what was before, less what the isolate's caches (bounded on their own) took on meanwhile and
    // the answer this test has taken in so far.
    let taken = 0;
    const alive = () => process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers - keptBytes() - taken;
    let peak = 0;
    const look = () => {
      gc();
      peak = Math.max(peak, alive() - base);
    };
    gc();
    const base = alive();
    const digest = Sha1.prototype.update;
    let calls = 0;
    Sha1.prototype.update = function (this: Sha1, data: Uint8Array) {
      if (++calls % 4 === 0) look();
      return digest.call(this, data);
    };
    const takeIn = async (res: Response) => {
      const parts: Uint8Array[] = [];
      for (const reader = res.body!.getReader(); ; ) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        taken += value.byteLength;
        look();
      }
      return concat(parts);
    };
    let got: Awaited<ReturnType<typeof fetchPack>>;
    const t = performance.now();
    try {
      got = await fetchPack(w, [head], [], [], takeIn);
    } finally {
      Sha1.prototype.update = digest;
    }
    const ms = Math.round(performance.now() - t);
    console.log(`40k commits: clone ${ms} ms (${(taken / MB).toFixed(1)} MB), ${(peak / MB).toFixed(1)} MB more alive at most`);
    // The 40k objects' plan (the walk's ids some 50 bytes an object) and what's being sent, made 256 KB at a time:
    // some 6 MB here. Left out: the store's kept parts and objects (at most 24 MB) and the answer as this test keeps it.
    expect(peak).toBeLessThan(10 * MB);
    expect(gitTakes(got.pack).oids).toEqual(objectsOf(dir, head));
    FETCH.objects = 10_000;
    expect((await fetchPack(w, [head])).said).toContain("ERR this fetch would send more than 10000 objects: fetch a branch at a time");
  });
});

/** A push that only makes a ref: refs/tags/`name` at `at`, an empty pack. git's report. */
async function refPush(w: Worker, name: string, at: string) {
  const head = Uint8Array.from([0x50, 0x41, 0x43, 0x4b, 0, 0, 0, 2, 0, 0, 0, 0]);
  const empty = concat([head, createHash("sha1").update(head).digest()]);
  const body = concat([pkt(`${ZERO_OID} ${at} refs/tags/${name}\0report-status\n`), FLUSH, empty]);
  return (await w.call("/git-receive-pack", { method: "POST", body: body as BodyInit })).text();
}

describe("what the refs reach, kept in the repository as they move (from the reviews of AUI-449)", () => {
  const was = { budget: READ.budget, checkpoint: CHECKPOINT.rows, heavy: { ...HEAVY } };
  afterEach(() => {
    vi.restoreAllMocks();
    READ.budget = was.budget;
    CHECKPOINT.rows = was.checkpoint;
    Object.assign(HEAVY, was.heavy);
  });
  /** A question about `oid`: the root folder at it. Its status, how many objects it read, and how long it took. */
  const ask = async (w: Worker, oid: string) => {
    const reads = vi.spyOn(PackObjects.prototype, "object");
    const before = reads.mock.calls.length;
    const t = performance.now();
    const res = await w.call(`/api/tree?commit=${oid}`);
    await res.text();
    return { status: res.status, read: reads.mock.calls.length - before, ms: performance.now() - t };
  };
  /** What a question that's a row looked up reads: the commit and its root folder, never a walk of the history. */
  const ROW = 2;
  const most = (rs: { ms: number }[]) => Math.max(...rs.map((r) => r.ms)).toFixed(1);
  /** What the set has left: rows to walk, and to take out. */
  const left = (w: Worker) => {
    const r = w.rows(`SELECT COALESCE(SUM(walked = 0), 0) AS todo, COALESCE(SUM(refs = 0), 0) AS gone FROM git_reached`)[0];
    return { todo: Number(r.todo), gone: Number(r.gone) };
  };
  /** A push of ref commands alone ([from, to, ref], an empty pack if any makes or moves a ref): whether each is ok, and how long it took. */
  const refsPush = async (w: Worker, cmds: [string, string, string][]) => {
    const head = Uint8Array.from([0x50, 0x41, 0x43, 0x4b, 0, 0, 0, 2, 0, 0, 0, 0]);
    const empty = concat([head, createHash("sha1").update(head).digest()]);
    const lines = cmds.map(([from, to, ref], i) => pkt(`${from} ${to} ${ref}${i === 0 ? "\0report-status delete-refs" : ""}\n`));
    const t = performance.now();
    const said = await (await w.call("/git-receive-pack", { method: "POST", body: concat([...lines, FLUSH, ...(cmds.some(([, to]) => to !== ZERO_OID) ? [empty] : [])]) as BodyInit })).text();
    return { ok: cmds.every(([, , ref]) => said.includes(`ok ${ref}`)), ms: performance.now() - t };
  };

  it("a question about a commit is a row looked up: an id that's no commit, one no ref reaches (by the app or by git), the deepest; a deleted ref's walk is its push's", { timeout: 300_000 }, async () => {
    // The review's P4: of 250k commits, GET /api/tree?commit=<an id> walked them all each time, 2.75 s, as often and as
    // many at once as anyone asked; a git want of a commit no ref reaches, the same. (COMMITS=250000 for the review's.)
    const N = Number(process.env.COMMITS ?? 100_000);
    const { w, dir, head, revs } = await tiny(N);
    const side = text(dir, "commit-tree", `${head}^{tree}`, "-p", revs[N >> 1], "-m", "side");
    expect(await push(w, dir, ZERO_OID, side, [head], "side")).toContain("ok refs/heads/side");
    // A ref deleted: what only it reached (its one commit) is taken out, in the push's turn.
    let t = performance.now();
    expect(await push(w, dir, side, ZERO_OID, [], "side")).toContain("ok refs/heads/side");
    const deletion = performance.now() - t;
    // Whole once the push is done: nothing left to walk or take out.
    expect(left(w)).toEqual({ todo: 0, gone: 0 });
    const reads = vi.spyOn(PackObjects.prototype, "object");
    const randoms = [];
    for (let k = 0; k < 3; k++) randoms.push(await ask(w, randomBytes(20).toString("hex")));
    expect(randoms.map((r) => r.status)).toEqual([404, 404, 404]);
    const atOnce = await Promise.all(Array.from({ length: 8 }, () => ask(w, side)));
    expect(atOnce.map((r) => r.status)).toEqual(Array(8).fill(404));
    const again = [];
    for (let k = 0; k < 3; k++) again.push(await ask(w, side));
    expect(again.map((r) => r.status)).toEqual([404, 404, 404]);
    t = performance.now();
    expect((await fetchPack(w, [side], [head])).said).toContain(`ERR upload-pack: not our ref ${side}`);
    const byGit = performance.now() - t;
    // Not one object read for any of them: no walk.
    expect(reads).not.toHaveBeenCalled();
    const deepest = await ask(w, revs[0]);
    expect(deepest.status).toBe(200);
    expect(deepest.read).toBeLessThanOrEqual(ROW);
    console.log(
      `${N} commits: an id that's no commit ${most(randoms)} ms at most; a commit no ref reaches, 8 at once ${most(atOnce)} ms at most, then ${most(again)} ms (git: ${byGit.toFixed(1)} ms); the deepest commit ${deepest.ms.toFixed(1)} ms; the push deleting a ref, what it took out included: ${deletion.toFixed(0)} ms`,
    );
    // The refs move again: what they reach moves with them.
    expect(await push(w, dir, ZERO_OID, side, [head], "back")).toContain("ok refs/heads/back");
    expect((await ask(w, side)).status).toBe(200);
    expect(await push(w, dir, side, ZERO_OID, [], "back")).toContain("ok refs/heads/back");
    expect((await ask(w, side)).status).toBe(404);
  });

  it("a push that only makes a ref, at a commit the refs reach already, walks nothing: the next question is a row too", { timeout: 300_000 }, async () => {
    // The review's F1: a tag pushed at an old commit (1 ms, an empty pack) made the next question walk the whole history.
    const N = Number(process.env.COMMITS ?? 100_000);
    const { w, revs } = await tiny(N);
    const first = await ask(w, revs[0]);
    expect(first).toMatchObject({ status: 200 });
    const after: { push: number; ms: number; read: number }[] = [];
    for (let k = 0; k < 3; k++) {
      const t = performance.now();
      expect(await refPush(w, `t${k}`, revs[1000 + k])).toContain(`ok refs/tags/t${k}`);
      const pushed = performance.now() - t;
      const r = await ask(w, revs[0]);
      expect(r.status).toBe(200);
      after.push({ push: pushed, ms: r.ms, read: r.read });
    }
    for (const r of [first, ...after]) expect(r.read).toBeLessThanOrEqual(ROW);
    console.log(`${N} commits: the oldest commit ${first.ms.toFixed(1)} ms; after each ref-only push (${after.map((r) => r.push.toFixed(0)).join(", ")} ms): ${after.map((r) => r.ms.toFixed(1)).join(", ")} ms`);
  });

  it("each repository's set is its own, in its own SQLite: two large ones asked in turn, or after a restart, are each a row", { timeout: 300_000 }, async () => {
    // The review's F2: two histories of 265k commits evicted each other's walk from the isolate's 16 MB, so each
    // question about an old commit walked again. (COMMITS2=265000 for the review's.)
    const N = Number(process.env.COMMITS2 ?? 60_000);
    const a = await tiny(N);
    const b = await tiny(N + 1);
    const asked: { ms: number; read: number }[] = [];
    for (let k = 0; k < 3; k++) {
      for (const r of [await ask(a.w, a.revs[0]), await ask(b.w, b.revs[0])]) {
        expect(r.status).toBe(200);
        asked.push(r);
      }
    }
    // A LiveWorker started again, on the same SQLite: the set is there.
    const restarted = await ask(liveWorker(a.w.db), a.revs[0]);
    expect(restarted.status).toBe(200);
    for (const r of [...asked, restarted]) expect(r.read).toBeLessThanOrEqual(ROW);
    console.log(`two histories of ${N} commits: their oldest commits, asked in turn, ${most(asked)} ms at most; after a restart ${restarted.ms.toFixed(1)} ms`);
  });

  it("a repository from before the set (or from 0.0.14's): its first questions build it in a turn at the gate, in parts, each within its request's budget", { timeout: 300_000 }, async () => {
    const N = 20_000;
    const { w, dir, revs } = await tiny(N);
    // As a repository was before the set was kept, with 0.0.14's tables for it.
    w.db.exec("DELETE FROM git_reached; DELETE FROM git_reached_state");
    w.db.exec("CREATE TABLE git_reach (oid BLOB PRIMARY KEY, gen INTEGER NOT NULL) WITHOUT ROWID; CREATE TABLE git_reach_todo (oid BLOB PRIMARY KEY) WITHOUT ROWID; CREATE TABLE git_reach_state (one INTEGER PRIMARY KEY)");
    const again = liveWorker(w.db);
    expect(w.rows(`SELECT name FROM sqlite_master WHERE name LIKE 'git_reach\\_%' ESCAPE '\\' OR name = 'git_reach'`)).toEqual([]);
    // A walk takes its turn: while another holds the gate, the question is told the server is busy.
    HEAVY.waitMs = 100;
    const release = (await heavy.enter("someone"))!;
    try {
      expect((await again.call(`/api/tree?commit=${revs[0]}`)).status).toBe(503);
    } finally {
      release();
    }
    // A request's budget walks some 1600 of these commits: each question goes on from where the last stopped.
    READ.budget = 128 * MB;
    CHECKPOINT.rows = 1000;
    const statuses: number[] = [];
    for (let k = 0; k < 30 && statuses.at(-1) !== 200; k++) statuses.push((await again.call(`/api/tree?commit=${revs[0]}`)).status);
    expect(statuses.at(-1)).toBe(200);
    expect(statuses.length).toBeGreaterThan(2);
    expect(new Set(statuses.slice(0, -1))).toEqual(new Set([503]));
    // Whole: every commit walked, each held once (by its child, the tip by main), nothing left.
    expect(w.rows(`SELECT COUNT(*) AS n, MIN(refs) AS least, MAX(refs) AS most, SUM(walked) AS walked FROM git_reached`)[0]).toEqual({ n: N, least: 1, most: 1, walked: N });
    expect(new Set(w.rows(`SELECT oid FROM git_reached`).map((r) => Buffer.from(r.oid as Uint8Array).toString("hex")))).toEqual(new Set(text(dir, "rev-list", "main").split("\n")));
    console.log(`${N} commits from before the set: ${statuses.length - 1} questions told to ask again, then answered`);
  });

  it("a ref deleted or moved away takes out only what no ref reaches now: a tag at an old commit, a branch at main or behind it, nothing; a force-push, what it dropped", { timeout: 300_000 }, async () => {
    // The review's R1: deleting any ref not at another's tip found the set again whole, in the push (250k commits: 3.3 s,
    // and 0.58 s more at the next question); a merged branch one commit behind main, 3.4 s. (COMMITS=250000 for those.)
    const N = Number(process.env.COMMITS ?? 100_000);
    const { w, revs, head } = await tiny(N);
    const reads = vi.spyOn(PackObjects.prototype, "object");
    const pushes: Record<string, number> = {};
    const moved = async (what: string, cmds: [string, string, string][], read: number) => {
      reads.mockClear();
      const r = await refsPush(w, cmds);
      expect(r.ok, what).toBe(true);
      expect(reads.mock.calls.length, what).toBe(read);
      expect(left(w), what).toEqual({ todo: 0, gone: 0 });
      const oldest = await ask(w, revs[0]);
      expect(oldest.status, what).toBe(200);
      expect(oldest.read, what).toBeLessThanOrEqual(ROW);
      pushes[what] = r.ms;
    };
    const old = revs[1000];
    await moved("a tag at an old commit made", [[ZERO_OID, old, "refs/tags/t"]], 0);
    await moved("deleted", [[old, ZERO_OID, "refs/tags/t"]], 0);
    await moved("a branch at main made", [[ZERO_OID, head, "refs/heads/pr"]], 0);
    await moved("deleted ", [[head, ZERO_OID, "refs/heads/pr"]], 0);
    const behind = revs[N - 2];
    await moved("a branch one behind main made", [[ZERO_OID, behind, "refs/heads/pr2"]], 0);
    await moved("deleted  ", [[behind, ZERO_OID, "refs/heads/pr2"]], 0);
    // main forced back 10 commits: those 10 are read (to let go of their parents) and taken out; then forward again.
    const back = revs[N - 11];
    await moved("main forced back 10", [[head, back, "refs/heads/main"]], 10);
    for (const gone of revs.slice(N - 10)) expect((await ask(w, gone)).status).toBe(404);
    expect((await ask(w, revs[N - 12])).status).toBe(200);
    await moved("and forward again", [[back, head, "refs/heads/main"]], 10);
    for (const back of revs.slice(N - 10)) expect((await ask(w, back)).status).toBe(200);
    for (const ms of Object.values(pushes)) expect(ms).toBeLessThan(250);
    console.log(`${N} commits, each push and its set brought up to date: ${Object.entries(pushes).map(([what, ms]) => `${what.trim()} ${ms.toFixed(0)} ms`).join("; ")}`);
  });

  it("pushes while the set is still being made go on with it, never start it over", { timeout: 300_000 }, async () => {
    // The review's R2: any push during an unfinished walk started a new one, so pushes back to back could keep it from
    // ever finishing.
    const N = 20_000;
    const { w, dir, revs } = await tiny(N);
    w.db.exec("DELETE FROM git_reached; DELETE FROM git_reached_state");
    const again = liveWorker(w.db);
    // A request's budget walks some 1600 of these commits.
    READ.budget = 128 * MB;
    CHECKPOINT.rows = 1000;
    const walked = () => Number(w.rows(`SELECT COALESCE(SUM(walked), 0) AS n FROM git_reached`)[0].n);
    const seen: number[] = [];
    let head = revs[N - 1];
    for (let k = 0; k < 30; k++) {
      // A fast-forward of one new commit, then a tag at an old commit made, then deleted: each moves the refs.
      const next = text(dir, "commit-tree", `${head}^{tree}`, "-p", head, "-m", `next ${k}`);
      expect(await push(again, dir, head, next, [head])).toContain("ok refs/heads/main");
      head = next;
      expect((await refsPush(again, [[ZERO_OID, revs[k], `refs/tags/t${k}`]])).ok).toBe(true);
      expect((await refsPush(again, [[revs[k], ZERO_OID, `refs/tags/t${k}`]])).ok).toBe(true);
      seen.push(walked());
      if (!left(w).todo) break;
    }
    // Each push went on from the one before: what's walked only grows, until it's all of it.
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1]);
    expect(left(w)).toEqual({ todo: 0, gone: 0 });
    expect(seen.at(-1)).toBe(N + seen.length);
    expect((await ask(again, revs[0])).status).toBe(200);
    console.log(`${N} commits from before the set, three pushes at a time: walked ${seen.join(", ")}`);
  });

  it("a ref's move cut off between holding its new commit and letting go of its old one counts neither: the next counts each once", { timeout: 60_000 }, async () => {
    // The review's nit on #150: the refs' holds went in before the refs they're of; cut off between, they were written
    // under the old refs and counted again next time, one too many, and a commit no ref reaches answered yes.
    const src = history(3);
    const w = liveWorker();
    const head = text(src, "rev-parse", "HEAD");
    expect(await push(w, src, ZERO_OID, head, [])).toContain("ok refs/heads/main");
    const [x, y] = ["x", "y"].map((m) => text(src, "commit-tree", `${head}^{tree}`, "-p", head, "-m", m));
    expect(await push(w, src, ZERO_OID, x, [head], "c")).toContain("ok refs/heads/c");
    // c moved from x to y, its push's work cut off at the second row it looks up: y's (held), then x's (to let go).
    const prepare = w.db.prepare.bind(w.db);
    let looked = 0;
    (w.db as unknown as { prepare: unknown }).prepare = (q: string) => {
      if (/^SELECT refs, walked FROM git_reached/.test(q) && ++looked === 2) throw new Error("cut off");
      return prepare(q);
    };
    try {
      expect(await push(w, src, x, y, [head], "c")).toContain("ok refs/heads/c");
    } finally {
      (w.db as unknown as { prepare: unknown }).prepare = prepare;
    }
    expect(looked).toBeGreaterThanOrEqual(2);
    // The next question brings it up to date: y held once, x taken out; c deleted, y (c's alone) goes too.
    expect((await w.call(`/api/commit/${x}`)).status).toBe(404);
    expect((await w.call(`/api/commit/${y}`)).status).toBe(200);
    expect(w.rows(`SELECT refs FROM git_reached WHERE oid = x'${y}'`)).toEqual([{ refs: 1 }]);
    expect(await push(w, src, y, ZERO_OID, [], "c")).toContain("ok refs/heads/c");
    expect((await w.call(`/api/commit/${y}`)).status).toBe(404);
    expect((await w.call(`/api/commit/${head}`)).status).toBe(200);
  });

  it("never answers wrong while refs are made, moved back and forth and deleted, the set made in parts", { timeout: 300_000 }, async () => {
    // A history with merges, made by fast-import: each commit on one of the last few, a quarter of them merges.
    let seed = 449;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    const dir = tmpDir();
    sh(dir, ["init", "-q", "-b", "main"]);
    const lines: string[] = ["blob", "mark :1", "data 2", "x", ""];
    const n = 150;
    for (let c = 0; c < n; c++) {
      lines.push("commit refs/heads/all", `mark :${c + 2}`, `committer A <a@x> ${1_700_000_000 + c} +0000`, `data ${String(c).length}`, String(c));
      if (c === 0) lines.push("M 100644 :1 f");
      else {
        const from = c + 1 - rnd(Math.min(c, 6));
        lines.push(`from :${from}`);
        const merge = 2 + rnd(c);
        if (c > 2 && rnd(4) === 0 && merge !== from) lines.push(`merge :${merge}`);
      }
      lines.push("");
    }
    sh(dir, ["fast-import", "--quiet", `--export-marks=${join(dir, "marks")}`], lines.join("\n"));
    const commits = readFileSync(join(dir, "marks"), "utf8")
      .trim()
      .split("\n")
      .map((l) => l.split(" "))
      .filter(([mark]) => mark !== ":1")
      .map(([, oid]) => oid);
    expect(commits).toHaveLength(n);
    // Every commit stored; main at the last. From here, half the time, a budget that walks some 12 commits a request.
    const w = liveWorker();
    CHECKPOINT.rows = 7;
    READ.budget = 1 * MB;
    const pack = new Uint8Array(sh(dir, ["pack-objects", "--revs", "--stdout", "-q"], `${commits.join("\n")}\n`));
    const body = concat([pkt(`${ZERO_OID} ${commits[n - 1]} refs/heads/main\0report-status delete-refs\n`), FLUSH, pack]);
    expect(await (await w.call("/git-receive-pack", { method: "POST", body: body as BodyInit })).text()).toContain("ok refs/heads/main");
    const refs = new Map<string, string>([["refs/heads/main", commits[n - 1]]]);
    // Then the refs move every way.
    let wrong = 0;
    let asked = 0;
    let again = 0;
    const ops = 40;
    for (let op = 0; op < ops; op++) {
      READ.budget = op % 2 ? was.budget : 1 * MB;
      const names = [...refs.keys()].filter((r) => r !== "refs/heads/main");
      const kind = rnd(3);
      const at = commits[rnd(n)];
      let cmd: [string, string, string];
      if (kind === 0 || !names.length) cmd = [ZERO_OID, at, `refs/${rnd(2) ? "heads/b" : "tags/t"}${op}`];
      else if (kind === 1) {
        const ref = names[rnd(names.length)];
        cmd = [refs.get(ref)!, ZERO_OID, ref];
      } else {
        const ref = rnd(3) ? names[rnd(names.length)] : "refs/heads/main";
        cmd = [refs.get(ref)!, at, ref];
      }
      expect((await refsPush(w, [cmd])).ok, cmd.join(" ")).toBe(true);
      if (cmd[1] === ZERO_OID) refs.delete(cmd[2]);
      else refs.set(cmd[2], cmd[1]);
      const reached = new Set(text(dir, "rev-list", ...new Set(refs.values())).split("\n"));
      for (const c of commits) {
        let status = 503;
        for (let k = 0; k < 60 && status === 503; k++, again += status === 503 ? 1 : 0) status = (await w.call(`/api/commit/${c}`)).status;
        asked++;
        if (status !== (reached.has(c) ? 200 : 404)) wrong++;
      }
    }
    expect(wrong).toBe(0);
    expect(again).toBeGreaterThan(0);
    console.log(`${n} commits with merges, ${ops} ref moves: ${asked} questions answered right, ${again} told to ask again first`);
  });
});

describe("the walk of a fetch (from the review of AUI-449)", () => {
  it("of a history with merges and clocks that run backwards: what the client ends with is whole, thin or not", { timeout: 120_000 }, async () => {
    const dir = tmpDir();
    sh(dir, ["init", "-q", "-b", "main"]);
    let t = 1_700_000_000;
    const commit = (msg: string, when: number) => {
      writeFileSync(join(dir, `f${msg.length % 7}.txt`), `${msg}\n${"z".repeat((msg.length * 37) % 500)}\n`);
      execFileSync("mkdir", ["-p", join(dir, `dir${msg.length % 3}`)]);
      writeFileSync(join(dir, `dir${msg.length % 3}/g.txt`), `${msg} in a folder\n`);
      sh(dir, ["add", "."]);
      execFileSync("git", ["commit", "-q", "-m", msg], { cwd: dir, env: { ...GIT_ENV, GIT_AUTHOR_DATE: `${when} +0000`, GIT_COMMITTER_DATE: `${when} +0000` } });
    };
    for (let i = 0; i < 30; i++) commit(`main ${i}`, (t += 100));
    sh(dir, ["checkout", "-q", "-b", "side", "HEAD~15"]);
    // The side branch's clocks run backwards: each commit older than its parent.
    for (let i = 0; i < 10; i++) commit(`side ${i} ${"q".repeat(i)}`, 1_600_000_000 - i * 1000);
    sh(dir, ["checkout", "-q", "main"]);
    execFileSync("git", ["merge", "-q", "--no-edit", "-X", "theirs", "side"], { cwd: dir, env: { ...GIT_ENV, GIT_COMMITTER_DATE: `${(t += 100)} +0000` } });
    for (let i = 0; i < 5; i++) commit(`after ${i}`, (t += 100));
    const head = text(dir, "rev-parse", "HEAD");
    const w = liveWorker();
    expect(await push(w, dir, ZERO_OID, head, [])).toContain("ok refs/heads/main");
    for (const old of ["HEAD~6", "side", "side~5"]) {
      const oldId = text(dir, "rev-parse", old);
      for (const thin of [false, true]) {
        const into = tmpDir();
        sh(into, ["init", "-q", "--bare"]);
        sh(into, ["fetch", "-q", dir, `${oldId}:refs/heads/old`]);
        gitTakes((await fetchPack(w, [head], [oldId], thin ? ["thin-pack"] : [])).pack, into);
        sh(into, ["update-ref", "refs/heads/main", head]);
        sh(into, ["fsck", "--no-dangling", "--connectivity-only"]);
      }
    }
  });

  it("a pushed commit whose parent isn't stored, and a client that has a commit on that parent too: the fetch goes on", { timeout: 60_000 }, async () => {
    // The review's: the edge's parent read as known when it was never read, and the fetch crashed.
    const dir = tmpDir();
    sh(dir, ["init", "-q", "-b", "main"]);
    writeFileSync(join(dir, "p.txt"), "p\n");
    sh(dir, ["add", "."]);
    sh(dir, ["commit", "-q", "-m", "P"]);
    const p = text(dir, "rev-parse", "HEAD");
    writeFileSync(join(dir, "a.txt"), "a\n");
    sh(dir, ["add", "."]);
    sh(dir, ["commit", "-q", "-m", "A"]);
    const a = text(dir, "rev-parse", "HEAD");
    sh(dir, ["checkout", "-q", "-b", "c", p]);
    writeFileSync(join(dir, "c.txt"), "c\n");
    sh(dir, ["add", "."]);
    sh(dir, ["commit", "-q", "-m", "C"]);
    const c = text(dir, "rev-parse", "HEAD");
    // A and C pushed without P (a shallow repository's push).
    const w = liveWorker();
    expect(await push(w, dir, ZERO_OID, a, [p], "a")).toContain("ok refs/heads/a");
    expect(await push(w, dir, ZERO_OID, c, [p, a], "c")).toContain("ok refs/heads/c");
    const got = await fetchPack(w, [c], [a]);
    expect(got.error).toBe("");
    expect(got.progress).toMatch(/codestorage: \d+ objects/);
  });
});

describe("types of rows made from an index (from the review of AUI-449)", () => {
  const was = { ...TYPE_FILL };
  afterEach(() => Object.assign(TYPE_FILL, was));

  it("are filled in a few at a time, each request a few more, until none is left", { timeout: 60_000 }, async () => {
    // A thin pack's ref-deltas on objects of a pack before it, both stored before the store: their types come from
    // the first pack's rows, one level of each chain a step.
    const src = history(20);
    const head = text(src, "rev-parse", "HEAD");
    const db = new DatabaseSync(":memory:");
    const fs = new SqlFs(sqlOf(db));
    await GitRepo.open(fs);
    const base = await storedBefore(fs, new Uint8Array(sh(src, ["pack-objects", "--revs", "--stdout", "-q", "--delta-base-offset"], `${head}~8\n`)));
    await storedBefore(fs, new Uint8Array(sh(src, ["pack-objects", "--revs", "--stdout", "-q", "--thin"], `${head}\n^${head}~8\n`)), base);
    fs.writeSync(`${GITDIR}/refs/heads/main`, `${head}\n`);
    Object.assign(TYPE_FILL, { step: 1, steps: 1 });
    const w = liveWorker(db);
    const untyped = () => Number(w.rows(`SELECT COUNT(*) AS n FROM git_objects WHERE type IS NULL`)[0].n);
    expect(await (await w.call(`/api/file?commit=${head}&path=file1.txt`)).text()).toBe(readFileSync(join(src, "file1.txt"), "utf8"));
    const left = untyped();
    expect(left).toBeGreaterThan(0);
    for (let i = 0; i < 200 && untyped(); i++) await (await w.call("/api/refs")).text();
    expect(untyped()).toBe(0);
    expect(left).toBeGreaterThan(1);
  });
});

describe("Sha1", () => {
  it("is SHA-1, a part at a time", () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 100_000]) {
      const b = new Uint8Array(randomBytes(n));
      for (const step of [1, 37, 64, 4096]) {
        const s = new Sha1();
        for (let at = 0; at < n; at += step) s.update(b.subarray(at, at + step));
        expect(Buffer.from(s.digest()).toString("hex"), `${n} by ${step}`).toBe(createHash("sha1").update(b).digest("hex"));
      }
    }
  });
});
