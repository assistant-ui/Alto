import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { activeTab, appFrame, goHome, homeIcon, openApps, clickApp, appsSheet } from "./helpers";

// The built-in App Store (src/store): lists public/apps/catalog.json, adds an
// app through the normal install path, and shows Open once it's on Home.
// DID documents are stood in for, as in docs.spec.ts.

const ROOT = resolve(import.meta.dirname, "../..");
/** The apps the store lists, in its order: the catalog it reads (public/apps/catalog.json). */
const CATALOG = (JSON.parse(readFileSync(join(ROOT, "public/apps/catalog.json"), "utf8")) as { apps: { name: string }[] }).apps.map((a) => a.name);
const DOCS_DID = "did:web:simonfarshid.com:apps:docs";
const SHOTS = process.env.APPOS_SHOTS_DIR;

async function mockDocsDid(page: Page) {
  const doc = JSON.parse(readFileSync(join(ROOT, "apps/docs/did.json"), "utf8"));
  await page.route(
    (url) => url.pathname === "/__appos/did" && url.searchParams.get("id") === DOCS_DID,
    (route) => route.fulfill({ json: doc, headers: { "cache-control": "no-store" } }),
  );
}

async function openStore(page: Page) {
  await clickApp(page, "App Store");
  await expect(page).toHaveURL(/\/apps\/store$/);
  const store = page.locator(".app-pane.active.store-pane");
  await expect(store.getByRole("heading", { level: 1, name: "App Store" })).toBeVisible();
  return store;
}

test("the App Store is in Apps, gets Docs, and opens it", async ({ page }) => {
  await mockDocsDid(page);
  await page.goto("/");
  await openApps(page);
  await expect(homeIcon(page, "App Store")).toBeVisible();
  const store = await openStore(page);
  await expect(activeTab(page)).toContainText("App Store");
  const list = store.getByRole("list", { name: "Apps" });
  await expect(list.getByRole("listitem")).toHaveCount(CATALOG.length);
  await expect(list.locator(".store-name")).toHaveText(CATALOG);
  await expect(store.getByRole("button", { name: "Get Draw" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/store-desktop.png` });

  await store.getByRole("button", { name: "Get Docs" }).click();
  const open = store.getByRole("button", { name: "Open Docs" });
  await expect(open).toBeVisible();
  // It is in Apps, and the App Store after it.
  await openApps(page);
  await expect(homeIcon(page, "Docs")).toBeVisible();
  await expect(appsSheet(page).locator(":scope > li").last()).toHaveAttribute("data-id", "store");

  await homeIcon(page, "App Store").click();
  await open.click();
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
  await expect(page).not.toHaveURL(/\/apps\/store$/);
  await expect(appFrame(page).getByRole("heading", { level: 1, name: "App files" })).toBeVisible();
  // Installed with its feed, like any app from its release.
  const updateUrl = await page.evaluate(async () => {
    const { listApps } = (await import("/src/lib/apps.ts" as string)) as typeof import("../../src/lib/apps");
    return (await listApps()).find((a) => a.name === "Docs")?.updateUrl;
  });
  expect(updateUrl).toBe("https://appos.assistant-ui.workers.dev/apps/docs/updates.json");
});

test("an app already here shows Open", async ({ page }) => {
  await mockDocsDid(page);
  await page.goto(`/?install=${encodeURIComponent("/apps/docs/docs.swbn")}`);
  // The install link opens it.
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
  await openApps(page);
  await expect(homeIcon(page, "Docs")).toBeVisible();
  const store = await openStore(page);
  await expect(store.getByRole("button", { name: "Open Docs" })).toBeVisible();
  await expect(store.getByRole("button", { name: "Get Docs" })).toHaveCount(0);
  await expect(store.getByRole("button", { name: "Get Draw" })).toBeVisible();
});

test("the App Store fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const store = await openStore(page);
  await expect(store.locator(".store-row")).toHaveCount(CATALOG.length);
  // No sideways scroll, and every button whole on screen once scrolled to (the list is longer than a phone).
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  for (const b of await store.locator(".store-get").all()) {
    await b.scrollIntoViewIfNeeded();
    await expect(b).toBeInViewport({ ratio: 1 });
  }
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/store-phone.png` });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: `${SHOTS}/store-phone-dark.png` });
  }
});
