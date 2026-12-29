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
//   node scripts/deploy.mjs deploy <dir>   CLOUDFLARE_API_TOKEN and ALTO_BUILT_FILES_R2_TOKEN (the site's built files
//                                          to R2, scripts/built-files.mjs): uploads new versions of cloud, sandbox (each only
//                                          when it changed: deploy-worker.mjs) and the dashboard, none live yet; then
//                                          puts cloud and sandbox live, then the dashboard, since it calls them;
//                                          then checks alto-os.com serves this commit and loads (verify-live.mjs)
//                                          and, when it doesn't, puts back what was live before (below).
// ALTO_DEPLOY_SHA is the commit (each Worker version's message, which nomOS's prod watcher reads).
//
// Newest wins: the CLI's release build and the dashboard version's tag are the commit's time, and before deploying
// and again right before the dashboard's promote, deploy looks at the live dashboard's tag and at main's head (ALTO_DEPLOY_MAIN_URL,
// below). When main moved on, or a newer commit is live (a deploy by hand beside the runner, or a late one, say), it stops: exit 0 ("superseded"), as the newer commit's deploy follows; but 3 when that's found after this
// one's cloud or sandbox deployed: whoever ran this deploys main again (runner.mjs).
//
// After the promote, verify-live.mjs loads alto-os.com signed out (Home, Explore and the landing page's own build: this commit's alto-build, every file
// they name, and in a headless Chromium where there is one, no page error and each page's content drawn). When that fails, the
// versions live before this deploy go back up, the dashboard first (both Workers), then the sandbox and cloud versions
// this deploy promoted as code alone; one deployed whole (its config changed, maybe a migration) stays, and the error
// says so. Nothing goes back when another commit's dashboard is live by then. The step then fails (exit 1): the
// runner's "deploy failed" line, which nomOS's errors read, says "rolled back".
//
// Each step has one deadline, 4 minutes (a hung wrangler or build fails it, its parts' process groups killed, as they
// are when this is stopped), each part's
// output prints whole as it ends (grouped when GITHUB_ACTIONS is set), and the last line is a JSON summary:
//   deploy.mjs: {"step":"deploy","ms":…,"parts":{"cloud":{"ms":…,"skipped":true},…},"superseded":false}
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJsonc } from "./deploy/jsonc.mjs";
import { promote, uploadedVersion } from "./deploy/promote.mjs";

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
      const head = `${label}: ${ok ? "done" : timedOut ? "killed at the step's deadline (4 min)" : `failed (exit ${code})`} in ${(ms / 1000).toFixed(1)}s`;
      if (gh) console.log(ok ? `::group::${head}` : `::error::${head}`);
      else console.log(`--- ${head}`);
      process.stdout.write(out.endsWith("\n") || !out ? out : `${out}\n`);
      if (gh && ok) console.log("::endgroup::");
      done({ label, ok, ms, skipped: /is unchanged \(/.test(out), error: ok ? undefined : head, output: out });
    };
    child.on("error", (e) => ((out += e.message), end(127)));
    child.on("close", end);
  });
}

async function parts(list) {
  const results = await Promise.all(list.map((p) => part(...p)));
  return { ok: results.every((r) => r.ok), parts: Object.fromEntries(results.map((r) => [r.label, { ms: r.ms, skipped: r.skipped }])), errors: results.filter((r) => !r.ok).map((r) => r.error), output: results.map((r) => r.output).join("\n") };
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
/** The live dashboard version's tag (its commit's time) and message (its commit), over Cloudflare's API. */
async function live() {
  const configPath = "workers/dashboard/wrangler.jsonc";
  const id = await liveVersionId(configPath);
  if (!id) return {};
  const annotations = (await scriptApi(configPath)(`versions/${id}`)).annotations ?? {};
  return { time: Number(annotations["workers/tag"]) || 0, sha: annotations["workers/message"] };
}

/** The Workers a deploy puts live, in the order a rollback puts them back: the dashboard's two, sandbox, cloud. */
const WORKERS = { dashboard: ["workers/dashboard/wrangler.jsonc", "workers/dashboard/wrangler.alto.jsonc"], sandbox: ["workers/sandbox/wrangler.jsonc"], cloud: ["workers/cloud/wrangler.jsonc"] };
/** Each Worker's live version id before this deploy promotes anything, by config; one that can't be read is missing. */
async function liveBefore() {
  const all = Object.values(WORKERS).flat();
  const ids = await Promise.all(all.map((c) => liveVersionId(c).catch((e) => console.log(`Couldn't read ${c}'s live version (${e.message}): it can't be rolled back.`))));
  return Object.fromEntries(all.map((c, i) => [c, ids[i]]).filter(([, id]) => id));
}
/** A commit newer than this one is live (a tag that isn't a time, from before tags, counts as older). */
async function newerLive() {
  try {
    const l = await live();
    return l.time > Number(time) ? l : undefined;
  } catch (e) {
    // Cloudflare's API not answering stops no deploy (deploy-worker.mjs deploys then too); it's said.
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
  const r = await parts([
    pack,
    ["dashboard build", "pnpm", ["dashboard:build"]],
    ["sandbox build", "pnpm", ["sandbox:build"]],
    // The app backends' modules, which live in strings no build reads, load in workerd (check-runtime.mjs).
    ["runtime check", "node", ["--no-warnings", "scripts/check-runtime.mjs"]],
  ]);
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

if (step === "deploy") {
  if (!process.env.CLOUDFLARE_API_TOKEN) finish({ errors: ["no CLOUDFLARE_API_TOKEN"] }, 1);
  mkdirSync(versions, { recursive: true });
  // The newest-wins check goes alongside the uploads, which put nothing live: a superseded deploy promotes nothing.
  const [r, before, moved, previous] = await Promise.all([parts(uploads()), newerLive(), mainMoved(), liveBefore()]);
  if (!r.ok) {
    if (gh) console.log("::error::An upload failed: nothing went live.");
    finish({ parts: r.parts, errors: r.errors }, 1);
  }
  if (before || moved) {
    console.log(before ? `${before.sha} (from ${new Date(before.time * 1000).toISOString()}) is live, newer than this commit: not deploying it.` : `main is ${moved} now: not deploying this commit, the newer one deploys.`);
    finish({ parts: r.parts, superseded: true, live: before?.sha, main: moved });
  }
  await promoteAll(r.parts, previous);
}

/** Cloud and sandbox live, then (main and the live dashboard checked again) the dashboard. */
async function promoteAll(uploaded, previous) {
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
  const p = await parts([["dashboard promote", "node", ["scripts/deploy-dashboard.mjs", "promote", versions]]]);
  if (!p.ok) finish({ parts: { ...all, ...p.parts }, errors: p.errors }, 1);
  // Its own deadline: the step's, less 30 s for the rollback, so it always ends with its summary before the step does.
  env.ALTO_VERIFY_DEADLINE = String(DEADLINE - 30_000);
  // Which version is this deploy's, for the check to tell a missing file from a machine still on the version before.
  env.ALTO_VERSION_ID = uploadedVersion(join(versions, "alto.version.json"));
  const v = await parts([["verify", "node", ["scripts/verify-live.mjs"]]]);
  const done = { ...all, ...p.parts, ...v.parts };
  const found = JSON.parse(v.output.match(/^verify-live\.mjs: (.*)$/m)?.[1] ?? "{}");
  // Live, but the check couldn't tell of these pages (this machine too slow, no browser): the runner says so in a line of its own.
  if (v.ok) finish({ parts: done, ...(found.unsure && { unsure: found.unsure }) });
  const problems = found.problems ?? ["no summary"];
  finish({ parts: done, verified: false, errors: [`alto-os.com failed its check after the promote (${problems.join(", ")}): ${await rollback(previous, w.parts)}`] }, 1);
}

/**
 * Puts back the versions live before this deploy (`previous`, by config): the dashboard's, then sandbox's and cloud's
 * where this deploy promoted a new version of code alone (`promoted`: deploy-worker.mjs's plan said "version"). Says
 * what it did, in words for the error.
 */
async function rollback(previous, promoted) {
  const now = await live().catch(() => ({}));
  if (now.sha && now.sha !== process.env.ALTO_DEPLOY_SHA) return `not rolled back: ${now.sha.slice(0, 8)}'s dashboard is live now`;
  const message = `rollback: ${(process.env.ALTO_DEPLOY_SHA ?? "this deploy").slice(0, 8)} failed its live check`;
  const back = [];
  const kept = [];
  for (const [name, configs] of Object.entries(WORKERS)) {
    if (name !== "dashboard") {
      if (promoted[name]?.skipped) continue;
      const plan = JSON.parse(readFileSync(join(versions, `${name}.json`), "utf8"));
      if (plan.action !== "version") {
        kept.push(`${name} (deployed whole: its config changed)`);
        continue;
      }
    }
    for (const config of configs) {
      if (!previous[config]) {
        kept.push(`${config} (its version before wasn't known)`);
        continue;
      }
      try {
        await promote(config, previous[config], { settings: false, message });
        back.push(name);
      } catch (e) {
        console.log(`Rollback of ${config} to ${previous[config]} failed: ${e.message}`);
        kept.push(`${config} (its rollback failed)`);
      }
    }
  }
  const words = `${back.length ? `rolled back ${[...new Set(back)].join(", ")} to the versions live before` : "nothing rolled back"}${kept.length ? `; not rolled back: ${kept.join(", ")}` : ""}`;
  console.log(words);
  return words;
}
