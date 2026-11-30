import { defineConfig, devices } from "@playwright/test";

// Expects the dashboard on :10031 and the sandbox on :10032. Running servers
// are reused; otherwise Playwright starts them for the run. For a separate
// test pair (e.g. from a worktree while the main servers run):
//   APPOS_PORT=10041 APPOS_SANDBOX_PORT=10042 pnpm test:e2e
const port = Number(process.env.APPOS_PORT ?? 10031);
const sandboxPort = Number(process.env.APPOS_SANDBOX_PORT ?? 10032);
const custom = port !== 10031 || sandboxPort !== 10032;
// A production build of the dashboard, for the PWA tests (service worker).
const previewPort = Number(process.env.APPOS_PREVIEW_PORT ?? 10091);
// The local server apps from a URL come from (tests/e2e/remote.spec.ts).
const remotePort = Number(process.env.APPOS_REMOTE_PORT ?? 10193);
const remoteEnv = { VITE_APPOS_DEV_REMOTE_ORIGINS: `http://127.0.0.1:${remotePort}` };

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  use: { baseURL: `http://localhost:${port}`, ...devices["Desktop Chrome"] },
  projects: [
    { name: "main", testIgnore: /(dev|layout|pwa)\.spec\.ts$/ },
    // The installable app: manifest, service worker, offline, updates.
    { name: "pwa", testMatch: /pwa\.spec\.ts$/ },
    // iPhone Safari: the shell never scrolls; apps open sign-in pages (WebKit, iPhone screen and touch).
    { name: "iphone", testMatch: /(layout|open-external)\.spec\.ts$/, use: { ...devices["iPhone 15"] } },
    // WebKit maps an iframe's color-scheme onto the app's media query; Chromium doesn't.
    { name: "webkit", testMatch: /embed-color-scheme\.spec\.ts$/, use: { ...devices["Desktop Safari"] } },
    // Every open dashboard connects to the dev relay, and pushes and MCP
    // calls go to the newest one. These tests run alone, after the rest.
    { name: "relay", testMatch: /dev\.spec\.ts$/, dependencies: ["main"], workers: 1 },
  ],
  webServer: [
    {
      command: custom
        ? `VITE_APPOS_SANDBOX_PORT=${sandboxPort} pnpm exec vite --port ${port} --strictPort`
        : "pnpm dev",
      env: remoteEnv,
      url: `http://localhost:${port}`,
      reuseExistingServer: true,
    },
    {
      command: custom
        ? `pnpm sandbox:build && pnpm exec vite preview -c sandbox/vite.config.ts --port ${sandboxPort} --strictPort`
        : "pnpm sandbox",
      // For the build and for the preview server's /__appos/fetch-update.
      env: custom ? { VITE_APPOS_TEST_PARENTS: `http://localhost:${port},http://127.0.0.1:${port}`, ...remoteEnv } : remoteEnv,
      url: `http://localhost:${sandboxPort}/__appos/boot.html`,
      reuseExistingServer: true,
    },
    {
      // Its own outDir: the update test rewrites its sw.js.
      command: `pnpm exec vite build --bypass-lock --outDir dist-e2e --emptyOutDir && pnpm exec vite preview --outDir dist-e2e --port ${previewPort} --strictPort`,
      env: { VITE_APPOS_SANDBOX_PORT: String(sandboxPort) },
      url: `http://localhost:${previewPort}/manifest.webmanifest`,
      reuseExistingServer: true,
    },
  ],
});
