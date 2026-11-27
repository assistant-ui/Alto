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
    { name: "api", testMatch: /(api|platform|share|livefile|live-workers|acl|upgrades|open-web|codestorage-git|drive|auth)\.spec\.ts$/ },
    { name: "e2e", testMatch: /(draw|path-ui|next|share-ui|share-sheet-ui|store-ui|markdown-link|accounts-ui|home-ui|delete-ui|host-files-ui|signout-ui|renewal-ui|open-web-ui|codestorage-ui)\.spec\.ts$/ },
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
    // The dashboard first, so the cloud's readiness check can go through it (and the cloud's STORE_FILES binding finds it).
    {
      command:
        "VITE_APPOS_SANDBOX_PORT=10072 pnpm exec vite build --outDir dist-cloud-e2e --emptyOutDir --logLevel warn && pnpm exec wrangler dev -c wrangler.dashboard.jsonc --env test --port 10071 --ip 127.0.0.1 --show-interactive-dev-session=false",
      url: "http://localhost:10071/",
      env,
      reuseExistingServer: true,
      timeout: 180_000,
    },
    {
      command:
        "pnpm sandbox:build && pnpm exec wrangler dev -c sandbox/wrangler.jsonc -c cloud/wrangler.jsonc --env test --port 10072 --ip 127.0.0.1 --show-interactive-dev-session=false",
      // Ready when the dashboard reaches it: the cloud's own 401 for a signed-out token request (503 until then).
      url: "http://localhost:10071/api/cloud/token",
      env,
      reuseExistingServer: true,
      timeout: 180_000,
    },
  ],
});
