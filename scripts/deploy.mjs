#!/usr/bin/env node
// Alto's deploy, in steps, as the deploy runner (infra/deploy-runner) runs them from the commit it deploys, so a
// step changed here ships with its commit.
//   node scripts/deploy.mjs build <dir>    packs the CLI into <dir>/cli and builds the dashboard and sandbox, side by
//                                          side, checks the types of the three Workers
//                                          (tsconfig.deploy.json) and loads the app backends' runtime
//                                          modules in workerd (check-runtime.mjs). No secret.
//   node scripts/deploy.mjs pack <dir>     packs the CLI alone, as build does: the runner packs a new release a second
//                                          time, from a clean install, and signs it only when both are the same bytes.
//   node scripts/deploy.mjs sign <dir>     signs the CLI's release: ALTO_CLI_RELEASE_KEY. Runs only site.mjs --sign,
//                                          no installed package.
//   node scripts/deploy.mjs deploy <dir>   CLOUDFLARE_API_TOKEN and ALTO_BUILT_FILES_R2_TOKEN (the site's built files
//                                          to R2, scripts/built-files.mjs): uploads new versions of cloud, sandbox (each only
//                                          when it changed: deploy-worker.mjs) and the dashboard, none live yet; then
//                                          puts cloud and sandbox live, then the dashboard, since it calls them.
//                                          An upload that only the network stopped is tried again for a minute and a
//                                          half (uploadAll), a promote never.
//                                          Done then: to go back, scripts/back.mjs, by hand.
// ALTO_DEPLOY_SHA is the commit (each Worker version's message, which nomOS's prod watcher reads).
//
// Newest wins: the CLI's release build and the dashboard version's tag are the commit's time, and before deploying
// and again right before the dashboard's promote, deploy looks at the live dashboard's tag and at main's head (ALTO_DEPLOY_MAIN_URL,
// below). When main moved on, or a newer commit is live (a deploy by hand beside the runner, or a late one, say), it stops: exit 0 ("superseded"), as the newer commit's deploy follows; but 3 when that's found after this
// one's cloud or sandbox deployed: whoever ran this deploys main again.
//
// Each step has one deadline, 4 minutes (a hung wrangler or build fails it, its parts' process groups killed, as they
// are when this is stopped), each part's
// output prints whole as it ends (grouped when GITHUB_ACTIONS is set), and the last line is a JSON summary:
//   deploy.mjs: {"step":"deploy","ms":…,"parts":{"cloud":{"ms":…,"skipped":true},…},"superseded":false}
import { spawn, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJsonc } from "./deploy/jsonc.mjs";
import { NETWORK_EXIT } from "./deploy/network.mjs";
import { promoteDashboard } from "./deploy/promote.mjs";

const [step, dirArg] = process.argv.slice(2);
if (!["build", "pack", "sign", "deploy"].includes(step) || !dirArg) {
  console.error("Usage: node scripts/deploy.mjs build|pack|sign|deploy <dir>");
  process.exit(2);
}
const dir = resolve(dirArg);
const cli = join(dir, "cli");
const versions = join(dir, "versions");
const plan = (name) => join(versions, `${name}.json`);
/** One deadline for the whole step: past it every part still running is killed. The runner allows a step longer. */
const DEADLINE = Date.now() + 4 * 60_000;
const gh = process.env.GITHUB_ACTIONS === "true";
const started = Date.now();
/** The commit's time: the CLI's release build and the dashboard version's tag. */
const time = execFileSync("git", ["log", "-1", "--format=%ct"], { encoding: "utf8" }).trim();
// node_modules/.bin first, as a pnpm script has it: deploy-worker.mjs runs wrangler, and is run by node itself.
// The live site's CLI release: a CLI that packs the same keeps it (site.mjs), so the dashboard's files stay as they were.
const ALTO_CLI_LIVE_URL = "https://alto-os.com/alto-cli.json?names=alto-cli";
const env = { ...process.env, PATH: `${resolve("node_modules/.bin")}:${process.env.PATH}`, ALTO_CLI_BUILD: time, ALTO_DEPLOY_TIME: time, ALTO_CLI_LIVE_URL };

/** Each running part's process group: killed at the deadline, and when this is told to stop (the runner's limit). */
const running = new Set();
const killAll = () => {
  for (const pid of running) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {}
  }
};
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => (killAll(), process.exit(143)));

/** One part: its output kept and printed whole when it ends; killed with its process group at the step's deadline. */
function part(label, cmd, args) {
  return new Promise((done) => {
    const start = Date.now();
    const child = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    running.add(child.pid);
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }, Math.max(0, DEADLINE - Date.now()));
    const end = (code) => {
      clearTimeout(timer);
      running.delete(child.pid);
      const ms = Date.now() - start;
      const ok = code === 0 && !timedOut;
      // What a failed part started may still run (a wrangler, uploading): ended, so it writes nothing under the next try.
      if (!ok) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
      }
      const head = `${label}: ${ok ? "done" : timedOut ? "killed at the step's deadline (4 min)" : `failed (exit ${code})`} in ${(ms / 1000).toFixed(1)}s`;
      if (gh) console.log(ok ? `::group::${head}` : `::error::${head}`);
      else console.log(`--- ${head}`);
      process.stdout.write(out.endsWith("\n") || !out ? out : `${out}\n`);
      if (gh && ok) console.log("::endgroup::");
      done({ label, ok, ms, skipped: /is unchanged \(/.test(out), network: code === NETWORK_EXIT && !timedOut, error: ok ? undefined : [head, /^.*: error TS\d+: .*$/m.exec(out)?.[0]].filter(Boolean).join(": ") });
    };
    child.on("error", (e) => ((out += e.message), end(127)));
    child.on("close", end);
  });
}

async function parts(list) {
  const results = await Promise.all(list.map((p) => part(...p)));
  return { ok: results.every((r) => r.ok), parts: Object.fromEntries(results.map((r) => [r.label, { ms: r.ms, skipped: r.skipped }])), errors: results.filter((r) => !r.ok).map((r) => r.error), failed: results.filter((r) => !r.ok) };
}

/** Cloudflare's API for the Worker a wrangler config names: GET `path` under its script. */
function scriptApi(configPath) {
  const config = readJsonc(readFileSync(configPath, "utf8"), configPath);
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? config.account_id;
  return async (path) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${config.name}/${path}`, { headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(15_000) });
    const body = await res.json();
    if (!body.success) throw new Error(`${path}: ${res.status} ${JSON.stringify(body.errors)}`);
    return body.result;
  };
}
/** The Worker's one live version's id; undefined when its deployment splits traffic. */
async function liveVersionId(configPath) {
  const [deployment] = (await scriptApi(configPath)("deployments")).deployments;
  return deployment?.versions.length === 1 ? deployment.versions[0].version_id : undefined;
}
/** Each dashboard version read so far, by id: a version's tag and message never change. */
const read = new Map();
/**
 * The live dashboard version's tag (its commit's time) and message (its commit), over Cloudflare's API: which version
 * is live, then that version, unless it was read before (the second look, right before the promote, is one call then).
 */
async function live() {
  const configPath = "workers/dashboard/wrangler.jsonc";
  const id = await liveVersionId(configPath);
  if (!id) return {};
  if (!read.has(id)) {
    const annotations = (await scriptApi(configPath)(`versions/${id}`)).annotations ?? {};
    read.set(id, { time: Number(annotations["workers/tag"]) || 0, sha: annotations["workers/message"] });
  }
  return read.get(id);
}

/** A commit newer than this one is live (a tag that isn't a time, from before tags, counts as older). */
async function newerLive() {
  try {
    const l = await live();
    return l.time > Number(time) ? l : undefined;
  } catch (e) {
    // This check failing stops no deploy; it's said. An upload that can't read what is live is tried again when the
    // network failed, and deploys whole on any other error (deploy-worker.mjs).
    console.log(`${gh ? "::warning::" : ""}Couldn't read the live dashboard's version (${e.message}): deploying without the newest-wins check.`);
  }
}

/**
 * main's head on GitHub, when the caller says where to ask (ALTO_DEPLOY_MAIN_URL, answering with the sha, with
 * ALTO_DEPLOY_MAIN_TOKEN as its bearer): the runner's own /main, or GitHub's API for a deploy by hand.
 */
async function mainMoved() {
  const url = process.env.ALTO_DEPLOY_MAIN_URL;
  if (!url) return undefined;
  try {
    const token = process.env.ALTO_DEPLOY_MAIN_TOKEN;
    const res = await fetch(url, { headers: { accept: "application/vnd.github.sha", ...(token && { authorization: `Bearer ${token}` }) }, signal: AbortSignal.timeout(10_000) });
    const head = (await res.text()).trim();
    if (!res.ok || !/^[0-9a-f]{40}$/.test(head)) throw new Error(`${res.status} ${head.slice(0, 100)}`);
    return head !== process.env.ALTO_DEPLOY_SHA ? head : undefined;
  } catch (e) {
    console.log(`${gh ? "::warning::" : ""}Couldn't read main's head (${e.message}): deploying without that check.`);
  }
}

const finish = (summary, code = 0) => {
  console.log(`deploy.mjs: ${JSON.stringify({ step, ms: Date.now() - started, ...summary })}`);
  process.exit(code);
};

const pack = ["cli pack", "node", ["packages/cli/scripts/site.mjs", cli]];
if (step === "pack") {
  const r = await parts([pack]);
  finish({ parts: {}, errors: r.errors }, r.ok ? 0 : 1);
}

if (step === "build") {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // What a build can keep for the next one, in the runner's folder for it.
  if (process.env.XDG_CACHE_HOME) env.ALTO_BUILD_CACHE = join(process.env.XDG_CACHE_HOME, "alto-build");
  // What the shell's build reads (scripts/build/reads.ts), for landings: <dir>/reads.txt, by its path in the repository.
  env.ALTO_BUILD_READS = join(dir, "reads.raw");
  // Node compresses four files at a time by default.
  env.UV_THREADPOOL_SIZE = "16";
  // The landing page's build goes beside the shell's, which empties dist first: into a folder of its own, then into dist.
  const explore = join(dir, "explore");
  const r = await parts([
    pack,
    ["dashboard build", "pnpm", ["dashboard:build:shell"]],
    ["explore build", "pnpm", ["explore:build", "--outDir", explore]],
    ["sandbox build", "pnpm", ["sandbox:build"]],
    // What the three Workers are built from, in any folder; an error in an app, a build script or the dev server alone stops no deploy. The CLI's pack checks its own.
    ["types check", "tsc", ["--noEmit", "-p", "tsconfig.deploy.json"]],
    // The app backends' modules, which live in strings no build reads, load in workerd (check-runtime.mjs).
    ["runtime check", "node", ["--no-warnings", "scripts/check-runtime.mjs"]],
    // A withdrawn sign-in key ends when it should, with the auth library this build carries (check-accounts-keys.mjs).
    ["accounts' keys check", "node", ["--no-warnings", "scripts/check-accounts-keys.mjs"]],
  ]);
  if (r.ok) cpSync(explore, "workers/dashboard/dist", { recursive: true });
  if (r.ok && existsSync(env.ALTO_BUILD_READS)) {
    const here = `${process.cwd()}/`;
    const read = new Set(readFileSync(env.ALTO_BUILD_READS, "utf8").split("\n").filter((path) => path.startsWith(here) && !path.includes("/node_modules/") && !path.includes("/dist/")).map((path) => path.slice(here.length)));
    // What it takes from node_modules is the lockfile's.
    read.add("pnpm-lock.yaml");
    writeFileSync(join(dir, "reads.txt"), [...read].sort().join("\n"));
  }
  finish({ parts: r.parts, errors: r.errors }, r.ok ? 0 : 1);
}

if (step === "sign") {
  const r = await parts([["cli sign", "node", ["packages/cli/scripts/site.mjs", "--sign", cli]]]);
  finish({ parts: r.parts, errors: r.errors }, r.ok ? 0 : 1);
}

const uploads = () => [
  ["cloud upload", "node", ["scripts/deploy-worker.mjs", "workers/cloud/wrangler.jsonc", "upload", plan("cloud")]],
  ["sandbox upload", "node", ["scripts/deploy-worker.mjs", "workers/sandbox/wrangler.jsonc", "upload", plan("sandbox")]],
  ["dashboard upload", "node", ["scripts/deploy-dashboard.mjs", "upload", versions, "--cli", cli]],
];

/**
 * How long to wait before each new try of an upload the network stopped. Together longer than a wrong "no such name" is
 * kept: Dec 30, one failed answer from the resolver left the Mac without the address for 80 s, and five deploys failed.
 */
const WAITS = [5_000, 10_000, 20_000, 30_000, 30_000];

/**
 * The uploads, and whether a newer commit is live or on main, asked anew with each try. Only the parts the network
 * stopped run again, and only when nothing else failed: an upload puts nothing live, and only the last one's version
 * ids are promoted. While it waits, main moving ends it, so the newer push goes first.
 */
async function uploadAll() {
  let list = uploads();
  const done = {};
  for (let tries = 1; ; tries++) {
    const [r, before, moved] = await Promise.all([parts(list), newerLive(), mainMoved()]);
    Object.assign(done, r.parts);
    const network = !r.ok && r.failed.every((f) => f.network);
    // A network failure of a commit that is no longer the newest is no failure.
    if (r.ok || !network || before || moved) return { ok: r.ok || network, parts: done, errors: r.errors, before, moved };
    const wait = WAITS[tries - 1];
    if (!wait) return { ok: false, parts: done, errors: r.errors.map((e) => `${e}, the network, ${tries} tries`) };
    list = list.filter(([label]) => r.failed.some((f) => f.label === label));
    console.log(`${list.map(([label]) => label).join(", ")}: the network failed; trying again in ${wait / 1000} s.`);
    for (let left = wait; left > 0; left -= 5_000) {
      await new Promise((go) => setTimeout(go, 5_000));
      const movedNow = await mainMoved();
      if (movedNow) return { ok: true, parts: done, moved: movedNow };
    }
  }
}

if (step === "deploy") {
  if (!process.env.CLOUDFLARE_API_TOKEN) finish({ errors: ["no CLOUDFLARE_API_TOKEN"] }, 1);
  mkdirSync(versions, { recursive: true });
  // The newest-wins check goes alongside the uploads, which put nothing live: a superseded deploy promotes nothing.
  const r = await uploadAll();
  const { before, moved } = r;
  if (!r.ok) {
    if (gh) console.log("::error::An upload failed: nothing went live.");
    finish({ parts: r.parts, errors: r.errors }, 1);
  }
  if (before || moved) {
    console.log(before ? `${before.sha} (from ${new Date(before.time * 1000).toISOString()}) is live, newer than this commit: not deploying it.` : `main is ${moved} now: not deploying this commit, the newer one deploys.`);
    finish({ parts: r.parts, superseded: true, live: before?.sha, main: moved });
  }
  await promoteAll(r.parts);
}

/** Cloud and sandbox live, then (main and the live dashboard checked again) the dashboard. */
async function promoteAll(uploaded) {
  const w = await parts([
    ["cloud", "node", ["scripts/deploy-worker.mjs", "workers/cloud/wrangler.jsonc", "promote", plan("cloud")]],
    ["sandbox", "node", ["scripts/deploy-worker.mjs", "workers/sandbox/wrangler.jsonc", "promote", plan("sandbox")]],
  ]);
  const all = { ...uploaded, ...w.parts };
  if (!w.ok) {
    if (gh) console.log("::error::The dashboard's new version stays unpromoted: the live dashboard is unchanged.");
    finish({ parts: all, errors: w.errors }, 1);
  }
  // Last, right before the promote: a newer commit live, or main moved meanwhile, and this commit's dashboard isn't put
  // live. Its cloud or sandbox, if either went live, may now be over the newer commit's (whose deploy can have done them
  // already): exit 3, and main deploys again (deploy-worker.mjs puts back each Worker that differs from main's).
  const [after, movedSince] = await Promise.all([newerLive(), mainMoved()]);
  if (after || movedSince) {
    const changed = Object.entries(w.parts).filter(([, v]) => !v.skipped).map(([k]) => k);
    const newer = after ? `${after.sha} went live meanwhile` : `main moved to ${movedSince} meanwhile`;
    console.log(`${newer}: this commit's dashboard isn't put live${changed.length ? `, but its ${changed.join(" and ")} deployed: main deploys again` : ""}.`);
    finish({ parts: all, superseded: true, live: after?.sha, main: movedSince, ...(changed.length && { errors: [`${changed.join(", ")} of an older commit may be live under a newer dashboard`] }) }, changed.length ? 3 : 0);
  }
  // Here, not as a part of its own: a process more, and a connection to Cloudflare's API more, are ~0.3 s.
  const start = Date.now();
  const error = await promoteDashboard(versions).then(() => undefined, (e) => e.message);
  const ms = Date.now() - start;
  const head = `dashboard promote: ${error ? `failed (${error})` : "done"} in ${(ms / 1000).toFixed(1)}s`;
  console.log(gh && error ? `::error::${head}` : `--- ${head}`);
  finish({ parts: { ...all, "dashboard promote": { ms, skipped: false } }, ...(error && { errors: [head] }) }, error ? 1 : 0);
}
