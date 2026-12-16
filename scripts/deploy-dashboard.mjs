#!/usr/bin/env node
// Deploys appOS's dashboard Worker, appos (workers/dashboard/wrangler.jsonc; app-os is a redirect, workers/app-os/).
//   node scripts/deploy-dashboard.mjs                 builds, then wrangler deploy
//   node scripts/deploy-dashboard.mjs upload <dir>    builds, then uploads a new version, not live, its id in <dir>
//     ... upload <dir> --cli <cli dir>                  the same on a dist/ built already: copies the CLI's release
//                                                       (appos-cli.tgz and .json, from site.mjs) into it instead
//   node scripts/deploy-dashboard.mjs promote <dir>   puts the version upload wrote in <dir> live: with
//                                                       CLOUDFLARE_API_TOKEN, two API calls (the deployment and the
//                                                       non-versioned settings, as wrangler versions deploy does), in
//                                                       ~0.5 s where wrangler's takes ~2 s; else wrangler's
// The deploy (scripts/deploy.mjs) builds while the CLI packs, uploads with --cli while cloud and sandbox deploy, and promotes once
// both have, since the dashboard calls them. A version upload doesn't apply workers_dev or routes: a change to those
// goes out with a plain deploy, which carries the live site's CLI release over (the build has none: only the deploy
// packs one), so the install line and installed CLIs keep finding it.
// Each version's message is APPOS_DEPLOY_SHA when set, and its tag APPOS_DEPLOY_TIME.
// An upload carries the last day's builds' hashed files over (keepAssets), the shell's and each page's: a version serves only its own static assets, and a page
// loaded before a deploy still asks for its lazy chunks by their old names.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promote, uploadedVersion } from "./promote.mjs";
import { newestBuild } from "./app-store.mjs";
import { buildFloorFromDidDocument } from "../workers/dashboard/src/lib/swbn/identity.ts";

const [mode = "deploy", dirArg, cliFlag, cliDir] = process.argv.slice(2);
if (!["deploy", "upload", "promote"].includes(mode) || (mode !== "deploy" && !dirArg) || (cliFlag && (mode !== "upload" || cliFlag !== "--cli" || !cliDir))) {
  console.error("Usage: node scripts/deploy-dashboard.mjs [upload <dir> [--cli <cli dir>] | promote <dir>]");
  process.exit(2);
}
/** The live site, whose CLI release a plain deploy keeps. */
const LIVE = "https://appos.assistant-ui.workers.dev";
const versionFile = dirArg && join(resolve(dirArg), "appos.json");
const sha = process.env.APPOS_DEPLOY_SHA;
const message = sha ? ["--message", sha] : [];
// The version's tag is its commit's time (APPOS_DEPLOY_TIME, from scripts/deploy.mjs), which deploy.mjs reads back to
// never put an older commit over a newer one.
const tag = process.env.APPOS_DEPLOY_TIME ? ["--tag", process.env.APPOS_DEPLOY_TIME] : [];

const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const wrangler = (args, env) => run("wrangler", [...args, "-c", "workers/dashboard/wrangler.jsonc", "--env="], env);

if (mode === "promote") {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (token) await promote("workers/dashboard/wrangler.jsonc", uploadedVersion(versionFile), { token });
  else wrangler(["versions", "deploy", `${uploadedVersion(versionFile)}@100`, "-y", ...message]);
} else {
  await checkDidFloors();
  if (cliDir) for (const f of ["appos-cli.tgz", "appos-cli.json"]) copyFileSync(join(cliDir, f), join("workers/dashboard/dist", f));
  else {
    run("pnpm", ["dashboard:build"]);
    if (mode === "deploy") {
      for (const f of ["appos-cli.json", "appos-cli.tgz"]) {
        const res = await fetch(`${LIVE}/${f}`, { redirect: "error" });
        if (!res.ok) throw new Error(`deploy-dashboard: ${LIVE}/${f} answered ${res.status}; the deploy would leave the site without the CLI.`);
        writeFileSync(join("workers/dashboard/dist", f), new Uint8Array(await res.arrayBuffer()));
      }
    }
  }
  if (mode === "deploy") wrangler(["deploy", ...message, ...tag]);
  else {
    mkdirSync(resolve(dirArg), { recursive: true });
    keepAssets(join(resolve(dirArg), "..", "kept-assets"));
    // Wrangler appends. The deploy runner reuses this directory, so only this upload may supply the version to promote.
    rmSync(versionFile, { force: true });
    wrangler(["versions", "upload", ...message, ...tag], { WRANGLER_OUTPUT_FILE_PATH: versionFile });
  }
}

/**
 * Keeps each build's hashed files for a day and a bit after the last upload that had them, in `kept` (the deploy runner
 * keeps the folder beside its versions, scripts/deploy.mjs's <dir>), and puts the kept ones this build lacks back into
 * the build: the newest first, at most MAX_CARRIED, under Workers' per-version file limit. Their names are content
 * hashes, so none clashes with a new file, and an upload sends only files Cloudflare doesn't have yet.
 * For the shell (dist/assets, kept in `kept` itself) and for each page with a build of its own: the landing page
 * (dist/about/assets, in kept/about) and the explore page (dist/explore/assets, in kept/explore).
 */
function keepAssets(kept) {
  keepHashed("workers/dashboard/dist/assets", kept);
  for (const page of ["about", "explore"]) keepHashed(`workers/dashboard/dist/${page}/assets`, join(kept, page));
}

function keepHashed(assets, kept) {
  const KEEP_MS = 26 * 60 * 60_000;
  const MAX_CARRIED = 5000;
  if (!existsSync(assets)) return;
  mkdirSync(kept, { recursive: true });
  const now = new Date();
  const own = new Set(readdirSync(assets));
  const old = readdirSync(kept)
    .filter((name) => !own.has(name))
    .map((name) => ({ name, path: join(kept, name), stat: statSync(join(kept, name)) }))
    .filter((f) => f.stat.isFile())
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  let carried = 0;
  for (const f of old) {
    if (now.getTime() - f.stat.mtimeMs > KEEP_MS || carried >= MAX_CARRIED) rmSync(f.path, { force: true });
    else {
      copyFileSync(f.path, join(assets, f.name));
      carried++;
    }
  }
  for (const name of own) {
    const from = join(assets, name);
    if (!statSync(from).isFile()) continue;
    copyFileSync(from, join(kept, name));
    utimesSync(join(kept, name), now, now);
  }
  console.log(`deploy-dashboard: ${carried} older hashed file(s) carried into ${assets} (kept 26 h after their last build).`);
}

/**
 * The DID documents this site serves (workers/dashboard/public/apps/<app>/did.json) go out only with a build floor (an
 * AppOSUpdates entry's minimumBuild, identity.ts buildFloorFromDidDocument) the App Store has a build at or above:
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
  }
}
