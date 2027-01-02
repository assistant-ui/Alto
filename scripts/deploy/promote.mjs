/** A version deployment changes traffic. Its script settings are separate and need a write only when they differ. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { convertToWranglerConfig, loadAndParseConfig } from "@cloudflare/config";

/** Cloudflare's API, or the address CLOUDFLARE_API_BASE_URL names in its place, as wrangler and cf read it. */
export const API = process.env.CLOUDFLARE_API_BASE_URL ?? "https://api.cloudflare.com/client/v4";

/** A deploy that would race a change made by hand, where the runner is available. */
export async function checkRunner() {
  const runner = await fetch("http://127.0.0.1:47870/", { signal: AbortSignal.timeout(3_000) }).then((r) => r.json()).catch(() => undefined);
  if (!runner?.running && !runner?.queued) return;
  return runner.running ? `A deploy of ${runner.running.sha.slice(0, 8)} is running` : "A deploy is queued";
}

export const cf = fileURLToPath(new URL("./bin/cf", import.meta.resolve("cf/package.json")));

/** Use the same conversion as cf for Cloudflare's upload metadata and script settings. */
export async function workerConfig(dir) {
  const { config } = await loadAndParseConfig(resolve(dir, "cloudflare.config.ts"), { isPreview: false, mode: undefined });
  return { dir, ...convertToWranglerConfig(config) };
}

/** Cloudflare's API for the Worker a config names: GET `path` under its script. */
export function scriptApi(config) {
  const account = config.account_id;
  return async (path) => {
    const res = await fetch(`${API}/accounts/${account}/workers/scripts/${config.name}/${path}`, { headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw Object.assign(new Error(`${path}: ${res.status} ${(await res.text()).slice(0, 300)}`), { status: res.status });
    const body = await res.json();
    if (!body.success) throw new Error(`${path}: ${res.status} ${JSON.stringify(body.errors)}`);
    return body.result;
  };
}
/** The Worker's one live version's id; undefined when its deployment splits traffic. */
export async function liveVersionId(config) {
  const [deployment] = (await scriptApi(config)("deployments")).deployments;
  return deployment?.versions.length === 1 ? deployment.versions[0].version_id : undefined;
}
/** The dashboard's two Workers, the same build: appos (workers.dev) and alto (alto-os.com). The dashboard's deploy says more. */
export const dashboardConfigs = () => Promise.all(["workers/dashboard", "workers/dashboard/alto"].map(workerConfig));
/** Where `cf workers versions create` writes the version id of `config`'s Worker, in `dir`, by the Worker's name. */
export const versionFile = (dir, config) => join(resolve(dir), `${config.name}.version.json`);
/** Puts the dashboard versions an upload wrote in `dir` live, both Workers at once. */
export async function promoteDashboard(configs, dir, expected, live) {
  const versions = configs.map((config) => uploadedVersion(versionFile(dir, config), config.name));
  // Confirm both versions after the other checks and before either write.
  await Promise.all(configs.map((config, i) => confirmLive(config, expected[i], live[i]))).catch((e) => {
    throw Object.assign(e, { lastCheck: true });
  });
  await Promise.all(configs.map((config, i) => promote(config, versions[i])));
  const path = join(dir, "dashboard.fingerprint");
  if (existsSync(path)) {
    try {
      writeFileSync(join(dir, "dashboard.live.json"), JSON.stringify({ fingerprint: readFileSync(path, "utf8"), versions }));
    } catch (error) {
      console.warn(`Could not keep dashboard versions: ${error.message}`);
    }
  }
}

/** Whether everything `wanted` says is so in `live`, which may say more (Cloudflare fills in what a config leaves out). */
const has = (live, wanted) =>
  wanted !== null && typeof wanted === "object"
    ? live !== null && typeof live === "object" && Array.isArray(live) === Array.isArray(wanted) && (!Array.isArray(wanted) || live.length === wanted.length) && Object.keys(wanted).every((k) => has(live[k], wanted[k]))
    : live === wanted;

const scriptSettings = (config) => Object.fromEntries(["logpush", "tail_consumers", "streaming_tail_consumers", "observability"].filter((k) => config[k] !== undefined).map((k) => [k, config[k]]));

/** A rollback or a split on either origin invalidates the pair, even if the last upload was identical. */
export async function dashboardLive(configs, dir, fingerprint) {
  try {
    const last = JSON.parse(readFileSync(join(dir, "dashboard.live.json"), "utf8"));
    if (last.fingerprint !== fingerprint) return false;
    const matches = await Promise.all(configs.map(async (config, i) => {
      const [id, settings] = await Promise.all([liveVersionId(config), scriptApi(config)("script-settings")]);
      return id && id === last.versions[i] && has(settings, scriptSettings(config));
    }));
    return matches.every(Boolean);
  } catch {
    return false;
  }
}

/** The version id `cf workers versions create` wrote to its WRANGLER_OUTPUT_FILE_PATH. */
export function uploadedVersion(file, name) {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line);
    if (entry.type === "version-upload" && entry.worker_name === name && entry.version_id) return entry.version_id;
  }
  throw new Error(`No version id in ${file}`);
}

export async function confirmLive(config, expected, observed = expected) {
  if (!expected || observed !== expected || (await liveVersionId(config)) !== expected) throw new Error(`${config.name}: cannot confirm the same version is still live`);
}

/** `settings` false skips the settings' call, for a version whose config is the live one's. */
export async function promote(config, versionId, { olderSecrets = false, token = process.env.CLOUDFLARE_API_TOKEN, settings: sync = true, message = process.env.ALTO_DEPLOY_SHA } = {}) {
  const account = config.account_id;
  const api = async (path, method, body) => {
    const res = await fetch(`${API}/accounts/${account}/workers/scripts/${config.name}/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body && { body: JSON.stringify(body) }),
      // At another address, and with older secrets, a change may wait for a person's yes. Giving up would say that it isn't
      // made while it still can be.
      ...(!((process.env.CLOUDFLARE_API_BASE_URL || olderSecrets) && method !== "GET") && { signal: AbortSignal.timeout(30_000) }),
    });
    const answer = await res.json().catch(() => ({}));
    // The vault may send HTTP 200 while it waits for that yes. A later refusal comes in the body.
    if (!answer.success) {
      const error = new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer.errors ?? answer)}`);
      throw Object.assign(error, { status: res.status, errors: Array.isArray(answer.errors) ? answer.errors : [] });
    }
    return answer.result;
  };
  const settings = scriptSettings(config);
  const differ = sync && Object.keys(settings).length > 0;
  // The live settings, read while the deployment is made: not read, they're written, as they always were.
  const [, live] = await Promise.all([
    api(olderSecrets ? "deployments?force=true" : "deployments", "POST", { strategy: "percentage", versions: [{ version_id: versionId, percentage: 100 }], ...(message && { annotations: { "workers/message": message } }) }),
    differ ? api("script-settings", "GET").catch(() => undefined) : undefined,
  ]);
  if (differ && !has(live, settings)) await api("script-settings", "PATCH", settings);
  console.log(`${config.name}: version ${versionId} is live.`);
}
