#!/usr/bin/env node
// Deploys a Worker only when what wrangler would upload differs from the live version, so a push that leaves a
// Worker as it was skips its deploy (and its routes).
//   node scripts/deploy-worker.mjs <wrangler config>                 upload, then promote
//   node scripts/deploy-worker.mjs <wrangler config> upload <plan>   uploads a new version, not live; writes <plan>
//   node scripts/deploy-worker.mjs <wrangler config> promote <plan>  puts what <plan> says live
//
// The fingerprint is wrangler's own bundle (a --dry-run, minus its source map and README), the static assets, the
// config and wrangler's version. Each deploy stores it as the version's tag; the live version's tag is read back
// over the API. Anything that can't be read (no token, a split deployment, an API error) deploys. Only when the network
// failed does `upload` write no plan and exit with NETWORK_EXIT, so deploy.mjs runs it again: what is live, and whether
// this differs, isn't known then.
// Comments are no part of it: the config is taken as it parses, and the bundle's code as esbuild prints it again
// without them (the bundle names each file it is made of in one, and keeps those inside classes). So a file that moves,
// or a comment that changes, deploys nothing. Only that second print decides it, never a search for what looks like a
// comment: what is inside a string stays, and code that doesn't parse counts as it is.
//
// The tag's last 8 characters are the config's alone (the config and wrangler's version). When they match the live
// version's, nothing wrangler deploys besides the code changed (bindings, migrations, routes, compatibility): the dry
// run's bundle is uploaded as a new version as it is, and promoted over the API. A Worker without static
// assets is uploaded with one API call, each binding inherited by name (`bindings_inherit=strict`), which Cloudflare
// resolves against the newest uploaded version, not the live one: so only when the newest's tag ends in this config's
// hash too (a rollback can leave them apart). Else, and for one with assets, `wrangler versions upload --no-bundle`,
// which sends the bindings from the config. Otherwise, or if the upload fails, the promote is a plain
// `wrangler deploy`, which uploads and goes live in one.
//
// A config change always deploys whole (wrangler deploy): that is what sets what no version carries, such as the cron
// triggers. A promote over the API only follows a version whose config is the live one's, so it never needs to.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { readJsonc } from "./deploy/jsonc.mjs";
import { NETWORK_EXIT, NETWORK_SAID, networkFailed } from "./deploy/network.mjs";
import { promote, uploadedVersion } from "./deploy/promote.mjs";

const [configPath, mode = "deploy", planPath] = process.argv.slice(2);
if (!configPath || !["deploy", "upload", "promote"].includes(mode) || (mode !== "deploy" && !planPath)) {
  console.error("usage: deploy-worker.mjs <wrangler config> [upload|promote <plan file>]");
  process.exit(2);
}

const wrangler = (args) => {
  const r = spawnSync("wrangler", ["-c", configPath, "--env=", ...args], { stdio: "inherit" });
  return r.status ?? 1;
};
/** The same, without blocking: the live version is fetched while the dry run goes. */
const wranglerAsync = (args) =>
  new Promise((done) =>
    spawn("wrangler", ["-c", configPath, "--env=", ...args], { stdio: "inherit" })
      .on("error", (e) => (console.error(e.message), process.exit(1)))
      .on("exit", (code) => (code === 0 ? done() : process.exit(code ?? 1))),
  );

const rawConfig = readJsonc(readFileSync(configPath, "utf8"), configPath);
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? rawConfig.account_id;
const sha = process.env.ALTO_DEPLOY_SHA;

async function api(path, init = {}, query = "") {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${rawConfig.name}/${path}${query}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...init.headers },
    signal: AbortSignal.timeout(init.method === "POST" ? 60_000 : 10_000),
  });
  const body = await res.json().catch((e) => {
    if (networkFailed(e)) throw e;
    return {};
  });
  if (!body.success) throw new Error(`${path}: ${res.status} ${JSON.stringify(body.errors ?? body)}`);
  return body.result;
}

if (mode === "promote") await promotePlan(JSON.parse(readFileSync(planPath, "utf8")));
else {
  const plan = await upload();
  if (mode === "upload") writeFileSync(planPath, JSON.stringify(plan));
  else await promotePlan(plan);
}

/** Ends an `upload` the network stopped: `why` is said, and deploy.mjs tries again. By hand, the whole deploy follows as for any error. */
function stopForNetwork(why) {
  if (mode !== "upload") return;
  console.log(`${rawConfig.name}: the network failed (${why}).`);
  process.exit(NETWORK_EXIT);
}

/** What goes live, uploaded already when it can be: { action: "unchanged" | "version" | "deploy", fingerprint, … }. */
async function upload() {
  const files = (dir) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .sort();
  const require = createRequire(import.meta.url);
  const wranglerVersion = require("wrangler/package.json").version;
  // esbuild as wrangler has it: the one that made the bundle.
  const esbuild = createRequire(require.resolve("wrangler/package.json"))("esbuild");
  const withoutComments = async (file) => {
    const code = readFileSync(file);
    if (!/\.m?js$/.test(file)) return code;
    return esbuild.transform(code.toString(), { loader: "js", format: "esm", minifyWhitespace: true, legalComments: "none", charset: "utf8" }).then((printed) => Buffer.from(printed.code), () => code);
  };
  const hash = createHash("sha256");
  const add = (label, data) => hash.update(`${label}\0${data.length}\0`).update(data);
  const config = Buffer.from(JSON.stringify(rawConfig));
  add("wrangler", wranglerVersion);
  add("config", config);
  const configHash = createHash("sha256").update(`${wranglerVersion}\0`).update(config).digest("hex").slice(0, 8);

  const livePromise = liveVersion();
  const out = mkdtempSync(join(tmpdir(), "deploy-worker-"));
  process.on("exit", () => rmSync(out, { recursive: true, force: true }));
  await wranglerAsync(["deploy", "--dry-run", "--outdir", out]);
  const bundle = files(out).filter((f) => !f.endsWith(".map") && !f.endsWith("README.md"));
  for (const f of bundle) add(`bundle/${relative(out, f)}`, await withoutComments(f));
  await esbuild.stop();
  if (rawConfig.assets?.directory) {
    const assets = resolve(dirname(configPath), rawConfig.assets.directory);
    for (const f of files(assets)) add(`assets/${relative(assets, f)}`, readFileSync(f));
  }
  const fingerprint = `${hash.digest("hex").slice(0, 16)}${configHash}`;
  const live = await livePromise;
  if (live.network) stopForNetwork(live.error);

  if (live.tag === fingerprint) {
    console.log(`${rawConfig.name} is unchanged (${fingerprint}); not deploying.`);
    return { action: "unchanged", fingerprint };
  }
  const sameConfig = token && /^[0-9a-f]{24}$/.test(live.tag ?? "") && live.tag.slice(16) === configHash;
  if (!sameConfig) {
    console.log(`${rawConfig.name}: ${fingerprint}, live ${live.tag ?? live.error}; its config changed: the promote deploys it whole.`);
    return { action: "deploy", fingerprint };
  }
  const main = bundle.find((f) => /\.m?js$/.test(f));
  const inherit = !rawConfig.assets && bundle.length === 1 && live.newestTag?.slice(16) === configHash;
  try {
    const versionId = inherit ? await apiUpload(main, fingerprint, live) : wranglerUpload(main, fingerprint, out);
    console.log(`${rawConfig.name}: ${fingerprint} uploaded as version ${versionId}, not live yet (live ${live.tag}).`);
    return { action: "version", fingerprint, versionId };
  } catch (e) {
    if (networkFailed(e)) stopForNetwork(e.message);
    console.log(`::warning::${rawConfig.name}: the code-only upload failed (${e.message}); the promote deploys it whole.`);
    return { action: "deploy", fingerprint };
  }
}

/** The live version's tag and bindings' names, and the newest uploaded version's tag; or why they couldn't be read. */
async function liveVersion() {
  if (!token || !account) return { error: "no CLOUDFLARE_API_TOKEN" };
  try {
    const [{ deployments: [deployment] }, newest] = await Promise.all([api("deployments"), api("versions", {}, "?per_page=1").then((r) => r.items?.[0])]);
    if (deployment?.versions.length !== 1) return { error: "no single live version" };
    const version = await api(`versions/${deployment.versions[0].version_id}`);
    const tag = (v) => v?.annotations?.["workers/tag"] ?? "untagged";
    return { tag: tag(version), bindings: version.resources?.bindings ?? [], newestTag: newest?.id === version.id ? tag(version) : tag(newest) };
  } catch (e) {
    return { error: String(e), network: networkFailed(e) };
  }
}

/** One POST of the bundle as a version; every binding, secrets too, the newest version's, whose config is this one. */
async function apiUpload(main, fingerprint, live) {
  const metadata = {
    main_module: basename(main),
    compatibility_date: rawConfig.compatibility_date,
    compatibility_flags: rawConfig.compatibility_flags ?? [],
    bindings: live.bindings.map((b) => ({ type: "inherit", name: b.name })),
    annotations: { "workers/tag": fingerprint, ...(sha && { "workers/message": sha }) },
  };
  const form = new FormData();
  form.set("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.set(basename(main), new Blob([readFileSync(main)], { type: "application/javascript+module" }), basename(main));
  const version = await api("versions", { method: "POST", body: form }, "?bindings_inherit=strict");
  if (!version?.id) throw new Error(`no version id in ${JSON.stringify(version).slice(0, 200)}`);
  return version.id;
}

function wranglerUpload(main, fingerprint, out) {
  const versionFile = join(out, "version.json");
  const args = ["-c", configPath, "--env=", "versions", "upload", main, "--no-bundle", "--tag", fingerprint, ...(sha ? ["--message", sha] : [])];
  // Read here only for deploy.mjs: by hand wrangler keeps the terminal, where it may ask.
  const read = mode === "upload";
  const { status, stdout, stderr } = spawnSync("wrangler", args, { stdio: read ? ["inherit", "pipe", "pipe"] : "inherit", encoding: "utf8", maxBuffer: Infinity, env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: versionFile } });
  if (read) {
    process.stdout.write(stdout ?? "");
    process.stderr.write(stderr ?? "");
    if (status !== 0 && NETWORK_SAID.test(`${stdout}${stderr}`)) stopForNetwork("wrangler said so");
  }
  if (status !== 0 || !existsSync(versionFile)) throw new Error(`wrangler versions upload: exit ${status}`);
  return uploadedVersion(versionFile);
}

async function promotePlan(plan) {
  if (plan.action === "unchanged") return console.log(`${rawConfig.name} is unchanged (${plan.fingerprint}); not deploying.`);
  if (plan.action === "version") {
    try {
      // Its config is the live version's (upload checked), so are the non-versioned settings: only the deployment.
      return await promote(configPath, plan.versionId, { settings: false });
    } catch (e) {
      console.log(`::warning::${rawConfig.name}: putting version ${plan.versionId} live failed (${e.message}); deploying it whole.`);
    }
  }
  const status = wrangler(["deploy", "--tag", plan.fingerprint, ...(sha ? ["--message", sha] : [])]);
  if (status !== 0) process.exit(status);
}
