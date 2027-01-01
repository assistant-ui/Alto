import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { cleanBuildOutputDir, getWorkerAssetsDir, getWorkerBundleDir, readBuildOutput, writeRootConfig, writeWorkerConfig } from "@cloudflare/build-output-utils";
import { loadAndParseConfig } from "@cloudflare/config";
import { cf } from "./promote.mjs";
import { cachedBuild, digest, inputs } from "./cache.mjs";

/** Both configs have passed checkConfigsMatch. Only the Worker identity and routes differ. */
export async function dashboardOutput(configs, dist) {
  const key = inputs();
  if (!key || existsSync(join(dist, ".assetsignore"))) return;
  const root = resolve(configs[0].dir);
  const cache = cachedBuild(process.env.XDG_CACHE_HOME, "dashboard-worker", key, getWorkerBundleDir(root));
  const context = { isPreview: false, mode: undefined };
  const parsed = await Promise.all(configs.map(async ({ dir }) => (await loadAndParseConfig(resolve(dir, "cloudflare.config.ts"), context)).config));
  await cleanBuildOutputDir(root);
  const cached = cache.restore();
  const assets = digest(dist);
  let output;
  if (cached) {
    output = cached.metadata;
  } else {
    await promisify(execFile)(process.execPath, [cf, "build"], { cwd: root, maxBuffer: 8 << 20 });
    const { rootConfig, workers } = await readBuildOutput(root);
    const { bundleDir, assetsDir, config } = workers.default;
    if (!bundleDir || !assetsDir || !config.manifest || digest(assetsDir) !== assets) return;
    output = { rootConfig, manifest: config.manifest };
    const map = JSON.parse(readFileSync(join(bundleDir, config.manifest.mainModule + ".map"), "utf8"));
    const sources = map.sources.map((path) => relative(process.cwd(), resolve(bundleDir, map.sourceRoot ?? "", path)));
    if (sources.includes("workers/dashboard/worker.ts")) cache.save(sources, output);
  }
  if (output.rootConfig.settings?.accountId !== configs[0].account_id) return;
  const fingerprint = createHash("sha256").update(JSON.stringify([parsed, output, digest(getWorkerBundleDir(root)), assets])).digest("hex");
  return {
    fingerprint,
    async materialize() {
      for (const [i, { dir }] of configs.entries()) {
        const target = resolve(dir);
        if (i === 0 && !cached) continue;
        if (i !== 0) {
          await cleanBuildOutputDir(target);
          cpSync(getWorkerBundleDir(root), getWorkerBundleDir(target), { recursive: true });
        }
        await writeRootConfig({ root: target, ...output.rootConfig });
        await writeWorkerConfig({ root: target, config: parsed[i].worker, manifest: output.manifest });
        cpSync(dist, getWorkerAssetsDir(target), { recursive: true });
      }
    },
  };
}
