import { expect, test, type Page } from "@playwright/test";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { appFrame, closeActiveTab, dropFile, goHome, homeIcon, homeTab, openApp, clickApp, openApps } from "./helpers";

// The Docs app (apps/docs) is an ordinary signed app: the dashboard has no
// docs of its own. 1) The committed release (public/apps/docs, served by the
// dashboard like the demo Worker does) installs from its install link.
// 2) This checkout's Docs app, built and signed here, reads well, on a desktop
// and on a phone: a change to it is tested before it is published.
// 3) Versions made with `pnpm docs:publish` reach an installed copy through
// the normal update path. DID documents and the sandbox's
// /__appos/fetch-update are stood in for, as in updates.spec.ts.

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, "../..");
const DOCS_DID = "did:web:simonfarshid.com:apps:docs";
const NAME = "Docs";
const SHOTS = process.env.APPOS_SHOTS_DIR;

async function mockDid(page: Page, did: string, doc: unknown) {
  await page.route(
    (url) => url.pathname === "/__appos/did" && url.searchParams.get("id") === did,
    (route) => route.fulfill({ json: doc, headers: { "cache-control": "no-store" } }),
  );
}

/**
 * No update feed: opening an app checks its feed for a newer build, and the Docs app's names the live one, which may
 * list a newer release than this checkout has.
 */
async function noFeed(page: Page) {
  await page.route(
    (url) => url.pathname === "/__appos/fetch-update",
    (route) => route.fulfill({ status: 404, json: { error: "no feed in this test" }, headers: { "access-control-allow-origin": route.request().headers()["origin"] ?? "*" } }),
  );
}

test("the dashboard has no docs; the Docs app installs from its release feed", async ({ page }) => {
  await mockDid(page, DOCS_DID, JSON.parse(readFileSync(join(ROOT, "apps/docs/did.json"), "utf8")));
  await noFeed(page);
  await page.goto("/docs/signing");
  // Old docs links land on the home screen; there is no Docs tab.
  await expect(page).toHaveURL(/\/$/);
  await expect(homeTab(page)).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Open apps" }).getByRole("tab")).toHaveCount(0);

  await page.goto(`/?install=${encodeURIComponent("/apps/docs/docs.swbn")}`);
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
  await openApps(page);
  await expect(homeIcon(page, NAME)).toBeVisible();
  await openApp(page, NAME);
  const frame = appFrame(page);
  await expect(frame.getByRole("heading", { level: 1, name: "App files" })).toBeVisible();
  const feed = JSON.parse(readFileSync(join(ROOT, "public/apps/docs/updates.json"), "utf8"));
  const newest = feed.versions[0] as { version: string; build?: number };
  await expect(frame.getByText(`Version ${newest.version}${newest.build ? ` (${newest.build})` : ""}`)).toBeVisible();
});

/** This checkout's Docs app, built and signed with a key of its own (a did:key, so no DID document to stand in for). */
function buildDocs(dir: string) {
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(ROOT, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  const did = /did:key:\S+/.exec(keygen)![0];
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: ROOT, APPOS_DOCS_DID: did, APPOS_DOCS_VERSION: "0.0.1", APPOS_DOCS_BUILD: "1" };
  execFileSync(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/docs/vite.config.ts", "--outDir", built, "--emptyOutDir", "--logLevel", "warn"], { cwd: ROOT, env });
  const out = join(dir, "docs.swbn");
  execFileSync(process.execPath, [join(ROOT, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: ROOT, env });
  return readFileSync(out);
}

test("this checkout's Docs app: pages by folder, links between them, old links, the agent tools, and a phone", async ({ page }) => {
  test.setTimeout(60_000);
  const dir = mkdtempSync(join(tmpdir(), "appos-docs-build-"));
  try {
    const bundle = buildDocs(dir);
    await noFeed(page);
    await page.goto("/");
    await dropFile(page, "docs.swbn", bundle);
    await openApps(page);
    await expect(homeIcon(page, NAME)).toBeVisible();
    await openApp(page, NAME);
    const frame = appFrame(page);
    await expect(frame.getByRole("heading", { level: 1, name: "App files" })).toBeVisible();
    await expect(frame.getByText("Version 0.0.1 (1)")).toBeVisible();
    await frame.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Updates" }).click();
    await expect(frame.getByRole("heading", { level: 1, name: "Updates" })).toBeVisible();
    // Links between pages stay in the app.
    await frame.getByRole("link", { name: "Signing and identity" }).first().click();
    await expect(frame.getByRole("heading", { level: 1, name: "Signing and identity" })).toBeVisible();
    await expect.poll(() => frame.locator("body").evaluate(() => location.hash)).toBe("#/spec/signing");
    // Folders in content/ are sidebar sections: Spec, then Essays.
    const nav = frame.getByRole("navigation", { name: "Pages" });
    await expect(nav.getByRole("heading")).toHaveText(["Spec", "Essays"]);
    await nav.getByRole("link", { name: "Lowering the cost of hosting apps" }).click();
    await expect(frame.getByRole("heading", { level: 1, name: "Lowering the cost of hosting apps" })).toBeVisible();
    await expect.poll(() => frame.locator("body").evaluate(() => location.hash)).toBe("#/essays/lowering-the-cost-of-hosting-apps");
    // Links from before the folders (#/signing/<heading>) land on the moved page.
    await frame.locator("body").evaluate(() => (location.hash = "#/updates/version-and-build"));
    await expect(frame.getByRole("heading", { level: 1, name: "Updates" })).toBeVisible();
    await expect.poll(() => frame.locator("body").evaluate(() => location.hash)).toBe("#/spec/updates/version-and-build");
    // The agent tools are listed from src/lib/tool-defs.ts.
    await frame.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Build with agents" }).click();
    await expect(frame.locator(".tools li", { hasText: "create_dev_app" })).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/docs-desktop.png` });

    // A phone: the pages are behind a menu button.
    await page.setViewportSize({ width: 390, height: 844 });
    await frame.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Cloud backends" }).evaluate((a) => (a as HTMLElement).click());
    const menu = frame.getByRole("button", { name: "Pages" });
    await expect(menu).toBeVisible();
    await expect(frame.getByRole("link", { name: "Hosting", exact: true })).not.toBeInViewport();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/docs-phone.png` });
    await menu.click();
    await expect(frame.getByRole("link", { name: "Hosting", exact: true })).toBeInViewport();
    if (SHOTS) {
      await page.waitForTimeout(400); // the drawer's slide-in
      await page.screenshot({ path: `${SHOTS}/docs-phone-menu.png` });
    }
    await frame.getByRole("link", { name: "Hosting", exact: true }).click();
    await expect(frame.getByRole("heading", { level: 1, name: "Hosting" })).toBeVisible();
    await expect(frame.getByRole("link", { name: "Hosting", exact: true })).not.toBeInViewport();
    // Nothing scrolls sideways.
    expect(await frame.locator("body").evaluate((b) => b.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.describe("new versions from pnpm docs:publish", () => {
  const HOST = "updates-test.example.com";
  const DID = `did:web:${HOST}:apps:docs`;
  const BASE = `https://${HOST}/apps/docs`;
  let dir: string;
  let key: string;
  let multikey: string;

  test.beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "appos-docs-e2e-"));
    key = join(dir, "docs.pem");
    const { stdout } = await run(process.execPath, ["scripts/appos.mjs", "keygen", key, "--did", DID], { cwd: ROOT });
    multikey = /Multikey:\s+(z\S+)/.exec(stdout)![1];
  });
  test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const publish = () =>
    run(
      process.execPath,
      [
        "scripts/docs-publish.mjs",
        "--local",
        "--key",
        key,
        "--did",
        DID,
        "--base",
        BASE,
        "--dev-feed",
        join(dir, "feed"),
        "--feed",
        join(dir, "release"),
      ],
      { cwd: ROOT },
    );

  test("an installed copy on the dev channel picks up the next dev build", async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => ((window as { __apposUpdateScan?: boolean }).__apposUpdateScan = false));
    await mockDid(page, DID, {
      id: DID,
      verificationMethod: [{ id: `${DID}#k`, type: "Multikey", controller: DID, publicKeyMultibase: multikey }],
      assertionMethod: [`${DID}#k`],
    });
    // https://updates-test.example.com/apps/docs/<file> → the local feed folder.
    await page.route(
      (url) => url.pathname === "/__appos/fetch-update",
      async (route) => {
        const req = route.request();
        const params = new URL(req.url()).searchParams;
        const cors = { "access-control-allow-origin": req.headers()["origin"] ?? "*", "cache-control": "no-store" };
        const target = new URL(params.get("url") ?? "about:blank");
        if (!target.href.startsWith(`${BASE}/`)) return route.fulfill({ status: 400, json: { error: "not the test feed" }, headers: cors });
        try {
          const body = readFileSync(join(dir, "feed", target.pathname.slice("/apps/docs/".length)));
          return route.fulfill({ status: 200, body, headers: cors });
        } catch {
          return route.fulfill({ status: 404, json: { error: "nothing there" }, headers: cors });
        }
      },
    );

    await publish();
    await page.goto("/");
    await dropFile(page, "docs.swbn", new Uint8Array(readFileSync(join(dir, "feed/docs.swbn"))));
    await openApp(page, NAME);
    await expect(appFrame(page).getByText("Version 0.0.1-dev (1)")).toBeVisible();

    await publish();
    expect(JSON.parse(readFileSync(join(dir, "feed/updates.json"), "utf8")).versions[0]).toMatchObject({
      version: "0.0.1-dev",
      build: 2,
    });
    await closeActiveTab(page);
    await clickApp(page, NAME, { button: "right" });
    await page.getByRole("menuitem", { name: "App info" }).click();
    const info = page.getByRole("dialog", { name: NAME });
    // Installed by hand, it follows stable (the release feed) until it picks dev.
    await expect(info.getByLabel("Channel")).toHaveValue("stable");
    await info.getByLabel("Channel").selectOption("dev");
    await expect(info.getByText(`${BASE}/updates.json`)).toBeVisible();
    await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 0\.0\.1-dev \(2\) from 0\.0\.1-dev \(1\)/);
    await info.getByRole("button", { name: "Done" }).click();
    await openApp(page, NAME);
    await expect(appFrame(page).getByText("Version 0.0.1-dev (2)")).toBeVisible();
    await goHome(page);
  });
});
