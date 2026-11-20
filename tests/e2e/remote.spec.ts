import { expect, test } from "@playwright/test";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { join } from "node:path";
import { labelForUrl } from "../../src/lib/swbn/identity";
import { activeTab, appFrame, goHome, homeIcon, openMenu, originForLabel, clickApp, openApps, homeFile, openRecentFiles } from "./helpers";

// Apps from a URL (decision 17): a server with a web app manifest, opened
// by URL, run in the sandbox on the origin of its URL's hash, through the
// sandbox's proxy. Locally the server is http://127.0.0.1:10193, which the
// dev servers accept (VITE_APPOS_DEV_REMOTE_ORIGINS, playwright.config.ts);
// the deployed sandbox takes only public https hosts.
const dir = process.env.SCREENSHOT_DIR ?? "test-results/screens";
const PORT = Number(process.env.APPOS_REMOTE_PORT ?? 10193);
const BASE = `http://127.0.0.1:${PORT}/notes/`;

const FILES: Record<string, [string, string]> = {
  "/notes/": [
    "text/html; charset=utf-8",
    `<!doctype html><html><head><title>Hosted Notes</title><link rel="manifest" href="manifest.webmanifest">
     <script src="app.js" defer></script></head><body><h1>Hosted notes</h1><p id="data">…</p><p id="count"></p>
     <button>Add</button></body></html>`,
  ],
  "/notes/manifest.webmanifest": [
    "application/manifest+json",
    JSON.stringify({ name: "Hosted Notes", start_url: "./", icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml" }] }),
  ],
  "/notes/icon.svg": [
    "image/svg+xml",
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#f5a623"/><path d="M18 20h28M18 32h28M18 44h18" stroke="#fff" stroke-width="5" stroke-linecap="round"/></svg>`,
  ],
  "/notes/app.js": [
    "text/javascript",
    `fetch("data.json").then((r) => r.json()).then((d) => (document.getElementById("data").textContent = d.hello));
     const show = () => (document.getElementById("count").textContent = "Count " + (localStorage.getItem("n") ?? 0));
     document.querySelector("button").onclick = () => { localStorage.setItem("n", Number(localStorage.getItem("n") ?? 0) + 1); show(); };
     show();`,
  ],
  "/notes/data.json": ["application/json", JSON.stringify({ hello: "from the app's server" })],
};

let server: Server;
const seen: IncomingHttpHeaders[] = [];

test.beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push(req.headers);
    const file = FILES[(req.url ?? "/").split("?")[0]];
    if (!file) {
      res.writeHead(404).end("not found");
      return;
    }
    // A cookie the proxy must not pass on.
    res.writeHead(200, { "content-type": file[0], "set-cookie": "session=secret; Path=/" }).end(file[1]);
  });
  await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));
});

test.afterAll(async () => {
  await new Promise((r) => server.close(r));
});

test("an app from a URL runs in its own sandbox origin, hosted by its server", async ({ page }) => {
  await page.goto("/");
  const menu = await openMenu(page);
  await menu.getByRole("menuitem", { name: "Open by URL…" }).click();
  const sheet = page.getByRole("dialog", { name: "Open by URL" });
  await sheet.getByLabel("App URL").fill(BASE);
  await page.screenshot({ path: join(dir, "open-url-desktop.png") });
  await sheet.getByRole("button", { name: "Open" }).click();

  // It runs: its page, and a file it fetched from its server, through the proxy.
  const frame = appFrame(page);
  await expect(frame.getByRole("heading", { name: "Hosted notes" })).toBeVisible();
  await expect(frame.locator("#data")).toHaveText("from the app's server");
  const tab = activeTab(page);
  await expect(tab).toContainText("Hosted Notes");
  await expect(tab).toHaveAttribute("data-publisher", `Hosted by 127.0.0.1:${PORT}`);
  // Its origin: the hash of its URL, like a DID's.
  await expect(tab).toHaveAttribute("data-sandbox-origin", originForLabel(await labelForUrl(BASE)));
  // No cookies either way.
  expect(await frame.locator("body").evaluate(() => document.cookie)).toBe("");
  expect(seen.every((h) => h.cookie === undefined && h.authorization === undefined)).toBe(true);
  await page.screenshot({ path: join(dir, "remote-app-desktop.png") });

  // Its own storage, kept across opens.
  await frame.getByRole("button", { name: "Add" }).click();
  await expect(frame.locator("#count")).toHaveText("Count 1");

  // Like any file: on Home, and the app in Apps.
  await openRecentFiles(page);
  await expect(homeFile(page, "Hosted Notes")).toBeVisible();
  await openApps(page);
  await expect(homeIcon(page, "Hosted Notes").locator("img")).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);
  await page.setViewportSize({ width: 390, height: 760 });
  await page.screenshot({ path: join(dir, "remote-home-phone.png") });
  await page.setViewportSize({ width: 1280, height: 720 });

  // App info says what it is: a URL, hosted by its server, nothing to download.
  await clickApp(page, "Hosted Notes", { button: "right" });
  const items = page.getByRole("menu", { name: "Hosted Notes" }).getByRole("menuitem");
  await expect(items).toHaveText(["New", "App info", "Remove"]);
  await page.getByRole("menuitem", { name: "App info" }).click();
  const info = page.getByRole("dialog", { name: "Hosted Notes" });
  await expect(info).toContainText(`Hosted by 127.0.0.1:${PORT}`);
  await expect(info.getByText(BASE, { exact: true }).first()).toBeVisible();
  await expect(info.getByRole("button", { name: "Download" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Reopened after a reload, straight from the sandbox, with its data.
  await page.reload();
  await clickApp(page, "Hosted Notes");
  await expect(appFrame(page).locator("#count")).toHaveText("Count 1");
});

test("Open by URL refuses what isn't an app from a public https server", async ({ page }) => {
  await page.goto("/");
  const menu = await openMenu(page);
  await menu.getByRole("menuitem", { name: "Open by URL…" }).click();
  const sheet = page.getByRole("dialog", { name: "Open by URL" });
  for (const [url, error] of [
    ["http://example.com/", "must use https"],
    ["https://localhost/app/", "not a public host"],
    ["https://x.apps.auiusercontent.com/", "appOS address"],
    // The test server, at a path with no manifest.
    [`http://127.0.0.1:${PORT}/nothing/`, "answered 404"],
  ]) {
    await sheet.getByLabel("App URL").fill(url);
    await sheet.getByRole("button", { name: "Open" }).click();
    await expect(sheet.getByRole("alert")).toContainText(error);
  }
});
