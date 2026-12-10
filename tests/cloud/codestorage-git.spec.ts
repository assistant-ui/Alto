// CodeStorage v2 (apps/codestorage/backend): each repository file's LiveWorker
// is its git server. Stock git clones, pushes, pulls, fetches and deletes
// branches against the local cloud stack at the file's address plus .git
// (/<handle>/<folders>/<name>.git), once the owner opened the file to the web,
// with a token the repository gave out. No token, a wrong one, another
// repository's or a person who lost access: refused, as an address that names
// nothing is.
import { expect, test } from "@playwright/test";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { createGzip } from "node:zlib";
import { GIT_PUSH_MAX } from "../../apps/codestorage/backend/body";
import { connect } from "./agent";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Cli, Frame, Shell } from "./client";
import { memoryDuring } from "./memory";
import { GIT_CONFIG_ENV } from "../git";

const repoRoot = resolve(import.meta.dirname, "../..");
const MB = 1024 * 1024;
/** The limit CodeStorage declares for git (appos.openWeb.maxBody), as its manifest says. */
const PUSH_MAX: number = JSON.parse(readFileSync(join(repoRoot, "apps/codestorage/manifest.json"), "utf8")).appos.openWeb.maxBody;
const run = promisify(execFile);
test.describe.configure({ mode: "serial" });
const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
let dir: string;
let backend: string;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "codestorage-git-"));
  // The real backend module, built as the app's publish builds it.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_CODESTORAGE_VERSION: "0.0.0", APPOS_CODESTORAGE_BUILD: "1", APPOS_CODESTORAGE_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/codestorage/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  backend = readFileSync(join(built, "backend.js"), "utf8");
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Stock git, away from this machine's config and credential helpers, never prompting.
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
const gitFails = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", ["-c", "credential.helper=", ...args], { cwd, env: GIT_ENV, encoding: "utf8" });
  expect(r.status, `git ${args.join(" ")} should fail`).not.toBe(0);
  return `${r.stdout}${r.stderr}`;
};
const withToken = (url: string, token: string) => url.replace("http://", `http://git:${token}@`);

/** A CodeStorage app (the real backend), a repository "Demo repo" owned by `sub`, open to the web, with a token. */
async function setUp(sub = `ada-${uniq()}`) {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "CodeStorage", classes: ["Repo"], backend, appos: { openWeb: { maxBody: PUSH_MAX } } });
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  // Its status said if it fails: once, in a full local cloud run, it came back with no JSON, and only that was known.
  const created = await owner.json("/actors/Repo?name=Demo%20repo", { method: "POST" });
  expect(created.status, `POST /actors/Repo: ${JSON.stringify(created.body)}`).toBe(201);
  const repo = `/actor/${created.body.id as string}`;
  expect((await owner.json(`${repo}/api/refs`)).body).toMatchObject({ head: "main", branches: {}, role: "owner" });
  // The owner's handle, claimed as Home does: the address starts with it.
  await shell.fetch("/api/cloud/actors");
  const opened = await owner.json(`${repo}/_openweb`, post({ open: true }));
  expect(opened.status).toBe(200);
  // The clone URL is the file's address plus .git.
  expect(opened.body.openWeb.url).toBe(`${DASHBOARD}/${sub}/Demo%20repo.git`);
  const made = await owner.json(`${repo}/api/tokens`, post({ name: "laptop" }));
  expect(made.status).toBe(201);
  return { app, owner, repo, url: opened.body.openWeb.url as string, token: made.body.token as string, sub };
}

/** What git gets from an address that names nothing: the answer to every refusal. */
async function nothing(url: string, init: RequestInit = {}) {
  const res = await fetch(url, init);
  // The challenge names the repository's own resource metadata (docs/oauth.md), from the path alone: masked here.
  const auth = (res.headers.get("www-authenticate") ?? "").replace(/resource_metadata="[^"]*"/, 'resource_metadata="…"');
  return { status: res.status, auth, body: await res.text() };
}

test("stock git: clone an empty repository, push, clone again, pull, fetch, branches, tags, force", async () => {
  const { owner, repo, url, token } = await setUp();
  const remote = withToken(url, token);
  const a = join(dir, `a-${uniq()}`);
  // Cloning an empty repository works, with git's usual warning.
  const empty = spawnSync("git", ["-c", "credential.helper=", "clone", remote, a], { env: GIT_ENV, encoding: "utf8" });
  expect(empty.status).toBe(0);
  expect(empty.stderr).toContain("empty repository");
  writeFileSync(join(a, "README.md"), "# Demo\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "First");
  git(a, "push", "-q", "origin", "main");
  // The app sees it.
  const refs = (await owner.json(`${repo}/api/refs`)).body;
  expect(Object.keys(refs.branches)).toEqual(["main"]);
  expect(refs.branches.main).toBe(git(a, "rev-parse", "HEAD").trim());

  // A second clone, a commit there, pulled into the first.
  const b = join(dir, `b-${uniq()}`);
  git(dir, "clone", "-q", remote, b);
  expect(readFileSync(join(b, "README.md"), "utf8")).toBe("# Demo\n");
  writeFileSync(join(b, "notes.txt"), "from b\n");
  git(b, "add", ".");
  git(b, "commit", "-qm", "From b");
  git(b, "push", "-q");
  git(a, "pull", "-q", "--ff-only");
  expect(readFileSync(join(a, "notes.txt"), "utf8")).toBe("from b\n");

  // A branch and an annotated tag; fetch sees them; the branch is deleted again.
  git(a, "checkout", "-qb", "feature");
  writeFileSync(join(a, "f.txt"), "f\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "Feature");
  git(a, "tag", "-a", "v1", "-m", "v1");
  git(a, "push", "-q", "origin", "feature", "v1");
  git(b, "fetch", "-q", "--tags");
  expect(git(b, "branch", "-r").trim().split("\n").map((s) => s.trim())).toContain("origin/feature");
  expect(git(b, "tag").trim()).toBe("v1");
  git(a, "push", "-q", "origin", "--delete", "feature");
  expect(git(a, "ls-remote", "--heads", "origin").trim().split("\n").map((l) => l.split("\t")[1])).toEqual(["refs/heads/main"]);

  // A non-fast-forward push is refused unless forced.
  git(b, "reset", "-q", "--hard", "HEAD~1");
  writeFileSync(join(b, "other.txt"), "rewrite\n");
  git(b, "add", ".");
  git(b, "commit", "-qm", "Rewrite");
  expect(gitFails(b, "push", "origin", "main")).toMatch(/rejected|fetch first|non-fast-forward/);
  git(b, "push", "-q", "--force", "origin", "main");
  expect(git(a, "ls-remote", "origin", "refs/heads/main").split("\t")[0]).toBe(git(b, "rev-parse", "HEAD").trim());

  // The default branch can't be deleted from git.
  expect(gitFails(a, "push", "origin", "--delete", "main")).toContain("default branch");

  // What git pushed is what the app reads.
  const head = (await owner.json(`${repo}/api/refs`)).body.branches.main as string;
  const file = await owner.fetch(`${repo}/api/file?commit=${head}&path=other.txt`);
  expect(await file.text()).toBe("rewrite\n");
});

test("the server swaps refs only if they are what the client saw", async () => {
  const { url, token } = await setUp();
  const a = join(dir, `cas-${uniq()}`);
  git(dir, "init", "-q", a);
  writeFileSync(join(a, "x"), "x\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "x");
  git(a, "push", "-q", withToken(url, token), "main", "main:refs/heads/side");
  const head = git(a, "rev-parse", "HEAD").trim();
  // A delete of side that thinks side is somewhere else: refused, and side stays.
  const pktLine = (s: string) => (s.length + 4).toString(16).padStart(4, "0") + s;
  const body = `${pktLine(`${"1".repeat(40)} ${"0".repeat(40)} refs/heads/side\0report-status\n`)}0000`;
  const res = await fetch(`${url}/git-receive-pack`, {
    method: "POST",
    headers: { authorization: `Basic ${btoa(`git:${token}`)}`, "content-type": "application/x-git-receive-pack-request" },
    body,
  });
  expect(res.status).toBe(200);
  const report = await res.text();
  expect(report).toContain("unpack ok");
  expect(report).toContain("ng refs/heads/side stale info");
  expect(git(a, "ls-remote", withToken(url, token), "refs/heads/side").split("\t")[0]).toBe(head);
});

test("no token, a wrong one, another repository's, a viewer pushing, a person who lost access: refused", async () => {
  const { app, owner, repo, url, token } = await setUp();
  const a = join(dir, `auth-${uniq()}`);
  git(dir, "init", "-q", a);
  writeFileSync(join(a, "x"), "x\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "x");
  git(a, "push", "-q", withToken(url, token), "main");

  // No credentials: 401 with a Basic challenge, so git asks for them; just what an address that names nothing says.
  const refs = "/info/refs?service=git-upload-pack";
  const none = await nothing(`${DASHBOARD}/nobody-${uniq()}/demo.git${refs}`);
  expect(none.status).toBe(401);
  expect(none.auth).toContain("Basic");
  expect(await nothing(`${url}${refs}`, { headers: { "git-protocol": "version=2" } })).toEqual(none);
  expect(gitFails(dir, "ls-remote", url)).toMatch(/Authentication failed|could not read Username|terminal prompts disabled/);
  expect(gitFails(dir, "ls-remote", withToken(url, "csg_wrong"))).toMatch(/Authentication failed|401/);

  // Bob's token for his own repository doesn't open Ada's: he gets what an unknown address gives.
  const bob = `bob-${uniq()}`;
  const bobs = await setUp(bob);
  expect(gitFails(dir, "ls-remote", withToken(url, bobs.token))).toMatch(/Authentication failed|401/);
  const basic = (t: string) => ({ headers: { authorization: `Basic ${btoa(`git:${t}`)}`, "git-protocol": "version=2" } });
  expect(await nothing(`${url}${refs}`, basic(bobs.token))).toEqual(none);

  // As a viewer of Ada's, his token from Ada's repository fetches but doesn't push.
  expect((await owner.json(`${repo}/_members`, post({ user: bob, role: "viewer" }))).status).toBe(200);
  const bobFrame = await Frame.open(await Shell.as(bob), app, "1.0.0");
  const bobToken = (await bobFrame.json(`${repo}/api/tokens`, post({ name: "bob" }))).body.token as string;
  expect(git(dir, "ls-remote", withToken(url, bobToken), "refs/heads/main")).toContain("refs/heads/main");
  const b = join(dir, `bob-${uniq()}`);
  git(dir, "clone", "-q", withToken(url, bobToken), b);
  writeFileSync(join(b, "y"), "y\n");
  git(b, "add", ".");
  git(b, "commit", "-qm", "y");
  // In git's own words, not as a wrong token.
  expect(gitFails(b, "push", "origin", "main")).toContain("remote error: You can fetch from this repository, not push to it.");
  // Bob sees only his own tokens.
  expect(((await bobFrame.json(`${repo}/api/tokens`)).body as { name: string }[]).map((t) => t.name)).toEqual(["bob"]);

  // Removed from the file, his token stops working: nothing there for him.
  expect((await owner.fetch(`${repo}/_members`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: bob }) })).status).toBe(200);
  expect(gitFails(dir, "ls-remote", withToken(url, bobToken))).toMatch(/Authentication failed|401/);
  expect(await nothing(`${url}${refs}`, basic(bobToken))).toEqual(none);

  // A revoked token stops at once.
  const list = (await owner.json(`${repo}/api/tokens`)).body as { id: string }[];
  expect((await owner.fetch(`${repo}/api/tokens/${list[0].id}`, { method: "DELETE" })).status).toBe(200);
  expect(gitFails(dir, "ls-remote", withToken(url, token))).toMatch(/Authentication failed|401/);

  // Closed to the web: nothing there, whatever the token.
  const fresh = (await owner.json(`${repo}/api/tokens`, post({}))).body.token as string;
  expect((await owner.json(`${repo}/_openweb`, post({ open: false }))).body.openWeb).toBeNull();
  expect(await nothing(`${url}${refs}`, basic(fresh))).toEqual(none);
  // The app's own API isn't on the open web, even open and with the app's token: only git's routes are. Anything else
  // under the address takes an appOS token (docs/oauth.md).
  await owner.json(`${repo}/_openweb`, post({ open: true }));
  for (const u of [`${url}/api/refs`, `${url.replace(/\.git$/, "")}/api/refs`]) {
    const res = await fetch(u, basic(fresh));
    expect(res.status, u).toBe(401);
    expect(res.headers.get("www-authenticate"), u).toContain("Bearer resource_metadata=");
  }
});

test("the app's own calls: commit uploaded files with compare-and-swap, read them, bundles in and out", async () => {
  const { app, owner, repo, url, token, sub } = await setUp();
  // Upload a file in parts (past the 1 MB a request through appOS carries), and a small one whole.
  const big = new Uint8Array(1536 * 1024).map((_, i) => i % 251);
  const id = `up-${uniq()}`;
  expect((await owner.fetch(`${repo}/api/upload/${id}/0`, { method: "POST", body: big.slice(0, 1024 * 1024) })).status).toBe(200);
  expect((await owner.fetch(`${repo}/api/upload/${id}/1`, { method: "POST", body: big.slice(1024 * 1024) })).status).toBe(200);
  const bigOid = (await owner.json(`${repo}/api/upload/${id}/blob`, { method: "POST" })).body.oid as string;
  const small = (await owner.json(`${repo}/api/blobs`, { method: "POST", body: "hello\n" })).body.oid as string;
  const author = { name: "Ada", email: "ada@example.com" };
  const first = await owner.json(`${repo}/api/commit`, post({ branch: "main", expect: null, message: "Add files", author, changes: { "data.bin": bigOid, "src/hello.txt": small } }));
  expect(first.status).toBe(200);
  // A commit made on a stale head is refused.
  const stale = await owner.json(`${repo}/api/commit`, post({ branch: "main", expect: null, message: "Again", author, changes: { "x.txt": small } }));
  expect(stale.status).toBe(409);
  expect(stale.body.error).toBe("moved");
  expect((await owner.json(`${repo}/api/tree?commit=${first.body.oid}&dir=`)).body.map((e: { name: string }) => e.name)).toEqual(["src", "data.bin"]);
  expect((await owner.json(`${repo}/api/log?branch=main`)).body.map((c: { commit: { message: string } }) => c.commit.message)).toEqual(["Add files\n"]);

  // Stock git clones exactly that.
  const c = join(dir, `api-${uniq()}`);
  git(dir, "clone", "-q", withToken(url, token), c);
  expect(new Uint8Array(readFileSync(join(c, "data.bin")))).toEqual(big);
  expect(git(c, "log", "--format=%an <%ae>|%s").trim()).toBe("Ada <ada@example.com>|Add files");

  // A bundle out, into a new repository, in parts.
  const bundle = new Uint8Array(await (await owner.fetch(`${repo}/api/bundle`)).arrayBuffer());
  const other = await owner.liveWorker("Repo");
  await owner.json(`${other}/api/refs`);
  const up = `bn-${uniq()}`;
  for (let i = 0, n = 0; i < bundle.byteLength; i += 1024 * 1024, n++) {
    expect((await owner.fetch(`${other}/api/upload/${up}/${n}`, { method: "POST", body: bundle.slice(i, i + 1024 * 1024) })).status).toBe(200);
  }
  const imported = await owner.json(`${other}/api/upload/${up}/bundle`, { method: "POST" });
  expect(imported.body).toEqual({ branches: ["main"], head: "main" });
  expect((await owner.json(`${other}/api/refs`)).body.branches.main).toBe(first.body.oid);

  // A viewer reads but doesn't write; the name is the file's title.
  const viewer = `vic-${uniq()}`;
  await owner.json(`${repo}/_members`, post({ user: viewer, role: "viewer" }));
  const v = await Frame.open(await Shell.as(viewer), app, "1.0.0");
  expect((await v.json(`${repo}/api/refs`)).body.role).toBe("viewer");
  expect((await v.json(`${repo}/api/blobs`, { method: "POST", body: "x" })).status).toBe(403);
  expect((await owner.json(`${repo}/api/name`, post({ name: "  Analytical   Engine " }))).body.name).toBe("Analytical Engine");
  expect((await owner.rpc(repo, "title")).result).toBe("Analytical Engine");
  // A CLI signed in as the owner uses git without a token (an hour's app token, as http.extraHeader).
  const cli = await Cli.as(sub, app.did);
  const out = execFileSync("git", ["-c", `http.extraHeader=Authorization: Bearer ${cli.token}`, "ls-remote", Cli.liveWorkerUrl(app.did, repo), "refs/heads/main"], { env: GIT_ENV, encoding: "utf8" });
  expect(out.split("\t")[0]).toBe(first.body.oid);
});

test("a bundle of 40 MB fills an empty repository, its pack streamed from its parts into storage, within a Worker's memory", async () => {
  test.setTimeout(300_000);
  const { owner, repo, url, token } = await setUp();
  // A history of files of random bytes (they don't compress): past the 12 MB a bundle was held whole up to.
  const a = join(dir, `bundle-${uniq()}`);
  git(dir, "init", "-q", a);
  for (let i = 0; i < 5; i++) writeFileSync(join(a, `data-${i}.bin`), randomBytes(8 * MB));
  git(a, "add", ".");
  git(a, "commit", "-qm", "Data");
  git(a, "bundle", "create", "-q", "repo.bundle", "--all");
  const bundle = new Uint8Array(readFileSync(join(a, "repo.bundle")));
  expect(bundle.byteLength).toBeGreaterThan(40 * MB);
  // Its parts go up, as the app sends them; then it's taken in, a part at a time.
  const up = `big-${uniq()}`;
  for (let i = 0, n = 0; i < bundle.byteLength; i += MB, n++) {
    expect((await owner.fetch(`${repo}/api/upload/${up}/${n}`, { method: "POST", body: bundle.slice(i, i + MB) })).status).toBe(200);
  }
  const m = await memoryDuring(() => owner.json(`${repo}/api/upload/${up}/bundle`, { method: "POST" }));
  expect(m.result.body).toEqual({ branches: ["main"], head: "main" });
  console.log(`bundle of ${(bundle.byteLength / MB).toFixed(1)} MB taken in; workerd grew ${m.grew.toFixed(0)} MB`);
  expect(m.grew, `workerd grew from ${m.before.toFixed(0)} MB to ${m.peak.toFixed(0)} MB`).toBeLessThan(96);
  // Its parts are gone (asking again finds none), and a clone is the history it was.
  const again = await owner.json(`${repo}/api/upload/${up}/bundle`, { method: "POST" });
  expect([again.status, again.body.error]).toEqual([400, "missing-parts"]);
  const b = join(dir, `bundle-clone-${uniq()}`);
  git(dir, "clone", "-q", withToken(url, token), b);
  expect(git(b, "rev-parse", "HEAD").trim()).toBe(git(a, "rev-parse", "HEAD").trim());
});

/** A gzip bomb: `mb` megabytes of zeros, about a thousandth of that once compressed. */
async function gzipBomb(mb: number): Promise<Uint8Array> {
  const gz = createGzip({ level: 9 });
  const out: Buffer[] = [];
  gz.on("data", (c: Buffer) => out.push(c));
  const done = new Promise((r) => gz.on("end", r));
  const zeros = Buffer.alloc(MB);
  for (let i = 0; i < mb; i++) if (!gz.write(zeros)) await new Promise((r) => gz.once("drain", r));
  gz.end();
  await done;
  return new Uint8Array(Buffer.concat(out));
}

test("a gzip bomb is refused at the cap with the Worker's memory flat, to a fetch and to a push, and the repository works on", async () => {
  test.setTimeout(120_000);
  const { url, token, sub } = await setUp();
  const a = join(dir, `bomb-${uniq()}`);
  git(dir, "init", "-q", a);
  writeFileSync(join(a, "x"), "x\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "x");
  git(a, "push", "-q", withToken(url, token), "main");
  // The owner's file token: the agents' path hands back the app's own answer (the open web's turns every 4xx into its 401).
  const agent = await connect(await Shell.as(sub), url);
  const send = async (route: string, body: Uint8Array, auth: string): Promise<{ status: number; text: string; closed?: true }> => {
    try {
      const res = await fetch(`${url}/${route}`, {
        method: "POST",
        headers: { authorization: auth, "git-protocol": "version=2", "content-type": `application/x-${route}-request`, "content-encoding": "gzip" },
        body: body as BodyInit,
      });
      return { status: res.status, text: await res.text() };
    } catch (e) {
      // The refusal may come, and the connection close, before this client has sent the whole bomb: node's fetch then
      // fails as "terminated" (other side closed) instead of handing back the 413. That's the refusal too.
      const why = `${String(e)} ${String((e as { cause?: unknown }).cause ?? "")}`;
      if (!/terminated|other side closed|ECONNRESET|socket hang up/i.test(why)) throw e;
      return { status: 0, text: "", closed: true };
    }
  };
  // 1000 MB of zeros in under 1 MB. The platform hands upload-pack's body to the app as one part of up to 1 MB, and
  // streams a push's: either way, gunzipped a kilobyte at a time, it stops at the cap without ever being held. Inflated
  // whole (the runtime's DecompressionStream does that to each part), the cloud's workerd grew by about 1000 MB.
  const bomb = await gzipBomb(1000);
  expect(bomb.byteLength).toBeLessThan(MB);
  for (const route of ["git-upload-pack", "git-receive-pack"] as const) {
    const m = await memoryDuring(() => send(route, bomb, `Bearer ${agent.access}`));
    // Refused: a 413 that says why (a push: git's report), or the connection closed on the rest of the bomb.
    if (!m.result.closed && route === "git-upload-pack") {
      expect(m.result.status, route).toBe(413);
      expect(m.result.text).toContain(`at most ${8 * MB} bytes`);
    } else if (!m.result.closed) {
      expect(m.result.status, route).toBe(200);
      expect(m.result.text).toContain(`unpack this push is over ${GIT_PUSH_MAX / MB} MB, the most one may bring here`);
    }
    // Other tests share this workerd, so the margin is wide; a bomb inflated whole is four times this.
    expect(m.grew, `${route}: workerd grew from ${m.before.toFixed(0)} MB to ${m.peak.toFixed(0)} MB`).toBeLessThan(256);
  }
  // From the open web, with the repository's own token: refused too (as the address's 401, or the connection closed on
  // the rest of the bomb, as above).
  const web = await send("git-upload-pack", bomb, `Basic ${btoa(`git:${token}`)}`);
  if (!web.closed) expect(web.status).toBe(401);
  // The repository serves git as before, and nothing moved.
  const b = join(dir, `bomb-clone-${uniq()}`);
  git(dir, "clone", "-q", withToken(url, token), b);
  expect(git(b, "rev-parse", "HEAD").trim()).toBe(git(a, "rev-parse", "HEAD").trim());
});

test("a push up to the limit CodeStorage takes, past 100 MB, goes through within a Worker's memory; one past it is refused in git's words", async () => {
  test.setTimeout(600_000);
  const { url, token, owner, repo } = await setUp();
  const remote = withToken(url, token);
  const a = join(dir, `big-${uniq()}`);
  git(dir, "init", "-q", a);
  // Random files (they don't compress, so the pack is their size): one 4 MB file, the rest in 256 KB files.
  // Written and committed without blocking this process: wrangler dev closes a connection idle for 15 s, and a fetch
  // after 15 s of blocking work goes out on the pooled socket before its close is seen ("other side closed").
  const fill = async (prefix: string, bytes: number) => {
    await writeFile(join(a, `${prefix}-big.bin`), randomBytes(4 * MB));
    for (let i = 0; i < (bytes - 4 * MB) / (256 * 1024); i++) await writeFile(join(a, `${prefix}-${i}.bin`), randomBytes(256 * 1024));
    await run("git", ["add", "."], { cwd: a, env: GIT_ENV });
    await run("git", ["commit", "-qm", prefix], { cwd: a, env: GIT_ENV });
  };
  await fill("near", GIT_PUSH_MAX - MB);
  const pack = execFileSync("git", ["pack-objects", "--revs", "--stdout", "-q"], { cwd: a, env: GIT_ENV, input: "HEAD\n", maxBuffer: 256 * MB }).byteLength;
  expect(pack, "what the push carries").toBeGreaterThan(100_000_000);
  const m = await memoryDuring(() => run("git", ["-c", "credential.helper=", "push", "-q", remote, "main"], { cwd: a, env: GIT_ENV, maxBuffer: 64 * MB }));
  expect((await owner.json(`${repo}/api/refs`)).body.branches.main).toBe(git(a, "rev-parse", "HEAD").trim());
  console.log(`push of ${(pack / 1e6).toFixed(1)} MB: workerd grew from ${m.before.toFixed(0)} MB to ${m.peak.toFixed(0)} MB`);
  // This is all of workerd (SQLite, the platform's side of the stream, the allocator). The pack streams into storage
  // and is indexed from there, so it grows by far less than the pack: held whole, a 23 MB push took it up 130 MB.
  // On Linux (CI) it grows 20 to 30 MB, so 96 MB is the limit. macOS's workerd grows 91 to 123 MB here (Nov 30), so it
  // gets 160 MB: still far under a 100 MB pack held whole.
  const limit = process.platform === "darwin" ? 160 : 96;
  expect(m.grew, `workerd grew from ${m.before.toFixed(0)} MB to ${m.peak.toFixed(0)} MB`).toBeLessThan(limit);
  // One more commit whose pack is past the limit (not past what the platform lets through): refused, and main stays
  // where it was.
  const pushed = git(a, "rev-parse", "HEAD").trim();
  await fill("past", GIT_PUSH_MAX + MB / 2);
  const refused = await run("git", ["-c", "credential.helper=", "push", remote, "main"], { cwd: a, env: GIT_ENV, maxBuffer: 64 * MB }).then(
    () => {
      throw new Error("The push past the limit went through.");
    },
    (e: { stdout: string; stderr: string }) => `${e.stdout}${e.stderr}`,
  );
  expect(refused).toContain(`remote unpack failed: this push is over ${GIT_PUSH_MAX / MB} MB, the most one may bring here: push fewer commits at a time`);
  expect((await owner.json(`${repo}/api/refs`)).body.branches.main).toBe(pushed);
});
