import { bindings, defineConfig, exports } from "cf/config";

// Deployed by hand with pnpm relay:deploy. RUNNER_KEY_SHA256 is the hex SHA-256 digest of HMAC-SHA256("appos-deploy-runner") under the webhook secret.
export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "5c52327048f352f85fb041947c406ab4",
  worker: {
    name: "alto-deploy-hook",
    compatibilityDate: "2026-10-01",
    entrypoint: "worker.ts",
    workersDev: true,
    previewUrls: false,
    observability: { enabled: true },
    env: {
      RUNNER_KEY_SHA256: bindings.text("6f391ee94a28a7e228bdba8415ecb7197498685cd4b8d2bda728f3a95347bb7d"),
      RELAY: bindings.durableObject({ worker: "alto-deploy-hook", exportName: "Relay" }),
    },
    exports: {
      Relay: exports.durableObject({ storage: "sqlite" }),
    },
  },
});
