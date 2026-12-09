// @assistant-ui/appos's forwardErrors (packages/appos-host/src/embed.ts, AUI-757): an embedded app's error reports reach the
// URL the site gave, as appOS's shell sends its own (src/lib/error-reports.ts): after the wait, and when the page
// closes or navigates away. A real page and a real server, in Chromium and in WebKit (the "webkit" project): WebKit
// drops a fetch that starts after an await in pagehide, and a request is seen here only if it left the page. The
// server serves the bundle too: with a page.route, Chromium drops a navigating page's keepalive requests. The site
// shares the page's 64 KiB keepalive budget with the embed (src/lib/keepalive.ts): the server holds a site's beacon
// unanswered, so it stays in flight.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { signedAiProbe } from "./ai-probe";
import { SANDBOX_PORT } from "./helpers";

const SANDBOX = `http://{key}.localhost:${SANDBOX_PORT}`;

interface Seen {
  method?: string;
  type?: string;
  body: string;
}

let server: Server;
let base: string;
let reportsUrl: string;
const seen: Seen[] = [];
/** Answers to /hold, kept unsent until the tests end. */
const held: { res: ServerResponse; cors: Record<string, string> }[] = [];
/** The bundle the server serves at /probe.swbn: each test's own probe. */
let probe: Uint8Array = new Uint8Array();

test.beforeAll(async () => {
  server = createServer((req: IncomingMessage, res) => {
    const cors = {
      "access-control-allow-origin": req.headers.origin ?? "*",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "600",
    };
    if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
    if (req.url === "/probe.swbn") return void res.writeHead(200, { ...cors, "content-type": "application/octet-stream" }).end(Buffer.from(probe));
    let body = "";
    req.on("data", (c: Buffer) => (body += c));
    req.on("end", () => {
      if (req.url === "/hold") return void held.push({ res, cors });
      if (req.url === "/api/app-errors") seen.push({ method: req.method, type: req.headers["content-type"], body });
      res.writeHead(202, cors).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  reportsUrl = `${base}/api/app-errors`;
});

test.afterAll(() => {
  for (const { res, cors } of held.splice(0)) res.writeHead(200, cors).end();
  return new Promise<void>((resolve) => server.close(() => resolve()));
});

const unique = (what: string) => `${what}-${Math.random().toString(36).slice(2, 10)}`;
const reached = (message: string) => () => seen.filter((s) => s.body.includes(message));

/** The test site with the probe embedded, `errors` its forwardErrors; resolves once the app's page runs. */
async function embedProbe(page: Page, errors?: string) {
  const { did, bytes } = await signedAiProbe();
  probe = bytes;
  const params = new URLSearchParams({ src: `${base}/probe.swbn`, sandbox: SANDBOX, ...(errors && { errors }) });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  await expect(page.frameLocator("iframe").getByRole("button", { name: "Ask" })).toBeVisible();
  return did;
}

/** An uncaught error in the app's page: the sandbox's script reports it to the host page. */
async function throwInApp(page: Page, message: string) {
  const app = page.frames().find((f) => f !== page.mainFrame() && f.url().includes(".localhost:"))!;
  await app.evaluate((message) => void setTimeout(() => { throw new Error(message); }), message);
  // The host page has it once the frame's message is through.
  await page.waitForTimeout(300);
}

test("an embedded app's error goes to forwardErrors after the wait, with the app's id", async ({ page }) => {
  const did = await embedProbe(page, reportsUrl);
  const message = unique("waited");
  await throwInApp(page, message);
  await expect.poll(reached(message), { timeout: 10_000 }).toHaveLength(1);
  const [got] = reached(message)();
  expect(got).toMatchObject({ method: "POST", type: "application/json" });
  expect(JSON.parse(got.body)).toEqual({ app: did, reports: [{ code: "uncaught", message: `Error: ${message}`, route: "/", count: 1 }] });
});

test("an embedded app's error reaches forwardErrors once while the site's own beacon holds the page's keepalive budget", async ({ page }) => {
  await embedProbe(page, reportsUrl);
  // The site's analytics, say: 64 KiB in one beacon, the whole budget, in flight until the server answers.
  const holding = held.length;
  expect(await page.evaluate((url) => navigator.sendBeacon(url, "x".repeat(64 * 1024)), `${base}/hold`)).toBe(true);
  await expect.poll(() => held.length).toBe(holding + 1);
  const message = unique("crowded");
  await throwInApp(page, message);
  await expect.poll(reached(message), { timeout: 10_000 }).toHaveLength(1);
  await page.waitForTimeout(1000);
  expect(reached(message)()).toHaveLength(1);
});

test("a report the host page holds reaches forwardErrors when the page closes", async ({ page }) => {
  await embedProbe(page, reportsUrl);
  const message = unique("closed");
  await throwInApp(page, message);
  await page.close({ runBeforeUnload: true });
  await expect.poll(reached(message), { timeout: 3000 }).toHaveLength(1);
});

test("a report the host page holds reaches forwardErrors when the page navigates away", async ({ page }) => {
  await embedProbe(page, reportsUrl);
  const message = unique("left");
  await throwInApp(page, message);
  await page.goto("about:blank");
  await expect.poll(reached(message), { timeout: 3000 }).toHaveLength(1);
});

test("without forwardErrors, the app's errors go nowhere", async ({ page }) => {
  await embedProbe(page);
  const message = unique("unsent");
  const sent: string[] = [];
  page.on("request", (r) => r.method() === "POST" && sent.push(r.url()));
  await throwInApp(page, message);
  await page.goto("about:blank");
  await page.waitForTimeout(1000);
  expect(reached(message)()).toEqual([]);
  expect(sent).toEqual([]);
});
