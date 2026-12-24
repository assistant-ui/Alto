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
// before 0.1.5 take only that one (workers/dashboard/worker.ts sends them there), newer ones alto-cli.*.
//   node scripts/deploy-dashboard.mjs promote <dir>   puts the versions upload wrote in <dir> live: with
//                                                       CLOUDFLARE_API_TOKEN, two API calls (the deployment and the
//                                                       non-versioned settings, as wrangler versions deploy does), in
//                                                       ~0.5 s where wrangler's takes ~2 s; else wrangler's
// The deploy (scripts/deploy.mjs) builds while the CLI packs, uploads with --cli while cloud and sandbox deploy, and promotes once
// both have, since the dashboard calls them. A version upload doesn't apply workers_dev or routes: a change to those
// goes out with a plain deploy, which carries the live site's CLI release over (the build has none: only the deploy
// packs one), so the install line and installed CLIs keep finding it.
// Each version's message is ALTO_DEPLOY_SHA when set, and its tag ALTO_DEPLOY_TIME.
// A version's static assets are its own build's alone. A page loaded before a deploy still asks for its lazy chunks by
// their old names, and gets them from the bucket every build's hashed files are put in (keepInBucket).
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promote, uploadedVersion } from "./promote.mjs";
import { readJsonc } from "./jsonc.mjs";
import { newestBuild } from "./app-store.mjs";
import { builtFiles, builtFilesBucket, keepBuiltFiles } from "./built-files.mjs";
import { buildFloorFromDidDocument } from "../workers/dashboard/src/lib/swbn/identity.ts";
import { newDocument } from "../workers/dashboard/app-moves.ts";

const [mode = "deploy", dirArg, cliFlag, cliDir] = process.argv.slice(2);
if (!["deploy", "upload", "promote"].includes(mode) || (mode !== "deploy" && !dirArg) || (cliFlag && (mode !== "upload" || cliFlag !== "--cli" || !cliDir))) {
  console.error("Usage: node scripts/deploy-dashboard.mjs [upload <dir> [--cli <cli dir>] | promote <dir>]");
  process.exit(2);
}
/** The CLI's release files (packages/cli/scripts/site.mjs). */
const CLI_FILES = ["alto-cli.tgz", "alto-cli.json", "appos-cli.tgz", "appos-cli.json"];
/** The live site, whose CLI release a plain deploy keeps. */
const LIVE = "https://alto-os.com";
/** The two Workers, the same build: appos (workers.dev) and alto (alto-os.com). */
const CONFIGS = ["workers/dashboard/wrangler.jsonc", "workers/dashboard/wrangler.alto.jsonc"];
const DIST = "workers/dashboard/dist";
/** Where `wrangler versions upload` writes each Worker's version id, by its Worker name. */
const versionFile = (config) => join(resolve(dirArg), `${readJsonc(readFileSync(config, "utf8"), config).name}.version.json`);
const sha = process.env.ALTO_DEPLOY_SHA;
const message = sha ? ["--message", sha] : [];
// The version's tag is its commit's time (ALTO_DEPLOY_TIME, from scripts/deploy.mjs), which deploy.mjs reads back to
// never put an older commit over a newer one.
const tag = process.env.ALTO_DEPLOY_TIME ? ["--tag", process.env.ALTO_DEPLOY_TIME] : [];

const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
/** wrangler on each config at once; exits with the first failure once all have ended. */
async function wranglerEach(args, env = () => ({})) {
  const codes = await Promise.all(
    CONFIGS.map(
      (config) =>
        new Promise((done) =>
          spawn("wrangler", [...args, "-c", config, "--env="], { stdio: "inherit", env: { ...process.env, ...env(config) } })
            .on("error", (e) => (console.error(e.message), done(1)))
            .on("exit", (code) => done(code ?? 1)),
        ),
    ),
  );
  const failed = codes.find((c) => c !== 0);
  if (failed !== undefined) process.exit(failed);
}

checkConfigsMatch();
if (mode === "promote") {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (token) await Promise.all(CONFIGS.map((config) => promote(config, uploadedVersion(versionFile(config)), { token })));
  else for (const config of CONFIGS) run("wrangler", ["versions", "deploy", `${uploadedVersion(versionFile(config))}@100`, "-y", ...message, "-c", config, "--env="]);
} else {
  await checkDidFloors();
  if (cliDir) for (const f of CLI_FILES) copyFileSync(join(cliDir, f), join("workers/dashboard/dist", f));
  else {
    run("pnpm", ["dashboard:build"]);
    if (mode === "deploy") {
      for (const f of CLI_FILES) {
        // alto-cli.json answers only a CLI that asks with ?names (workers/dashboard/worker.ts).
        const res = await fetch(`${LIVE}/${f}${f === "alto-cli.json" ? "?names=alto-cli" : ""}`, { redirect: "error" });
        if (!res.ok) throw new Error(`deploy-dashboard: ${LIVE}/${f} answered ${res.status}; the deploy would leave the site without the CLI.`);
        writeFileSync(join("workers/dashboard/dist", f), new Uint8Array(await res.arrayBuffer()));
      }
    }
  }
  // The assets binding gives no Content-Length, and the Worker answers a video's byte ranges by its size (worker.ts ranged).
  const staticDir = "workers/dashboard/dist/static";
  const sizes = Object.fromEntries(
    (existsSync(staticDir) ? readdirSync(staticDir, { recursive: true }) : [])
      .filter((f) => statSync(join(staticDir, f)).isFile())
      .map((f) => [`/static/${f.split("\\").join("/")}`, statSync(join(staticDir, f)).size]),
  );
  const define = ["--define", `STATIC_SIZES:${JSON.stringify(sizes)}`];
  // Before anything of this build is live: the versions that don't have its files serve them from there.
  const kept = keepInBucket();
  if (mode === "deploy") {
    await kept;
    await wranglerEach(["deploy", ...define, ...message, ...tag]);
  } else {
    mkdirSync(resolve(dirArg), { recursive: true });
    // Wrangler appends. The deploy runner reuses this directory, so only this upload may supply the version to promote.
    for (const config of CONFIGS) rmSync(versionFile(config), { force: true });
    await Promise.all([kept, wranglerEach(["versions", "upload", ...define, ...message, ...tag], (config) => ({ WRANGLER_OUTPUT_FILE_PATH: versionFile(config) }))]);
  }
}

/**
 * Puts this build's hashed files in the bucket alto-built-files (scripts/built-files.mjs): the Workers read it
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
 * AltoUpdates entry's minimumBuild, identity.ts buildFloorFromDidDocument) the App Store has a build at or above:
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
    // The same floor on the app's alto-os.com DID (app-moves.ts), once it has builds: none, and nothing runs it yet.
    const moved = newDocument(doc)?.id;
    const newestMoved = moved && (await newestBuild(moved))?.build;
    if (newestMoved !== undefined && floor > newestMoved) {
      throw new Error(`deploy-dashboard: ${file} sets minimumBuild ${floor}, above ${moved}'s newest published build (${newestMoved}). Publish build ${floor} of it first (pnpm app publish ${app} --did ${moved}).`);
    }
  }
}
