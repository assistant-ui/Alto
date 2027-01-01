#!/usr/bin/env node
// A look at the built shell (workers/dashboard/dist) opened under its real address in a headless Chromium, and an
// app's tab opened in it, as a visitor signed out opens one. A build can pass and the page still throw as it draws (Dec
// 29: a constant read three lines above its declaration in the app's pane; every app tab was broken for two minutes).
// After a landing that changed what the shell is built from, it runs on the landed commit (check-landed-shell.mjs); no
// landing waits.
//
// The app shows when its own page has something to see, words or a picture, once the sandbox's script in that page says
// it painted (alto:painted). The page, that sign and the browser are infra/health/browser.mjs's, which the health check
// shares: the boot page that comes before the app in the same frame says "Checking signature…" and is no app, and the
// sandbox's script reports a paint also for a page whose own scripts never ran. The app's own service worker runs
// here, as it does for people; the shell's is kept from registering, as it would answer with the live site's shell.
//
// Only the build's own files are local: the page and /assets/. The app, its DID document and the cloud's answers are
// the live site's, read only (every write is refused here, and the shell's own reports never leave: they are what the
// check reads). So a tab that doesn't open may be an outage, the app's own release or the shell, and this look can't
// tell which: it says what it saw, for a person to read, and check-landed-shell.mjs compares with the shell before.
//
//   node scripts/checks/check-shell-load.mjs [<dist>]     exit 0: an app's tab opened and drew something
//                                                         exit 3: it didn't, or the page threw, with what the look saw
//                                                         exit 2: it couldn't look (nothing built, no browser)
//                                                         1 is Node's own, for this script crashing: no look either
//   import { checkShellLoad } from "./check-shell-load.mjs"  → { opened, saw, ms }
import { existsSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import { APP_HOST, appFrame, asPeopleHaveIt, drew } from "../../infra/health/browser.mjs";
import { COUNT_CODES } from "../../packages/protocol/src/error-reports.ts";

const SITE = "https://alto-os.com";
/** An app of Alto's own that opens for anyone, on a file of this device. */
const APP = "/a/did:web:alto-os.com:apps:canvas";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".br": "application/octet-stream" };
/** What the shell reports that is no error of its own. */
const NO_ERROR = new Set(["console-warn", ...COUNT_CODES]);

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** `promise`'s value, or undefined after `ms` or when it fails: a page that hangs answers nothing (as infra/health has it). */
const within = (ms, promise) => Promise.race([promise.catch(() => undefined), wait(ms)]);

/**
 * Throws only when it couldn't look: nothing built, no browser. `opened`: an app's tab opened and drew something, and
 * nothing broke. `saw`: what went wrong, and what else may say why, when it didn't.
 */
export async function checkShellLoad(dist = "workers/dashboard/dist", { timeoutMs = 15_000 } = {}) {
  dist = resolve(dist);
  if (!existsSync(join(dist, "index.html"))) throw new Error(`${dist} has no index.html: build the shell first (pnpm dashboard:build:shell)`);
  /** What broke: the page threw, the tab crashed, the shell reported an error of its own. */
  const broke = [];
  /** Requests that didn't get through or were answered 5xx, by host: only told. A request the page gives up itself is its own doing. */
  const failed = new Map();
  const browser = await chromium.launch(await asPeopleHaveIt(chromium));
  try {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    await context.route(`${SITE}/**`, (route) => {
      const request = route.request();
      const path = decodeURIComponent(new URL(request.url()).pathname);
      if (/^\/api\/.*(report|timings)/.test(path)) {
        try {
          for (const r of JSON.parse(request.postData() ?? "{}").reports ?? []) if (/error/.test(path) && !NO_ERROR.has(r.code)) broke.push(`the shell reported an error of its own: ${r.code}${r.message ? ` (${String(r.message).slice(0, 120)})` : ""}`);
        } catch {}
        return route.fulfill({ status: 204 });
      }
      const file = request.isNavigationRequest() ? join(dist, "index.html") : path.startsWith("/assets/") && existsSync(join(dist, path)) ? join(dist, path) : undefined;
      if (file) return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file) });
      return request.method() === "GET" ? route.continue() : route.fulfill({ status: 403, contentType: "application/json", body: '{"error":"check","message":"Nothing is written from this check."}' });
    });
    context.on("requestfailed", (r) => r.failure()?.errorText !== "net::ERR_ABORTED" && failed.set(new URL(r.url()).host, r.failure()?.errorText ?? "no answer"));
    context.on("response", (r) => r.status() >= 500 && failed.set(new URL(r.url()).host, `answered ${r.status()}`));
    const page = await context.newPage();
    page.on("pageerror", (e) => broke.push(`the page threw: ${e.message.split("\n")[0].slice(0, 200)}`));
    page.on("crash", () => broke.push("the tab crashed"));
    // A report sent as the page goes is kept back too.
    await page.addInitScript(([site, apps]) => {
      if (window !== top || location.origin !== site) return;
      const beacon = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = (url, data) => (/report|timings/.test(String(url)) ? true : beacon(url, data));
      // The shell's own worker never comes, as where a browser blocks them.
      navigator.serviceWorker.register = () => new Promise(() => {});
      // What the app's frame tells the shell: that its page painted, or the boot page's error.
      window.appSaid = {};
      addEventListener("message", (e) => {
        if (!new RegExp(apps).test(new URL(e.origin).hostname)) return;
        if (e.data?.type === "alto:painted") window.appSaid.painted = true;
        if (e.data?.type === "alto:error") window.appSaid.error = `"${String(e.data.message).slice(0, 160)}" (${e.data.code ?? "no code"})`;
      });
    }, [SITE, APP_HOST.source]);
    const from = Date.now();
    page.goto(SITE + APP, { waitUntil: "commit", timeout: timeoutMs }).catch(() => {});
    let said = {};
    let drawn = false;
    while (!drawn && !said.error && !broke.length && Date.now() - from < timeoutMs) {
      said = (await within(3000, page.evaluate(() => window.appSaid ?? {}))) ?? {};
      drawn = !!said.painted && !!(await within(3000, appFrame(page)?.evaluate(drew) ?? Promise.resolve(false)));
      if (!drawn && !said.error) await wait(100);
    }
    const ms = Date.now() - from;
    // What it draws next may still throw.
    if (drawn) await wait(400);
    if (drawn && !broke.length) return { opened: true, saw: [], ms };
    const root = async () => (await within(3000, page.evaluate(() => document.querySelector("#root")?.innerText.trim().replace(/\s+/g, " ").slice(0, 160)))) || "nothing";
    const saw = [...broke];
    if (!drawn) saw.push(said.error ? `the app didn't start: its boot page says ${said.error}` : appFrame(page) ? `the app's page opened and drew nothing in ${timeoutMs / 1000} s` : broke.length ? "the app's tab hadn't shown yet" : `the app's tab didn't show in ${timeoutMs / 1000} s; the page said: ${await root()}`);
    if (failed.size) saw.push(`requests failed: ${[...failed].map(([host, why]) => `${host} (${why})`).join(", ")}`);
    return { opened: false, saw, ms };
  } finally {
    await within(5000, browser.close());
  }
}

if (import.meta.main) {
  const look = await checkShellLoad(process.argv[2]).catch((e) => e);
  if (look instanceof Error) console.error(`shell load check: not made: ${look.message}`);
  else if (!look.opened) console.error(`shell load check: the built shell doesn't open an app's tab:\n${look.saw.map((s) => `  ${s}`).join("\n")}`);
  else console.log(`shell load check: an app's tab opened in ${look.ms} ms`);
  process.exit(look instanceof Error ? 2 : look.opened ? 0 : 3);
}
