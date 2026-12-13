/**
 * Puts an uploaded Worker version live at 100% over Cloudflare's API, and syncs the config's non-versioned settings, as
 * `wrangler versions deploy` does, in two calls (~0.5 s where wrangler's takes ~2 s). deploy-dashboard.mjs and
 * deploy-worker.mjs promote with it. CLOUDFLARE_API_TOKEN; the deployment's message is APPOS_DEPLOY_SHA when set.
 */
import { readFileSync } from "node:fs";
import { readJsonc } from "./jsonc.mjs";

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
export async function promote(configPath, versionId, { token = process.env.CLOUDFLARE_API_TOKEN, settings: sync = true } = {}) {
  const config = readJsonc(readFileSync(configPath, "utf8"), configPath);
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? config.account_id;
  const sha = process.env.APPOS_DEPLOY_SHA;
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
  const settings = Object.fromEntries(["logpush", "tail_consumers", "streaming_tail_consumers", "observability"].filter((k) => config[k] !== undefined).map((k) => [k, config[k]]));
  await api("deployments", "POST", { strategy: "percentage", versions: [{ version_id: versionId, percentage: 100 }], ...(sha && { annotations: { "workers/message": sha } }) });
  if (sync && Object.keys(settings).length) await api("script-settings", "PATCH", settings);
  console.log(`${config.name}: version ${versionId} is live.`);
}
