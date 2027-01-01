#!/usr/bin/env node
// Deploys Alto's dashboard, one build on two Workers: appos at appos.assistant-ui.workers.dev (its Worker name from before
// the Alto rename, kept: workers/dashboard) and alto at alto-os.com (workers/dashboard/alto), each its own
// origin client at accounts, bound to its Worker. Their configs differ only in name, workersDev and routes: any other
// difference stops the deploy before anything uploads.
//   node scripts/deploy-dashboard.mjs                 builds, then cf deploy
//   node scripts/deploy-dashboard.mjs upload <dir>    builds, then uploads a new version of each, not live, their ids in <dir>
//     ... upload <dir> --cli <cli dir>                  the same on a dist/ built already: copies the CLI's release
//                                                       (alto-cli.tgz and .json, appos-cli.tgz and .json, from site.mjs) into it instead
// The site serves the release under the package's name before the Alto rename too, appos-cli.*: installed CLIs from
// before 0.1.5 take only that one (the Worker sends them there), newer ones alto-cli.*.
// The deploy builds while the CLI packs, uploads with --cli while cloud and sandbox deploy, and puts
// the versions in <dir> live itself once both have, since the dashboard calls them. A version upload doesn't apply workersDev or routes: a change to those
// goes out with a plain deploy, which carries the live site's CLI release over (the build has none: only the deploy
// packs one), so the install line and installed CLIs keep finding it.
// Each version's message is ALTO_DEPLOY_SHA when set, and its tag ALTO_DEPLOY_TIME.
// A version's static assets are its own build's alone. A page loaded before a deploy still asks for its lazy chunks by
// their old names, and gets them from the bucket every build's hashed files are put in (keepInBucket).
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { NETWORK_EXIT, NETWORK_SAID, networkFailed } from "./deploy/network.mjs";
import { cf, dashboardConfigs, dashboardLive, uploadedVersion, versionFile as versionFileIn } from "./deploy/promote.mjs";
import { dashboardOutput } from "./deploy/dashboard-output.mjs";
import { newestBuild } from "./release/app-store.mjs";
import { builtFiles, builtFilesBucket, each, keepBuiltFiles } from "./built-files.mjs";
import { buildFloorFromDidDocument } from "../packages/app-bundle/src/swbn/identity.ts";
import { newDocument } from "../workers/dashboard/app-moves.ts";

const [mode = "deploy", dirArg, cliFlag, cliDir] = process.argv.slice(2);
if (!["deploy", "upload"].includes(mode) || (mode !== "deploy" && !dirArg) || (cliFlag && (mode !== "upload" || cliFlag !== "--cli" || !cliDir))) {
  console.error("Usage: node scripts/deploy-dashboard.mjs [upload <dir> [--cli <cli dir>]]");
  process.exit(2);
}
// What fails here ends it at once, the uploads still running too (deploy.mjs ends their processes).
process.on("uncaughtException", (e) => (console.error(e), process.exit(networkFailed(e) ? NETWORK_EXIT : 1)));
/** The CLI's release files. */
const CLI_FILES = ["alto-cli.tgz", "alto-cli.json", "appos-cli.tgz", "appos-cli.json"];
/** Alto Agent Host's release and its installer, which site.mjs packs with them (its packHost). */
const HOST_FILES = ["alto-agent-host.tgz", "alto-agent-host.json", "alto-agent-host.sh"];
/** The live site, whose CLI release a plain deploy keeps. */
const LIVE = "https://alto-os.com";
const DIST = "workers/dashboard/dist";
/** Where `cf workers versions create` writes each Worker's version id, by its Worker name. */
const versionFile = (config) => versionFileIn(dirArg, config);
const sha = process.env.ALTO_DEPLOY_SHA;
const message = sha ? ["--message", sha] : [];
// The version's tag is its commit's time (ALTO_DEPLOY_TIME, from the deploy), which the deploy reads back to
// never put an older commit over a newer one.
const tag = process.env.ALTO_DEPLOY_TIME ? ["--tag", process.env.ALTO_DEPLOY_TIME] : [];

const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
// A retry can reuse an asset completion token and fail with code 100312. Start a fresh upload once.
const AGAIN = new RegExp(`\\b100312\\b|${NETWORK_SAID.source}`);

// Direct deploys share the terminal. Version uploads can run in parallel and retry before either goes live.
async function deployEach(args, env = () => ({}), again) {
  const one = (config) =>
    new Promise((done) => {
      let said = "";
      const child = spawn(process.execPath, [cf, ...args], { cwd: config.dir, stdio: again ? ["inherit", "pipe", "pipe"] : "inherit", env: { ...process.env, ...env(config) } });
      child.stdout?.on("data", (d) => (process.stdout.write(d), (said += d)));
      child.stderr?.on("data", (d) => (process.stderr.write(d), (said += d)));
      child.on("error", (e) => (console.error(e.message), done({ code: 1, said }))).on("close", (code) => done({ code: code ?? 1, said }));
    });
  const upload = async (config) => {
    const first = await one(config);
    if (first.code === 0 || !again || !AGAIN.test(first.said)) return first.code;
    console.log(`deploy-dashboard: ${config.name}'s upload failed for the network or a used token; once more.`);
    again(config);
    const second = await one(config);
    return second.code !== 0 && NETWORK_SAID.test(second.said) ? NETWORK_EXIT : second.code;
  };
  const codes = again ? await Promise.all(CONFIGS.map((config) => timed(config.name, () => upload(config)))) : [];
  if (!again) for (const config of CONFIGS) if (codes.push(await upload(config)) && codes.at(-1) !== 0) break;
  const failed = codes.find((c) => c !== 0 && c !== NETWORK_EXIT) ?? codes.find((c) => c !== 0);
  if (failed !== undefined) process.exit(failed);
}

async function timed(name, work) {
  const start = Date.now();
  try {
    return await work();
  } finally {
    console.log(`dashboard time: ${name} ${Date.now() - start}`);
  }
}

const CONFIGS = await dashboardConfigs();
await checkConfigsMatch();
// An upload puts nothing live, so it goes on meanwhile, and fails with it: what it uploaded is never promoted.
const floors = timed("floors", checkDidFloors);
if (mode === "deploy") await floors;
if (cliDir) for (const f of [...CLI_FILES, ...HOST_FILES]) copyFileSync(join(cliDir, f), join("workers/dashboard/dist", f));
else {
  run("pnpm", ["dashboard:build"]);
  if (mode === "deploy") {
    const carried = async (f) => {
      // alto-cli.json answers only a CLI that asks with ?names.
      const res = await fetch(`${LIVE}/${f}${f === "alto-cli.json" ? "?names=alto-cli" : ""}`, { redirect: "error" });
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : res.status;
    };
    for (const f of CLI_FILES) {
      const got = await carried(f);
      if (typeof got === "number") throw new Error(`deploy-dashboard: ${LIVE}/${f} answered ${got}; the deploy would leave the site without the CLI.`);
      writeFileSync(join("workers/dashboard/dist", f), got);
    }
    // Alto Agent Host's three files, once the site serves them: its .json says so, where the site has a page for the others' names.
    if ((await carried("alto-agent-host.json")) !== 404) {
      for (const f of HOST_FILES) {
        const got = await carried(f);
        if (typeof got === "number") throw new Error(`deploy-dashboard: ${LIVE}/${f} answered ${got}; the deploy would leave the site with part of Alto Agent Host.`);
        writeFileSync(join("workers/dashboard/dist", f), got);
      }
    }
  }
}
// Before anything of this build is live: the versions that don't have its files serve them from there.
const kept = timed("R2", keepInBucket);
if (mode === "deploy") {
  await kept;
  await deployEach(["deploy", ...message, ...tag]);
} else {
  mkdirSync(resolve(dirArg), { recursive: true });
  // The version log is append only. The deploy runner reuses this directory, so only this upload may supply the version to promote.
  for (const config of CONFIGS) rmSync(versionFile(config), { force: true });
  const path = join(dirArg, "dashboard.fingerprint");
  rmSync(path, { force: true });
  const send = async () => {
    let output;
    if (cliDir && process.env.ALTO_DEPLOY_MAIN_URL) {
      try {
        output = await timed("bundle", () => dashboardOutput(CONFIGS, DIST));
        if (output && await dashboardLive(CONFIGS, dirArg, output.fingerprint)) {
          console.log(`Dashboard is unchanged (${output.fingerprint.slice(0, 12)}); not deploying.`);
          return;
        }
        await output?.materialize();
      } catch {
        output = undefined;
        console.warn("Could not prepare the shared bundle. Building each dashboard separately.");
      }
    }
    const args = ["workers", "versions", "create", ...(output ? ["--prebuilt"] : []), ...message, ...tag];
    await deployEach(args, (config) => ({ WRANGLER_OUTPUT_FILE_PATH: versionFile(config) }), (config) => rmSync(versionFile(config), { force: true }));
    for (const config of CONFIGS) uploadedVersion(versionFile(config), config.name);
    if (output) writeFileSync(path, output.fingerprint);
  };
  await Promise.all([floors, kept, send()]);
}

/**
 * Puts this build's hashed files in the bucket alto-built-files: the Workers read it
 * (BUILT_FILES in their configs), so without its token nothing is deployed.
 */
async function keepInBucket() {
  const token = process.env.ALTO_BUILT_FILES_R2_TOKEN;
  const [config] = CONFIGS;
  if (!token) throw new Error("deploy-dashboard: no ALTO_BUILT_FILES_R2_TOKEN, so the machines still on the version before wouldn't have this build's files.");
  const files = builtFiles(DIST);
  await keepBuiltFiles(await builtFilesBucket(token, config.account_id), DIST, files);
}

/**
 * The two Workers serve one build with the same bindings: their configs may differ only in name, workersDev and routes
 * (and comments). Checked before anything builds or uploads, so a binding added to one config alone stops the deploy.
 */
async function checkConfigsMatch() {
  const comparable = async ({ dir, name, workers_dev, routes, main, ...rest }) => {
    const { default: build } = await import(pathToFileURL(resolve(dir, "wrangler.config.ts")));
    const { assetsDirectory, ...tooling } = build;
    return JSON.stringify({ ...rest, main: resolve(dir, main), assetsDirectory: resolve(dir, assetsDirectory), tooling });
  };
  const [a, b] = await Promise.all(CONFIGS.map(comparable));
  if (a !== b || CONFIGS[0].name === CONFIGS[1].name) throw new Error("deploy-dashboard: the two Workers need distinct names and matching code, settings, assets and bindings.");
}

/**
 * The DID documents this site serves (workers/dashboard/public/apps/<app>/did.json) go out only with a build floor (an
 * AltoUpdates entry's minimumBuild, buildFloorFromDidDocument) the App Store has a build at or above:
 * a higher one would stop the app on every device, with no build left to update to.
 */
async function checkDidFloors() {
  const apps = "workers/dashboard/public/apps";
  await each(readdirSync(apps), 4, async (app) => {
    const file = join(apps, app, "did.json");
    if (!existsSync(file)) return;
    const doc = JSON.parse(readFileSync(file, "utf8"));
    const floor = buildFloorFromDidDocument(doc, doc.id);
    if (floor === undefined) return;
    const moved = newDocument(doc)?.id;
    const [original, next] = await Promise.all([newestBuild(doc.id), moved ? newestBuild(moved) : undefined]);
    const newest = original?.build ?? 0;
    if (floor > newest) throw new Error(`deploy-dashboard: ${file} sets minimumBuild ${floor}, above ${app}'s newest published build (${newest}). Publish build ${floor} first.`);
    // The same floor on the app's alto-os.com DID, once it has builds: none, and nothing runs it yet.
    const newestMoved = next?.build;
    if (newestMoved !== undefined && floor > newestMoved) {
      throw new Error(`deploy-dashboard: ${file} sets minimumBuild ${floor}, above ${moved}'s newest published build (${newestMoved}). Publish build ${floor} of it first (pnpm app publish ${app} --did ${moved}).`);
    }
  });
}
