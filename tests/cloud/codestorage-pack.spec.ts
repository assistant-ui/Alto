// CodeStorage's push takes in packs with each object capped (OBJECT_MAX,
// apps/codestorage/src/git.ts), against the local cloud stack: a 255 KB pack
// whose one blob inflates to 256 MB is refused in git's own words, nothing is
// stored, no ref moves, and the runtime's memory stays flat while it does,
// whether the blob's header tells its size or lies about it.
//
// How the cap was picked, by hand: the runtime's peak memory for a push by
// stock git of one file of N MB, each in a stack of its own:
//   APPOS_PACK_MEMORY=zeros:16 pnpm test:cloud --project=api codestorage-pack -g "by hand"
// (or random:<MB>, or bomb). And how PACK_BUDGET (src/pack.ts) was: packs
// pushed as they are, each timed, with pack:<file>,<file>… (git pack-objects
// of a real history's 11 MB, or a crafted one). And a real history pushed by
// stock git in parts, then cloned and fetched, and the app's first pages:
// history:<repository>[:<pushes>]. And pushes at once, each to a repository
// of its own, as heavy work waits its turn (backend/gate.ts):
// at-once:<pushes>:<MB>. And a whole repository imported the way a script
// does it (a mirror push, then its history, tags and branches in parts), then
// cloned and checked against it: import:<bare repository>.
import { expect, test } from "@playwright/test";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Zlib } from "fflate";
import { BLOB_MAX } from "../../apps/codestorage/src/git";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";
import { ports } from "./ports";
import { GIT_CONFIG_ENV } from "../git";

const MB = 1024 * 1024;
const repoRoot = resolve(import.meta.dirname, "../..");
/** Where the by-hand runs keep the cuts they found, by commit and limit, for the next run. */
const cache = join(repoRoot, "node_modules/.cache/codestorage-pack");
/** The limit CodeStorage declares for git (appos.openWeb.maxBody), as its manifest says. */
const PUSH_MAX: number = JSON.parse(readFileSync(join(repoRoot, "apps/codestorage/manifest.json"), "utf8")).appos.openWeb.maxBody;
test.describe.configure({ mode: "serial" });
const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
let dir: string;
let backend: string;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "codestorage-pack-"));
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_CODESTORAGE_VERSION: "0.0.0", APPOS_CODESTORAGE_BUILD: "1", APPOS_CODESTORAGE_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/codestorage/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  backend = readFileSync(join(built, "backend.js"), "utf8");
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

const GIT_ENV = {
  ...process.env,
  ...GIT_CONFIG_ENV,
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Ada",
  GIT_AUTHOR_EMAIL: "ada@example.com",
  GIT_COMMITTER_NAME: "Ada",
  GIT_COMMITTER_EMAIL: "ada@example.com",
};
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "credential.helper=", "-c", "init.defaultBranch=main", ...args], { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const withToken = (url: string, token: string) => url.replace("http://", `http://git:${token}@`);

/** A CodeStorage repository owned by a new person, open to the web, with a git token; its clone URL with the token. */
async function setUp(): Promise<string> {
  return (await setUpRepo()).url;
}

/** setUp's repository, with its owner's frame and path for the app's own calls; the app lets git bodies of `maxBody` through. */
async function setUpRepo(maxBody = 100 * MB): Promise<{ url: string; owner: Frame; repo: string }> {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "CodeStorage", classes: ["Repo"], backend, appos: { openWeb: { maxBody } } });
  const sub = `ada-${uniq()}`;
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  const repo = `/actor/${(await owner.json("/actors/Repo?name=Demo%20repo", { method: "POST" })).body.id as string}`;
  expect((await owner.json(`${repo}/api/refs`)).body).toMatchObject({ head: "main", branches: {} });
  // The owner's handle, claimed as Home does: the address starts with it.
  await shell.fetch("/api/cloud/actors");
  const opened = await owner.json(`${repo}/_openweb`, post({ open: true }));
  expect(opened.body.openWeb?.url, JSON.stringify(opened.body)).toBe(`${DASHBOARD}/${sub}/Demo%20repo.git`);
  const token = (await owner.json(`${repo}/api/tokens`, post({ name: "laptop" }))).body.token as string;
  return { url: withToken(opened.body.openWeb.url, token), owner, repo };
}

// --- The runtime's memory

/**
 * The workerd that runs the cloud stack's workers, and so CodeStorage's LiveWorkers: the wrangler on this run's sandbox
 * port starts two, a proxy on that port and the runtime beside it.
 */
function runtime(): number {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf8" })
    .split("\n")
    .flatMap((l) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l);
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }] : [];
    });
  const proxy = rows.find((r) => r.command.includes("workerd serve") && r.command.includes(`--socket-addr=entry=127.0.0.1:${ports.sandbox} `));
  const runtimes = rows.filter((r) => r.ppid === proxy?.ppid && r.pid !== proxy.pid && r.command.includes("workerd serve"));
  expect(runtimes, "the cloud stack's runtime workerd").toHaveLength(1);
  return runtimes[0].pid;
}
const rss = async (pid: number) => Number((await promisify(execFile)("ps", ["-o", "rss=", "-p", String(pid)])).stdout.trim()) * 1024;

/** `work` done while the runtime's resident memory is sampled: its result, and how far the memory rose above where it was. */
async function peakDuring<T>(work: () => Promise<T>): Promise<{ result: T; rise: number }> {
  const pid = runtime();
  const before = await rss(pid);
  let peak = before;
  let done = false;
  const sampling = (async () => {
    while (!done) peak = Math.max(peak, await rss(pid));
  })();
  try {
    const result = await work();
    return { result, rise: Math.max(peak, await rss(pid)) - before };
  } finally {
    done = true;
    await sampling;
  }
}

// --- Packs by hand

const concat = (parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const pkt = (s: string) => `${(Buffer.byteLength(s) + 4).toString(16).padStart(4, "0")}${s}`;

/** A pack of one blob whose header says `declared` bytes, its data `n` zero bytes (zlib, a megabyte at a time). */
async function bombPack(declared: number, n: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const z = new Zlib({ level: 9 }, (d) => parts.push(d));
  const zero = new Uint8Array(MB);
  for (let left = n; left > 0; left -= MB) z.push(zero.subarray(0, Math.min(MB, left)), left <= MB);
  const header = [0x30 | (declared % 16)];
  for (let rest = Math.floor(declared / 16); rest; rest = Math.floor(rest / 128)) {
    header[header.length - 1] |= 0x80;
    header.push(rest % 128);
  }
  const head = Buffer.alloc(12);
  head.write("PACK");
  head.writeUInt32BE(2, 4);
  head.writeUInt32BE(1, 8);
  const body = concat([head, new Uint8Array(header), ...parts]);
  return concat([body, new Uint8Array(await crypto.subtle.digest("SHA-1", body))]);
}

/** POSTs a pack to git-receive-pack, as git does (without side-band), to move main from `old` to `oid`; the report. */
async function receivePack(url: string, old: string, oid: string, pack: Uint8Array): Promise<string> {
  const target = new URL(url);
  const auth = `Basic ${btoa(`${decodeURIComponent(target.username)}:${decodeURIComponent(target.password)}`)}`;
  target.username = target.password = "";
  const body = concat([Buffer.from(`${pkt(`${old} ${oid} refs/heads/main\0report-status\n`)}0000`), pack]);
  const res = await fetch(`${target}/git-receive-pack`, { method: "POST", headers: { authorization: auth, "content-type": "application/x-git-receive-pack-request" }, body });
  expect(res.status).toBe(200);
  return res.text();
}

test("a pushed pack of 255 KB whose blob inflates to 256 MB is refused in git's words, storing nothing, with memory flat", async () => {
  const url = await setUp();
  const a = join(dir, `a-${uniq()}`);
  git(dir, "init", "-q", a);
  writeFileSync(join(a, "README.md"), "# Demo\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "First");
  git(a, "push", "-q", url, "main");
  const head = git(a, "rev-parse", "HEAD").trim();

  // Its header tells the truth (refused before any of it is inflated), or says 100 bytes (refused as it inflates past).
  for (const [declared, why] of [
    [256 * MB, "a blob of 256 MB is over the 100 MB limit for one object"],
    [100, "bad pack: an object inflates past the size its header gives"],
  ] as const) {
    const bomb = await bombPack(declared, 256 * MB);
    expect(bomb.byteLength).toBeLessThan(270 * 1024);
    // The runtime is shared with the suite's other tests: the least of up to three pushes is this one's.
    let least = Infinity;
    for (let i = 0; i < 3 && least >= 32 * MB; i++) {
      const { result: report, rise } = await peakDuring(() => receivePack(url, head, "1".repeat(40), bomb));
      console.log(`bomb, header ${declared} bytes: runtime memory rose ${(rise / MB).toFixed(1)} MB`);
      expect(report).toContain(`unpack ${why}\n`);
      expect(report).toContain("ng refs/heads/main unpacker error\n");
      least = Math.min(least, rise);
    }
    // isomorphic-git's indexPack, before: 783 MB for the first (it stored the blob), 266 MB for the second.
    expect(least).toBeLessThan(32 * MB);
  }

  // Stock git says why: a file just over the cap (a blob past OBJECT_MAX is taken whole up to it, never held).
  writeFileSync(join(a, "big.bin"), new Uint8Array(BLOB_MAX + 1));
  git(a, "add", ".");
  git(a, "commit", "-qm", "Big");
  const push = spawnSync("git", ["-c", "credential.helper=", "push", url, "main"], { cwd: a, env: GIT_ENV, encoding: "utf8" });
  expect(push.status).not.toBe(0);
  expect(push.stderr).toContain("remote unpack failed: a blob of 100.1 MB is over the 100 MB limit for one object");

  // Nothing moved, and the repository works as before.
  expect(git(a, "ls-remote", url, "refs/heads/main").split("\t")[0]).toBe(head);
  const b = join(dir, `b-${uniq()}`);
  git(dir, "clone", "-q", url, b);
  expect(git(b, "log", "--format=%s").trim()).toBe("First");
});

test("a commit holding a file past 16 MB (assistant-ui's 17.4 MB demo.gif) is pushed by stock git and cloned back whole", async () => {
  // As the app declares it: the platform's limit is the one a push meets in production.
  const { url } = await setUpRepo(PUSH_MAX);
  const a = join(dir, `gif-${uniq()}`);
  git(dir, "init", "-q", a);
  writeFileSync(join(a, "README.md"), "# Demo\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "First");
  git(a, "push", "-q", url, "main");
  // Random bytes, as a GIF's: its pack is past the 12 MB a push brought, its blob past the 16 MB one could hold.
  const gif = randomBytes(17_412_537);
  writeFileSync(join(a, "demo.gif"), gif);
  git(a, "add", ".");
  git(a, "commit", "-qm", "update shop example and readme");
  const push = spawnSync("git", ["-c", "credential.helper=", "push", url, "main"], { cwd: a, env: GIT_ENV, encoding: "utf8" });
  expect(push.status, push.stderr).toBe(0);
  const b = join(dir, `gif-clone-${uniq()}`);
  git(dir, "clone", "-q", url, b);
  expect(git(b, "rev-parse", "HEAD").trim()).toBe(git(a, "rev-parse", "HEAD").trim());
  expect(Buffer.compare(readFileSync(join(b, "demo.gif")), gif)).toBe(0);
  git(b, "fsck", "--strict", "--no-dangling");
});

/** The pack git makes of `to` for a server that has `have` (git pack-objects, as a push makes it). */
const packFor = (cwd: string, to: string, have: string[]) =>
  execFileSync("git", ["pack-objects", "--revs", "--stdout", "-q", "--delta-base-offset"], { cwd, input: `${to}\n${have.map((h) => `^${h}\n`).join("")}`, maxBuffer: 2 ** 31 - 1 });

/**
 * Commits of `src`'s HEAD to push it by, oldest first (topological order: a merge's other side comes before it), each
 * push's pack on top of the ones before at most `limit`: the furthest that fits each time, found by doubling and
 * halving. Kept in `cache` by HEAD.
 */
function cutsOf(src: string, limit: number): string[] {
  const head = git(src, "rev-parse", "HEAD").trim();
  const file = join(cache, `cuts-${head}-${limit}.json`);
  try {
    return JSON.parse(readFileSync(file, "utf8")) as string[];
  } catch {}
  const line = git(src, "rev-list", "--topo-order", "--reverse", "HEAD").trim().split("\n");
  const cuts: string[] = [];
  const fits = (to: number) => packFor(src, line[to], cuts).byteLength <= limit;
  for (let from = -1; from < line.length - 1; ) {
    if (!fits(from + 1)) throw new Error(`${line[from + 1]} alone makes a pack past ${limit} bytes`);
    let last = from + 1;
    let step = 1;
    while (last + step < line.length && fits(last + step)) [last, step] = [last + step, step * 2];
    for (step >>= 1; step >= 1; step >>= 1) if (last + step < line.length && fits(last + step)) last += step;
    cuts.push(line[last]);
    from = last;
  }
  mkdirSync(cache, { recursive: true });
  writeFileSync(file, JSON.stringify(cuts));
  return cuts;
}

/**
 * `src`'s history pushed by stock git in parts of at most 11 MB (as many as `most`), each to a branch of its own and the
 * last to main, each push timed with how far the runtime's memory rose; then a clone of all but the last part, the last
 * part pushed, a fetch of it into the clone, a clone of it all, and the pages the app opens first, each timed.
 */
async function history(src: string, most: number) {
  const { url, owner, repo } = await setUpRepo();
  const cuts = cutsOf(src, 11 * MB).slice(0, most);
  const work = join(dir, `h-${uniq()}`);
  git(dir, "clone", "-q", "--bare", "--single-branch", "--no-tags", src, work);
  const rows: string[] = [];
  /** A step timed and measured; one that fails is noted, and the rest go on. */
  const timed = async (step: string, work: () => Promise<unknown>) => {
    const t = performance.now();
    const { result, rise } = await peakDuring(() =>
      work().then(
        () => "",
        (e: unknown) => {
          // git's own words, whole, before the row's few.
          console.log(`${step} failed:`, (e as { stderr?: string }).stderr ?? e);
          return ` (failed: ${String((e as { stderr?: string }).stderr || (e instanceof Error ? e.message : e)).replace(/\s+/g, " ").slice(0, 160)})`;
        },
      ),
    );
    const row = `| ${step}${result} | ${Math.round(performance.now() - t)} ms | ${(rise / MB).toFixed(0)} MB |`;
    console.log(row);
    rows.push(row);
    return !result;
  };
  const gitRun = (cwd: string, ...args: string[]) => promisify(execFile)("git", ["-c", "credential.helper=", ...args], { cwd, env: GIT_ENV, maxBuffer: 64 * MB });
  const partial = join(dir, `p-${uniq()}`);
  for (const [i, cut] of cuts.entries()) {
    if (i === cuts.length - 1 && i > 0) await timed(`clone after ${i} pushes`, () => gitRun(dir, "clone", "-q", "--mirror", url, partial));
    const pack = packFor(work, cut, cuts.slice(0, i)).byteLength;
    const ref = i === cuts.length - 1 ? "main" : `part-${i + 1}`;
    await timed(`push ${i + 1} of ${cuts.length} (${(pack / MB).toFixed(1)} MB pack)`, () => gitRun(work, "push", "-q", url, `${cut}:refs/heads/${ref}`));
  }
  if (cuts.length > 1 && (await timed("fetch of the last push into that clone", () => gitRun(partial, "fetch", "-q", "origin")))) {
    expect(git(partial, "rev-parse", "main").trim()).toBe(cuts[cuts.length - 1]);
  }
  const clone = join(dir, `c-${uniq()}`);
  if (await timed(`clone after all ${cuts.length}`, () => gitRun(dir, "clone", "-q", "--bare", url, clone))) {
    expect(git(clone, "rev-parse", "main").trim()).toBe(cuts[cuts.length - 1]);
  }
  const tip = cuts[cuts.length - 1];
  const readme = git(work, "ls-tree", "--name-only", tip).split("\n").find((n) => /^readme\.md$/i.test(n)) ?? "";
  for (const [page, path] of [
    ["refs", "/api/refs"],
    ["300 newest commits", "/api/log?branch=main&depth=300"],
    ["root folder", `/api/tree?commit=${tip}`],
    ["last commit per row", `/api/last?commit=${tip}`],
    ["README", `/api/file?commit=${tip}&path=${readme}`],
    ["activity", `/api/activity?commit=${tip}`],
    ["languages", `/api/languages?commit=${tip}`],
  ]) {
    await timed(`page: ${page}`, async () => {
      const res = await owner.fetch(`${repo}${path}`);
      if (res.status !== 200) throw new Error(`${res.status} ${(await res.text()).slice(0, 120)}`);
      await res.arrayBuffer();
    });
  }
  console.log(["| step | time | runtime memory rose |", "|---|---:|---:|", ...rows].join("\n"));
}

/**
 * `n` pushes by stock git at once, each of one random file of `size` MB to a repository of its own (each LiveWorker up
 * already), all of one app, so the same backend runs them: each one's time and what git said, and how far the
 * runtime's memory rose while they ran.
 */
async function atOnce(n: number, size: number) {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "CodeStorage", classes: ["Repo"], backend, appos: { openWeb: { maxBody: 100 * MB } } });
  const sub = `ada-${uniq()}`;
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  await shell.fetch("/api/cloud/actors");
  const urls: string[] = [];
  for (let i = 0; i < n; i++) {
    const repo = `/actor/${(await owner.json(`/actors/Repo?name=Repo%20${i}`, { method: "POST" })).body.id as string}`;
    // Its LiveWorker up first: the build it runs says it's open to the web.
    expect((await owner.json(`${repo}/api/refs`)).body).toMatchObject({ head: "main", branches: {} });
    const opened = await owner.json(`${repo}/_openweb`, post({ open: true }));
    expect(opened.body.openWeb?.url, JSON.stringify(opened.body)).toBe(`${DASHBOARD}/${sub}/Repo%20${i}.git`);
    urls.push(withToken(opened.body.openWeb.url, (await owner.json(`${repo}/api/tokens`, post({ name: "laptop" }))).body.token as string));
  }
  const pushes = await Promise.all(
    urls.map(async (url, i) => {
      const a = join(dir, `n${i}-${uniq()}`);
      git(dir, "init", "-q", a);
      writeFileSync(join(a, "README.md"), "# Demo\n");
      git(a, "add", ".");
      git(a, "commit", "-qm", "First");
      git(a, "push", "-q", url, "main");
      writeFileSync(join(a, "file.bin"), randomBytes(size * MB));
      git(a, "add", ".");
      git(a, "commit", "-qm", `${size} MB`);
      return { url, a };
    }),
  );
  const t = performance.now();
  const { result, rise } = await peakDuring(() =>
    Promise.all(
      pushes.map(async ({ url, a }) => {
        const r = await promisify(execFile)("git", ["-c", "credential.helper=", "push", url, "main"], { cwd: a, env: GIT_ENV }).then(
          (o) => ({ ok: true, said: o.stderr }),
          (e: { stderr?: string }) => ({ ok: false, said: e.stderr ?? String(e) }),
        );
        return { ...r, ms: Math.round(performance.now() - t) };
      }),
    ),
  );
  for (const r of result) console.log(`push: ${r.ms} ms, ${r.ok ? "ok" : `refused: ${JSON.stringify(r.said.trim().split("\n").slice(-3).join(" / "))}`}`);
  console.log(`${n} pushes of ${size} MB at once: ${Math.round(performance.now() - t)} ms in all, runtime memory rose ${(rise / MB).toFixed(1)} MB`);
}

/**
 * A whole repository imported the way a script does it, by stock git, each step timed with what git said: a push of
 * everything (git push --mirror), then its default branch in parts of at most APPOS_IMPORT_PART_MB (default 11.5: a
 * real history's pack of that much is about what one push's CPU takes in, src/pack.ts PACK_BUDGET), oldest first (a commit too big for one alone is pushed alone), each
 * to that branch, until one is refused; then its tags (git push --tags), then its other branches in pushes that fit.
 * Then a clone of it all, its branches and tags checked against the repository's own.
 */
async function imported(src: string) {
  // As the app declares it, so the platform's own limit is the one a push meets in production.
  const { url } = await setUpRepo(PUSH_MAX);
  const rows: string[] = [];
  const gitRun = (cwd: string, ...args: string[]) => promisify(execFile)("git", ["-c", "credential.helper=", ...args], { cwd, env: GIT_ENV, maxBuffer: 64 * MB });
  const timed = async (step: string, work: () => Promise<unknown>) => {
    const t = performance.now();
    const said = await work().then(
      () => "",
      (e: { stderr?: string }) => ` (failed: ${String(e.stderr ?? e).trim().split("\n").filter((l) => !/^(To |remote: *$|hint:)/.test(l)).slice(-4).join(" / ").slice(0, 400)})`,
    );
    const row = `| ${step}${said} | ${((performance.now() - t) / 1000).toFixed(1)} s |`;
    console.log(row);
    rows.push(row);
    return !said;
  };
  const start = performance.now();
  await timed("git push --mirror", () => gitRun(src, "push", "--mirror", url));
  const limit = Number(process.env.APPOS_IMPORT_PART_MB || 11.5) * MB;
  const head = git(src, "symbolic-ref", "HEAD").trim();
  const line = git(src, "rev-list", "--topo-order", "--reverse", head).trim().split("\n");
  const cuts = partsOf(src, line, limit);
  let pushed = 0;
  for (const [i, cut] of cuts.entries()) {
    const at = git(src, "log", "-1", "--format=%cs", cut).trim();
    const size = packFor(src, cut, cuts.slice(Math.max(0, i - 1), i)).byteLength;
    if (!(await timed(`push ${i + 1} of ${cuts.length} (${at}, ${(size / MB).toFixed(1)} MB pack)`, () => gitRun(src, "push", url, `${cut}:${head}`)))) break;
    pushed++;
  }
  console.log(`${head}: ${((performance.now() - start) / 1000).toFixed(0)} s`);
  if (pushed === cuts.length) {
    await timed("git push --tags", () => gitRun(src, "push", "--tags", url));
    // The other branches, as many to a push as fit (each one's pack on top of what's there, summed).
    const tags = git(src, "for-each-ref", "--format=%(objectname)", "refs/tags").trim().split("\n");
    const others = git(src, "for-each-ref", "--sort=committerdate", "--format=%(objectname) %(refname)", "refs/heads").trim().split("\n").map((l) => l.split(" ")).filter(([, r]) => r !== head);
    const batches: string[][] = [];
    /** Branches whose own pack is past `limit`, each pushed in parts. */
    const alone: string[] = [];
    let size = Infinity;
    for (const [oid, ref] of others) {
      const own = execFileSync("git", ["pack-objects", "--revs", "--stdout", "-q", "--delta-base-offset"], { cwd: src, input: `${oid}\n^${line.at(-1)}\n${tags.map((t) => `^${t}\n`).join("")}`, maxBuffer: 2 ** 31 - 1 }).byteLength;
      if (own > limit) {
        alone.push(ref);
        continue;
      }
      if (size + own > limit) {
        batches.push([]);
        size = 0;
      }
      batches.at(-1)!.push(`${ref}:${ref}`);
      size += own;
    }
    for (const [i, refs] of batches.entries()) await timed(`branches ${i + 1} of ${batches.length} (${refs.length})`, () => gitRun(src, "push", url, ...refs));
    for (const ref of alone) {
      const own = git(src, "rev-list", "--topo-order", "--reverse", ref, `^${line.at(-1)}`).trim().split("\n");
      const parts = partsOf(src, own, limit, [line.at(-1)!]);
      for (const [i, cut] of parts.entries()) if (!(await timed(`${ref.slice(11)}: part ${i + 1} of ${parts.length}`, () => gitRun(src, "push", url, `${cut}:${ref}`)))) break;
    }
  }
  const clone = join(dir, `i-${uniq()}`);
  await timed("git clone --mirror", () => gitRun(dir, "clone", "--mirror", "-q", url, clone));
  const refsOf = (repo: string) => git(repo, "for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/tags").trim().split("\n");
  const want = refsOf(src);
  const got = new Set(refsOf(clone));
  const missing = want.filter((r) => !got.has(r));
  console.log(rows.join("\n"));
  console.log(`import: ${pushed} of ${cuts.length} parts, ${want.length - missing.length} of ${want.length} branches and tags as the source has them, ${((performance.now() - start) / 1000).toFixed(0)} s in all`);
  if (missing.length) console.log(`missing or different: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ", …" : ""}`);
}

/**
 * Cuts of `line` (commits, oldest first) to push by: the furthest whose pack on top of the last (and of `have`) fits
 * `limit`, or the next commit alone. Kept in `cache`.
 */
function partsOf(src: string, line: string[], limit: number, have: string[] = []): string[] {
  const file = join(cache, `parts-${line.at(-1)}-${limit}.json`);
  try {
    return JSON.parse(readFileSync(file, "utf8")) as string[];
  } catch {}
  const cuts: string[] = [];
  const fits = (to: number) => packFor(src, line[to], [...have, ...cuts.slice(-1)]).byteLength <= limit;
  for (let from = -1; from < line.length - 1; ) {
    let last = from + 1;
    if (fits(last)) {
      let step = 1;
      while (last + step < line.length && fits(last + step)) [last, step] = [last + step, step * 2];
      for (step >>= 1; step >= 1; step >>= 1) if (last + step < line.length && fits(last + step)) last += step;
    }
    cuts.push(line[last]);
    from = last;
  }
  mkdirSync(cache, { recursive: true });
  writeFileSync(file, JSON.stringify(cuts));
  return cuts;
}

test("by hand: the runtime's peak memory for the bomb, for a push of one file of N MB, or for packs as they are", async () => {
  // APPOS_PACK_MEMORY=bomb, <random|zeros>:<MB>, pack:<file>,<file>…, history:<repository>[:<pushes>],
  // at-once:<pushes>:<MB> or import:<bare repository>; one per run, so each starts from a runtime of its own.
  const what = process.env.APPOS_PACK_MEMORY;
  test.skip(!what, "Set APPOS_PACK_MEMORY to measure.");
  test.setTimeout(60 * 60_000);
  if (what!.startsWith("import:")) return imported(what!.slice(7));
  if (what!.startsWith("history:")) {
    const [, src, most] = what!.split(":");
    return history(src, Number(most) || Infinity);
  }
  if (what!.startsWith("at-once:")) {
    const [, n, size] = what!.split(":").map(Number);
    return atOnce(n, size);
  }
  const url = await setUp();
  // A first push, so the LiveWorker and its SQLite are up before the one measured.
  const a = join(dir, `m-${uniq()}`);
  git(dir, "init", "-q", a);
  writeFileSync(join(a, "README.md"), "# Demo\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "First");
  git(a, "push", "-q", url, "main");
  const head = git(a, "rev-parse", "HEAD").trim();
  if (what!.startsWith("pack:")) {
    for (const file of what!.slice(5).split(",")) {
      const pack = new Uint8Array(readFileSync(file));
      const t = performance.now();
      const { result, rise } = await peakDuring(() => receivePack(url, head, "1".repeat(40), pack));
      console.log(`${file}: ${Math.round(performance.now() - t)} ms, runtime memory rose ${(rise / MB).toFixed(1)} MB; ${JSON.stringify(result.split("\n")[0].slice(4))}`);
    }
    return;
  }
  if (what === "bomb") {
    for (const declared of [256 * MB, 100]) {
      const bomb = await bombPack(declared, 256 * MB);
      const { result, rise } = await peakDuring(() => receivePack(url, head, "1".repeat(40), bomb));
      console.log(`bomb, header ${declared} bytes: runtime memory rose ${(rise / MB).toFixed(1)} MB; ${JSON.stringify(result.slice(4, 120))}`);
    }
    return;
  }
  const [kind, n] = what!.split(":");
  writeFileSync(join(a, "file.bin"), kind === "random" ? randomBytes(Number(n) * MB) : new Uint8Array(Number(n) * MB));
  git(a, "add", ".");
  git(a, "commit", "-qm", `${n} MB`);
  // git runs alongside, so the sampling goes on while it pushes.
  const { rise } = await peakDuring(() => promisify(execFile)("git", ["-c", "credential.helper=", "push", "-q", url, "main"], { cwd: a, env: GIT_ENV }));
  console.log(`push of one ${kind} file of ${n} MB: runtime memory rose ${(rise / MB).toFixed(1)} MB`);
});
