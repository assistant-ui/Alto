#!/usr/bin/env node
// Deploys Alto's dashboard, one build on two Workers: appos at appos.assistant-ui.workers.dev (its Worker name from before
// the Alto rename, kept: workers/dashboard/wrangler.jsonc) and alto at alto-os.com (wrangler.alto.jsonc), each its own
// origin client at accounts, bound to its Worker. Their configs differ only in name, workers_dev and routes: any other
// difference stops the deploy before anything uploads.
//   node scripts/deploy-dashboard.mjs                 builds, then wrangler deploy
//   node scripts/deploy-dashboard.mjs upload <dir>    builds, then uploads a new version of each, not live, their ids in <dir>
//     ... upload <dir> --cli <cli dir>                  the same on a dist/ built already: copies the CLI's release
//                                                       (alto-cli.tgz and .json, appos-cli.tgz and .json, from site.mjs) into it instead
// The site serves the release under the package's name before the Alto rename too, appos-cli.*: installed CLIs from
// before 0.1.5 take only that one (the Worker sends them there), newer ones alto-cli.*.
// The deploy builds while the CLI packs, uploads with --cli while cloud and sandbox deploy, and puts
// the versions in <dir> live itself once both have, since the dashboard calls them. A version upload doesn't apply workers_dev or routes: a change to those
// goes out with a plain deploy, which carries the live site's CLI release over (the build has none: only the deploy
// packs one), so the install line and installed CLIs keep finding it.
// Each version's message is ALTO_DEPLOY_SHA when set, and its tag ALTO_DEPLOY_TIME.
// A version's static assets are its own build's alone. A page loaded before a deploy still asks for its lazy chunks by
// their old names, and gets them from the bucket every build's hashed files are put in (keepInBucket).
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DASHBOARD_CONFIGS as CONFIGS, versionFile as versionFileIn } from "./deploy/promote.mjs";
import { readJsonc } from "./deploy/jsonc.mjs";
import { NETWORK_EXIT, NETWORK_SAID, networkFailed } from "./deploy/network.mjs";
import { newestBuild } from "./release/app-store.mjs";
import { builtFiles, builtFilesBucket, keepBuiltFiles } from "./built-files.mjs";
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
/** Where `wrangler versions upload` writes each Worker's version id, by its Worker name. */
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
/**
 * What makes a failed upload worth one more try at once: the network, or wrangler's own retry of the assets used their
 * completion token a second time (Dec 29: main stayed undeployed until the next push).
 */
const AGAIN = new RegExp(`\\[code: 100312\\]|${NETWORK_SAID.source}`);

/**
 * wrangler on each config. Where they share the terminal, one after the other (an answer reaches the one that asked),
 * and the first that fails ends it before the next starts. Where their output is read here, at once, and it exits with
 * the first failure once all have ended, NETWORK_EXIT when none failed for anything else. `again`: one that fails for
 * AGAIN runs once more, after `again(config)` (an upload puts nothing live, so a second one is safe). Only such a call
 * has its output read here: any other keeps the terminal, where wrangler asks before it overrides something (a config
 * edited in the dashboard, a secret a variable would replace) and answers yes by itself when it has none.
 */
async function wranglerEach(args, env = () => ({}), again) {
  const one = (config) =>
    new Promise((done) => {
      let said = "";
      const child = spawn("wrangler", [...args, "-c", config, "--env="], { stdio: again ? ["inherit", "pipe", "pipe"] : "inherit", env: { ...process.env, ...env(config) } });
      child.stdout?.on("data", (d) => (process.stdout.write(d), (said += d)));
      child.stderr?.on("data", (d) => (process.stderr.write(d), (said += d)));
      child.on("error", (e) => (console.error(e.message), done({ code: 1, said }))).on("close", (code) => done({ code: code ?? 1, said }));
    });
  const each = async (config) => {
    const first = await one(config);
    if (first.code === 0 || !again || !AGAIN.test(first.said)) return first.code;
    console.log(`deploy-dashboard: ${config}'s upload failed for the network or a used token; once more.`);
    again(config);
    const second = await one(config);
    return second.code !== 0 && NETWORK_SAID.test(second.said) ? NETWORK_EXIT : second.code;
  };
  const codes = again ? await Promise.all(CONFIGS.map(each)) : [];
  if (!again) for (const config of CONFIGS) if (codes.push(await each(config)) && codes.at(-1) !== 0) break;
  const failed = codes.find((c) => c !== 0 && c !== NETWORK_EXIT) ?? codes.find((c) => c !== 0);
  if (failed !== undefined) process.exit(failed);
}

checkConfigsMatch();
// An upload puts nothing live, so it goes on meanwhile, and fails with it: what it uploaded is never promoted.
const floors = checkDidFloors();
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
const kept = keepInBucket();
if (mode === "deploy") {
  await kept;
  await wranglerEach(["deploy", ...message, ...tag]);
} else {
  mkdirSync(resolve(dirArg), { recursive: true });
  // Wrangler appends. The deploy runner reuses this directory, so only this upload may supply the version to promote.
  for (const config of CONFIGS) rmSync(versionFile(config), { force: true });
  await Promise.all([floors, kept, wranglerEach(["versions", "upload", ...message, ...tag], (config) => ({ WRANGLER_OUTPUT_FILE_PATH: versionFile(config) }), (config) => rmSync(versionFile(config), { force: true }))]);
}

/**
 * Puts this build's hashed files in the bucket alto-built-files: the Workers read it
 * (BUILT_FILES in their configs), so without its token nothing is deployed.
 */
async function keepInBucket() {
  const token = process.env.ALTO_BUILT_FILES_R2_TOKEN;
  const config = readJsonc(readFileSync(CONFIGS[0], "utf8"), CONFIGS[0]);
  if (!token) throw new Error("deploy-dashboard: no ALTO_BUILT_FILES_R2_TOKEN, so the machines still on the version before wouldn't have this build's files.");
  const files = builtFiles(DIST);
  await keepBuiltFiles(await builtFilesBucket(token, process.env.CLOUDFLARE_ACCOUNT_ID ?? config.account_id), DIST, files);
}

/**
 * The two Workers serve one build with the same bindings: their configs may differ only in name, workers_dev and routes
 * (and comments). Checked before anything builds or uploads, so a binding added to one config alone stops the deploy.
 */
function checkConfigsMatch() {
  const [a, b] = CONFIGS.map((config) => {
    const { name, workers_dev, routes, ...rest } = readJsonc(readFileSync(config, "utf8"), config);
    return JSON.stringify(rest);
  });
  if (a !== b) throw new Error(`deploy-dashboard: ${CONFIGS.join(" and ")} differ beyond name, workers_dev and routes; make them match.`);
}

/**
 * The DID documents this site serves (workers/dashboard/public/apps/<app>/did.json) go out only with a build floor (an
 * AltoUpdates entry's minimumBuild, buildFloorFromDidDocument) the App Store has a build at or above:
 * a higher one would stop the app on every device, with no build left to update to.
 */
async function checkDidFloors() {
  const apps = "workers/dashboard/public/apps";
  for (const app of readdirSync(apps)) {
    const file = join(apps, app, "did.json");
    if (!existsSync(file)) continue;
    const doc = JSON.parse(readFileSync(file, "utf8"));
    const floor = buildFloorFromDidDocument(doc, doc.id);
    if (floor === undefined) continue;
    const newest = (await newestBuild(doc.id))?.build ?? 0;
    if (floor > newest) throw new Error(`deploy-dashboard: ${file} sets minimumBuild ${floor}, above ${app}'s newest published build (${newest}). Publish build ${floor} first.`);
    // The same floor on the app's alto-os.com DID, once it has builds: none, and nothing runs it yet.
    const moved = newDocument(doc)?.id;
    const newestMoved = moved && (await newestBuild(moved))?.build;
    if (newestMoved !== undefined && floor > newestMoved) {
      throw new Error(`deploy-dashboard: ${file} sets minimumBuild ${floor}, above ${moved}'s newest published build (${newestMoved}). Publish build ${floor} of it first (pnpm app publish ${app} --did ${moved}).`);
    }
  }
}
