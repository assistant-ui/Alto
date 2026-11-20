import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { goHome, installByDrop, openLauncher, openMenu, placeWindow, clickApp, openApps, appsSheet } from "./helpers";
import { mockBridge, useCanvasLayout } from "./desktop-mock";

// The built-in Browser (src/browser) is an app on Home inside appOS Desktop.
// The page itself is a native view in main; here the bridge is a mock, so
// these check the shell side: the icon, tabs and windows, the toolbar, and
// where the pane asks main to put the view.
const dir = process.env.SCREENSHOT_DIR ?? "test-results/screens";

const browserIcon = (page: Page) => appsSheet(page).getByRole("button", { name: "Browser", exact: true });
const lastPlace = (page: Page, id: string) =>
  page.evaluate((id) => window.__desktop.browser.places.filter((p) => p.id === id).at(-1) ?? null, id);
const tabId = (page: Page) => new URL(page.url()).pathname.split("/").pop()!;

test("browser: no Browser icon on a desktop build without browser views", async ({ page }) => {
  await mockBridge(page, { browser: false });
  await page.goto("/");
  await openApps(page);
  await expect(appsSheet(page).getByRole("button", { name: "Terminal", exact: true })).toBeVisible();
  await expect(browserIcon(page)).toHaveCount(0);
});

test("browser: an app on Home; opens a tab, places the page, follows its title", async ({ page }) => {
  await mockBridge(page);
  await page.goto("/");
  await installByDrop(page);
  await openApps(page);
  await expect(browserIcon(page)).toBeVisible();
  await page.screenshot({ path: join(dir, "home-builtins.png") });

  await clickApp(page, "Browser");
  await expect(page).toHaveURL(/\/apps\/browser-[0-9a-f]+$/);
  const id = tabId(page);
  await expect.poll(() => page.evaluate(() => window.__desktop.browser.opened.map((o) => o.url))).toContain("https://www.google.com/");

  // The live view goes over the pane's content box, under the toolbar.
  const box = (await page.locator(".app-pane.active .browser-view").boundingBox())!;
  await expect.poll(async () => (await lastPlace(page, id))?.visible).toBe(true);
  const p = (await lastPlace(page, id))!;
  expect(p.x).toBeCloseTo(box.x, 0);
  expect(p.y).toBeCloseTo(box.y, 0);
  expect(p.width).toBeCloseTo(box.width, 0);
  expect(p.zoom).toBeCloseTo(1, 3);

  // The page's title names the tab.
  await page.evaluate((id) => window.__browserState(id, { url: "https://example.com/", title: "Example Domain" }), id);
  await expect(page.locator(".app-tabs .app-tab.active")).toContainText("Example Domain");
  await expect(page.getByRole("textbox", { name: "Address" })).toHaveValue("https://example.com/");

  // The address bar navigates.
  await page.getByRole("textbox", { name: "Address" }).fill("example.org");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__desktop.browser.navigated.at(-1)?.input)).toBe("example.org");

  // Home over it hides the live view (native views draw on top); back, it shows.
  await goHome(page);
  await expect.poll(async () => (await lastPlace(page, id))?.visible).toBe(false);
  await page.locator(`.app-tabs .app-tab[data-id="${id}"] .app-tab-link`).click();
  await expect.poll(async () => (await lastPlace(page, id))?.visible).toBe(true);

  // A page opening a window: a new Browser tab at that URL.
  await page.evaluate(() => window.__browserNewWindow("https://example.net/"));
  await expect(page.locator(".app-tabs .app-tab")).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => window.__desktop.browser.opened.at(-1)?.url)).toBe("https://example.net/");

  // Home's launcher lists the open ones.
  await goHome(page);
  await clickApp(page, "Browser");
  const sheet = page.getByRole("dialog", { name: "Browser" });
  await expect(sheet.getByRole("button", { name: /Example Domain|example\.org/ })).toBeVisible();
});

test("browser: on the canvas the live view follows the window and the zoom", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockBridge(page);
  await page.goto("/");
  await useCanvasLayout(page);
  await expect(page.getByTestId("canvas")).toBeVisible();
  await openLauncher(page);
  await clickApp(page, "Browser");
  await placeWindow(page);
  const win = page.locator('.canvas-window[data-window-id^="browser-"]');
  await expect(win).toHaveClass(/focused/);
  await expect(page.getByTestId("canvas-world")).not.toHaveClass(/flying/);
  const id = (await win.getAttribute("data-window-id"))!;

  // Zoom out with the toolbar: the view shrinks with the window.
  await page.getByTestId("canvas").focus();
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect(page.getByTestId("canvas-world")).not.toHaveClass(/flying/);
  const box = (await win.locator(".browser-view").boundingBox())!;
  const z = await page.getByTestId("canvas-world").evaluate((el) => Number(/scale\(([\d.]+)\)/.exec((el as HTMLElement).style.transform)![1]));
  await expect.poll(async () => (await lastPlace(page, id))?.zoom ?? 0).toBeCloseTo(z, 2);
  const p = (await lastPlace(page, id))!;
  expect(p.visible).toBe(true);
  expect(p.width).toBeCloseTo(box.width, 0);

  // The launcher draws over it: the view hides.
  await openLauncher(page);
  await expect.poll(async () => (await lastPlace(page, id))?.visible).toBe(false);
});
