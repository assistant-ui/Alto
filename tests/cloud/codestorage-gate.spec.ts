// CodeStorage's gate for heavy work (apps/codestorage/backend/gate.ts) against the local cloud stack, where one
// isolate runs every repository of a build: a push whose body trickles in a byte a second holds nothing another
// person's push or clone waits on, and loses its place soon (it's far slower than HEAVY.minRate); one person's slow
// pushes take one place, not all of them, and three people's take every place only briefly; and the file under such a
// push deleted (its LiveWorker aborted, so its request never finishes) leaves nothing held. From the reviews of
// AUI-449, where each of these left other people's pushes "busy" for minutes.
import { expect, test } from "@playwright/test";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";
import { GIT_CONFIG_ENV } from "../git";

const repoRoot = resolve(import.meta.dirname, "../..");
const PUSH_MAX: number = JSON.parse(readFileSync(join(repoRoot, "apps/codestorage/manifest.json"), "utf8")).appos.openWeb.maxBody;
const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const enc = new TextEncoder();
const pkt = (s: string) => enc.encode(`${(s.length + 4).toString(16).padStart(4, "0")}${s}`);
const ZERO = "0".repeat(40);
let dir: string;
let backend: string;
test.describe.configure({ mode: "serial" });
test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "codestorage-gate-"));
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_CODESTORAGE_VERSION: "0.0.0", APPOS_CODESTORAGE_BUILD: "1", APPOS_CODESTORAGE_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/codestorage/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  backend = readFileSync(join(built, "backend.js"), "utf8");
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));
const GIT_ENV = { ...process.env, ...GIT_CONFIG_ENV, GIT_TERMINAL_PROMPT: "0", GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "a@x", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "a@x" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "credential.helper=", "-c", "init.defaultBranch=main", ...args], { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const withToken = (url: string, token: string) => url.replace("http://", `http://git:${token}@`);

/** A repository of `app` owned by `sub`, open to the web, with a git token. */
async function repoOf(app: Awaited<ReturnType<typeof makeApp>>, sub: string, name: string) {
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  const repo = `/actor/${(await owner.json(`/actors/Repo?name=${encodeURIComponent(name)}`, { method: "POST" })).body.id as string}`;
  expect((await owner.json(`${repo}/api/refs`)).body).toMatchObject({ head: "main" });
  await shell.fetch("/api/cloud/actors");
  const opened = await owner.json(`${repo}/_openweb`, post({ open: true }));
  expect(opened.status, JSON.stringify(opened.body)).toBe(200);
  const token = (await owner.json(`${repo}/api/tokens`, post({ name: "laptop" }))).body.token as string;
  return { owner, repo, url: opened.body.openWeb.url as string, token };
}

/** A push to `url` whose body is its commands and then a pack's first bytes, a byte a second after, until `stop()`; what it was told. */
function slowPush(url: string, token: string) {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const res = fetch(`${url}/git-receive-pack`, {
    method: "POST",
    headers: { authorization: `Basic ${btoa(`git:${token}`)}`, "content-type": "application/x-git-receive-pack-request" },
    body: readable,
    // @ts-expect-error node's fetch streams a body only half duplex
    duplex: "half",
  }).then(
    async (r) => `${r.status} ${await r.text()}`,
    (e) => `failed: ${String(e)}`,
  );
  let on = true;
  void (async () => {
    await writer.write(pkt(`${ZERO} ${"1".repeat(40)} refs/heads/main\0report-status\n`));
    await writer.write(enc.encode("0000PACK"));
    while (on) {
      await new Promise((r) => setTimeout(r, 1000));
      if (on) await writer.write(new Uint8Array([0])).catch(() => (on = false));
    }
  })();
  return { res, stop: async () => ((on = false), await writer.abort("stop").catch(() => {})) };
}

test("a push trickling in holds nothing another person waits on, takes one place of its person's and loses it soon, and frees it when its file is deleted", async () => {
  test.setTimeout(3 * 60_000);
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "CodeStorage", classes: ["Repo"], backend, appos: { openWeb: { maxBody: PUSH_MAX } } });
  const mallory = await repoOf(app, `mallory-${uniq()}`, "Mallory");
  const ada = await repoOf(app, `ada-${uniq()}`, "Ada's repo");
  const a = join(dir, `a-${uniq()}`);
  git(dir, "init", "-q", a);
  const commit = (name: string) => {
    writeFileSync(join(a, name), `${name}\n`);
    git(a, "add", ".");
    git(a, "commit", "-qm", name);
  };
  commit("README.md");
  const url = withToken(ada.url, ada.token);
  const run = promisify(execFile);
  /** Ada's push or clone, which must go through within `most` ms. */
  const quick = async (what: string, args: string[], cwd: string, most = 10_000) => {
    const t = performance.now();
    const r = await run("git", ["-c", "credential.helper=", ...args], { cwd, env: GIT_ENV }).then(
      () => "ok",
      (e: { stderr?: string }) => `refused: ${e.stderr ?? e}`,
    );
    const ms = performance.now() - t;
    console.log(`${what}: ${r.split("\n")[0]}, ${Math.round(ms)} ms`);
    expect(r, what).toBe("ok");
    expect(ms, what).toBeLessThan(most);
  };
  await quick("Ada's first push", ["push", "-q", url, "main"], a);

  // Three people's pushes trickling in, a byte a second: they take every place for pushes in hand, but a byte a second
  // is far slower than a push must come (HEAVY.minRate past HEAVY.graceMs, 10 s), so they lose them soon after 10 s,
  // not at 120 s, and are told why in git's words. Ada's push waits for a place meanwhile (30 s at most) and goes in.
  const three = await Promise.all(["eve", "trent", "oscar"].map((who) => repoOf(app, `${who}-${uniq()}`, "Trickle")));
  const trickledAt = performance.now();
  const trickles = three.map((r) => slowPush(r.url, r.token));
  const toldTrickles = trickles.map((t) => t.res.then((said) => ({ said, ms: performance.now() - trickledAt })));
  await new Promise((r) => setTimeout(r, 2000));
  commit("two.txt");
  await quick("Ada's push while three people's trickle", ["push", "-q", url, "main"], a, 25_000);
  for (const { said, ms } of await Promise.all(toldTrickles)) {
    console.log(`a trickled push: ${said.split("\n")[0]}, ${Math.round(ms)} ms`);
    expect(said).toContain("unpack the push came slower than 64 KB/s. Push fewer commits at a time.");
    expect(ms).toBeLessThan(30_000);
  }
  for (const t of trickles) await t.stop();

  // Mallory's push trickles in; Ada's push and clone go through meanwhile.
  const slow = slowPush(mallory.url, mallory.token);
  await new Promise((r) => setTimeout(r, 3000));
  commit("three.txt");
  await quick("Ada's push while Mallory's trickles", ["push", "-q", url, "main"], a);
  await quick("Ada's clone while Mallory's trickles", ["clone", "-q", url, join(dir, `c-${uniq()}`)], dir);

  // Eight more of Mallory's: one push in hand a person, so the rest wait for hers, four at most, and the others are
  // refused at once; Ada's push still goes through.
  const more = Array.from({ length: 8 }, () => slowPush(mallory.url, mallory.token));
  const told: string[] = [];
  for (const m of more) void m.res.then((t) => told.push(t));
  await new Promise((r) => setTimeout(r, 5000));
  expect(told).toHaveLength(4);
  for (const t of told) expect(t).toContain("unpack CodeStorage is busy");
  commit("four.txt");
  await quick("Ada's push with Mallory's nine sent", ["push", "-q", url, "main"], a);
  for (const m of more) await m.stop();
  await slow.stop();

  // Eve's file deleted while her push trickles: its request never finishes, and holds nothing anyone waits on.
  const eve = three[0];
  const deleted = slowPush(eve.url, eve.token);
  await new Promise((r) => setTimeout(r, 2000));
  expect((await eve.owner.json(`${eve.repo}/_delete`, post({}))).status).toBe(200);
  await new Promise((r) => setTimeout(r, 2000));
  await deleted.stop();
  commit("five.txt");
  await quick("Ada's push after Eve's file went", ["push", "-q", url, "main"], a);
  await quick("Ada's clone after Eve's file went", ["clone", "-q", url, join(dir, `c-${uniq()}`)], dir);
});
