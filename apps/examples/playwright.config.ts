import { defineConfig, devices } from "@playwright/test";

// The examples run against appOS's hosted sandbox (https://{key}.apps.auiusercontent.com), as a real site's would, so
// these tests need the network. By default the server is a production build of the gallery, without an AI key;
// BASE_URL tests a gallery that is already running (a deploy, or `wrangler dev`) instead. The build is served on its
// own port, never `pnpm dev`'s 10195, and never reused: a test always sees this checkout's build, not a gallery
// someone left running.
const PORT = 10295;
const baseURL = process.env.BASE_URL || `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "tests",
  timeout: 60_000,
  expect: { timeout: 20_000 },
  // No color-scheme emulation: in Chrome it would override the app frame's prefers-color-scheme too, hiding the
  // host's colorScheme, which the @scheme tests check.
  use: { baseURL, colorScheme: null },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // Light or dark reaches an app as prefers-color-scheme, which Playwright's Chromium doesn't pass into a frame yet
    // (tests/examples.spec.ts, skipOldChromium); WebKit does.
    { name: "webkit", use: { ...devices["Desktop Safari"] }, grep: /@scheme/ },
  ],
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: `pnpm build && pnpm preview --port ${PORT}`,
        url: baseURL,
        reuseExistingServer: false,
        timeout: 180_000,
        env: { ANTHROPIC_API_KEY: "" },
      },
});
