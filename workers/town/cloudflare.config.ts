import { bindings, defineConfig, triggers } from "cf/config";

// Deploy with pnpm town:deploy after the cloud. DNS records are in alto.town.zone.
export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "5c52327048f352f85fb041947c406ab4",
  worker: {
    name: "alto-town",
    compatibilityDate: "2026-12-01",
    entrypoint: "worker.ts",
    workersDev: false,
    previewUrls: false,
    observability: { enabled: true },
    domains: ["alto.town", "www.alto.town"],
    triggers: [triggers.fetch({ pattern: "*.alto.town/*", zone: "alto.town" })],
    env: {
      TOWN: bindings.worker({ worker: "appos-cloud", exportName: "TownEntry" }),
      READ_LIMIT: bindings.rateLimit({ namespace: "4170204", simple: { limit: 300, period: 60 } }),
    },
  },
});
