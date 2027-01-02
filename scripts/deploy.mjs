#!/usr/bin/env node
// Alto's deploy, in steps, as the deploy runner (infra/deploy-runner) runs them from the commit it deploys, so a
// step changed here ships with its commit.
//   node scripts/deploy.mjs build <dir>    packs the CLI into <dir>/cli and builds the dashboard and sandbox, side by
//                                          side, and loads the app backends' runtime
//                                          modules in workerd (check-runtime.mjs). No secret.
//   node scripts/deploy.mjs pack <dir>     packs the CLI alone, as build does: the runner packs a new release a second
//                                          time, from a clean install, and signs it only when both are the same bytes.
//   node scripts/deploy.mjs sign <dir>     signs the CLI's release: ALTO_CLI_RELEASE_KEY. Runs only site.mjs --sign,
//                                          no installed package.
//   node scripts/deploy.mjs site <dir>     deploys the site with the previous signed downloads while the new ones are checked.
//   node scripts/deploy.mjs release <dir>  publishes checked downloads on the same site, only while it is still current.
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
// Each step has one deadline, 4 minutes (a hung cf command or build fails it, its parts' process groups killed, as they
// are when this is stopped), each part's
// output prints whole as it ends (grouped when GITHUB_ACTIONS is set), and the last line is a JSON summary:
//   deploy.mjs: {"step":"deploy","ms":…,"parts":{"cloud":{"ms":…,"skipped":true},…},"superseded":false}
import { spawn, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inputs, cachedBuild } from "./deploy/cache.mjs";
import { NETWORK_EXIT } from "./deploy/network.mjs";

const [step, dirArg] = process.argv.slice(2);
if (!["build", "pack", "sign", "deploy", "site", "release"].includes(step) || !dirArg) {
  console.error("Usage: node scripts/deploy.mjs build|pack|sign|deploy|site|release <dir>");
  process.exit(2);
}
const dir = resolve(dirArg);
const cli = join(dir, step === "site" ? "previous" : "cli");
const versions = join(dir, "versions");
const plan = (name) => join(versions, `${name}.json`);
/** One deadline for the whole step: past it every part still running is killed. The runner allows a step longer. */
const DEADLINE = Date.now() + 4 * 60_000;
const gh = process.env.GITHUB_ACTIONS === "true";
const started = Date.now();
/** The commit's time: the CLI's release build and the dashboard version's tag. */
const time = execFileSync("git", ["log", "-1", "--format=%ct"], { encoding: "utf8" }).trim();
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
function part(label, cmd, args, overrides) {
  return new Promise((done) => {
    const start = Date.now();
    const child = spawn(cmd, args, { env: { ...env, ...overrides }, stdio: ["ignore", "pipe", "pipe"], detached: true });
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
      // What a failed part started may still run (a cf upload): ended, so it writes nothing under the next try.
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
      const detail = {};
      if (label === "dashboard upload") {
        for (const [, name, time] of out.matchAll(/^dashboard time: ([\w-]+) (\d+)$/gm)) detail[`dashboard ${name}`] = { ms: Number(time) };
      }
      const skipped = label === "dashboard upload" ? /^Dashboard is unchanged \([a-f0-9]{12}\); not deploying\.$/m.test(out) : /is unchanged \(/.test(out);
      done({ label, ok, ms, detail, skipped, network: code === NETWORK_EXIT && !timedOut, error: ok ? undefined : head });
    };
    child.on("error", (e) => ((out += e.message), end(127)));
    child.on("close", end);
  });
}

async function parts(list) {
  const results = await Promise.all(list.map((p) => part(...p)));
  const parts = Object.assign({}, ...results.map((r) => ({ [r.label]: { ms: r.ms, skipped: r.skipped }, ...r.detail })));
  const failed = results.filter((r) => !r.ok);
  return { ok: !failed.length, parts, errors: failed.map((r) => r.error), failed };
}

/** Each dashboard version read so far, by id: a version's tag and message never change. */
const read = new Map();
/**
 * The live dashboard version's tag (its commit's time) and message (its commit), over Cloudflare's API: which version
 * is live, then that version, unless it was read before (the second look, right before the promote, is one call then).
 */
async function live() {
  const [config] = DASHBOARD_CONFIGS;
  const id = await liveVersionId(config);
  if (!id) return {};
  if (!read.has(id)) {
    const annotations = (await scriptApi(config)(`versions/${id}`)).annotations ?? {};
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
    if (step === "site" || step === "release") throw e;
    // A whole deploy warns and continues. An upload that can't read what is live is tried again when the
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
    if (step === "site" || step === "release") throw e;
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
  const key = inputs();
  const dashboard = cachedBuild(env.ALTO_BUILD_CACHE, "dashboard", key, "workers/dashboard/dist");
  const sandbox = cachedBuild(env.ALTO_BUILD_CACHE, "sandbox", key, "workers/sandbox/dist");
  const shellReads = dashboard?.restore()?.reads;
  const sandboxReads = sandbox?.restore()?.reads;
  const shellEnv = { ALTO_BUILD_READS: join(dir, "reads.raw") };
  const sandboxEnv = { ALTO_BUILD_READS: join(dir, "sandbox.raw") };
  // Node compresses four files at a time by default.
  env.UV_THREADPOOL_SIZE = "16";
  // The landing page's build goes beside the shell's, which empties dist first: into a folder of its own, then into dist.
  const explore = join(dir, "explore");
  const r = await parts([
    pack,
    ...(shellReads ? [] : [
      ["dashboard build", "pnpm", ["dashboard:build:shell"], shellEnv],
      ["explore build", "pnpm", ["explore:build", "--outDir", explore], shellEnv],
    ]),
    ...(sandboxReads ? [] : [["sandbox build", "pnpm", ["sandbox:build"], sandboxEnv]]),
    // The app backends' modules, which live in strings no build reads, load in workerd (check-runtime.mjs).
    ["runtime check", "node", ["--no-warnings", "scripts/check-runtime.mjs"]],
    // A withdrawn sign-in key ends when it should, with the auth library this build carries (check-accounts-keys.mjs).
    ["accounts' keys check", "node", ["--no-warnings", "scripts/check-accounts-keys.mjs"]],
  ]);
  if (r.ok) {
    const reads = (path) => {
      if (!existsSync(path)) return [];
      const here = process.cwd() + "/";
      const files = readFileSync(path, "utf8").split("\n").filter((p) => p.startsWith(here) && !p.includes("/node_modules/") && !p.includes("/dist/"));
      return [...new Set(["pnpm-lock.yaml", ...files.map((p) => p.slice(here.length))])].sort();
    };
    if (shellReads) r.parts["dashboard build"] = r.parts["explore build"] = { ms: 0, skipped: true };
    else cpSync(explore, "workers/dashboard/dist", { recursive: true });
    const read = shellReads ?? reads(shellEnv.ALTO_BUILD_READS);
    if (!shellReads) dashboard?.save(read);
    if (sandboxReads) r.parts["sandbox build"] = { ms: 0, skipped: true };
    else sandbox?.save(reads(sandboxEnv.ALTO_BUILD_READS));
    if (read.length) writeFileSync(join(dir, "reads.txt"), read.join("\n"));
  }
  finish({ parts: r.parts, errors: r.errors }, r.ok ? 0 : 1);
}

if (step === "sign") {
  const r = await parts([["cli sign", "node", ["packages/cli/scripts/site.mjs", "--sign", cli]]]);
  finish({ parts: r.parts, errors: r.errors }, r.ok ? 0 : 1);
}

// Signing runs without installed dependencies.
const { dashboardConfigs, promoteDashboard, scriptApi, liveVersionId } = await import("./deploy/promote.mjs");

const DASHBOARD_CONFIGS = await dashboardConfigs();
const uploads = () => [
  ...(step === "release" ? [] : [
    ["cloud upload", "node", ["scripts/deploy-worker.mjs", "workers/cloud", "upload", plan("cloud")]],
    ["sandbox upload", "node", ["scripts/deploy-worker.mjs", "workers/sandbox", "upload", plan("sandbox")]],
  ]),
  ["dashboard upload", "node", ["scripts/deploy-dashboard.mjs", "upload", versions, "--cli", cli]],
];

/**
 * How long to wait before retrying uploads or split deploy checks. Together longer than a wrong "no such name" is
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
    const checkErrors = [];
    const failed = (name) => (e) => {
      checkErrors.push(`${name}: ${e.message}`);
    };
    const [r, before, moved] = await Promise.all([
      parts(list),
      newerLive().catch(failed("live dashboard")),
      mainMoved().catch(failed("main")),
    ]);
    Object.assign(done, r.parts);
    const retryable = r.failed.every((f) => f.network);
    // A network failure of a commit that is no longer the newest is no failure.
    if (!retryable || before || moved || (r.ok && !checkErrors.length)) return { ok: retryable, parts: done, errors: r.errors, before, moved };
    const wait = WAITS[tries - 1];
    if (!wait) return { ok: false, parts: done, errors: [...r.errors, ...checkErrors].map((e) => `${e}, the network, ${tries} tries`) };
    list = list.filter(([label]) => r.failed.some((f) => f.label === label));
    console.log(`${[...list.map(([label]) => label), ...checkErrors].join(", ")}: the network failed; trying again in ${wait / 1000} s.`);
    for (let left = wait; left > 0; left -= 5_000) {
      await new Promise((go) => setTimeout(go, 5_000));
      // This poll can end the wait early. The next try still requires a fresh check.
      const movedNow = await mainMoved().catch((e) => console.log(`Couldn't read main's head (${e.message}).`));
      if (movedNow) return { ok: true, parts: done, moved: movedNow };
    }
  }
}

if (step === "deploy" || step === "site" || step === "release") {
  if (step !== "deploy") {
    if (!process.env.ALTO_DEPLOY_MAIN_URL || !process.env.ALTO_DEPLOY_SHA) throw new Error("A split deploy requires a confirmed main.");
    const check = step === "site" ? "--current" : "--unsigned";
    const said = execFileSync(process.execPath, ["packages/cli/scripts/site.mjs", check, cli], { encoding: "utf8" });
    if (step === "release" && !/^unsigned: *$/m.test(said)) throw new Error("The new downloads are not all signed.");
  }
  if (!process.env.CLOUDFLARE_API_TOKEN) finish({ errors: ["no CLOUDFLARE_API_TOKEN"] }, 1);
  mkdirSync(versions, { recursive: true });
  // The newest-wins check goes alongside the uploads, which put nothing live: a superseded deploy promotes nothing.
  const r = await uploadAll();
  const { before, moved } = r;
  if (!r.ok) {
    if (gh) console.log("::error::An upload or check failed: nothing went live.");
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
  const w = await parts(step === "release" ? [] : [
    ["cloud", "node", ["scripts/deploy-worker.mjs", "workers/cloud", "promote", plan("cloud")]],
    ["sandbox", "node", ["scripts/deploy-worker.mjs", "workers/sandbox", "promote", plan("sandbox")]],
  ]);
  const all = { ...uploaded, ...w.parts };
  if (!w.ok) {
    if (gh) console.log("::error::The dashboard's new version stays unpromoted: the live dashboard is unchanged.");
    finish({ parts: all, errors: w.errors }, 1);
  }
  // Last, right before the promote: a newer commit live, or main moved meanwhile, and this commit's dashboard isn't put
  // live. Its cloud or sandbox, if either went live, may now be over the newer commit's (whose deploy can have done them
  // already): exit 3, and main deploys again (deploy-worker.mjs puts back each Worker that differs from main's).
  let after, movedSince;
  try {
    [after, movedSince] = await Promise.all([newerLive(), mainMoved()]);
    if (step === "release" && !after && !movedSince) {
      const expected = JSON.parse(readFileSync(plan("site"), "utf8"));
      const ids = await Promise.all(DASHBOARD_CONFIGS.map(liveVersionId));
      if (expected.sha !== process.env.ALTO_DEPLOY_SHA || !ids.every((id, i) => id && id === expected.ids[i])) throw new Error("The dashboard changed during release verification.");
    }
  } catch (e) {
    finish({ parts: all, errors: [e.message] }, 1);
  }
  if (after || movedSince) {
    const changed = Object.entries(w.parts).filter(([, v]) => !v.skipped).map(([k]) => k);
    const newer = after ? `${after.sha} went live meanwhile` : `main moved to ${movedSince} meanwhile`;
    console.log(`${newer}: this commit's dashboard isn't put live${changed.length ? `, but its ${changed.join(" and ")} deployed: main deploys again` : ""}.`);
    finish({ parts: all, superseded: true, live: after?.sha, main: movedSince, ...(changed.length && { errors: [`${changed.join(", ")} of an older commit may be live under a newer dashboard`] }) }, changed.length ? 3 : 0);
  }
  if (uploaded["dashboard upload"].skipped) {
    if (step === "site") recordSite(JSON.parse(readFileSync(plan("dashboard.live"), "utf8")).versions);
    finish({ parts: { ...all, "dashboard promote": { ms: 0, skipped: true } } });
  }
  // Here, not as a part of its own: a process more, and a connection to Cloudflare's API more, are ~0.3 s.
  const start = Date.now();
  const error = await promoteDashboard(DASHBOARD_CONFIGS, versions).then((ids) => {
    if (step === "site") recordSite(ids);
  }, (e) => e.message);
  const ms = Date.now() - start;
  const head = `dashboard promote: ${error ? `failed (${error})` : "done"} in ${(ms / 1000).toFixed(1)}s`;
  console.log(gh && error ? `::error::${head}` : `--- ${head}`);
  finish({ parts: { ...all, "dashboard promote": { ms, skipped: false } }, ...(error && { errors: [head] }) }, error ? 1 : 0);
}

function recordSite(ids) {
  writeFileSync(plan("site"), JSON.stringify({ sha: process.env.ALTO_DEPLOY_SHA, ids }));
}
