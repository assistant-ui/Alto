#!/usr/bin/env node
// appOS's deploy, in three steps, as the deploy runner (infra/deploy-runner) runs them from the commit it deploys, so a
// step changed here ships with its commit.
//   node scripts/deploy.mjs build <dir>    packs the CLI into <dir>/cli and builds the dashboard, sandbox and examples
//                                          gallery (apps/examples), side by side, and loads the app backends' runtime
//                                          modules in workerd (check-runtime.mjs). No secret.
//   node scripts/deploy.mjs sign <dir>     signs the CLI's release: APPOS_CLI_RELEASE_KEY. Runs only site.mjs --sign,
//                                          no installed package.
//   node scripts/deploy.mjs deploy <dir>   CLOUDFLARE_API_TOKEN: uploads new versions of cloud, sandbox, relay, the gallery
//                                          (each only when it changed: deploy-worker.mjs) and the dashboard, none live
//                                          yet; then puts cloud, sandbox, relay and the gallery live, then the dashboard,
//                                          since it calls them. The gallery embeds its examples from this commit's
//                                          sandbox with this commit's appos-host, so they go live together.
// APPOS_DEPLOY_SHA is the commit (each Worker version's message, which nomOS's prod watcher reads).
//
// Newest wins: the CLI's release build and the dashboard version's tag are the commit's time, and before deploying
// and again right before the dashboard's promote, deploy looks at the live dashboard's tag and at main's head (APPOS_DEPLOY_MAIN_URL,
// below). When main moved on, or a newer commit is live (a deploy by hand beside the runner, or a late one, say), it stops: exit 0 ("superseded"), as the newer commit's deploy follows; but 3 when that's found after this
// one's cloud or sandbox deployed: whoever ran this deploys main again (runner.mjs).
//
// Each step has one deadline, 4 minutes (a hung wrangler or build fails it, its parts' process groups killed, as they
// are when this is stopped), each part's
// output prints whole as it ends (grouped when GITHUB_ACTIONS is set), and the last line is a JSON summary:
//   deploy.mjs: {"step":"deploy","ms":…,"parts":{"cloud":{"ms":…,"skipped":true},…},"superseded":false}
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJsonc } from "./jsonc.mjs";

const [step, dirArg] = process.argv.slice(2);
if (!["build", "sign", "deploy"].includes(step) || !dirArg) {
  console.error("Usage: node scripts/deploy.mjs build|sign|deploy <dir>");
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
const APPOS_CLI_LIVE_URL = "https://appos.assistant-ui.workers.dev/appos-cli.json";
const env = { ...process.env, PATH: `${resolve("node_modules/.bin")}:${process.env.PATH}`, APPOS_CLI_BUILD: time, APPOS_DEPLOY_TIME: time, APPOS_CLI_LIVE_URL };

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
      done({ label, ok, ms, skipped: /is unchanged \(/.test(out), error: ok ? undefined : head });
    };
    child.on("error", (e) => ((out += e.message), end(127)));
    child.on("close", end);
  });
}

async function parts(list) {
  const results = await Promise.all(list.map((p) => part(...p)));
  return { ok: results.every((r) => r.ok), parts: Object.fromEntries(results.map((r) => [r.label, { ms: r.ms, skipped: r.skipped }])), errors: results.filter((r) => !r.ok).map((r) => r.error) };
}

/** The live dashboard version's tag (its commit's time) and message (its commit), over Cloudflare's API. */
async function live() {
  const configPath = "workers/dashboard/wrangler.jsonc";
  const config = readJsonc(readFileSync(configPath, "utf8"), configPath);
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? config.account_id;
  const api = async (path) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${config.name}/${path}`, { headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(15_000) });
    const body = await res.json();
    if (!body.success) throw new Error(`${path}: ${res.status} ${JSON.stringify(body.errors)}`);
    return body.result;
  };
  const [deployment] = (await api("deployments")).deployments;
  if (deployment?.versions.length !== 1) return {};
  const annotations = (await api(`versions/${deployment.versions[0].version_id}`)).annotations ?? {};
  return { time: Number(annotations["workers/tag"]) || 0, sha: annotations["workers/message"] };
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
 * main's head on GitHub, when the caller says where to ask (APPOS_DEPLOY_MAIN_URL, answering with the sha, with
 * APPOS_DEPLOY_MAIN_TOKEN as its bearer): the runner's own /main, or GitHub's API for a deploy by hand.
 */
async function mainMoved() {
  const url = process.env.APPOS_DEPLOY_MAIN_URL;
  if (!url) return undefined;
  try {
    const token = process.env.APPOS_DEPLOY_MAIN_TOKEN;
    const res = await fetch(url, { headers: { accept: "application/vnd.github.sha", ...(token && { authorization: `Bearer ${token}` }) }, signal: AbortSignal.timeout(10_000) });
    const head = (await res.text()).trim();
    if (!res.ok || !/^[0-9a-f]{40}$/.test(head)) throw new Error(`${res.status} ${head.slice(0, 100)}`);
    return head !== process.env.APPOS_DEPLOY_SHA ? head : undefined;
  } catch (e) {
    console.log(`${gh ? "::warning::" : ""}Couldn't read main's head (${e.message}): deploying without that check.`);
  }
}

const finish = (summary, code = 0) => {
  console.log(`deploy.mjs: ${JSON.stringify({ step, ms: Date.now() - started, ...summary })}`);
  process.exit(code);
};

if (step === "build") {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const r = await parts([
    ["cli pack", "node", ["packages/appos-cli/scripts/site.mjs", cli]],
    ["dashboard build", "pnpm", ["dashboard:build"]],
    ["sandbox build", "pnpm", ["sandbox:build"]],
    ["examples build", "pnpm", ["-C", "apps/examples", "deploy:build"]],
    // The app backends' modules, which live in strings no build reads, load in workerd (check-runtime.mjs).
    ["runtime check", "node", ["--no-warnings", "scripts/check-runtime.mjs"]],
  ]);
  finish({ parts: r.parts, errors: r.errors }, r.ok ? 0 : 1);
}

if (step === "sign") {
  const r = await parts([["cli sign", "node", ["packages/appos-cli/scripts/site.mjs", "--sign", cli]]]);
  finish({ parts: r.parts, errors: r.errors }, r.ok ? 0 : 1);
}

/**
 * The examples gallery's Worker, when this checkout has its build: a deploy runner from before the gallery moved into
 * appOS doesn't copy it over from the build (infra/deploy-runner/runner.mjs, ARTIFACTS), and then it's left as it is.
 */
const GALLERY = "apps/examples/wrangler.jsonc";
const gallery = existsSync("apps/examples/dist-worker/worker.js") && existsSync("apps/examples/dist/index.html");
if (step === "deploy" && !gallery) console.log("examples: no build of the gallery here (apps/examples/dist), so it isn't deployed.");

const uploads = () => [
  ["cloud upload", "node", ["scripts/deploy-worker.mjs", "workers/cloud/wrangler.jsonc", "upload", plan("cloud")]],
  ["sandbox upload", "node", ["scripts/deploy-worker.mjs", "workers/sandbox/wrangler.jsonc", "upload", plan("sandbox")]],
  ["relay upload", "node", ["scripts/deploy-worker.mjs", "workers/relay/wrangler.jsonc", "upload", plan("relay")]],
  ...(gallery ? [["examples upload", "node", ["scripts/deploy-worker.mjs", GALLERY, "upload", plan("examples")]]] : []),
  ["dashboard upload", "node", ["scripts/deploy-dashboard.mjs", "upload", versions, "--cli", cli]],
];

if (step === "deploy") {
  if (!process.env.CLOUDFLARE_API_TOKEN) finish({ errors: ["no CLOUDFLARE_API_TOKEN"] }, 1);
  mkdirSync(versions, { recursive: true });
  // The newest-wins check goes alongside the uploads, which put nothing live: a superseded deploy promotes nothing.
  const [r, before, moved] = await Promise.all([parts(uploads()), newerLive(), mainMoved()]);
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
    ["relay", "node", ["scripts/deploy-worker.mjs", "workers/relay/wrangler.jsonc", "promote", plan("relay")]],
    ...(gallery ? [["examples", "node", ["scripts/deploy-worker.mjs", GALLERY, "promote", plan("examples")]]] : []),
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
  finish({ parts: { ...all, ...p.parts }, errors: p.errors }, p.ok ? 0 : 1);
}
