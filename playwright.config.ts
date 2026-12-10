import { defineConfig, devices } from "@playwright/test";
import { E2E_PORT_BASE, e2ePortsFor, reservePortBase } from "./tests/ports.ts";
import "./tests/localhost-dns.ts";

// The dashboard (dev), the sandbox, a production build for the PWA tests, the server apps from a URL come from
// (tests/e2e/remote.spec.ts) and the static host range-loaded bundles come from (tests/e2e/range.spec.ts), on ports
// from one base (tests/ports.ts): by default :10031, :10032, :10091, :10193 and :10194.
// When those are busy (the dev servers of another checkout, another worktree's run), the run takes the next free base
// and says so; it never tests someone else's servers. Pinned ports (APPOS_PORT, APPOS_SANDBOX_PORT,
// APPOS_PREVIEW_PORT, APPOS_REMOTE_PORT, APPOS_RANGE_PORT) are used as they are, and servers already running on them are reused:
//   APPOS_PORT=10031 APPOS_SANDBOX_PORT=10032 pnpm test:e2e     against your own running `pnpm dev` and `pnpm sandbox`
const PINS = ["APPOS_PORT", "APPOS_SANDBOX_PORT", "APPOS_PREVIEW_PORT", "APPOS_REMOTE_PORT", "APPOS_RANGE_PORT"];
// Test workers load this config too, with the ports the run set.
if (!PINS.some((name) => process.env[name])) {
  const base = await reservePortBase(E2E_PORT_BASE, e2ePortsFor, `Set ${PINS.join(", ")} to free ports.`);
  if (base !== E2E_PORT_BASE) console.log(`e2e: ports from ${E2E_PORT_BASE} are busy, so this run uses ports from ${base}.`);
  const p = e2ePortsFor(base);
  Object.assign(process.env, { APPOS_PORT: String(p.dashboard), APPOS_SANDBOX_PORT: String(p.sandbox), APPOS_PREVIEW_PORT: String(p.preview), APPOS_REMOTE_PORT: String(p.remote), APPOS_RANGE_PORT: String(p.range) });
}
const defaults = e2ePortsFor(E2E_PORT_BASE);
const port = Number(process.env.APPOS_PORT ?? defaults.dashboard);
const sandboxPort = Number(process.env.APPOS_SANDBOX_PORT ?? defaults.sandbox);
const custom = port !== defaults.dashboard || sandboxPort !== defaults.sandbox;
const previewPort = Number(process.env.APPOS_PREVIEW_PORT ?? defaults.preview);
const remotePort = Number(process.env.APPOS_REMOTE_PORT ?? defaults.remote);
const rangePort = Number(process.env.APPOS_RANGE_PORT ?? defaults.range);
// The dashboard's own origin too: the App Store's bundles are read by range from it (src/lib/hosted.ts).
const remoteEnv = { VITE_APPOS_DEV_REMOTE_ORIGINS: `http://127.0.0.1:${remotePort},http://127.0.0.1:${rangePort},http://localhost:${port}` };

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
    // An iframe's color-scheme is the app's prefers-color-scheme in WebKit and in Chrome from 159; Playwright's
    // Chromium (156) is older, so the color-scheme tests skip there and run in real Chrome (the Test workflow mounts
    // the runner's). WebKit drops a fetch that starts after an await in pagehide (error reports sent as the page
    // closes, the shell's and an embed's). What an app asking to install sees of appOS's prompt (blur, focus, resize,
    // visibility) is each engine's own.
    { name: "webkit", testMatch: /(embed-color-scheme|embed-errors|error-report-close|install-signals)\.spec\.ts$/, use: { ...devices["Desktop Safari"] } },
    // Chrome's media emulation (emulateMedia, the colorScheme option) overrides every frame's prefers-color-scheme,
    // the iframe's color-scheme too, so these set the browser's own preference instead: once light, once dark.
    ...(["light", "dark"] as const).map((system) => ({
      name: `chrome-${system}`,
      testMatch: /embed-color-scheme\.spec\.ts$/,
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        colorScheme: null,
        launchOptions: { args: [`--blink-settings=preferredColorScheme=${system === "dark" ? 0 : 1}`] },
      },
    })),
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
