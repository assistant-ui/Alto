// node --test workers/dashboard/sw-navigation.test.mjs (Playwright's Chromium: `pnpm exec playwright install chromium` once)
// The dashboard's service worker (src/sw.js) with navigation preload on: a navigation reaches the server once, the
// sign-in's callback too. Chrome sends a navigation the worker leaves alone a second time, after its preload, and a
// callback sent twice spends its single-use code twice (Dec 14, 2026: every sign-in ended on accounts_unavailable).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const sw = `self.__APPOS_VERSION__="test";self.__APPOS_PRECACHE__=[];self.__APPOS_LAZY__=[];\n${readFileSync(new URL("./src/sw.js", import.meta.url), "utf8")}`;
const hits = [];
let server;
let base;
let browser;
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/sw.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(sw);
    hits.push(`${url.pathname}${req.headers["service-worker-navigation-preload"] ? " (preload)" : ""}`);
    if (url.pathname === "/api/auth/login") return res.writeHead(302, { location: `http://127.0.0.1:${server.address().port}/authorize` }).end();
    // As aui-auth's callback: slow (the code exchange), signs in, and sends the person on.
    if (url.pathname === "/api/auth/callback") return setTimeout(() => res.writeHead(302, { location: "/home", "set-cookie": "signed-in=1; Path=/" }).end(), 150);
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><script>navigator.serviceWorker.register("/sw.js", { scope: "/" })</script>`);
  });
  await new Promise((done) => server.listen(0, done));
  base = `http://localhost:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

test("with the worker in control, sign-in's login and callback each reach the server once", async () => {
  const page = await browser.newPage();
  await page.goto(`${base}/home`);
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    while (!(await reg.navigationPreload.getState()).enabled) await new Promise((r) => setTimeout(r, 20));
  });
  await page.goto(`${base}/home`);
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller));
  hits.length = 0;
  await page.goto(`${base}/api/auth/login?return=/home`);
  assert.equal(new URL(page.url()).pathname, "/authorize");
  await page.goto(`${base}/api/auth/callback?code=c&state=s`);
  assert.equal(new URL(page.url()).pathname, "/home");
  assert.deepEqual(hits, ["/api/auth/login (preload)", "/authorize", "/api/auth/callback (preload)", "/home (preload)"]);
  assert.deepEqual((await page.context().cookies()).map((c) => c.name), ["signed-in"]);
  await page.close();
});
