/**
 * Puts an uploaded Worker version live at 100% over Cloudflare's API, and syncs the config's non-versioned settings, as
 * `wrangler versions deploy` does: the deployment is one call, and the settings are read alongside it and written only
 * when the config's differ from the live ones (a second call in a row else, ~0.2 s, 1 s at worst). A setting the
 * config stops naming stays as it is, as before. deploy.mjs (the dashboard), deploy-dashboard.mjs and deploy-worker.mjs
 * promote with it, and back.mjs, by hand. CLOUDFLARE_API_TOKEN; the deployment's message is `message`, else
 * ALTO_DEPLOY_SHA when set.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJsonc } from "./jsonc.mjs";

/** The dashboard's two Workers, the same build: appos (workers.dev) and alto (alto-os.com). deploy-dashboard.mjs says more. */
export const DASHBOARD_CONFIGS = ["workers/dashboard/wrangler.jsonc", "workers/dashboard/wrangler.alto.jsonc"];
/** Where `wrangler versions upload` writes the version id of `config`'s Worker, in `dir`, by the Worker's name. */
export const versionFile = (dir, config) => join(resolve(dir), `${readJsonc(readFileSync(config, "utf8"), config).name}.version.json`);
/** Puts the dashboard versions an upload wrote in `dir` live, both Workers at once. */
export const promoteDashboard = (dir, options) => Promise.all(DASHBOARD_CONFIGS.map((config) => promote(config, uploadedVersion(versionFile(dir, config)), options)));

/** Whether everything `wanted` says is so in `live`, which may say more (Cloudflare fills in what a config leaves out). */
const has = (live, wanted) =>
  wanted !== null && typeof wanted === "object"
    ? live !== null && typeof live === "object" && Array.isArray(live) === Array.isArray(wanted) && (!Array.isArray(wanted) || live.length === wanted.length) && Object.keys(wanted).every((k) => has(live[k], wanted[k]))
    : live === wanted;

/** The version id `wrangler versions upload` wrote to its WRANGLER_OUTPUT_FILE_PATH. */
export function uploadedVersion(file) {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line);
    if (entry.type === "version-upload" && entry.version_id) return entry.version_id;
  }
  throw new Error(`No version id in ${file}`);
}

/** `settings` false skips the settings' call, for a version whose config is the live one's (deploy-worker.mjs). */
export async function promote(configPath, versionId, { token = process.env.CLOUDFLARE_API_TOKEN, settings: sync = true, message = process.env.ALTO_DEPLOY_SHA } = {}) {
  const config = readJsonc(readFileSync(configPath, "utf8"), configPath);
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? config.account_id;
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
