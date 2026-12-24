#!/usr/bin/env node
// Whether alto-os.com serves this commit and loads, right after the deploy puts it live (scripts/deploy.mjs runs it
// after the dashboard's promote, and rolls back when it fails). Signed out, the pages in PAGES: what a stranger gets of
// the shell, and the landing page's own build (workers/dashboard/explore/), each held to the build it should be.
//   1. By fetch: / carries this commit's <meta name="alto-build"> (ALTO_DEPLOY_SHA's first 12), each page is of its
//      build, and it and every script, preloaded module and stylesheet it names answers 200, whole, with its type. For
//      some seconds after a promote some of Cloudflare's machines still run the version before, and one answer can fail
//      by itself, so each address is asked again for up to ASK_MS from its first try (ask()): one that answers in the
//      end leaves a line here, and only one that doesn't is a problem. A 404 for a built file names the version that
//      answered (Alto-Version, worker.ts), and this deploy's is ALTO_VERSION_ID: another's is "not-everywhere-yet",
//      this one's "asset-missing", asked again for OWN_MS alone, as waiting won't bring it.
//   2. In a headless Chromium, when there is one (ALTO_VERIFY_CHROMIUM, else /usr/bin/chromium as the deploy runner's
//      image has it, else Playwright's own): each page loads, throws nothing (an uncaught error or rejection) and draws
//      its own content within 15 s (a page of the shell that crashes leaves the shell up, and may throw nothing here). A
//      load that fails is tried once more, fresh, and only both failing counts. A failed load
//      logs what it saw: the page's size, failed requests, console errors and a screenshot's path. A page that stops
//      answering (a hung main thread) fails at once as hung, and every browser call has its own limit (Playwright's
//      don't fire on a hung page). Without a browser it says so, and only the fetches count.
// The first problem is the result: nothing more is waited for, as the rollback it brings is what a broken site needs.
// A deploy that passes spends ~5-8 s here. Only one that lags or fails waits: ASK_MS an address, then up to
// two loads a page of ~62 s each at their limits. All of it fits in ALTO_VERIFY_DEADLINE (a time in ms; deploy.mjs
// gives its step's deadline less a margin for the rollback; else 200 s from the start): no wait is planned past it, a
// second load that wouldn't fit isn't made, and at it the summary prints with what was found and "out-of-time", so
// a check is never cut off without one.
//
//   node scripts/verify-live.mjs [<site>]   (ALTO_DEPLOY_SHA set; default site https://alto-os.com)
// Prints what it found, then `verify-live.mjs: {"ok":…,"problems":[…],"browser":…}`; exit 1 when a page failed or the
// deadline came first.
// Problems are fixed codes with the page ("/ build-mismatch", "/privacy page-error x2"; a file's also name its path and
// status: "/ asset-missing /assets/index-….js 404"): the deploy's error report carries them, never a page's own
// words; those are in the output above it.
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SITE = (process.argv[2] ?? "https://alto-os.com").replace(/\/$/, "");
const BUILD = (process.env.ALTO_DEPLOY_SHA ?? "").slice(0, 12);
/**
 * Each page's address, by address: what it draws, and the build it is of ("shell", or "landing": its files are in
 * /explore/assets/). What it draws is the element marked with that name, data-deploy-check="…", an attribute that is
 * for this check alone: whoever redraws a page keeps it on what says the page is there (scripts/pre-push.sh looks).
 * `program`: asked for as a program does, not as a page load, which gets the landing page's own whoever else has the
 * shell there (worker.ts shellFile). `next`: then this page of it, without a page load, which draws `then`.
 */
const PAGES = {
  "/": { build: "shell", draws: ["home"] },
  "/explore": { build: "shell", draws: ["explore"] },
  // The landing page's build: the text, then its Explore.
  "/privacy": { build: "landing", program: true, draws: ["legal"], next: "/explore", then: ["explore"] },
  // Where a stranger is refused, at a link to a file in someone's account: the refusal's plain page (members-only.ts page).
  // Whoever changes who is refused (wrangler*.jsonc ALTO_MEMBERS_ONLY) changes this with it.
  "/a/did:web:alto-os.com:apps:canvas/cloud-Deck-deploycheck00000": { draws: ["refused"] },
};
/** Which build a page's HTML is of, by the script it names. */
const buildOf = (html) => (/<script\b[^>]*\bsrc="\/explore\/assets\//.test(html) ? "landing" : "shell");
/** How long an address is asked again: the version before may still answer somewhere, and 15 s wasn't enough once in 135 deploys (ER-3932). */
const ASK_MS = 60_000;
/** The same for a 404 by the version this deploy put live. */
const OWN_MS = 15_000;
/** The dashboard version this deploy put live. */
const VERSION = process.env.ALTO_VERSION_ID;
const started = Date.now();
const problems = [];
const DEADLINE = Number(process.env.ALTO_VERIFY_DEADLINE) || started + 200_000;
/** The page being checked, for a problem found at the deadline. */
let current;
let browser;
const report = () => {
  const summary = { ok: problems.length === 0, problems, browser: !!browser, ms: Date.now() - started };
  console.log(`verify-live.mjs: ${JSON.stringify(summary)}`);
  process.exit(summary.ok ? 0 : 1);
};
// At the deadline, whatever is still waiting: the summary, failing.
setTimeout(() => {
  console.log(`verify ${current ?? ""}: out of time (the deploy's step ends soon)`);
  problems.push(`${current ?? "verify"} out-of-time`);
  report();
}, Math.max(0, DEADLINE - Date.now()));
/** A fetch's problem, which ends the check. */
const problem = (page, code, detail) => {
  problems.push(`${page} ${code}`);
  console.log(`verify ${page}: ${code}${detail ? `: ${detail}` : ""}`);
  report();
};

/**
 * What `url`, of `page`, answers: its text, once `faultOf` finds nothing wrong with an answer (its problem's code). A
 * request that fails, a body that stalls or is cut off, a redirect and a fault are all asked again, for as long as
 * ASK_MS and OWN_MS say; then the last fault is a problem.
 */
async function ask(page, url, faultOf) {
  const first = Date.now();
  const words = ({ status, type, to, version, error }) => error ?? `${status} (${type || "no type"}${to ? `, to ${to}` : ""}${version ? `, version ${version}` : ""})`;
  let failed;
  let own;
  for (let tries = 1, pause = 250; ; tries++, pause = Math.min(pause * 2, 2_000)) {
    // The 8 s are for the body too.
    const got = await fetch(url, { headers: { "cache-control": "no-cache" }, redirect: "manual", signal: AbortSignal.timeout(8_000) })
      .then(async (res) => ({ ok: res.ok, status: res.status, type: res.headers.get("content-type") ?? "", to: res.headers.get("location"), version: res.headers.get("alto-version"), text: await res.text() }))
      .catch((e) => ({ ok: false, status: 0, type: "", text: "", error: `no whole answer: ${e?.cause?.message ?? e?.message ?? e}` }));
    const fault = faultOf(got);
    const took = `${tries} tries, ${((Date.now() - first) / 1000).toFixed(1)} s`;
    if (!fault) {
      if (failed) console.log(`verify ${page}: ${url} answered after ${took} (at first ${failed})`);
      return got.text;
    }
    failed ??= `${fault}: ${words(got)}`;
    if (got.status === 404 && VERSION && got.version === VERSION) own ??= Date.now();
    if (Date.now() + pause > Math.min(first + ASK_MS, (own ?? Infinity) + OWN_MS, DEADLINE - 5_000)) problem(page, fault, `${url} answered ${words(got)} after ${took}`);
    await new Promise((r) => setTimeout(r, pause));
  }
}

// 1. Fetches. / first, until it is this commit's build.
const html = {};
const read = async (page) => {
  const { build: expected } = PAGES[page];
  const text = await ask(page, SITE + page, ({ ok, status, text }) => {
    if (!ok) return status >= 300 && status < 400 ? "redirected" : "unreachable";
    const build = /<meta name="alto-build" content="([^"]*)"/.exec(text)?.[1];
    if (page === "/" && BUILD && build !== BUILD) return build ? "not-everywhere-yet" : "build-mismatch";
    return expected && buildOf(text) !== expected ? "wrong-build" : undefined;
  });
  html[page] = text;
};
await read("/");
await Promise.all(Object.keys(PAGES).filter((page) => page !== "/").map(read));
const assets = new Map();
for (const [page, text] of Object.entries(html)) {
  const refs = [
    ...[...text.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => [m[1], "javascript"]),
    ...[...text.matchAll(/<link\b[^>]*\brel="(?:modulepreload|stylesheet)"[^>]*>/g)].map((m) => [/\bhref="([^"]+)"/.exec(m[0])?.[1], /rel="stylesheet"/.test(m[0]) ? "css" : "javascript"]),
  ].filter(([href]) => href);
  if (!refs.some(([, type]) => type === "javascript")) problem(page, "no-script", "the page names no script");
  for (const [href, type] of refs) assets.set(new URL(href, SITE + page).href, { page, type });
}
/** A 404 for a built file by another version than this deploy's (one from before Alto-Version names none). */
const byAnother = (status, version) => status === 404 && !!VERSION && version !== VERSION;
// Its path and answer go in the problem, so a real miss says which file.
await Promise.all(
  [...assets].map(([url, { page, type }]) =>
    ask(page, url, (got) => {
      const { pathname } = new URL(url);
      if (!got.ok) return `${byAnother(got.status, got.version) ? "not-everywhere-yet" : "asset-missing"} ${pathname} ${got.status || "unreachable"}`;
      return got.type.includes(type) ? undefined : `asset-type ${pathname} ${got.type || "untyped"}`;
    }),
  ),
);
console.log(`verify: ${Object.keys(html).length} page(s) and ${assets.size} file(s) fetched in ${((Date.now() - started) / 1000).toFixed(1)}s`);

// 2. A browser, signed out (a context of its own per page).
let chromium;
const executablePath = process.env.ALTO_VERIFY_CHROMIUM ?? (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
try {
  ({ chromium } = await import("playwright"));
  browser = await chromium.launch({ executablePath, timeout: 10_000 });
} catch (e) {
  console.log(`verify: no headless browser here (${String(e?.message ?? e).split("\n")[0]}): checked by fetch only.`);
}
/** `promise`'s value, or `fallback` after `ms`: a page whose main thread hangs answers no Playwright call, timeouts included. */
const within = (ms, promise, fallback) => Promise.race([promise.catch((e) => fallback ?? Promise.reject(e)), new Promise((r) => setTimeout(() => r(fallback), ms))]);
const STUCK = Symbol("stuck");

/**
 * One signed-out load of `page` in a fresh context: whether it drew (what PAGES says, within DRAW_MS each), what it
 * threw, and whether it stopped answering (hung); with what it saw for the log when it didn't draw or threw.
 */
const DRAW_MS = 15_000;
async function loadOnce(page, attempt) {
  const { program, draws, next, then } = PAGES[page];
  const context = await within(3_000, browser.newContext(), STUCK);
  if (context === STUCK) return { loaded: false, drawn: false, thrown: [], hung: true };
  const say = (words) => console.log(`verify ${page} (load ${attempt}): ${words}`);
  // What it meets is in this log: the shell's own error report would count the check as a visitor.
  await context.route("**/api/guest-error-reports", (route) => route.fulfill({ status: 202 }));
  if (program)
    await context.route(SITE + page, async (route) => {
      const asked = await route.fetch({ headers: { ...route.request().headers(), "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" } }).catch(() => undefined);
      await (asked ? route.fulfill({ response: asked }) : route.abort()).catch(() => {});
    });
  const thrown = [];
  const consoleErrors = [];
  const bad = [];
  /** Built files another version's machine answered 404: the page loads itself again then (entry-retry.ts). */
  let lagged = 0;
  try {
    const tab = await within(3_000, context.newPage(), STUCK);
    if (tab === STUCK) return { loaded: false, drawn: false, thrown, hung: true };
    tab.on("pageerror", (e) => thrown.push(String(e?.message ?? e).split("\n")[0].slice(0, 200)));
    tab.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text().split("\n")[0].slice(0, 200)));
    tab.on("requestfailed", (r) => bad.push(`${r.url()} ${r.failure()?.errorText ?? "failed"}`));
    tab.on("response", (r) => {
      if (r.status() < 400) return;
      const version = r.headers()["alto-version"];
      bad.push(`${r.url()} ${r.status()}${version ? ` (version ${version})` : ""}`);
      if (/\/assets\//.test(new URL(r.url()).pathname) && byAnother(r.status(), version)) lagged++;
    });
    // Its own error when goto failed (a DNS or TLS error, say, in milliseconds); 15 s only when the time ran out.
    const went = await within(
      16_000,
      tab.goto(SITE + page, { waitUntil: "load", timeout: 15_000 }).then(
        () => "loaded",
        (e) => String(e?.message ?? e).split("\n")[0],
      ),
      "didn't load in 15 s",
    );
    const loaded = went === "loaded";
    if (!loaded) say(went);
    // Drawn: the page's own content is there (a blocked or broken entry leaves #root empty). A cold isolate or a
    // file still reaching the edge can hold the first paint back for seconds, so it has DRAW_MS.
    const draw = (names) => within(DRAW_MS + 1_000, tab.waitForFunction((names) => names.some((name) => document.querySelector(`[data-deploy-check="${name}"]`)), names, { timeout: DRAW_MS, polling: 200 }).then(() => true), false);
    let drawn = loaded && (await draw(draws));
    if (drawn && next) {
      const go = (to) => (history.pushState(null, "", to), dispatchEvent(new PopStateEvent("popstate")), true);
      drawn = (await within(4_000, tab.evaluate(go, next), false)) && (await draw(then));
    }
    // What throws a moment after the first render.
    if (drawn) await new Promise((r) => setTimeout(r, 1_000));
    let hung = false;
    if (!drawn || thrown.length) {
      const seen = await within(
        2_000,
        tab
          .evaluate(() => ({ state: document.readyState, elements: document.querySelectorAll("*").length, root: document.querySelector("#root")?.innerHTML.length ?? -1, build: document.querySelector('meta[name="alto-build"]')?.content }))
          .catch((e) => ({ error: String(e?.message ?? e).split("\n")[0] })),
        STUCK,
      );
      // Hung: a page that loaded and then didn't answer in 2 s. One that never loaded is that, not hung.
      hung = loaded && seen === STUCK;
      const shot = join(tmpdir(), `verify-live-${(process.env.ALTO_DEPLOY_SHA ?? "page").slice(0, 8)}-${page.replace(/\W+/g, "") || "home"}-${attempt}.png`);
      const shotTaken = !hung && (await within(3_000, tab.screenshot({ path: shot, timeout: 3_000 }).then(() => true), false));
      say(`${drawn ? "drew" : "nothing drawn"}; ${hung ? "the page stopped answering (its main thread is busy)" : `saw ${seen === STUCK ? "nothing (no answer in 2 s)" : JSON.stringify(seen)}`}; ${shotTaken ? `screenshot ${shot}` : "no screenshot"}`);
      for (const t of new Set(thrown)) say(`threw: ${t}`);
      for (const c of new Set(consoleErrors)) say(`console: ${c}`);
      for (const b of new Set(bad)) say(`request: ${b}`);
    }
    else if (lagged) say(`drew, though ${lagged} request(s) for built files met a machine on another version`);
    return { loaded, drawn, thrown, hung, lagged };
  } finally {
    await within(2_000, context.close(), undefined);
  }
}

// The whole check ends at DEADLINE (the timer above prints the summary then); within it each browser call has its
// own limit, and a cut at the deadline is "out-of-time", never "hung". A browser that breaks fails the page it was
// loading.
if (browser) {
  try {
    for (const page of Object.keys(PAGES)) {
      current = page;
      // A load that didn't draw or threw is tried once more, fresh: only both failing counts (a healthy build was
      // rolled back once for a first load that drew nothing in 8 s, 1495eb4c). A page that stopped answering isn't the
      // edge lagging: no second load.
      let r = await loadOnce(page, 1);
      // A second load only when its ~62 s at the limits fit before the deadline.
      if (!r.hung && (!r.drawn || r.thrown.length) && DEADLINE - Date.now() > 66_000) r = await loadOnce(page, 2);
      if (r.hung) problems.push(`${page} hung`);
      else if (!r.loaded) problems.push(`${page} load-failed`);
      else if (!r.drawn) problems.push(`${page} ${r.lagged ? "blank not-everywhere-yet" : "blank"}`);
      if (r.thrown.length) problems.push(`${page} page-error x${r.thrown.length}`);
      if (problems.length) break;
    }
  } catch (e) {
    console.log(`verify ${current}: the browser broke: ${String(e?.message ?? e).split("\n")[0]}`);
    problems.push(`${current} browser-error`);
  }
  await within(5_000, browser.close(), undefined);
}
report();
