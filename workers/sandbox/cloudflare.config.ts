import { bindings, defineConfig, triggers } from "cf/config";

// Each app runs on its own origin. Only the dashboard can reach the cloud. Deploy with pnpm sandbox:deploy.
export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "5c52327048f352f85fb041947c406ab4",
  worker: {
    name: "alto-sandbox",
    compatibilityDate: "2026-12-01",
    entrypoint: "worker.ts",
    workersDev: false,
    previewUrls: false,
    observability: { enabled: true },
    assets: {
      // Keep /__alto/boot.html at its exact path.
      htmlHandling: "none",
      notFoundHandling: "single-page-application",
      runWorkerFirst: true,
    },
    triggers: [triggers.fetch({ pattern: "*.apps.auiusercontent.com/*", zone: "auiusercontent.com" })],
    env: {
      ASSETS: bindings.assets(),
    },
  },
});
