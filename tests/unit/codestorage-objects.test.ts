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
import { zlibSync } from "fflate";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { HEAVY, heavy } from "../../apps/codestorage/backend/gate";
import { PackObjects, READ, ReadTooMuch } from "../../apps/codestorage/backend/objects";
import { Sha1 } from "../../apps/codestorage/backend/sha1";
import { concat, DELIM, FLUSH, pkt, readLines } from "../../apps/codestorage/backend/smart-http";
import { SqlFs, type Sql } from "../../apps/codestorage/backend/sqlfs";
import { GITDIR, Repo as GitRepo, ZERO_OID } from "../../apps/codestorage/src/git";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
const { Repo } = await import("../../apps/codestorage/backend/index");

const MB = 1024 * 1024;
const PACKS = `${GITDIR}/objects/pack`;
const tmp: string[] = [];
const tmpDir = () => {
  const d = mkdtempSync(join(tmpdir(), "codestorage-objects-"));
  tmp.push(d);
  return d;
};
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
const sh = (cwd: string, args: string[], input?: string | Uint8Array) => execFileSync("git", args, { cwd, env: GIT_ENV, input, maxBuffer: 256 * MB });
const text = (cwd: string, ...args: string[]) => sh(cwd, args).toString().trim();
const blobId = (b: Uint8Array) => createHash("sha1").update(`blob ${b.byteLength}\0`).update(b).digest("hex");

function sqlOf(db: DatabaseSync): Sql {
  return {
    exec(query: string, ...bindings: unknown[]) {
      // As a Durable Object's SQLite: at most 100 bound a statement.
      if (bindings.length > 100) throw new Error("too many SQL variables");
      const st = db.prepare(query);
      const rows = st.columns().length ? (st.all(...(bindings as never[])) as Record<string, unknown>[]) : (st.run(...(bindings as never[])), []);
      // A Durable Object hands back an ArrayBuffer where node:sqlite hands back a Uint8Array.
      for (const row of rows) for (const k in row) if (row[k] instanceof Uint8Array) row[k] = (row[k] as Uint8Array).slice().buffer;
      return { toArray: () => rows };
    },
  };
}

/** A repository's LiveWorker on node:sqlite (`db`, as after a restart), its owner calling. */
function liveWorker(db = new DatabaseSync(":memory:")) {
  const sql = sqlOf(db);
  const kv = new Map<string, unknown>();
  const storage = {
    sql,
    kv: { get: (k: string) => kv.get(k), put: (k: string, v: unknown) => void kv.set(k, v) },
    transactionSync<T>(fn: () => T): T {
      db.exec("BEGIN");
      try {
        const out = fn();
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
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
async function fetchPack(w: Worker, wants: string[], haves: string[] = [], args: string[] = []) {
  const lines = [...wants.map((o) => `want ${o}`), ...haves.map((o) => `have ${o}`), ...args, "done"];
  const body = concat([pkt("command=fetch\n"), pkt("agent=git/2.50\n"), DELIM, ...lines.map((a) => pkt(`${a}\n`)), FLUSH]);
  const all = new Uint8Array(await (await w.call("/git-upload-pack", { method: "POST", body: body as BodyInit })).arrayBuffer());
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

const objectsOf = (dir: string, ...revs: string[]) => new Set(text(dir, "rev-list", "--objects", ...revs).split("\n").map((l) => l.split(" ")[0]).filter(Boolean));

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
  it("gets every object its wants reach and none they don't (a deleted branch's secret blob), deltas as stored", async () => {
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

  it("of packs stored before the store (no rows): rows made from each pack's index, a thin one's types from the pack it builds on", async () => {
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

describe("a pack made as it's sent", () => {
  const limits = { ...HEAVY };
  afterEach(() => Object.assign(HEAVY, limits));

  it("holds the isolate's gate for heavy work until it's sent, and is cut off past HEAVY.holdMs", async () => {
    const src = history(10);
    const w = liveWorker();
    const head = text(src, "rev-parse", "HEAD");
    expect(await push(w, src, ZERO_OID, head, [])).toContain("ok refs/heads/main");
    const ask = () => {
      const body = concat([pkt("command=fetch\n"), DELIM, pkt(`want ${head}\n`), pkt("done\n"), FLUSH]);
      return w.call("/git-upload-pack", { method: "POST", body: body as BodyInit });
    };
    const res = await ask();
    expect(heavy.busy).toBe(true);
    await res.arrayBuffer();
    expect(heavy.busy).toBe(false);
    // Not read: let go, and cut off.
    HEAVY.holdMs = 100;
    const stalled = await ask();
    expect(heavy.busy).toBe(true);
    await new Promise((r) => setTimeout(r, 150));
    expect(heavy.busy).toBe(false);
    await expect(stalled.arrayBuffer()).rejects.toThrow("This answer took too long to send.");
  });

  it("as a bundle out: the repository whole, which stock git clones", async () => {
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
  it("gets what the client lacks: thin on what it has when it asks, whole otherwise, and git takes either", async () => {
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
    // Through the app's call, a request's budget: refused with 413 and why; within it, the file.
    const w = liveWorker(db);
    READ.budget = 16 * MB;
    const refused = await w.call(`/api/blob/${tip}`);
    expect(refused.status).toBe(413);
    expect(await refused.json()).toEqual({ error: "too-much", message: "this repository's objects are more work to read than one request may be" });
    READ.budget = budget;
    expect((await (await w.call(`/api/blob/${tip}`)).arrayBuffer()).byteLength).toBe(64 * 1024);
  });

  it("an object two packs hold is read from the one it's least deep in: a chain grown a thin push at a time stays a push deep", async () => {
    const w = liveWorker();
    const src = tmpDir();
    sh(src, ["init", "-q", "-b", "main"]);
    let from = ZERO_OID;
    const pushed: string[] = [];
    // 8 pushes of 10 commits each changing one 30 KB file, each but the first a thin pack on the one before.
    const lines = Array.from({ length: 1000 }, (_, i) => `line ${i} ${"y".repeat(20)}`);
    for (let p = 0; p < 8; p++) {
      for (let c = 0; c < 10; c++) {
        lines[(p * 10 + c) * 7] = `changed ${p} ${c}`;
        writeFileSync(join(src, "f.txt"), lines.join("\n"));
        sh(src, ["add", "."]);
        sh(src, ["commit", "-q", "-m", `${p}.${c}`]);
      }
      const head = text(src, "rev-parse", "HEAD");
      expect(await push(w, src, from, head, pushed, "main", pushed.length ? ["--thin"] : [])).toContain("ok refs/heads/main");
      pushed.push((from = head));
    }
    expect(Number(w.rows(`SELECT MAX(depth) AS d FROM git_objects`)[0].d)).toBeLessThanOrEqual(10);
    expect(await (await w.call(`/api/file?commit=${from}&path=f.txt`)).text()).toBe(lines.join("\n"));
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
