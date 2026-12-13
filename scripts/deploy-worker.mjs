#!/usr/bin/env node
// Deploys a Worker only when what wrangler would upload differs from the live version, so a push that leaves a
// Worker as it was skips its deploy (and its routes). Usage: node scripts/deploy-worker.mjs <wrangler config>
//
// The fingerprint is wrangler's own bundle (a --dry-run, minus its source map and README), the static assets, the
// config file and wrangler's version. Each deploy stores it as the version's tag; the live version's tag is read back
// over the API. Anything that can't be read (no token, a split deployment, an API error) deploys.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { readJsonc } from "./jsonc.mjs";

const configPath = process.argv[2];
if (!configPath) throw new Error("usage: deploy-worker.mjs <wrangler config>");

const wrangler = (args) => {
  const r = spawnSync("wrangler", ["-c", configPath, "--env=", ...args], { stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
/** The same, without blocking: the live tag is fetched while the dry run goes. */
const wranglerAsync = (args) =>
  new Promise((done) =>
    spawn("wrangler", ["-c", configPath, "--env=", ...args], { stdio: "inherit" })
      .on("error", (e) => (console.error(e.message), process.exit(1)))
      .on("exit", (code) => (code === 0 ? done() : process.exit(code ?? 1))),
  );

const files = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort();

const rawConfig = readJsonc(readFileSync(configPath, "utf8"), configPath);
const hash = createHash("sha256");
const add = (label, data) => hash.update(`${label}\0${data.length}\0`).update(data);
add("wrangler", createRequire(import.meta.url)("wrangler/package.json").version);
add("config", readFileSync(configPath));

const live = liveTag();
const out = mkdtempSync(join(tmpdir(), "deploy-worker-"));
try {
  await wranglerAsync(["deploy", "--dry-run", "--outdir", out]);
  for (const f of files(out)) if (!f.endsWith(".map") && !f.endsWith("README.md")) add(`bundle/${relative(out, f)}`, readFileSync(f));
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (rawConfig.assets?.directory) {
  const assets = resolve(dirname(configPath), rawConfig.assets.directory);
  for (const f of files(assets)) add(`assets/${relative(assets, f)}`, readFileSync(f));
}
const fingerprint = hash.digest("hex").slice(0, 24);

async function liveTag() {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? rawConfig.account_id;
  if (!token || !account) return "no CLOUDFLARE_API_TOKEN";
  const api = async (path) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${rawConfig.name}/${path}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json();
    if (!body.success) throw new Error(`${path}: ${res.status} ${JSON.stringify(body.errors)}`);
    return body.result;
  };
  try {
    const [live] = (await api("deployments")).deployments;
    if (live?.versions.length !== 1) return "no single live version";
    return (await api(`versions/${live.versions[0].version_id}`)).annotations?.["workers/tag"] ?? "untagged";
  } catch (e) {
    return String(e);
  }
}

const liveFingerprint = await live;
if (liveFingerprint === fingerprint) {
  console.log(`${rawConfig.name} is unchanged (${fingerprint}); not deploying.`);
} else {
  console.log(`${rawConfig.name}: ${fingerprint}, live ${liveFingerprint}; deploying.`);
  const sha = process.env.APPOS_DEPLOY_SHA;
  wrangler(["deploy", "--tag", fingerprint, ...(sha ? ["--message", sha] : [])]);
}
