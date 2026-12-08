// CodeStorage's LiveWorker (apps/codestorage/backend/index.ts) through its own fetch, on node:sqlite in place of the
// Durable Object's: an upload it can't take in whole is refused with nothing written, and the packs isomorphic-git
// reads for a request are let go once it's done, so reading a repository doesn't fill the Worker's 128 MB. Stock git
// against the real platform: tests/cloud/codestorage-git.spec.ts.
import "../../apps/codestorage/src/buffer";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { durableSql, durableStorage } from "./durable-sql";
import v8 from "node:v8";
import vm from "node:vm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSY, Gate, Slots } from "../../apps/codestorage/backend/gate";
import { PackIntake, UNFINISHED_MS } from "../../apps/codestorage/backend/intake";
import { MADE_KEPT, PARTS_KEPT } from "../../apps/codestorage/backend/objects";
import { SqlFs } from "../../apps/codestorage/backend/sqlfs";
import { concat, DELIM, FLUSH, PKT_LINES_MAX, pkt, readLines } from "../../apps/codestorage/backend/smart-http";
import { OBJECT_MAX, ZERO_OID } from "../../apps/codestorage/src/git";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
// No test here is timed by the clock on the wall: the timeout is only for one that hangs, and long enough for a busy
// machine (twelve 4 MB pushes and a 16 MB one are real work).
vi.setConfig({ testTimeout: 60_000 });
type GateModule = typeof import("../../apps/codestorage/backend/gate");
let Repo: typeof import("../../apps/codestorage/backend/index").Repo;
let HEAVY: GateModule["HEAVY"], heavy: GateModule["heavy"], pushes: GateModule["pushes"], sending: GateModule["sending"], negotiations: GateModule["negotiations"];
// The backend afresh for each test: its isolate's state (HEAVY and its gate and places, the parts and objects kept) is
// the module's, so a test that fails, or changes a limit, leaves nothing held or changed for the next.
beforeEach(async () => {
  vi.resetModules();
  ({ HEAVY, heavy, pushes, sending, negotiations } = await import("../../apps/codestorage/backend/gate"));
  ({ Repo } = await import("../../apps/codestorage/backend/index"));
});

const MB = 1024 * 1024;
const tmp: string[] = [];
const tmpDir = () => {
  const d = mkdtempSync(join(tmpdir(), "codestorage-backend-"));
  tmp.push(d);
  return d;
};
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
const sh = (cwd: string, args: string[], input?: string) => execFileSync("git", args, { cwd, env: GIT_ENV, input, maxBuffer: 64 * MB });

/** A repository's LiveWorker on an in-memory SQLite (or `db`, as after a restart), its owner calling; what's in its tables. */
function liveWorker(db = new DatabaseSync(":memory:"), user = "ada") {
  const storage = durableStorage(db);
  const env = { appos: { caller: () => ({ user, roles: ["owner"] }), members: async () => ({ owner: user, members: [], roles: {} }) } };
  const worker = new Repo({ storage } as never, env as never);
  const call = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://repo.local${path}`, { ...init, ...(init?.body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit));
  const rows = (query: string) => db.prepare(query).all() as Record<string, unknown>[];
  const gitFiles = () => rows(`SELECT path FROM git_files ORDER BY path`).map((r) => r.path as string);
  /** Parts kept, and the uploads they're of. */
  const uploads = () => rows(`SELECT n FROM uploads`).length;
  const uploadIds = () => rows(`SELECT DISTINCT id FROM uploads ORDER BY id`).map((r) => r.id as string);
  /** Parts no file holds: a pack being taken in, or one left behind. */
  const strayParts = () => rows(`SELECT COUNT(*) AS n FROM git_parts WHERE path NOT IN (SELECT path FROM git_files)`)[0]!.n;
  return { db, call, gitFiles, uploads, uploadIds, strayParts };
}

/** Sends `bytes` up in parts of 1 MB under `id`, as the app does; each part's status. */
async function upload(call: ReturnType<typeof liveWorker>["call"], id: string, bytes: Uint8Array): Promise<number[]> {
  const statuses: number[] = [];
  for (let at = 0, n = 0; at < bytes.byteLength; at += MB, n++) statuses.push((await call(`/api/upload/${id}/${n}`, { method: "POST", body: bytes.slice(at, at + MB) })).status);
  return statuses;
}

/**
 * For tests of HEAVY's limits: time is fake (setTimeout and Date) and moves only when the test moves it, so how busy
 * the machine is never decides one (timed by the wall clock, they failed whenever the Mac mini was loaded). What a
 * request does between timers is then done within a turn of the event loop: all of it is microtasks, but for
 * crypto.subtle.digest, which node runs on its threadpool, so here it's node:crypto's, the same hash at once.
 */
function fakeTime() {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
      const name = (typeof algorithm === "string" ? algorithm : algorithm.name).replace("-", "").toLowerCase();
      const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
      return Uint8Array.from(createHash(name).update(bytes).digest()).buffer;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
}
/** A turn of the event loop (setImmediate is real): what was started without waiting on a timer is done by then. */
const turn = () => new Promise<void>((r) => setImmediate(r));
/** Fake time moved on `ms`, each timer due meanwhile run in turn. */
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Whether `p` has settled, with no time passing. */
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  p.then(
    () => (done = true),
    () => (done = true),
  );
  await turn();
  return done;
}
/** `p`'s value, which must come with no time passing: it waited for nothing. */
async function atOnce<T>(p: Promise<T>): Promise<T> {
  expect(await settled(p), "it waited").toBe(true);
  return p;
}
/** `p`'s value once `ms` of fake time pass: it must have come by then. */
const after = async <T>(ms: number, p: Promise<T>): Promise<T> => (await advance(ms), atOnce(p));

/** A git repository whose one commit holds a file of `size` random bytes (so it doesn't compress), as a bundle. */
function bundleOf(size: number): Uint8Array {
  const dir = tmpDir();
  sh(dir, ["init", "-q", "-b", "main"]);
  writeFileSync(join(dir, "data.bin"), randomBytes(size));
  sh(dir, ["add", "."]);
  sh(dir, ["commit", "-qm", "Data"]);
  sh(dir, ["bundle", "create", "-q", "repo.bundle", "--all"]);
  return new Uint8Array(readFileSync(join(dir, "repo.bundle")));
}

describe("an upload it can't take in whole", () => {
  it("a bundle's pack goes from its parts into storage a part at a time: one past what was held whole fills the repository, leaving no upload and no stray part", async () => {
    const { call, gitFiles, uploads, strayParts } = liveWorker();
    expect(await (await call("/api/refs")).json()).toMatchObject({ head: "main", branches: {} });
    const big = bundleOf(12 * MB + 64 * 1024);
    expect(big.byteLength).toBeGreaterThan(12 * MB);
    expect((await upload(call, "bundle-big", big)).every((s) => s === 200)).toBe(true);
    expect(await (await call("/api/upload/bundle-big/bundle", { method: "POST" })).json()).toEqual({ branches: ["main"], head: "main" });
    expect(uploads()).toBe(0);
    expect(strayParts()).toBe(0);
    expect(gitFiles().filter((f) => f.endsWith(".pack"))).toHaveLength(1);
    // Into a repository that isn't empty: refused before any of it is stored, its parts gone.
    const files = gitFiles();
    await upload(call, "bundle-again", bundleOf(2 * MB));
    const refused = await call("/api/upload/bundle-again/bundle", { method: "POST" });
    expect(refused.status).toBe(400);
    expect((await refused.json()).message).toBe("Bundles go into a new, empty repository.");
    expect([uploads(), strayParts()]).toEqual([0, 0]);
    expect(gitFiles()).toEqual(files);
  });

  it("a file past what one object may be: refused when it's to be committed, and the upload's parts go", async () => {
    const { call, uploads } = liveWorker();
    const statuses = await upload(call, "file-big", new Uint8Array(OBJECT_MAX + 1));
    expect(statuses.every((s) => s === 200)).toBe(true);
    const refused = await call("/api/upload/file-big/blob", { method: "POST" });
    expect(refused.status).toBe(413);
    expect(await refused.json()).toEqual({ error: "too-big", message: "A file is at most 16 MB here." });
    expect(uploads()).toBe(0);
    // A part over 1 MB too.
    await upload(call, "file-two", new Uint8Array(2 * MB));
    expect(uploads()).toBe(2);
    const res = await call("/api/upload/file-two/2", { method: "POST", body: new Uint8Array(MB + 1) });
    expect(await res.json()).toEqual({ error: "too-big", message: "Upload parts are at most 1 MB." });
    expect(uploads()).toBe(0);
  });
});

describe("uploads nobody finished", () => {
  it("at most 4 are kept: a fifth drops the one written to longest ago, which is then refused, not taken in short", async () => {
    const { call, uploadIds } = liveWorker();
    for (const id of ["upload-1", "upload-2", "upload-3", "upload-4"]) {
      await upload(call, id, new Uint8Array(MB));
      await new Promise((r) => setTimeout(r, 2));
    }
    // upload-1 goes on: now written to last.
    expect((await call("/api/upload/upload-1/1", { method: "POST", body: new Uint8Array(10) })).status).toBe(200);
    await upload(call, "upload-5", new Uint8Array(MB));
    expect(uploadIds()).toEqual(["upload-1", "upload-3", "upload-4", "upload-5"]);
    const res = await call("/api/upload/upload-2/blob", { method: "POST" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("missing-parts");
    expect(await (await call("/api/upload/upload-1/blob", { method: "POST" })).json()).toMatchObject({ oid: expect.stringMatching(/^[0-9a-f]{40}$/) });
  });

  it("one whose parts aren't all there is refused (a gap would make another file), and its parts go", async () => {
    const { call, uploads } = liveWorker();
    for (const n of [0, 2]) expect((await call(`/api/upload/gappy-01/${n}`, { method: "POST", body: new Uint8Array(100) })).status).toBe(200);
    const res = await call("/api/upload/gappy-01/blob", { method: "POST" });
    expect(await res.json()).toEqual({ error: "missing-parts", message: "This upload's parts aren't all here (an upload is kept an hour, and at most 4 at once): send it again." });
    expect(uploads()).toBe(0);
  });

  it("go an hour after their last part, on any request, a GET too: over its storage quota the platform lets only GETs in", async () => {
    const { db, call, uploads } = liveWorker();
    await upload(call, "stale-01", new Uint8Array(2 * MB));
    await upload(call, "fresh-01", new Uint8Array(MB));
    db.prepare(`UPDATE uploads SET at = at - 3600001 WHERE id = 'stale-01'`).run();
    expect(uploads()).toBe(3);
    expect((await call("/api/refs")).status).toBe(200);
    expect(uploads()).toBe(1);
  });
});

describe("what a request reads", () => {
  it("is never a pack whole, and what's kept after is the isolate's few parts and objects, however many packs were read", async () => {
    v8.setFlagsFromString("--expose-gc");
    const gc = vm.runInNewContext("gc") as () => void;
    /** What's alive after a full GC (array buffers' memory freed too). */
    const live = async () => {
      for (let i = 0; i < 3; i++) {
        gc();
        await new Promise((r) => setTimeout(r, 20));
      }
      const m = process.memoryUsage();
      return m.heapUsed + m.arrayBuffers;
    };
    // Twelve pushes, each a pack of one 4 MB file of random bytes (so it doesn't compress). Made with git's plumbing in
    // a bare repository, stored as they are: a work tree's add and commit hash again every file written that second
    // (git's racy-clean check), and zlib's level only spends time on bytes that don't compress. Most of this test's
    // time went to both, close to its 5 s on CI.
    const { db, call, gitFiles } = liveWorker();
    const dir = tmpDir();
    const data = join(tmpDir(), "file.bin");
    sh(dir, ["init", "-q", "--bare"]);
    sh(dir, ["config", "core.compression", "0"]);
    let head = ZERO_OID;
    const files: string[] = [];
    const tree: string[] = [];
    for (let i = 0; i < 12; i++) {
      writeFileSync(data, randomBytes(4 * MB));
      const blob = sh(dir, ["hash-object", "-w", "--", data]).toString().trim();
      tree.push(`100644 blob ${blob}\tfile${i}.bin`);
      const root = sh(dir, ["mktree"], `${tree.join("\n")}\n`).toString().trim();
      const next = sh(dir, ["commit-tree", root, ...(head === ZERO_OID ? [] : ["-p", head]), "-m", `File ${i}`]).toString().trim();
      const pack = new Uint8Array(sh(dir, ["pack-objects", "--revs", "--stdout", "-q"], `${next}\n${head === ZERO_OID ? "" : `^${head}\n`}`));
      const body = concat([pkt(`${head} ${next} refs/heads/main\0report-status\n`), FLUSH, pack]);
      const res = await call("/git-receive-pack", { method: "POST", headers: { "content-type": "application/x-git-receive-pack-request" }, body: body as BodyInit });
      expect(await res.text()).toContain("ok refs/heads/main");
      head = next;
      files.push(`file${i}.bin`);
    }
    expect(gitFiles().filter((f) => f.endsWith(".pack"))).toHaveLength(12);
    // Then each file read, a request each, from the LiveWorker started again: from its pack's parts, never the pack or
    // its index whole (isomorphic-git read every pack a request touched, whole, and parsed its index). What stays is
    // what the isolate keeps of parts and objects made, at most PARTS_KEPT and MADE_KEPT in all.
    const whole: string[] = [];
    // The backend's own SqlFs: its modules are fresh for each test.
    const { prototype } = (await import("../../apps/codestorage/backend/sqlfs")).SqlFs;
    const readSync = prototype.readSync;
    prototype.readSync = function (this: SqlFs, p: string) {
      if (/\.(pack|idx)$/.test(p)) whole.push(p);
      return readSync.call(this, p);
    };
    try {
      const again = liveWorker(db);
      expect((await again.call("/api/refs")).status).toBe(200);
      const before = await live();
      for (const f of files) {
        const res = await again.call(`/api/file?commit=${head}&path=${f}`);
        expect((await res.arrayBuffer()).byteLength).toBe(4 * MB);
      }
      const grew = (await live()) - before;
      console.log(`after reading 12 files of 4 MB, each in its own pack, a request each: ${(grew / MB).toFixed(1)} MB more alive`);
      expect(grew).toBeLessThan(PARTS_KEPT + MADE_KEPT + 4 * MB);
      expect(whole).toEqual([]);
    } finally {
      prototype.readSync = readSync;
    }
  });
});

describe("heavy work, one at a time across the isolate's repositories", () => {
  fakeTime();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** A repository's first commit (a file of `size` random bytes) as a push's body: its commands (with `caps`), then its pack. */
  function firstPush(size: number, caps = "report-status side-band-64k"): { body: Uint8Array<ArrayBuffer>; head: string } {
    const dir = tmpDir();
    sh(dir, ["init", "-q", "-b", "main"]);
    writeFileSync(join(dir, "data.bin"), randomBytes(size));
    sh(dir, ["add", "."]);
    sh(dir, ["commit", "-qm", "Data"]);
    const head = sh(dir, ["rev-parse", "HEAD"]).toString().trim();
    const pack = new Uint8Array(sh(dir, ["pack-objects", "--revs", "--stdout", "-q"], `${head}\n`));
    return { body: new Uint8Array(concat([pkt(`${ZERO_OID} ${head} refs/heads/main\0${caps}\n`), FLUSH, pack])), head };
  }

  /** `bytes` as a body read a part at a time (only as it's read), up to `held` parts until `go()`; how many parts were read. */
  function stream(bytes: Uint8Array, part: number, held = Infinity) {
    let go!: () => void;
    const going = new Promise<void>((r) => (go = r));
    const seen = { parts: 0 };
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          if (seen.parts >= held) await going;
          const at = seen.parts++ * part;
          if (at < bytes.byteLength) c.enqueue(bytes.slice(at, at + part));
          if (at + part >= bytes.byteLength) c.close();
        },
      },
      { highWaterMark: 0 },
    );
    return { body, go, seen };
  }

  /** git's report from a receive-pack answer, out of side-band 1 if it's there. */
  const report = async (res: Response, sideband = true) => {
    const body = new Uint8Array(await res.arrayBuffer());
    const inner = sideband ? concat(readLines(body).lines.flatMap((l) => (l.kind === "data" ? [l.bytes.subarray(1)] : []))) : body;
    return readLines(inner).lines.flatMap((l) => (l.kind === "data" ? [l.text] : []));
  };

  it("a push whose body trickles in holds no turn: another person's push goes in meanwhile, and the slow one is refused at its deadline", async () => {
    // The review's: a push whose body came a byte a second held the gate, so every other push was "busy".
    HEAVY.idleMs = 300;
    const mallory = liveWorker(undefined, "mallory");
    const ada = liveWorker(undefined, "ada");
    const slow = stream(firstPush(2 * MB).body, 64 * 1024, 1);
    const trickling = mallory.call("/git-receive-pack", { method: "POST", body: slow.body });
    await turn();
    expect(slow.seen.parts).toBe(1);
    expect(heavy.busy).toBe(false);
    expect(pushes.size).toBe(1);
    expect(await report(await atOnce(ada.call("/git-receive-pack", { method: "POST", body: firstPush(2 * MB).body })))).toEqual(["unpack ok", "ok refs/heads/main"]);
    // Then the slow one is told why at its deadline, in git's words, and holds nothing more.
    await advance(HEAVY.idleMs - 1);
    expect(await settled(trickling)).toBe(false);
    expect(await report(await after(1, trickling))).toEqual(["unpack the push went 0.3 s without a byte. Push again.", "ng refs/heads/main too slow"]);
    expect([heavy.busy, pushes.size]).toEqual([false, 0]);
    expect((await (await mallory.call("/api/refs")).json()).branches).toEqual({});
    // A body past the whole deadline, however steady, too.
    Object.assign(HEAVY, { idleMs: 10_000, bodyMs: 300 });
    let parts = 0;
    const commands = concat([pkt(`${ZERO_OID} ${"1".repeat(40)} refs/heads/main\0report-status\n`), FLUSH]);
    const steady = new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          await sleep(50);
          c.enqueue(parts++ ? new Uint8Array(10) : commands);
        },
      },
      { highWaterMark: 0 },
    );
    const steadily = mallory.call("/git-receive-pack", { method: "POST", body: steady });
    await advance(HEAVY.bodyMs - 1);
    expect(await settled(steadily)).toBe(false);
    expect(await report(await after(1, steadily), false)).toEqual(["unpack the push took more than 0.3 s to arrive. Push again.", "ng refs/heads/main too slow"]);
  });

  it("pushes trickled in under the idle limit lose their places once behind HEAVY.minRate, long before HEAVY.bodyMs: three people's no longer hold every place, and one that keeps up goes in, a pause included", async () => {
    // The review's (AUI-449): three people's pushes, each a byte every few seconds, held every place for 120 s, and
    // everyone else's waited 30 s and were told busy.
    Object.assign(HEAVY, { idleMs: 400, graceMs: 500, minRate: 256 * 1024 });
    const commands = concat([pkt(`${ZERO_OID} ${"1".repeat(40)} refs/heads/main\0report-status\n`), FLUSH]);
    /** Commands, then a byte every 150 ms (well under idleMs), until it's cancelled. */
    const trickle = () => {
      let parts = 0;
      return new ReadableStream<Uint8Array>(
        {
          async pull(c) {
            if (parts++) await sleep(150);
            c.enqueue(parts === 1 ? commands : new Uint8Array(1));
          },
        },
        { highWaterMark: 0 },
      );
    };
    const steady = firstPush(MB).body;
    const trickling = ["mallory", "eve", "trent"].map((user) => liveWorker(undefined, user).call("/git-receive-pack", { method: "POST", body: trickle() }));
    await turn();
    expect(pushes.size).toBe(HEAVY.pushes);
    // Ada's waits for a place, and has one as soon as theirs are lost, at graceMs.
    const adas = liveWorker(undefined, "ada").call("/git-receive-pack", { method: "POST", body: firstPush(1024).body });
    await advance(HEAVY.graceMs - 100);
    expect(pushes.size).toBe(HEAVY.pushes);
    expect(await settled(adas)).toBe(false);
    expect(await report(await after(200, adas))).toEqual(["unpack ok", "ok refs/heads/main"]);
    for (const r of trickling) expect(await report(await atOnce(r), false)).toEqual(["unpack the push came slower than 256 KB/s. Push fewer commits at a time.", "ng refs/heads/main too slow"]);
    expect(pushes.size).toBe(0);
    // 1 MB at some 1.25 MB/s, stopping 180 ms past graceMs (what came before pays for it): goes in.
    const PART = 64 * 1024;
    let at = 0;
    const keepsUp = new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          await sleep(at === 12 * PART ? 180 : 50);
          c.enqueue(steady.slice(at, at + PART));
          if ((at += PART) >= steady.byteLength) c.close();
        },
      },
      { highWaterMark: 0 },
    );
    expect(await report(await after(2_000, liveWorker(undefined, "bob").call("/git-receive-pack", { method: "POST", body: keepsUp })))).toEqual(["unpack ok", "ok refs/heads/main"]);
    expect(pushes.size).toBe(0);
  });

  it("an answer sent as it's made must be read at HEAVY.minRate past HEAVY.graceMs, and whole within HEAVY.streamMs: one read slowly is cut off and gives its place back, one read on time is sent whole", async () => {
    // The review's (AUI-449): each read renewed a send's place, so readers at 9 KB/s held all four for a whole pack.
    const { streamMs } = HEAVY;
    const { call } = liveWorker();
    const push = firstPush(2 * MB);
    expect(await report(await call("/git-receive-pack", { method: "POST", body: push.body }))).toEqual(["unpack ok", "ok refs/heads/main"]);
    const clone = () => call("/git-upload-pack", { method: "POST", body: new Uint8Array(concat([pkt("command=fetch\n"), DELIM, pkt(`want ${push.head}\n`), pkt("done\n"), FLUSH])) });
    /** `res` read a part at a time, `wait(n)` ms after the nth; the bytes that came, and why it was cut off, if it was. */
    const readOut = async (res: Response, wait: (n: number) => number) => {
      const reader = res.body!.getReader();
      let got = 0;
      try {
        for (let n = 0; ; n++) {
          const { done, value } = await reader.read();
          if (done) return { got, cut: "" };
          got += value.byteLength;
          await sleep(wait(n));
        }
      } catch (e) {
        return { got, cut: e instanceof Error ? e.message : String(e) };
      }
    };
    // A part (256 KB) every 100 ms, some 2.5 MB/s, where 4 MB/s must be: cut off once behind, soon past graceMs.
    Object.assign(HEAVY, { graceMs: 200, minRate: 4 * MB });
    let res = await atOnce(clone());
    expect(sending.size).toBe(1);
    const slow = await after(1_500, readOut(res, () => 100));
    expect(slow.cut).toBe("This answer was read slower than 4 MB/s.");
    expect(slow.got).toBeLessThan(2 * MB);
    expect(sending.size).toBe(0);
    // Read fast enough, but not whole within streamMs: cut off at it.
    Object.assign(HEAVY, { minRate: 1, streamMs: 300 });
    res = await atOnce(clone());
    const late = readOut(res, () => 100);
    await advance(HEAVY.streamMs - 1);
    expect(await settled(late)).toBe(false);
    expect((await after(1, late)).cut).toBe("This answer took more than 0.3 s to send.");
    expect(sending.size).toBe(0);
    // Read at once but for a stop of 300 ms, longer than graceMs, which what was read before pays for: sent whole.
    Object.assign(HEAVY, { minRate: MB, streamMs: streamMs });
    const whole = await after(1_500, readOut(await atOnce(clone()), (n) => (n === 2 ? 300 : 0)));
    expect(whole.cut).toBe("");
    expect(whole.got).toBeGreaterThan(2 * MB);
    expect(sending.size).toBe(0);
  });

  it("one person has one push in hand: their others wait for it, a few at most, and never hold up another person's", async () => {
    Object.assign(HEAVY, { pushes: 2, waitMs: 400, queuePerUser: 2 });
    const mallory = liveWorker(undefined, "mallory");
    const first = stream(firstPush(64 * 1024).body, 1024, 1);
    const holding = mallory.call("/git-receive-pack", { method: "POST", body: first.body });
    await turn();
    expect(first.seen.parts).toBe(1);
    // Mallory's next two wait (refused once their wait is up); her third is refused at once.
    const waiting = [0, 1].map(() => liveWorker(undefined, "mallory").call("/git-receive-pack", { method: "POST", body: firstPush(1024).body }));
    await turn();
    expect(await report(await atOnce(liveWorker(undefined, "mallory").call("/git-receive-pack", { method: "POST", body: firstPush(1024).body })))).toEqual([`unpack ${BUSY}`, "ng refs/heads/main busy"]);
    // Bob's goes in meanwhile, past Mallory's waiting ones.
    expect(await report(await atOnce(liveWorker(undefined, "bob").call("/git-receive-pack", { method: "POST", body: firstPush(1024).body })))).toEqual(["unpack ok", "ok refs/heads/main"]);
    expect(await settled(Promise.race(waiting))).toBe(false);
    await advance(HEAVY.waitMs);
    for (const w of waiting) expect(await report(await atOnce(w))).toEqual([`unpack ${BUSY}`, "ng refs/heads/main busy"]);
    // With both places held (Mallory's, and Carol's trickling), Dan waits, and goes in once one is free.
    const carol = stream(firstPush(64 * 1024).body, 1024, 1);
    const carols = liveWorker(undefined, "carol").call("/git-receive-pack", { method: "POST", body: carol.body });
    await turn();
    expect(pushes.size).toBe(2);
    const dans = liveWorker(undefined, "dan").call("/git-receive-pack", { method: "POST", body: firstPush(1024).body });
    await advance(100);
    expect(await settled(dans)).toBe(false);
    first.go();
    expect(await report(await atOnce(holding))).toEqual(["unpack ok", "ok refs/heads/main"]);
    expect(await report(await after(100, dans))).toEqual(["unpack ok", "ok refs/heads/main"]);
    carol.go();
    expect(await report(await atOnce(carols))).toEqual(["unpack ok", "ok refs/heads/main"]);
    expect(pushes.size).toBe(0);
  });

  it("a push whose turn doesn't come in time, or behind too many: git's report says the server is busy", async () => {
    HEAVY.waitMs = 150;
    const release = (await heavy.enter("someone"))!;
    try {
      const { call, strayParts } = liveWorker();
      const res = call("/git-receive-pack", { method: "POST", body: stream(firstPush(4 * MB).body, MB).body });
      await advance(HEAVY.waitMs - 1);
      expect(await settled(res)).toBe(false);
      expect(await report(await after(1, res))).toEqual([`unpack ${BUSY}`, "ng refs/heads/main busy"]);
      // Its pack had streamed into storage while it waited: it's gone.
      expect(strayParts()).toBe(0);
      // Without side-band, as other clients may push, the same report as it is.
      const plain = await after(HEAVY.waitMs, call("/git-receive-pack", { method: "POST", body: firstPush(1024, "report-status").body }));
      expect(await report(plain, false)).toEqual([`unpack ${BUSY}`, "ng refs/heads/main busy"]);
      // Behind as many as may wait, refused at once.
      HEAVY.queue = 1;
      const queued = liveWorker(undefined, "bob").call("/git-receive-pack", { method: "POST", body: firstPush(1024).body });
      await turn();
      expect(await report(await atOnce(call("/git-receive-pack", { method: "POST", body: firstPush(1024).body })))).toEqual([`unpack ${BUSY}`, "ng refs/heads/main busy"]);
      expect(await report(await after(HEAVY.waitMs, queued))).toEqual([`unpack ${BUSY}`, "ng refs/heads/main busy"]);
      expect((await (await call("/api/refs")).json()).branches).toEqual({});
    } finally {
      release();
    }
  });

  it("a turn never let go (its holder's LiveWorker aborted: its file deleted) is over at its lease, and the next goes in", async () => {
    // The review's: a slow push to a file then deleted never let go, and another person's pushes were "busy" for 4.7
    // minutes and on. Here the holder takes its turn and never runs again.
    Object.assign(HEAVY, { leaseMs: 300, waitMs: 2_000 });
    void (await heavy.enter("mallory"));
    expect(heavy.busy).toBe(true);
    const { call } = liveWorker();
    const res = call("/git-receive-pack", { method: "POST", body: firstPush(1024).body });
    await advance(HEAVY.leaseMs - 1);
    expect(await settled(res)).toBe(false);
    expect(await report(await after(100, res))).toEqual(["unpack ok", "ok refs/heads/main"]);
  });

  it("a push whose LiveWorker is aborted as its body trickles in (its file deleted) gives its place back within HEAVY.idleMs + waitMs + leaseMs of its last byte, not 3 minutes after it took it", async () => {
    // From AUI-503: a few bytes, then the file deleted, and the place was held for all of HEAVY.bodyMs + waitMs +
    // leaseMs, so three people doing it every 3 minutes held every place. Here time goes on (Date) but none of the
    // request's own timers run, as for a LiveWorker aborted.
    let give: ((bytes: Uint8Array) => void) | undefined;
    const body = new ReadableStream<Uint8Array>(
      {
        pull: (c) =>
          new Promise<void>((r) => {
            give = (bytes) => {
              give = undefined;
              c.enqueue(bytes);
              r();
            };
          }),
      },
      { highWaterMark: 0 },
    );
    /** Until the request waits for the body's next part. */
    const asked = async () => {
      await turn();
      expect(give).toBeDefined();
    };
    void liveWorker(undefined, "mallory").call("/git-receive-pack", { method: "POST", body });
    await asked();
    give!(concat([pkt(`${ZERO_OID} ${"1".repeat(40)} refs/heads/main\0report-status\n`), FLUSH]));
    await asked();
    vi.setSystemTime(Date.now() + 3_000);
    give!(new Uint8Array(1));
    await asked();
    const last = Date.now();
    expect(pushes.size).toBe(1);
    // Held while a push that went on could still be at it: its body in, waiting for its turn.
    vi.setSystemTime(last + HEAVY.waitMs);
    expect(pushes.size).toBe(1);
    vi.setSystemTime(last + HEAVY.idleMs + HEAVY.waitMs + HEAVY.leaseMs + 1);
    expect(pushes.size).toBe(0);
  });

  /** A clock a test moves; a sleep started while `stuck` never ends (its request's LiveWorker aborted). */
  function fakeClock() {
    let t = 0;
    let stuck = false;
    const sleepers: { at: number; wake: () => void }[] = [];
    return {
      clock: {
        now: () => t,
        sleep: (ms: number) => (stuck ? new Promise<void>(() => {}) : new Promise<void>((wake) => sleepers.push({ at: t + ms, wake }))),
      },
      stick: (on: boolean) => void (stuck = on),
      /** Moves time on a step of 25 ms at a time, each waiter looking again as it would. */
      async advance(ms: number) {
        for (const end = t + ms; t < end; ) {
          t = Math.min(end, t + 25);
          for (const s of sleepers.splice(0)) (s.at <= t ? s.wake : () => sleepers.push(s))();
          await new Promise((r) => setImmediate(r));
        }
      },
    };
  }

  it("a waiter that stopped looking (its LiveWorker aborted) is passed over; one person waits in one place", async () => {
    const f = fakeClock();
    const gate = new Gate({ ...HEAVY, waitMs: 60_000, leaseMs: 120_000, queuePerUser: 1 }, f.clock);
    const holder = (await gate.enter("holder"))!;
    // Mallory waits, then stops (her sleep never ends); Ada waits behind her.
    f.stick(true);
    const stopped = gate.enter("mallory");
    f.stick(false);
    let ada: (() => void) | undefined;
    void gate.enter("ada").then((r) => (ada = r));
    // A second of Ada's waits refused at once: one place a person.
    expect(await gate.enter("ada")).toBeUndefined();
    await f.advance(20_000);
    holder();
    await f.advance(100);
    expect(ada).toBeDefined();
    expect(gate.busy).toBe(true);
    void stopped;
  });

  it("places for pushes in hand are leases too: one never given back is free again once it runs out, and waiting ones stopped aren't counted", async () => {
    const f = fakeClock();
    const slots = new Slots(() => ({ most: 1, perUser: 1, leaseMs: 1000, waitMs: 500, waitingPerUser: 1 }), f.clock);
    expect(await slots.take("mallory")).toBeDefined();
    // Ada waits, and her wait is up before the place is.
    const ada = slots.take("ada");
    await f.advance(600);
    expect(await ada).toBeUndefined();
    await f.advance(500);
    expect(await slots.take("ada")).toBeDefined();
    // Bob's wait stops (its LiveWorker aborted): his next is refused at once (one waiting a person), but once the
    // stopped one is past looking, he may wait again.
    const long = new Slots(() => ({ most: 1, perUser: 1, leaseMs: 100_000, waitMs: 500, waitingPerUser: 1 }), f.clock);
    expect(await long.take("mallory")).toBeDefined();
    f.stick(true);
    void long.take("bob");
    f.stick(false);
    expect(await long.take("bob")).toBeUndefined();
    await f.advance(16_000);
    let next: (() => void) | undefined | null = null;
    void long.take("bob").then((r) => (next = r));
    await f.advance(100);
    expect(next).toBeNull();
    await f.advance(500);
    expect(next).toBeUndefined();
  });

  it("a fetch of a pack waits its turn too, and is told the server is busy in git's words; a fetch of refs doesn't wait", async () => {
    const { call } = liveWorker();
    const push = firstPush(1024);
    expect(await report(await call("/git-receive-pack", { method: "POST", body: push.body }))).toEqual(["unpack ok", "ok refs/heads/main"]);
    HEAVY.waitMs = 100;
    const release = (await heavy.enter("someone"))!;
    try {
      const v2 =(command: string, args: string[]) => new Uint8Array(concat([pkt(`command=${command}\n`), pkt("agent=git/2.50\n"), DELIM, ...args.map((a) => pkt(`${a}\n`)), FLUSH]));
      const refs = await atOnce(call("/git-upload-pack", { method: "POST", body: v2("ls-refs", ["symrefs"]) }));
      expect(await refs.text()).toContain(`${push.head} HEAD symref-target:refs/heads/main`);
      const fetched = await after(HEAVY.waitMs, call("/git-upload-pack", { method: "POST", body: v2("fetch", [`want ${push.head}`, "done"]) }));
      expect(readLines(new Uint8Array(await fetched.arrayBuffer())).lines[0]).toMatchObject({ text: `ERR ${BUSY}` });
    } finally {
      release();
    }
  });

  it("a fetch's negotiation past a few KB is read on only in one of a few places, one a person's; past them it's told busy at once, a small one never waits, a slow one is cut off soon", async () => {
    // The review's (#148): a negotiation may be 8 MB gunzipped, read before any turn, as many at once as are sent.
    const db = new DatabaseSync(":memory:");
    const ada = liveWorker(db, "ada");
    const push = firstPush(1024);
    expect(await report(await ada.call("/git-receive-pack", { method: "POST", body: push.body }))).toEqual(["unpack ok", "ok refs/heads/main"]);
    const v2 = (args: string[]) => new Uint8Array(concat([pkt("command=fetch\n"), pkt("agent=git/2.50\n"), DELIM, ...args.map((a) => pkt(`${a}\n`)), FLUSH]));
    const answered = async (res: Response) => new TextDecoder().decode(new Uint8Array(await res.arrayBuffer()));
    // 3000 haves, some 150 KB.
    const big = v2([`want ${push.head}`, ...Array.from({ length: 3000 }, () => `have ${randomBytes(20).toString("hex")}`), "done"]);
    expect(big.byteLength).toBeGreaterThan(2 * HEAVY.negotiationSmall);
    // Mallory's and Bob's, each held at 96 KB: both places.
    const held = ["mallory", "bob"].map((user) => {
      const s = stream(big, 32 * 1024, 3);
      return { s, res: liveWorker(db, user).call("/git-upload-pack", { method: "POST", body: s.body }) };
    });
    await turn();
    expect(negotiations.size).toBe(2);
    // Carol's, and another of Mallory's: busy at once.
    for (const user of ["carol", "mallory"]) expect(await answered(await atOnce(liveWorker(db, user).call("/git-upload-pack", { method: "POST", body: big })))).toContain(`ERR ${BUSY}`);
    // A small one meanwhile: answered.
    expect(await answered(await ada.call("/git-upload-pack", { method: "POST", body: v2([`want ${push.head}`, "done"]) }))).toContain("packfile");
    // The held ones go on, are answered (one after the other's turn), and give their places back.
    for (const h of held) h.s.go();
    for (const a of await after(100, Promise.all(held.map(async (h) => answered(await h.res))))) expect(a).toContain("packfile");
    expect(negotiations.size).toBe(0);
    // One sent slowly has a deadline of its own, short (the review's: two people's, trickled for 120 s, held both
    // places that long): cut off at it, in git's words, its place given back.
    HEAVY.negotiationMs = 300;
    const slow = liveWorker(db, "mallory").call("/git-upload-pack", { method: "POST", body: stream(big, 32 * 1024, 3).body });
    await advance(HEAVY.negotiationMs - 1);
    expect(await settled(slow)).toBe(false);
    expect(await answered(await after(1, slow))).toContain("ERR This request's body took more than 0.3 s to arrive.");
    expect(negotiations.size).toBe(0);
  });

  it("a bundle out, or an upload made a file or a bundle in: 503 and why while the server is busy, the upload's parts kept for the next try", async () => {
    const { call, uploads } = liveWorker();
    HEAVY.waitMs = 50;
    let release = (await heavy.enter("someone"))!;
    const refused = await after(HEAVY.waitMs, call("/api/bundle"));
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("5");
    expect(await refused.json()).toEqual({ error: "busy", message: BUSY });
    const bundle = bundleOf(64 * 1024);
    await upload(call, "bundle-busy", bundle);
    const parts = uploads();
    const busy = await after(HEAVY.waitMs, call("/api/upload/bundle-busy/bundle", { method: "POST" }));
    expect(busy.status).toBe(503);
    expect(uploads()).toBe(parts);
    release();
    expect(await (await call("/api/upload/bundle-busy/bundle", { method: "POST" })).json()).toEqual({ branches: ["main"], head: "main" });
    expect(uploads()).toBe(0);
    release = (await heavy.enter("someone"))!;
    await upload(call, "file-busy", new Uint8Array(10));
    expect((await after(HEAVY.waitMs, call("/api/upload/file-busy/blob", { method: "POST" }))).status).toBe(503);
    release();
    // Sent whole, so the gate is free again.
    const out = await call("/api/bundle");
    expect(out.status).toBe(200);
    await out.arrayBuffer();
    expect(await (await call("/api/upload/file-busy/blob", { method: "POST" })).json()).toMatchObject({ oid: expect.stringMatching(/^[0-9a-f]{40}$/) });
  });
});

describe("pkt-lines past PKT_LINES_MAX (from the review of AUI-483)", () => {
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc") as () => void;
  /** `fn`'s result, and the most of the heap alive (after a GC) as it's sampled every few ms meanwhile. */
  const heapDuring = async <T>(fn: () => Promise<T>): Promise<[T, number]> => {
    gc();
    const before = process.memoryUsage().heapUsed;
    let peak = 0;
    const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().heapUsed - before)), 2);
    try {
      const got = await fn();
      return [got, Math.max(peak, process.memoryUsage().heapUsed - before)];
    } finally {
      clearInterval(timer);
    }
  };

  it("a body of nothing but empty pkt-lines: git's push reads them in place and is refused for no flush, in its report; its fetch at the cap, as ERR", async () => {
    // The review's: 12 MB of "0004" is 3 million lines, each an object while it was read (some 500 MB in node; a
    // 23 MB push, a gigabyte), with no flush to stop at.
    const empty = new TextEncoder().encode("0004".repeat((12 * MB) / 4));
    expect(() => readLines(empty)).toThrow(`more than ${PKT_LINES_MAX} pkt-lines`);
    const w = liveWorker();
    const [push, held] = await heapDuring(async () => (await w.call("/git-receive-pack", { method: "POST", body: empty })).text());
    expect(push).toContain("unpack bad pkt-line: no flush after the commands");
    // The body (12 MB) and the cap's lines, not millions of them.
    expect(held).toBeLessThan(80 * MB);
    expect((await (await w.call("/api/refs")).json()).branches).toEqual({});
    // A fetch's negotiation of delimiters (up to 8 MB): refused as git prints it ("remote error: …").
    const delims = new TextEncoder().encode("0001".repeat((8 * MB) / 4 - 16));
    const [fetched] = await heapDuring(async () => (await w.call("/git-upload-pack", { method: "POST", body: delims, headers: { "git-protocol": "version=2" } })).text());
    expect(fetched).toContain(`ERR more than ${PKT_LINES_MAX} pkt-lines`);
    expect(negotiations.size).toBe(0);
  });

  it("a push of pkt-lines that aren't text before its flush makes no string of them (from the re-review of AUI-483)", async () => {
    // Each line was decoded as it was read, U+FFFD for every byte: twice the body again in strings (about 60 MB alive
    // for a 23 MB push).
    const line = pkt(new Uint8Array(65516 - 4).fill(0xff));
    const lines = Math.floor((16 * MB) / line.byteLength);
    const body = new Uint8Array(line.byteLength * lines + 4);
    for (let i = 0; i < lines; i++) body.set(line, i * line.byteLength);
    body.set(FLUSH, body.byteLength - 4);
    const w = liveWorker();
    const [push, held] = await heapDuring(async () => (await w.call("/git-receive-pack", { method: "POST", body })).text());
    expect(push).toContain("unpack ok");
    // No strings of it (the body's bytes are outside the heap): some 3 MB, where decoding each line held 35 MB.
    expect(held).toBeLessThan(body.byteLength / 2);
    expect((await (await w.call("/api/refs")).json()).branches).toEqual({});
  });
});

describe("a push cut off as its pack streams in", () => {
  fakeTime();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("past HEAVY.bodyMs, a slow one is refused in git's words, gives its place back, and what came of its pack goes", async () => {
    HEAVY.bodyMs = 300;
    const commands = concat([pkt(`${ZERO_OID} ${"1".repeat(40)} refs/heads/main\0report-status\n`), FLUSH]);
    let sent = 0;
    // A pack's start, 3 MB fast (three parts stored), then 64 KB every 100 ms.
    const slow = new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          if (!sent) {
            c.enqueue(concat([commands, new TextEncoder().encode("PACK")]));
            sent = commands.byteLength;
            return;
          }
          const fast = sent < 3 * MB;
          if (!fast) await sleep(100);
          const part = new Uint8Array(fast ? MB : 64 * 1024);
          sent += part.byteLength;
          c.enqueue(part);
        },
      },
      { highWaterMark: 0 },
    );
    const w = liveWorker(undefined, "mallory");
    const pushing = w.call("/git-receive-pack", { method: "POST", body: slow, duplex: "half" } as RequestInit);
    await advance(HEAVY.bodyMs - 1);
    expect(await settled(pushing)).toBe(false);
    const said = new TextDecoder().decode(new Uint8Array(await (await after(1, pushing)).arrayBuffer()));
    expect(said).toContain("unpack the push took more than 0.3 s to arrive. Push again.");
    expect(said).toContain("ng refs/heads/main too slow");
    expect(pushes.size).toBe(0);
    expect(w.strayParts()).toBe(0);
  });

  it("a pack whose push stopped mid-body (its LiveWorker gone: nothing of it runs again) is dropped by the next request of any kind, a GET too, once it's stale", async () => {
    const w = liveWorker();
    const fs = new SqlFs(durableSql(w.db));
    // What such a push left: its row, and parts no file holds.
    const left = new PackIntake(fs, Date.now() - UNFINISHED_MS - 1000);
    left.write(concat([new TextEncoder().encode("PACK"), new Uint8Array(3 * MB)]));
    left.write(new Uint8Array(1));
    expect(w.strayParts()).toBe(3);
    // One that's still coming stays.
    const coming = new PackIntake(fs);
    coming.write(concat([new TextEncoder().encode("PACK"), new Uint8Array(MB)]));
    expect(w.strayParts()).toBe(4);
    expect((await w.call("/api/refs")).status).toBe(200);
    expect(w.strayParts()).toBe(1);
    coming.drop();
    expect(w.strayParts()).toBe(0);
  });
});
