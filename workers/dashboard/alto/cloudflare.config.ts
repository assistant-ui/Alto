import { defineConfig } from "cf/config";
import dashboard from "../cloudflare.config.ts";

// Separate build output keeps the two uploads independent. Both Workers serve the same dashboard.
export default defineConfig({
  ...dashboard,
  worker: {
    ...dashboard.worker,
    name: "alto",
    entrypoint: "../worker.ts",
    workersDev: false,
    domains: ["alto-os.com", "www.alto-os.com"],
  },
});
