#!/usr/bin/env node
// node scripts/deploy-worker.mjs <Worker directory> [upload|promote <plan file>]
// Upload prepares a version without changing traffic. Promote also applies routes and cron triggers when the config
// changed, the live version changed, or version upload failed. With no mode, do both.
//
// The first 16 tag characters cover cf's bundle, static assets and config. The last 8 cover the config and toolchain
// alone. Reprinting JS with the bundler's esbuild keeps a moved file or a comment from triggering a deploy.
// Cloudflare inherits bindings from the newest upload. After a rollback its config can differ from the live one's,
// so only inherit when both tags match the local config. Otherwise all bindings are sent from the build output: by cf, or
// for a Worker with migrations (the cloud) by Wrangler.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readBuildOutput } from "@cloudflare/build-output-utils";
import { digest, inputs, workerSources } from "./deploy/cache.mjs";
import { NETWORK_EXIT, NETWORK_SAID, networkFailed } from "./deploy/network.mjs";
import { cf, liveVersionId, promote, uploadedVersion, workerConfig } from "./deploy/promote.mjs";

const [dir, mode = "deploy", planPath] = process.argv.slice(2);
if (!dir || !["deploy", "upload", "promote"].includes(mode) || (mode !== "deploy" && !planPath)) {
  console.error("usage: deploy-worker.mjs <Worker directory> [upload|promote <plan file>]");
  process.exit(2);
}

const build = () =>
  new Promise((done) =>
    spawn(process.execPath, [cf, "build"], { cwd: dir, stdio: "inherit" })
      .on("error", (e) => (console.error(e.message), process.exit(1)))
      .on("exit", (code) => (code === 0 ? done() : process.exit(code ?? 1))),
  );

const rawConfig = await workerConfig(dir);
const { migrations } = await import(pathToFileURL(resolve(dir, "cloudflare.config.ts")));
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = rawConfig.account_id;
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
  const livePromise = liveVersion();
  const key = mode === "upload" && inputs();
  const tooling = key && rawConfig.assets && (await import(pathToFileURL(resolve(dir, "wrangler.config.ts")))).default;
  const assets = tooling ? digest(resolve(dir, tooling.assetsDirectory)) : undefined;
  const source = (reads, fingerprint) => key(basename(dir), reads, { rawConfig, migrations, assets, fingerprint });
  const receipt = planPath + ".inputs";
  if (key && existsSync(receipt)) {
    try {
      const last = JSON.parse(readFileSync(receipt, "utf8"));
      if (last.source === source(last.reads, last.fingerprint) && (await livePromise).tag === last.fingerprint) {
        console.log(`${rawConfig.name} is unchanged (${last.fingerprint}); not deploying.`);
        return { action: "unchanged", fingerprint: last.fingerprint };
      }
    } catch {}
  }
  const files = (dir) =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .sort();
  const require = createRequire(import.meta.url);
  const cfVersion = require("cf/package.json").version;
  const local = createRequire(resolve(dir, "package.json"));
  // esbuild as wrangler has it: the one that made the bundle.
  const esbuild = createRequire(local.resolve("wrangler/package.json"))("esbuild");
  const withoutComments = async (file) => {
    const code = readFileSync(file);
    if (!/\.m?js$/.test(file)) return code;
    return esbuild.transform(code.toString(), { loader: "js", format: "esm", minifyWhitespace: true, legalComments: "none", charset: "utf8" }).then((printed) => Buffer.from(printed.code), () => code);
  };
  const hash = createHash("sha256");
  const add = (label, data) => hash.update(`${label}\0${data.length}\0`).update(data);
  await build();
  const { rootConfig, workers } = await readBuildOutput(resolve(dir));
  const { config, bundleDir, assetsDir } = workers.default;
  if (config.name !== rawConfig.name || rootConfig.settings?.accountId !== account || !config.manifest || !bundleDir) throw new Error(`Unexpected cf build output for ${rawConfig.name}`);
  const { manifest, ...settings } = config;
  const metadata = Buffer.from(JSON.stringify({ cfVersion, rootConfig, settings, migrations }));
  add("config", metadata);
  const configHash = createHash("sha256").update(metadata).digest("hex").slice(0, 8);
  const bundle = Object.keys(manifest.modules).filter((file) => manifest.modules[file].type !== "sourcemap").sort();
  for (const file of bundle) add(`bundle/${file}`, await withoutComments(join(bundleDir, file)));
  await esbuild.stop();
  if (assetsDir) for (const f of files(assetsDir)) add(`assets/${relative(assetsDir, f)}`, readFileSync(f));
  const fingerprint = `${hash.digest("hex").slice(0, 16)}${configHash}`;
  if (key) {
    const reads = workerSources(bundleDir, manifest);
    if (reads.includes(join(dir, rawConfig.main))) {
      try {
        writeFileSync(receipt, JSON.stringify({ reads, source: source(reads, fingerprint), fingerprint }));
      } catch (error) {
        console.warn(`Could not keep Worker inputs: ${error.message}`);
      }
    }
  }
  const live = await livePromise;
  if (live.network) stopForNetwork(live.error);

  if (live.tag === fingerprint) {
    console.log(`${rawConfig.name} is unchanged (${fingerprint}); not deploying.`);
    return { action: "unchanged", fingerprint };
  }
  const sameConfig = token && /^[0-9a-f]{24}$/.test(live.tag ?? "") && live.tag.slice(16) === configHash;
  if (!sameConfig) {
    const reason = live.error ? "live version unavailable" : "different config";
    console.log(`${rawConfig.name}: ${fingerprint}, live ${live.tag ?? live.error}; ${reason}: the promote deploys it whole.`);
    return { action: "deploy", fingerprint };
  }
  const main = join(bundleDir, manifest.mainModule);
  try {
    const inherit = !assetsDir && bundle.length === 1 && bundle[0] === manifest.mainModule && await canInherit(live, configHash);
    if (migrations && !inherit) {
      console.log(`${rawConfig.name}: ${fingerprint}, live ${live.tag}; bindings not inherited: the promote deploys it whole.`);
      return { action: "deploy", fingerprint };
    }
    const versionId = inherit ? await apiUpload(main, fingerprint, live) : cfUpload(fingerprint);
    console.log(`${rawConfig.name}: ${fingerprint} uploaded as version ${versionId}, not live yet (live ${live.tag}).`);
    return { action: "version", fingerprint, versionId, liveId: live.id };
  } catch (e) {
    if (networkFailed(e)) stopForNetwork(e.message);
    console.log(`::warning::${rawConfig.name}: the code-only upload failed (${e.message}); the promote deploys it whole.`);
    return { action: "deploy", fingerprint };
  }
}

/** The live version's id, tag and bindings, or why they couldn't be read. */
async function liveVersion() {
  if (!token || !account) return { error: "no CLOUDFLARE_API_TOKEN" };
  try {
    const { deployments: [deployment] } = await api("deployments");
    if (deployment?.versions.length !== 1) return { error: "no single live version" };
    const version = await api(`versions/${deployment.versions[0].version_id}`);
    return { id: version.id, tag: version.annotations?.["workers/tag"] ?? "untagged", bindings: version.resources?.bindings ?? [] };
  } catch (e) {
    return { error: String(e), network: networkFailed(e) };
  }
}

/** Only an upload that inherits bindings depends on the newest version, which may have been rolled back. */
async function canInherit(live, configHash) {
  const newest = (await api("versions", {}, "?per_page=1")).items?.[0];
  const tag = newest?.id && newest.id === live.id ? live.tag : newest?.annotations?.["workers/tag"];
  return tag?.slice(16) === configHash;
}

/** One POST of the bundle as a version; every binding, secrets too, the newest version's, whose config is this one. */
async function apiUpload(main, fingerprint, live) {
  const metadata = {
    main_module: basename(main),
    exports: migrations ? undefined : rawConfig.exports,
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

function cfUpload(fingerprint) {
  const out = mkdtempSync(join(tmpdir(), "deploy-worker-"));
  process.on("exit", () => rmSync(out, { recursive: true, force: true }));
  const versionFile = join(out, "version.json");
  const args = ["workers", "versions", "create", "--prebuilt", "--tag", fingerprint, ...(sha ? ["--message", sha] : [])];
  // Read here only for deploy.mjs: by hand cf keeps the terminal, where it may ask.
  const read = mode === "upload";
  const { status, stdout, stderr } = spawnSync(process.execPath, [cf, ...args], { cwd: dir, stdio: read ? ["inherit", "pipe", "pipe"] : "inherit", encoding: "utf8", maxBuffer: Infinity, env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: versionFile } });
  if (read) {
    process.stdout.write(stdout ?? "");
    process.stderr.write(stderr ?? "");
    if (status !== 0 && NETWORK_SAID.test(`${stdout}${stderr}`)) stopForNetwork("cf said so");
  }
  if (status !== 0 || !existsSync(versionFile)) throw new Error(`cf workers versions create: exit ${status}`);
  return uploadedVersion(versionFile, rawConfig.name);
}

async function promotePlan(plan) {
  if (plan.action === "unchanged") return console.log(`${rawConfig.name} is unchanged (${plan.fingerprint}); not deploying.`);
  if (plan.action === "version") {
    try {
      // Setting a secret makes a new live version. The upload may have missed its name.
      if ((await liveVersionId(rawConfig)) !== plan.liveId) throw new Error("cannot confirm the same version is still live");
      // Its config is the live version's (upload checked), so are the non-versioned settings: only the deployment.
      return await promote(rawConfig, plan.versionId, { settings: false });
    } catch (e) {
      console.log(`::warning::${rawConfig.name}: putting version ${plan.versionId} live failed (${e.message}); deploying it whole.`);
    }
  }
  const args = ["deploy", "--tag", plan.fingerprint, ...(sha ? ["--message", sha] : [])];
  let cli = cf;
  // cf sends declarative exports. Only Wrangler accepts the cloud's existing migration tags.
  if (migrations) {
    const { dir, exports, ...config } = rawConfig;
    const out = mkdtempSync(join(tmpdir(), "deploy-worker-"));
    process.on("exit", () => rmSync(out, { recursive: true, force: true }));
    const path = join(out, "wrangler.json");
    writeFileSync(path, JSON.stringify({ ...config, main: resolve(dir, config.main), migrations }));
    cli = fileURLToPath(new URL("./bin/wrangler.js", import.meta.resolve("wrangler/package.json")));
    args.unshift("-c", path, "--env=");
  }
  const { status } = spawnSync(process.execPath, [cli, ...args], { cwd: dir, stdio: "inherit" });
  if (status !== 0) process.exit(status ?? 1);
}
