// Light or dark from the shell: a site passes colorScheme to <AppOSApp>
// (or the dashboard its own theme), and the app's page follows: the "dark"
// class on <html> from its first script on, and in WebKit the media query.
// Chromium doesn't map an iframe's color-scheme onto the framed page's
// prefers-color-scheme, so there only the class (and color-scheme) follow.
import { expect, test, type Page } from "@playwright/test";
import { aiProbeWbn, signedAiProbe } from "./ai-probe";
import { labelForId } from "../../src/lib/swbn/identity";
import { SANDBOX_PORT, appFrame, dropFile, openApp, openApps } from "./helpers";

const SANDBOX = `http://{key}.localhost:${SANDBOX_PORT}`;

async function embed(page: Page, scheme: string) {
  const { bytes } = await signedAiProbe();
  await page.route("**/__test/probe.swbn", (route) =>
    route.fulfill({ body: Buffer.from(bytes), contentType: "application/octet-stream" }),
  );
  const params = new URLSearchParams({ src: "/__test/probe.swbn", sandbox: SANDBOX, scheme });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  return page.frameLocator("iframe");
}

const firstScheme = (page: Page) =>
  page.frames().find((f) => f.url().includes(".localhost:"))!.evaluate(() => (window as unknown as { firstScheme: string }).firstScheme);

test("the app follows the site's toggle, from its first paint", async ({ page, browserName }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const frame = await embed(page, "dark");
  const scheme = frame.locator("#scheme");
  const followsMq = browserName === "webkit";
  await expect(scheme).toHaveText(`class:dark mq:${followsMq ? "dark" : "light"}`);
  // Before any of the app's own scripts ran.
  expect(await firstScheme(page)).toBe("dark .dark");
  await expect(page.locator("iframe")).toHaveCSS("color-scheme", "dark");
  await expect(frame.locator("html")).toHaveCSS("color-scheme", "dark");

  await page.evaluate(() => (window as unknown as { setScheme(s: string): void }).setScheme("light"));
  await expect(scheme).toHaveText("class:light mq:light");
  await expect(frame.locator("html")).toHaveCSS("color-scheme", "light");

  await page.evaluate(() => (window as unknown as { setScheme(s: string): void }).setScheme("dark"));
  await expect(scheme).toHaveText(`class:dark mq:${followsMq ? "dark" : "light"}`);

  // A reload of the app's own page keeps the scheme before the shell says it again.
  await page.frames().find((f) => f.url().includes(".localhost:"))!.evaluate(() => {
    (window as unknown as { firstScheme: string }).firstScheme = "before reload";
    location.reload();
  });
  await expect.poll(() => firstScheme(page).catch(() => "reloading")).toBe("dark .dark");
  await expect(scheme).toHaveText(/^class:dark/);
});

test("system follows the site's own media query, live", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const frame = await embed(page, "system");
  const scheme = frame.locator("#scheme");
  await expect(scheme).toHaveText("class:dark mq:dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(scheme).toHaveText("class:light mq:light");
});

test("an unsigned app's first paint has the scheme too", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.route("**/__test/probe.wbn", (route) => route.fulfill({ body: Buffer.from(aiProbeWbn()) }));
  const params = new URLSearchParams({ src: "/__test/probe.wbn", sandbox: SANDBOX, scheme: "dark" });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  await expect(page.frameLocator("iframe").locator("#scheme")).toHaveText(/^class:dark/);
  expect(await firstScheme(page)).toBe("dark .dark");
});

test("the dashboard passes its own theme to the apps it opens", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "the dashboard tests run in Chromium");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await dropFile(page, "probe.wbn", aiProbeWbn());
  await expect((await openApps(page)).getByRole("button", { name: "AI Probe", exact: true })).toBeVisible();
  await openApp(page, "AI Probe");
  const scheme = appFrame(page).locator("#scheme");
  await expect(scheme).toHaveText("class:dark mq:dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(scheme).toHaveText("class:light mq:light");
});

test("the boot page shows the site's scheme, not the system's", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/tests/e2e/embed/index.html");
  const origin = SANDBOX.replace("{key}", await labelForId((await signedAiProbe()).did));
  // A bare boot page: once it says ready, the scheme alone.
  await page.evaluate(async (origin) => {
    const f = document.createElement("iframe");
    f.src = `${origin}/__appos/boot.html`;
    const ready = new Promise((r) => addEventListener("message", (e) => e.source === f.contentWindow && r(undefined)));
    document.body.append(f);
    await ready;
    f.contentWindow!.postMessage({ type: "appos:color-scheme", scheme: "dark" }, origin);
  }, origin);
  const boot = page.frames().find((f) => f.url().includes("/__appos/boot.html"))!;
  await expect.poll(() => boot.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(10, 10, 10)");
});
