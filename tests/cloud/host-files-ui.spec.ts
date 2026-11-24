// Files whose app isn't on this device (01-spec/01-app-files.md, "Files
// from other devices"): a signed-in host's GET /files names each file's app
// ({ did, name, src }); Home shows the file before the app is here, and
// opening it installs the app from src (a bundle, or an update feed) and
// opens it on that file. Runs on desktop and on a phone (WebKit).
//
// The host is a real server on localhost (WebKit doesn't route a request
// after its CORS preflight); update feeds, which must be public https, are
// routed. The dashboard's CSP allows only https hosts besides itself, so the
// test bypasses it for that localhost host.
import { expect, test, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { didKeyOf, makeApp, newSigner } from "./apps";
import { openRecentFiles } from "../e2e/helpers";

test.use({ bypassCSP: true });

const TOKEN = "h".repeat(43);
const FEEDS = "https://feeds.appos-e2e.dev";

interface HostFile {
  id: string;
  name: string;
  role: "owner";
  home?: true;
  app: { did: string; name?: string; src: string };
}

const servers: Server[] = [];
test.afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

/** A signed-in host on localhost that lists `files` and serves `served` (path → bytes or JSON). Returns its origin, id and what it was asked. */
async function mockHost(files: HostFile[], served: Record<string, Uint8Array | object>) {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    const origin = `http://localhost:${(server.address() as { port: number }).port}`;
    const cors = {
      "access-control-allow-origin": req.headers.origin ?? "*",
      "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "authorization, dpop",
      "access-control-allow-methods": "GET, POST, PUT, DELETE",
    };
    const send = (status: number, body: unknown, type = "application/json") => {
      res.writeHead(status, { ...cors, "content-type": type });
      res.end(body instanceof Uint8Array ? Buffer.from(body) : JSON.stringify(body));
    };
    if (url.pathname === "/appos-host/authorize") {
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("state", url.searchParams.get("state")!);
      back.searchParams.set("code", "code-1");
      back.searchParams.set("iss", origin);
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      return res.end();
    }
    req.resume();
    seen.push(`${req.method} ${url.pathname}`);
    const body = served[url.pathname];
    if (body instanceof Uint8Array) return send(200, body, "application/octet-stream");
    if (body) return send(200, body);
    const path = url.pathname.replace("/appos-host/v1", "");
    if (path === "/token") return send(200, { access_token: TOKEN, token_type: "DPoP" });
    if (path === "/files") return send(200, { files });
    // Once the app is here, the shell lists its files the usual way.
    if (path === "/actors") {
      const app = req.headers["x-appos-app"];
      return send(200, { actors: files.filter((f) => f.app.did === app).map(({ app: _, ...f }) => f) });
    }
    send(404, { error: "not-found" });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { origin: `http://localhost:${port}`, id: `localhost:${port}`, seen };
}

/** Routes FEEDS: path → bytes or JSON. */
async function feeds(page: Page, served: Record<string, Uint8Array | object>) {
  await page.route(`${FEEDS}/**`, (route) => {
    const body = served[new URL(route.request().url()).pathname];
    const headers = { "access-control-allow-origin": "*" };
    if (body instanceof Uint8Array) return route.fulfill({ headers, contentType: "application/octet-stream", body: Buffer.from(body) });
    return body ? route.fulfill({ headers, json: body }) : route.fulfill({ status: 404, headers });
  });
}

async function addHost(page: Page, host: { origin: string; id: string }) {
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Hosts" });
  await section.getByLabel("Host URL").fill(host.origin);
  await section.getByRole("button", { name: "Add a host" }).click();
  await expect(section.getByRole("listitem", { name: host.id })).toBeVisible();
}

/** The LiveWorker this device's live file for a tab binds (IndexedDB "appos", store "liveFiles"). */
const liveFileLiveWorker = (page: Page, liveFileId: string) =>
  page.evaluate(
    (id) =>
      new Promise<string | undefined>((resolve, reject) => {
        const open = indexedDB.open("appos");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction("liveFiles").objectStore("liveFiles").get(id);
          get.onsuccess = () => resolve((get.result as { actor?: string } | undefined)?.actor);
        };
      }),
    liveFileId,
  );

/** The apps on this device (IndexedDB "appos", store "apps"). */
const installed = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ name: string; version?: string; bundleId: string }[]>((resolve, reject) => {
        const open = indexedDB.open("appos");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction("apps").objectStore("apps").getAll();
          all.onsuccess = () => resolve((all.result as { name: string; version?: string; bundleId: string }[]).map(({ name, version, bundleId }) => ({ name, version, bundleId })));
        };
      }),
  );

const row = (page: Page, id: string) => page.locator(`.home .file-row[data-file="${id}"]`);
const tabLiveFile = (page: Page) => new URL(page.url()).pathname.split("/").pop()!;

test("a host's file whose app isn't here shows on Home; opening it installs the app from the host and opens it on that file", async ({ page }) => {
  const board = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Life Board", appos: { home: true } });
  const host = await mockHost([{ id: "Board-main", name: "Board", role: "owner", home: true, app: { did: board.did, name: "Life Board", src: "/board-app/board.swbn" } }], {
    "/board-app/board.swbn": board.swbn,
  });
  await addHost(page, host);
  await page.goto("/");
  await openRecentFiles(page);

  const id = `${host.id}-Board-main`;
  await expect(row(page, id)).toContainText("Life Board");
  await expect(row(page, id)).toContainText(host.id);
  // No app here yet, and nothing downloaded until it opens.
  expect(await installed(page)).toEqual([]);
  expect(host.seen).not.toContain("GET /board-app/board.swbn");

  await row(page, id).locator(".file-row-open").click();
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
  expect(await liveFileLiveWorker(page, tabLiveFile(page))).toBe(id);
  await expect(page.locator(".app-pane.active iframe.app-frame")).toBeVisible();
  // The app runs: its page, from the bundle.
  await expect
    .poll(async () => {
      for (const f of page.frames()) if (/\.localhost:\d+/.test(f.url()) && (await f.locator("p", { hasText: "probe" }).count().catch(() => 0))) return true;
      return false;
    })
    .toBe(true);
  expect(host.seen.filter((s) => s === "GET /board-app/board.swbn")).toHaveLength(1);
  expect(await installed(page)).toEqual([{ name: "Life Board", version: "1.0.0", bundleId: board.did }]);

  // Still one file on Home, opened just now.
  await page.goto("/");
  await openRecentFiles(page);
  await expect(page.locator(".home .file-row")).toHaveCount(1);
  await expect(row(page, id)).toContainText("now");
});

test("src may be the app's update feed: the newest build it lists; a bundle of another app is refused", async ({ page, browserName }) => {
  // Feeds are public https, so routed; WebKit doesn't route what the dashboard's service worker fetches.
  test.skip(browserName === "webkit", "routed feeds are Chromium only");
  const signer = await newSigner();
  const v1 = await makeApp({ signer, version: "1.0.0", build: 1, name: "Notes" });
  const v2 = await makeApp({ signer, version: "2.0.0", build: 2, name: "Notes" });
  const imposter = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Imposter" });
  const host = await mockHost(
    [
      { id: "Notes-n1", name: "Notes", role: "owner", app: { did: v1.did, src: `${FEEDS}/notes/updates.json` } },
      { id: "Notes-x1", name: "Notes", role: "owner", app: { did: didKeyOf(await newSigner()), name: "Other", src: "/imposter.swbn" } },
    ],
    { "/imposter.swbn": imposter.swbn },
  );
  await feeds(page, {
    "/notes/updates.json": { versions: [{ version: "1.0.0", build: 1, src: `${FEEDS}/notes/1.swbn` }, { version: "2.0.0", build: 2, src: "2.swbn" }] },
    "/notes/1.swbn": v1.swbn,
    "/notes/2.swbn": v2.swbn,
  });
  await addHost(page, host);
  await page.goto("/");
  await openRecentFiles(page);

  // Unnamed: the LiveWorker's class names it until the app is here.
  await expect(row(page, `${host.id}-Notes-n1`)).toContainText("Notes");
  await row(page, `${host.id}-Notes-x1`).locator(".file-row-open").click();
  await expect(page.getByText(/imposter\.swbn isn't Other/)).toBeVisible();
  await expect(page).not.toHaveURL(/\/apps\//);
  expect(await installed(page)).toEqual([]);

  await row(page, `${host.id}-Notes-n1`).locator(".file-row-open").click();
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
  expect(await liveFileLiveWorker(page, tabLiveFile(page))).toBe(`${host.id}-Notes-n1`);
  expect(await installed(page)).toEqual([{ name: "Notes", version: "2.0.0", bundleId: v1.did }]);
});
