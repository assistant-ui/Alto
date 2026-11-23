import { defineConfig, devices } from "@playwright/test";

// The cloud suites (tests/cloud): the dashboard, sandbox and cloud workers
// under `wrangler dev --env test`, against a mock accounts issuer on :10125
// (tests/cloud/mock-accounts.ts). Dashboard :10071, sandbox and cloud :10072
// (one wrangler process; the dashboard reaches the cloud through wrangler's
// dev registry). Running servers are reused.
//   pnpm test:cloud
const env = { WRANGLER_SEND_METRICS: "false" };

export default defineConfig({
  testDir: "tests/cloud",
  timeout: 60_000,
  fullyParallel: true,
  use: { baseURL: "http://localhost:10071", ...devices["Desktop Chrome"] },
  projects: [
    { name: "api", testMatch: /(api|platform|share|livefile|actors)\.spec\.ts$/ },
    { name: "e2e", testMatch: /(draw|next|share-ui|store-ui|markdown-link|host-ui|home-ui|delete-ui|host-files-ui|signout-ui)\.spec\.ts$/ },
    // Home on a phone: long press for a file's menu, files whose app isn't here (WebKit, iPhone screen and touch).
    { name: "phone", testMatch: /(delete-ui|host-files-ui)\.spec\.ts$/, use: { ...devices["iPhone 15"] } },
    // By hand, after a deploy: APPOS_LIVE=1 … --project live (skips otherwise).
    { name: "live", testMatch: /live\.spec\.ts$/ },
  ],
  webServer: [
    {
      command: "node tests/cloud/mock-accounts.ts",
      url: "http://localhost:10125/health",
      reuseExistingServer: true,
    },
    {
      command:
        "pnpm sandbox:build && pnpm exec wrangler dev -c sandbox/wrangler.jsonc -c cloud/wrangler.jsonc --env test --port 10072 --ip 127.0.0.1 --show-interactive-dev-session=false",
      url: "http://localhost:10072/__appos/boot.html",
      env,
      reuseExistingServer: true,
      timeout: 180_000,
    },
    {
      command:
        "VITE_APPOS_SANDBOX_PORT=10072 pnpm exec vite build --outDir dist-cloud-e2e --emptyOutDir --logLevel warn && pnpm exec wrangler dev -c wrangler.dashboard.jsonc --env test --port 10071 --ip 127.0.0.1 --show-interactive-dev-session=false",
      url: "http://localhost:10071/",
      env,
      reuseExistingServer: true,
      timeout: 180_000,
    },
  ],
});
