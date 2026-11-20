import { devices, expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PREVIEW, PREVIEW_DIR, TODO_WBN, goHome, homeIcon, homeTab, openMenu, openApps, homeFile, openRecentFiles } from "./helpers";

// appOS as an installable PWA, against a production build (`vite preview`;
// see playwright.config.ts): the manifest, the service worker, offline and
// the update prompt. The dev server never registers a worker.

test.describe.configure({ mode: "serial" });

interface Manifest {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  display: string;
  background_color: string;
  theme_color: string;
  icons: { src: string; sizes: string; type: string; purpose?: string }[];
  file_handlers: { action: string; accept: Record<string, string[]> }[];
}

/** A PNG's width and height, from its IHDR chunk. */
function pngSize(bytes: Buffer) {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Waits until the service worker controls the page. */
async function controlled(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));
    }
  });
}

test("the manifest is linked and valid, with icons that load at their sizes", async ({ page, request }) => {
  await page.goto(PREVIEW);
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBe("/manifest.webmanifest");
  const res = await request.get(new URL(href!, PREVIEW).href);
  expect(res.ok()).toBe(true);
  const m = (await res.json()) as Manifest;
  expect(m).toMatchObject({
    id: "/",
    name: "appOS",
    short_name: "appOS",
    start_url: "/",
    display: "standalone",
    background_color: "#0a0a0a",
    theme_color: "#0a0a0a",
  });
  const wanted = [
    ["192x192", "any"],
    ["512x512", "any"],
    ["512x512", "maskable"],
  ];
  for (const [sizes, purpose] of wanted) {
    const icon = m.icons.find((i) => i.sizes === sizes && (i.purpose ?? "any") === purpose);
    expect(icon, `${sizes} ${purpose}`).toBeDefined();
    const png = await request.get(new URL(icon!.src, PREVIEW).href);
    expect(png.headers()["content-type"]).toBe("image/png");
    const [w, h] = sizes.split("x").map(Number);
    expect(pngSize(await png.body())).toEqual({ width: w, height: h });
  }
  expect(m.file_handlers[0].accept["application/webbundle"]).toEqual([".swbn", ".wbn"]);

  const touch = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect(pngSize(await (await request.get(new URL(touch!, PREVIEW).href)).body())).toEqual({ width: 180, height: 180 });
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
  await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]')).toHaveAttribute(
    "content",
    "#0a0a0a",
  );
});

test("Chromium finds the page installable", async ({ page }) => {
  await page.goto(PREVIEW);
  await controlled(page);
  const cdp = await page.context().newCDPSession(page);
  const manifest = (await cdp.send("Page.getAppManifest" as never)) as unknown as {
    url: string;
    errors: { message: string }[];
  };
  expect(manifest.url).toBe(`${PREVIEW}/manifest.webmanifest`);
  expect(manifest.errors).toEqual([]);
  const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors" as never)) as unknown as {
    installabilityErrors: { errorId: string }[];
  };
  expect(installabilityErrors).toEqual([]);
});

test("the service worker registers and precaches the shell, never /__appos/", async ({ page }) => {
  await page.goto(PREVIEW);
  await controlled(page);
  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    const urls: string[] = [];
    for (const key of keys) {
      for (const req of await (await caches.open(key)).keys()) urls.push(new URL(req.url).pathname);
    }
    return { keys, urls };
  });
  expect(cached.keys).toHaveLength(1);
  expect(cached.keys[0]).toMatch(/^appos-shell-[0-9a-f]{12}$/);
  expect(cached.urls).toEqual(expect.arrayContaining(["/", "/manifest.webmanifest", "/icons/icon-192.png"]));
  expect(cached.urls.some((u) => /^\/assets\/index-.*\.js$/.test(u))).toBe(true);
  expect(cached.urls.some((u) => u.startsWith("/__appos/"))).toBe(false);
  // /__appos/ goes to the network: offline, it fails instead of getting the shell.
  await page.context().setOffline(true);
  const status = await page.evaluate(() =>
    fetch("/__appos/relay/token").then(
      (r) => r.status,
      () => "network error",
    ),
  );
  await page.context().setOffline(false);
  expect(status).toBe("network error");
});

test("appOS opens offline after the first visit, at any route", async ({ page }) => {
  await page.goto(PREVIEW);
  await controlled(page);
  await page.context().setOffline(true);
  try {
    await page.reload();
    await expect(homeTab(page)).toBeVisible();
    await page.goto(`${PREVIEW}/dev`);
    await expect(page.getByRole("navigation", { name: "Dev apps" })).toBeAttached();
  } finally {
    await page.context().setOffline(false);
  }
});

test("a new deploy shows Update available; Reload switches to it", async ({ page }) => {
  await page.goto(PREVIEW);
  await controlled(page);
  const version = () =>
    page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = (e) => resolve(e.data as string);
          navigator.serviceWorker.controller!.postMessage({ type: "VERSION" }, [channel.port2]);
        }),
    );
  const before = await version();
  await expect(page.getByRole("region", { name: "Update" })).toBeHidden();

  // "Deploy" a new build: same files, new worker version.
  const swPath = join(PREVIEW_DIR, "sw.js");
  const original = readFileSync(swPath, "utf8");
  writeFileSync(swPath, original.replace(`const VERSION = "${before}"`, `const VERSION = "${before}-next"`));
  try {
    // appOS checks when it comes back to the front (and hourly).
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const banner = page.getByRole("region", { name: "Update" });
    await expect(banner).toContainText("Update available");
    await banner.getByRole("button", { name: "Reload" }).click();
    await page.waitForEvent("load");
    await controlled(page);
    expect(await version()).toBe(`${before}-next`);
    await expect(page.getByRole("region", { name: "Update" })).toBeHidden();
  } finally {
    writeFileSync(swPath, original);
  }
});

test("a bundle opened with installed appOS just runs, and its file is on Home (launchQueue)", async ({ page }) => {
  // Chromium hands files from the manifest's file_handlers to launchQueue.
  // Chromium's own launchQueue is a getter; the mock shadows it.
  await page.addInitScript(() => {
    Object.defineProperty(window, "launchQueue", {
      configurable: true,
      value: {
        setConsumer(consumer: unknown) {
          (window as unknown as { __launch: unknown }).__launch = consumer;
        },
      },
    });
  });
  await page.goto(`${PREVIEW}/dev`);
  await page.waitForFunction(() => "__launch" in window);
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const file = new File([bytes], "todo.wbn");
    const consumer = (window as unknown as { __launch: (p: unknown) => Promise<void> }).__launch;
    await consumer({ files: [{ kind: "file", name: "todo.wbn", getFile: async () => file }] });
  }, readFileSync(TODO_WBN).toString("base64"));
  // No install step: it opens in a tab.
  await expect(page).toHaveURL(new RegExp(`^${PREVIEW}/apps/[\\w-]+$`));
  await expect(page.locator(".app-tabs .app-tab.active")).toContainText("Todo");
  await openRecentFiles(page);
  await expect(homeFile(page, "Todo")).toBeVisible();
});

test("Install appOS in appOS's menu uses Chromium's install prompt", async ({ page }) => {
  await page.goto(PREVIEW);
  const menu = await openMenu(page);
  const install = menu.getByRole("menuitem", { name: "Install appOS" });
  await expect(install).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.evaluate(() => {
    const e = new Event("beforeinstallprompt", { cancelable: true }) as Event & Record<string, unknown>;
    e.prompt = async () => void ((window as unknown as { __prompted: boolean }).__prompted = true);
    e.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(e);
  });
  await homeTab(page).click();
  await install.click();
  expect(await page.evaluate(() => (window as unknown as { __prompted?: boolean }).__prompted)).toBe(true);
  await homeTab(page).click();
  await expect(menu.getByRole("menuitem", { name: "Dev" })).toBeVisible();
  await expect(install).toBeHidden();
});

test.describe("iOS Safari", () => {
  const { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch } = devices["iPhone 15"];
  test.use({ userAgent, viewport, deviceScaleFactor, isMobile, hasTouch });

  test("the Add to Home Screen hint shows once; the home screen can show it again", async ({ page }) => {
    await page.goto(PREVIEW);
    const hint = page.getByRole("region", { name: "Install appOS" });
    await expect(hint).toContainText("Add to Home Screen");
    await hint.getByRole("button", { name: "Close" }).click();
    await expect(hint).toBeHidden();
    await page.reload();
    await expect(page.locator(".header")).toBeVisible();
    await expect(hint).toBeHidden();
    await (await openMenu(page)).getByRole("menuitem", { name: "Install appOS" }).click();
    await expect(hint).toBeVisible();
  });

  test("no hint in Chrome on iOS", async ({ browser }) => {
    const page = await browser.newPage({
      ...devices["iPhone 15"],
      userAgent: devices["iPhone 15"].userAgent.replace("Version/", "CriOS/130.0 Version/"),
    });
    await page.goto(PREVIEW);
    await expect(page.locator(".header")).toBeVisible();
    await expect(page.getByRole("region", { name: "Install appOS" })).toBeHidden();
    await page.close();
  });
});
