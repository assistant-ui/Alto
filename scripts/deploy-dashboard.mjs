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
// The Deploy workflow builds while the CLI packs, uploads with --cli while cloud and sandbox deploy, and promotes once
// both have, since the dashboard calls them. A version upload doesn't apply workers_dev or routes: a change to those
// goes out with a plain deploy.
// Each version's message is APPOS_DEPLOY_SHA when set, and its tag APPOS_DEPLOY_TIME.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJsonc } from "./jsonc.mjs";

const [mode = "deploy", dirArg, cliFlag, cliDir] = process.argv.slice(2);
if (!["deploy", "upload", "promote"].includes(mode) || (mode !== "deploy" && !dirArg) || (cliFlag && (mode !== "upload" || cliFlag !== "--cli" || !cliDir))) {
  console.error("Usage: node scripts/deploy-dashboard.mjs [upload <dir> [--cli <cli dir>] | promote <dir>]");
  process.exit(2);
}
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

/** The version live at 100%, and the config's non-versioned settings synced, over Cloudflare's API. */
async function promote(token) {
  const configPath = "workers/dashboard/wrangler.jsonc";
  const config = readJsonc(readFileSync(configPath, "utf8"), configPath);
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? config.account_id;
  const api = async (path, method, body) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${config.name}/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const answer = await res.json().catch(() => ({}));
    if (!answer.success) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer.errors ?? answer)}`);
    return answer.result;
  };
  const id = uploadedVersion();
  const settings = Object.fromEntries(["logpush", "tail_consumers", "streaming_tail_consumers", "observability"].filter((k) => config[k] !== undefined).map((k) => [k, config[k]]));
  await api("deployments", "POST", { strategy: "percentage", versions: [{ version_id: id, percentage: 100 }], ...(sha && { annotations: { "workers/message": sha } }) });
  if (Object.keys(settings).length) await api("script-settings", "PATCH", settings);
  console.log(`${config.name}: version ${id} is live.`);
}

if (mode === "promote") {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (token) await promote(token);
  else wrangler(["versions", "deploy", `${uploadedVersion()}@100`, "-y", ...message]);
} else {
  if (cliDir) for (const f of ["appos-cli.tgz", "appos-cli.json"]) copyFileSync(join(cliDir, f), join("workers/dashboard/dist", f));
  else run("pnpm", ["dashboard:build"]);
  if (mode === "deploy") wrangler(["deploy", ...message, ...tag]);
  else {
    mkdirSync(resolve(dirArg), { recursive: true });
    wrangler(["versions", "upload", ...message, ...tag], { WRANGLER_OUTPUT_FILE_PATH: versionFile });
  }
}
