import { bindings, defineConfig } from "cf/config";

// appos keeps the original workers.dev address for links, DIDs and sign-ins. Deploy both origins with scripts/deploy-dashboard.mjs.
export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "5c52327048f352f85fb041947c406ab4",
  worker: {
    name: "appos",
    compatibilityDate: "2026-12-01",
    entrypoint: "worker.ts",
    workersDev: true,
    previewUrls: false,
    observability: { enabled: true, logs: { enabled: true, invocationLogs: false } },
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: true,
    },
    env: {
      // Keep STORE_EXTRA_MEMBERS and ALTO_TEST_MEMBERS as secrets on both Workers.
      AUI_ENV: bindings.text("production"),
      // Open sign-up uses members only off and the Discord gate on.
      ALTO_MEMBERS_ONLY: bindings.text("0"),
      ALTO_DISCORD_GATE: bindings.text("1"),
      ALTO_MOVED_TO: bindings.text("https://alto-os.com"),
      ALTO_APPS_MOVED: bindings.text("1"),
      ALTO_MINI: bindings.text("user_31w07xSNqIuxsgMVHRXsWLrb87m"),
      DOWNLOADS: bindings.r2({ name: "alto-downloads" }),
      // Older pages can still request hashed files after the next deploy.
      BUILT_FILES: bindings.r2({ name: "alto-built-files" }),
      ACCOUNTS_KEYS: bindings.kv({ id: "2746a7731a07425d84800ecc1a83d1e6" }),
      ACCOUNTS_OIDC: bindings.oidcToken({ audience: "https://accounts.assistant-ui.com" }),
      CLOUD: bindings.worker({ worker: "appos-cloud", exportName: "ShellEntry" }),
      CLOUD_APP: bindings.worker({ worker: "appos-cloud", exportName: "AppEntry" }),
      REGISTER_LIMIT: bindings.rateLimit({ namespace: "4170201", simple: { limit: 20, period: 60 } }),
      TOKEN_LIMIT: bindings.rateLimit({ namespace: "4170203", simple: { limit: 300, period: 60 } }),
      GUEST_REPORT_LIMIT: bindings.rateLimit({ namespace: "4170202", simple: { limit: 10, period: 60 } }),
      ASSETS: bindings.assets(),
    },
  },
});
