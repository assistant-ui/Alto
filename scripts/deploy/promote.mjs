/** A version deployment changes traffic. Its script settings are separate and need a write only when they differ. */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { convertToWranglerConfig, loadAndParseConfig } from "@cloudflare/config";

export const cf = fileURLToPath(new URL("./bin/cf", import.meta.resolve("cf/package.json")));

/** Use the same conversion as cf for Cloudflare's upload metadata and script settings. */
export async function workerConfig(dir) {
  const { config } = await loadAndParseConfig(resolve(dir, "cloudflare.config.ts"), { isPreview: false, mode: undefined });
  return { dir, ...convertToWranglerConfig(config) };
}

/** The dashboard's two Workers, the same build: appos (workers.dev) and alto (alto-os.com). The dashboard's deploy says more. */
export const dashboardConfigs = () => Promise.all(["workers/dashboard", "workers/dashboard/alto"].map(workerConfig));
/** Where `cf workers versions create` writes the version id of `config`'s Worker, in `dir`, by the Worker's name. */
export const versionFile = (dir, config) => join(resolve(dir), `${config.name}.version.json`);
/** Puts the dashboard versions an upload wrote in `dir` live, both Workers at once. */
export async function promoteDashboard(configs, dir) {
  const versions = configs.map((config) => uploadedVersion(versionFile(dir, config), config.name));
  return Promise.all(configs.map((config, i) => promote(config, versions[i])));
}

/** Whether everything `wanted` says is so in `live`, which may say more (Cloudflare fills in what a config leaves out). */
const has = (live, wanted) =>
  wanted !== null && typeof wanted === "object"
    ? live !== null && typeof live === "object" && Array.isArray(live) === Array.isArray(wanted) && (!Array.isArray(wanted) || live.length === wanted.length) && Object.keys(wanted).every((k) => has(live[k], wanted[k]))
    : live === wanted;

/** The version id `cf workers versions create` wrote to its WRANGLER_OUTPUT_FILE_PATH. */
export function uploadedVersion(file, name) {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line);
    if (entry.type === "version-upload" && entry.worker_name === name && entry.version_id) return entry.version_id;
  }
  throw new Error(`No version id in ${file}`);
}

/** `settings` false skips the settings' call, for a version whose config is the live one's. */
export async function promote(config, versionId, { token = process.env.CLOUDFLARE_API_TOKEN, settings: sync = true, message = process.env.ALTO_DEPLOY_SHA } = {}) {
  const account = config.account_id;
  const api = async (path, method, body) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${config.name}/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    const answer = await res.json().catch(() => ({}));
    if (!answer.success) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(answer.errors ?? answer)}`);
    return answer.result;
  };
  const settings = Object.fromEntries(["logpush", "tail_consumers", "streaming_tail_consumers", "observability"].filter((k) => config[k] !== undefined).map((k) => [k, config[k]]));
  const differ = sync && Object.keys(settings).length > 0;
  // The live settings, read while the deployment is made: not read, they're written, as they always were.
  const [, live] = await Promise.all([
    api("deployments", "POST", { strategy: "percentage", versions: [{ version_id: versionId, percentage: 100 }], ...(message && { annotations: { "workers/message": message } }) }),
    differ ? api("script-settings", "GET").catch(() => undefined) : undefined,
  ]);
  if (differ && !has(live, settings)) await api("script-settings", "PATCH", settings);
  console.log(`${config.name}: version ${versionId} is live.`);
}
