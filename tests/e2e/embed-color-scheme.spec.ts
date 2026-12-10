// Light or dark from the shell: a site passes colorScheme to <AppOSApp> (or
// the dashboard its own theme), which sets the iframe's CSS color-scheme, and
// the app's page sees it as plain prefers-color-scheme: the media query and
// the rules under it, from its first script on, and live as the shell
// changes it. WebKit maps a frame's color-scheme that way, and Chrome from
// 159; Chromium 156-158 didn't, so there these tests skip (the chrome-light
// and chrome-dark projects run them in real Chrome).
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { aiProbeWbn, signedAiProbe } from "./ai-probe";
import { labelForId } from "../../src/lib/swbn/identity";
import { ACTIVE_FRAME, SANDBOX_PORT, appFrame, dropFile, openApp, openApps } from "./helpers";

const SANDBOX = `http://{key}.localhost:${SANDBOX_PORT}`;

test.beforeEach(({ browserName, browser }) => {
  const major = Number(browser.version().split(".")[0]);
  test.skip(browserName === "chromium" && major < 159, `Chromium ${major} doesn't map an iframe's color-scheme onto the framed page's prefers-color-scheme`);
});

/**
 * The system's light or dark, as the site's page sees it. WebKit emulates it; in Chrome, emulation would override
 * the frame's color-scheme too, so the project sets the browser's own (playwright.config.ts) and a test that needs
 * the other one skips.
 */
async function setSystem(page: Page, scheme: "light" | "dark", info: TestInfo) {
  if (!info.project.name.startsWith("chrome")) return page.emulateMedia({ colorScheme: scheme });
  test.skip(!info.project.name.endsWith(scheme), `the system is ${scheme} in chrome-${scheme}`);
}

async function embed(page: Page, scheme: string) {
  const { bytes } = await signedAiProbe();
  await page.route("**/__test/probe.swbn", (route) =>
    route.fulfill({ body: Buffer.from(bytes), contentType: "application/octet-stream" }),
  );
  const params = new URLSearchParams({ src: "/__test/probe.swbn", sandbox: SANDBOX, scheme });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  return page.frameLocator("iframe");
}

const appPage = (page: Page) => page.frames().find((f) => f.url().includes(".localhost:"))!;
/** What the app's first script saw, before its first paint. */
const firstScheme = (page: Page) => appPage(page).evaluate(() => (window as unknown as { firstScheme: string }).firstScheme);
const setScheme = (page: Page, scheme: string) =>
  page.evaluate((s) => (window as unknown as { setScheme(s: string): void }).setScheme(s), scheme);

for (const [system, chosen] of [
  ["light", "dark"],
  ["dark", "light"],
] as const) {
  test(`the app follows the site's toggle, from its first paint (system ${system}, site ${chosen})`, async ({ page }, info) => {
    await setSystem(page, system, info);
    const frame = await embed(page, chosen);
    const scheme = frame.locator("#scheme");
    await expect(scheme).toHaveText(`mq:${chosen} css:${chosen}`);
    expect(await firstScheme(page)).toBe(`mq:${chosen} css:${chosen}`);
    await expect(page.locator("iframe")).toHaveCSS("color-scheme", chosen);

    // Live, with no reload.
    await setScheme(page, system);
    await expect(scheme).toHaveText(`mq:${system} css:${system}`);
    await setScheme(page, chosen);
    await expect(scheme).toHaveText(`mq:${chosen} css:${chosen}`);
    await setScheme(page, "system");
    await expect(scheme).toHaveText(`mq:${system} css:${system}`);
    await setScheme(page, chosen);
    await expect(scheme).toHaveText(`mq:${chosen} css:${chosen}`);

    // A reload of the app's own page has it from its first script.
    await appPage(page).evaluate(() => {
      (window as unknown as { firstScheme: string }).firstScheme = "before reload";
      location.reload();
    });
    await expect.poll(() => firstScheme(page).catch(() => "reloading")).toBe(`mq:${chosen} css:${chosen}`);
  });
}

test("system follows the site's own media query, live", async ({ page }, info) => {
  test.skip(info.project.name.startsWith("chrome"), "Chrome's system preference can't change mid-test without emulation");
  await page.emulateMedia({ colorScheme: "dark" });
  const frame = await embed(page, "system");
  const scheme = frame.locator("#scheme");
  await expect(scheme).toHaveText("mq:dark css:dark");
  expect(await firstScheme(page)).toBe("mq:dark css:dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(scheme).toHaveText("mq:light css:light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(scheme).toHaveText("mq:dark css:dark");
});

test("an unsigned app's first paint has the scheme too", async ({ page }, info) => {
  await setSystem(page, "light", info);
  await page.route("**/__test/probe.wbn", (route) => route.fulfill({ body: Buffer.from(aiProbeWbn()) }));
  const params = new URLSearchParams({ src: "/__test/probe.wbn", sandbox: SANDBOX, scheme: "dark" });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  await expect(page.frameLocator("iframe").locator("#scheme")).toHaveText("mq:dark css:dark");
  expect(await firstScheme(page)).toBe("mq:dark css:dark");
});

test("the dashboard passes its own theme to the apps it opens", async ({ page, browserName }, info) => {
  test.skip(browserName !== "chromium", "the dashboard tests run in Chromium");
  const system = info.project.name === "chrome-light" ? "light" : "dark";
  await page.goto("/");
  await dropFile(page, "probe.wbn", aiProbeWbn());
  await expect((await openApps(page)).getByRole("button", { name: "AI Probe", exact: true })).toBeVisible();
  await openApp(page, "AI Probe");
  await expect(page.locator(ACTIVE_FRAME)).toHaveCSS("color-scheme", system);
  const scheme = appFrame(page).locator("#scheme");
  await expect(scheme).toHaveText(`mq:${system} css:${system}`);
  expect(await firstScheme(page)).toBe(`mq:${system} css:${system}`);
});

test("the boot page shows the site's scheme, not the system's", async ({ page }, info) => {
  await setSystem(page, "light", info);
  await page.goto("/tests/e2e/embed/index.html");
  const origin = SANDBOX.replace("{key}", await labelForId((await signedAiProbe()).did));
  // A bare boot page in a frame the site made dark.
  await page.evaluate(async (origin) => {
    const f = document.createElement("iframe");
    f.style.colorScheme = "dark";
    f.src = `${origin}/__appos/boot.html`;
    const ready = new Promise((r) => addEventListener("message", (e) => e.source === f.contentWindow && r(undefined)));
    document.body.append(f);
    await ready;
  }, origin);
  const boot = page.frames().find((f) => f.url().includes("/__appos/boot.html"))!;
  await expect.poll(() => boot.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(10, 10, 10)");
});
