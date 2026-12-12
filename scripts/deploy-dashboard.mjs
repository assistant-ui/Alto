#!/usr/bin/env node
// Deploys appOS's dashboard Worker, appos (workers/dashboard/wrangler.jsonc; app-os is a redirect, workers/app-os/).
//   node scripts/deploy-dashboard.mjs                 builds, then wrangler deploy
//   node scripts/deploy-dashboard.mjs upload <dir>    builds, then uploads a new version, not live, its id in <dir>
//     ... upload <dir> --cli <cli dir>                  the same on a dist/ built already: copies the CLI's release
//                                                       (appos-cli.tgz and .json, from site.mjs) into it instead
//   node scripts/deploy-dashboard.mjs promote <dir>   puts the version upload wrote in <dir> live
// The Deploy workflow builds while the CLI packs, uploads with --cli while cloud and sandbox deploy, and promotes once
// both have, since the dashboard calls them. A version upload doesn't apply workers_dev or routes: a change to those
// goes out with a plain deploy.
// Each version's message is APPOS_DEPLOY_SHA when set.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [mode = "deploy", dirArg, cliFlag, cliDir] = process.argv.slice(2);
if (!["deploy", "upload", "promote"].includes(mode) || (mode !== "deploy" && !dirArg) || (cliFlag && (mode !== "upload" || cliFlag !== "--cli" || !cliDir))) {
  console.error("Usage: node scripts/deploy-dashboard.mjs [upload <dir> [--cli <cli dir>] | promote <dir>]");
  process.exit(2);
}
const versionFile = dirArg && join(resolve(dirArg), "appos.json");
const sha = process.env.APPOS_DEPLOY_SHA;
const message = sha ? ["--message", sha] : [];

const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const wrangler = (args, env) => run("wrangler", [...args, "-c", "workers/dashboard/wrangler.jsonc", "--env="], env);

/** The version id `wrangler versions upload` wrote to its output file. */
function uploadedVersion() {
  for (const line of readFileSync(versionFile, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line);
    if (entry.type === "version-upload" && entry.version_id) return entry.version_id;
  }
  console.error(`No version id in ${versionFile}`);
  process.exit(1);
}

if (mode === "promote") {
  wrangler(["versions", "deploy", `${uploadedVersion()}@100`, "-y", ...message]);
} else {
  if (cliDir) for (const f of ["appos-cli.tgz", "appos-cli.json"]) copyFileSync(join(cliDir, f), join("workers/dashboard/dist", f));
  else run("pnpm", ["dashboard:build"]);
  if (mode === "deploy") wrangler(["deploy", ...message]);
  else {
    mkdirSync(resolve(dirArg), { recursive: true });
    wrangler(["versions", "upload", ...message], { WRANGLER_OUTPUT_FILE_PATH: versionFile });
  }
}
