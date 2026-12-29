#!/usr/bin/env node
// Whether alto-os.com serves this commit and loads, right after the deploy puts it live (scripts/deploy.mjs runs it
// after the dashboard's promote, and rolls back when it fails). Signed out, the pages in PAGES: what a stranger gets of
// the shell, and the landing page's own build (workers/dashboard/explore/), each held to the build it should be.
//   1. By fetch: / carries this commit's <meta name="alto-build"> (ALTO_DEPLOY_SHA's first 12), each page is of its
//      build, and it and every script, preloaded module and stylesheet it names answers 200, whole, with its type. For
//      some seconds after a promote some of Cloudflare's machines still run the version before, and one answer can fail
//      by itself, so each address is asked again for up to ASK_MS from its first try (ask()): one that answers in the
//      end leaves a line here, and only one that doesn't is a problem. A built file's 404, or its 503 when the
//      bucket of older files didn't answer, names the version that answered (Alto-Version, worker.ts), and this deploy's
//      is ALTO_VERSION_ID: another's is "not-everywhere-yet", this one's "asset-missing", asked again for OWN_MS alone,
//      as waiting won't bring it. A 5xx that names no version, and a page that names no build, have those OWN_MS too. No answer at all counts only while another host answers (elsewhere()).
//   2. In a headless Chromium, when there is one (ALTO_VERIFY_CHROMIUM, else /usr/bin/chromium as the deploy runner's
//      image has it, else Playwright's own): each page loads, throws nothing (an uncaught error or rejection) and draws
//      its own content (a page of the shell that crashes leaves the shell up, and may throw nothing here). A page has
//      three fresh loads, 5 s apart, and TRY_MS in all: one good load passes it, two that threw fail it at once, and
//      else it fails when TRY_MS is over: hung (it loaded and no longer answers), blank or load-failed.
//      Beside each load the same browser draws a control page, a fixed piece of work that needs nothing of the site and
//      takes ~0.3 s, and another host is asked. While either is slow (SLOW_MS), it is this machine or its network, so
//      the page has until PATIENCE_MS, shared by all pages. If it still fails then, it is the page's fault only when
//      the control page drew; else nothing is known: "unsure", which passes, as the fetches did, and says so. (A good deploy
//      was rolled back on Dec 24 as "hung" when Chromium needed over 3 s to open an empty window on a busy Mac, whose
//      load a container doesn't see.) Every load and control leaves a line when a page didn't pass at its first load.
//      Without a browser only the fetches count, and it is "unsure" too.
// The first problem is the result: nothing more is waited for, as the rollback it brings is what a broken site needs.
// A deploy that passes spends ~5-8 s here, and a broken page is known within ~20 s. Only one that lags, or a slow
// machine, waits longer. All of it fits in ALTO_VERIFY_DEADLINE (a time in ms; deploy.mjs
// gives its step's deadline less a margin for the rollback; else 200 s from the start), and at it the summary prints
// with what was found and "out-of-time", so a check is never cut off without one.
//
//   node scripts/verify-live.mjs [<site>]   (ALTO_DEPLOY_SHA set; default site https://alto-os.com)
// Prints what it found, then `verify-live.mjs: {"ok":…,"problems":[…],"unsure":[…],"browser":…}`; exit 1 when a page failed or the
// deadline came first.
// Problems are fixed codes with the page ("/ build-mismatch", "/privacy page-error x2"; a file's also name its path and
// status: "/ asset-missing /assets/index-….js 404"): the deploy's error report carries them, never a page's own
// words; those are in the output above it.
import { existsSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";

const SITE = (process.argv[2] ?? "https://alto-os.com").replace(/\/$/, "");
const BUILD = (process.env.ALTO_DEPLOY_SHA ?? "").slice(0, 12);
/**
 * Each page's address, by address: what it draws, and the build a plain fetch gets there ("shell", or "landing": its
 * files are in /explore/assets/), which is held against that fetch alone. What it draws is the element marked with that name, data-deploy-check="…", an attribute that is
 * for this check alone: whoever redraws a page keeps it on what says the page is there (scripts/pre-push.sh looks).
 * `program`: the browser asks as a program does too, not as a page load, which gets the landing page's own whoever else has the
 * shell there (worker.ts shellFile). `next`: then this page of it, without a page load, which draws `then`.
 */
const PAGES = {
  "/": { build: "shell", draws: ["home"] },
  "/explore": { build: "landing", draws: ["explore"] },
  // A text too, but the browser loads what people get: the shell's page with the words put in (worker.ts withWords).
  "/docs/what-is-alto": { build: "landing", draws: ["docs"] },
  "/mac": { build: "landing", draws: ["mac"] },
  // The landing page's build: the text, then its Explore.
  "/privacy": { build: "landing", program: true, draws: ["legal"], next: "/explore", then: ["explore"] },
  // Where a stranger is refused, at a link to a file in someone's account: the Discord gate's page (discord-gate.ts).
  // Whoever changes who is refused (wrangler*.jsonc ALTO_DISCORD_GATE) changes this with it: ["shell"] once nobody is.
  "/a/did:web:alto-os.com:apps:canvas/cloud-Deck-deploycheck00000": { draws: ["refused"] },
};
/** Which build a page's HTML is of, by the script it names. */
const buildOf = (html) => (/<script\b[^>]*\bsrc="\/explore\/assets\//.test(html) ? "landing" : "shell");
/** How long an address is asked again: the version before may still answer somewhere, and 15 s wasn't enough once in 135 deploys (ER-3932). */
const ASK_MS = 60_000;
/** The same for a failed answer by the version this deploy put live, for a 5xx that names no version and for a page that names no build. */
const OWN_MS = 15_000;
/** The dashboard version this deploy put live. */
const VERSION = process.env.ALTO_VERSION_ID;
/** Whether a failed answer, whatever its status, is another version's than this deploy's: its Alto-Version alone says so. */
const byAnother = (version) => !!VERSION && !!version && version !== VERSION;
const started = Date.now();
const problems = [];
/** Pages nothing could be said of: this machine or its network was too slow, or the browser didn't start or broke. */
const unsure = [];
const DEADLINE = Number(process.env.ALTO_VERIFY_DEADLINE) || started + 200_000;
/** The page being checked, for a problem found at the deadline. */
let current;
let browser;
const report = () => {
  const summary = { ok: problems.length === 0, problems, ...(unsure.length && { unsure }), browser: !!browser, ms: Date.now() - started };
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

/** `promise`'s value, or `fallback` after `ms`: a page whose main thread hangs answers no Playwright call, timeouts included. */
const within = (ms, promise, fallback) => Promise.race([promise.catch((e) => fallback ?? Promise.reject(e)), new Promise((r) => setTimeout(() => r(fallback), ms))]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** How long another host takes to answer from here, in ms; Infinity when it doesn't in 5 s: then it is the network, not the site. */
const elsewhere = () => {
  const from = Date.now();
  return fetch(process.env.ALTO_VERIFY_ELSEWHERE ?? "https://www.gstatic.com/generate_204", { signal: AbortSignal.timeout(5_000) }).then(() => Date.now() - from, () => Infinity);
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
    // Whose failed answer it is, by the version it names. One that names none is this deploy's when it is a 5xx (a Worker that throws names none).
    const ours = !got.ok && VERSION && got.version ? !byAnother(got.version) : got.status >= 500;
    if (ours || fault === "build-mismatch") own ??= Date.now();
    if (Date.now() + pause > Math.min(first + ASK_MS, (own ?? Infinity) + OWN_MS, DEADLINE - 10_000)) {
      if (got.status || Number.isFinite(await elsewhere())) problem(page, fault, `${url} answered ${words(got)} after ${took}`);
      console.log(`verify ${page}: unsure: ${url} gave no answer after ${took} (${got.error}), and no other host does: this machine's network`);
      unsure.push(`${page} no-network, no other host answered in 5 s`);
      report();
    }
    await wait(pause);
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
// Its path and answer go in the problem, so a real miss says which file.
await Promise.all(
  [...assets].map(([url, { page, type }]) =>
    ask(page, url, (got) => {
      const { pathname } = new URL(url);
      if (!got.ok) return `${byAnother(got.version) ? "not-everywhere-yet" : "asset-missing"} ${pathname} ${got.status || "unreachable"}`;
      return got.type.includes(type) ? undefined : `asset-type ${pathname} ${got.type || "untyped"}`;
    }),
  ),
);
console.log(`verify: ${Object.keys(html).length} page(s) and ${assets.size} file(s) fetched in ${((Date.now() - started) / 1000).toFixed(1)}s`);

// A first visit's page has Home in it (scripts/build/first-home.ts), ten times as large as it is compressed: sent plain, a visitor
// on a slow line sees nothing for seconds longer (AUI-1305). Asked as a browser without a sign-in does; fetch() can't.
const firstVisit = () =>
  new Promise((done) => {
    const headers = { "accept-encoding": "br", "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none" };
    const none = (e) => done({ silent: e.message });
    (SITE.startsWith("http:") ? http : https)
      .get(`${SITE}/`, { headers, signal: AbortSignal.timeout(8_000) }, (res) => {
        const parts = [];
        res.on("data", (part) => parts.push(part));
        res.on("error", none);
        res.on("end", () => {
          if (res.statusCode !== 200) return done({ fault: `answered ${res.statusCode}` });
          if (res.headers["content-encoding"] !== "br") return done({ fault: `is sent ${res.headers["content-encoding"] ?? "plain"}, not as Brotli` });
          try {
            done(brotliDecompressSync(Buffer.concat(parts)).includes("data-first-home") ? {} : { fault: "has no Home in it" });
          } catch {
            done({ fault: "isn't the Brotli it says it is" });
          }
        });
      })
      .on("error", none);
  });
{
  // Any right answer: fine, and no more is asked. No right one and at least two wrong ones: a problem, and the deploy is
  // rolled back. Everything else (no answer, or one wrong and the rest lost): unsure, which passes, with a line that says
  // what came.
  const came = [];
  let right = false;
  for (let tries = 0; tries < 5 && !right; tries++) {
    await wait(1_000 * tries);
    const { fault, silent } = await firstVisit();
    right = !fault && !silent;
    if (!right) came.push({ wrong: !!fault, words: fault ?? `no answer: ${silent}` });
  }
  if (!right) {
    const words = `the page of a first visit ${came.map((c) => c.words).join("; ")}`;
    if (came.filter((c) => c.wrong).length >= 2) problem("/", "first-visit", words);
    console.log(`verify /: unsure: ${words}`);
    unsure.push("/ first-visit");
  }
}

// 2. A browser, signed out (a context of its own per page).
let chromium;
const executablePath = process.env.ALTO_VERIFY_CHROMIUM ?? (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
try {
  ({ chromium } = await import("playwright"));
  browser = await chromium.launch({ executablePath, timeout: 10_000 });
} catch (e) {
  const why = String(e?.message ?? e).split("\n")[0];
  console.log(`verify: no headless browser here (${why}): checked by fetch only.`);
  unsure.push(`every page no-browser, ${why.slice(0, 120)}`);
}

/** How long a page has to draw in one of its loads, when this machine isn't slow. */
const TRY_MS = 16_000;
/** When its loads start, each once the control page beside the one before has drawn. With more time, one more every 10 s; three at once. */
const STARTS = [0, 5_000, 10_000];
/** A control page or another host slower than this: the machine or its network is slow. */
const SLOW_MS = 2_000;
/** The time a slow machine, or a machine of Cloudflare's still on another version, adds to all pages together. */
const PATIENCE_MS = 60_000;
let patience = PATIENCE_MS;
const CONTROL = `<!doctype html><div id="r"></div><script>
let x = 0; for (let i = 0; i < 1e7; i++) x = (x * 31 + i) | 0;
for (let i = 0; i < 3000; i++) r.append(Object.assign(document.createElement("p"), { textContent: i + x }));
r.dataset.control = "drawn";</script>`;

/** The control page once, in a context of its own: `ms` it took, set when it drew; `for()` how long it has taken by now. */
function control() {
  const from = Date.now();
  const c = { ms: undefined, away: undefined, for: () => c.ms ?? Date.now() - from };
  void (async () => {
    const context = await browser.newContext();
    const tab = await context.newPage();
    await tab.setContent(CONTROL);
    await tab.waitForSelector("[data-control]");
    c.ms = Date.now() - from;
    await context.close();
  })().catch(() => {});
  void elsewhere().then((ms) => (c.away = ms));
  c.slow = () => c.for() > SLOW_MS || (c.away ?? Date.now() - from) > SLOW_MS;
  c.words = () => `control page ${c.ms === undefined ? `not drawn after ${c.for()} ms` : `${c.ms} ms`}, another host ${c.away === undefined ? "no answer yet" : c.away === Infinity ? "no answer" : `${c.away} ms`}`;
  return c;
}

/**
 * One signed-out load of `page` in a fresh context, which goes on until it passed, failed for good (it threw) or
 * `stop()`. What it came to is in the object it returns at once: `state` ("opening", "loading", "loaded", "drawn",
 * "passed", "failed"), what it threw, `silent` since when the page answers nothing, and `lagged`, its built files that
 * a machine of another version didn't have (the page loads itself again then, entry-retry.ts).
 */
function load(page, n) {
  const { program, draws, next, then } = PAGES[page];
  const from = Date.now();
  const l = { n, state: "opening", thrown: [], lagged: 0, silent: undefined, notes: [], ended: false };
  let context;
  let tab;
  const bad = [];
  const consoleErrors = [];
  const drawn = async (names) => {
    while (!l.ended) {
      const asked = Date.now();
      const there = await within(2_000, tab.evaluate((names) => names.some((name) => document.querySelector(`[data-deploy-check="${name}"]`)), names).catch(() => false), undefined);
      l.silent = there === undefined ? (l.silent ?? asked) : undefined;
      if (there) return true;
      // It threw and drew nothing 2 s later: it won't.
      if (l.thrown.length && Date.now() - l.threwAt > 2_000) return false;
      await wait(200);
    }
    return false;
  };
  const run = async () => {
    context = await browser.newContext();
    // What it meets is in this log: the shell's own error report would count the check as a visitor.
    await context.route("**/api/guest-error-reports", (route) => route.fulfill({ status: 202 }));
    if (program)
      await context.route(SITE + page, async (route) => {
        const asked = await route.fetch({ headers: { ...route.request().headers(), "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" } }).catch(() => undefined);
        await (asked ? route.fulfill({ response: asked }) : route.abort()).catch(() => {});
      });
    tab = await context.newPage();
    tab.on("pageerror", (e) => ((l.threwAt ??= Date.now()), l.thrown.push(String(e?.message ?? e).split("\n")[0].slice(0, 200))));
    tab.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text().split("\n")[0].slice(0, 200)));
    tab.on("requestfailed", (r) => bad.push(`${r.url()} ${r.failure()?.errorText ?? "failed"}`));
    tab.on("response", (r) => {
      if (r.status() < 400) return;
      const version = r.headers()["alto-version"];
      bad.push(`${r.url()} ${r.status()}${version ? ` (version ${version})` : ""}`);
      if (/\/assets\//.test(new URL(r.url()).pathname) && byAnother(version)) l.lagged++;
    });
    l.state = "loading";
    await tab.goto(SITE + page, { waitUntil: "commit", timeout: 0 });
    l.state = "loaded";
    l.went = true;
    if (!(await drawn(draws))) return;
    if (next) {
      await tab.evaluate((to) => void (history.pushState(null, "", to), dispatchEvent(new PopStateEvent("popstate"))), next);
      if (!(await drawn(then))) return;
    }
    l.state = "drawn";
    // What throws a moment after the first render.
    await wait(1_000);
    if (!l.thrown.length) l.state = "passed";
  };
  l.done = run()
    .catch((e) => l.ended || l.notes.push(String(e?.message ?? e).split("\n")[0]))
    .then(() => {
      l.ms = Date.now() - from;
      if (l.state !== "passed" && !l.ended) l.state = "failed";
    });
  /** What it saw, for the log, and its end. */
  l.end = async (say) => {
    if (l.ended) return;
    l.ended = true;
    if (say) {
      const seen = tab && (await within(2_000, tab.evaluate(() => ({ state: document.readyState, elements: document.querySelectorAll("*").length, root: document.querySelector("#root")?.innerHTML.length ?? -1, build: document.querySelector('meta[name="alto-build"]')?.content })).catch(() => undefined), undefined));
      const shot = join(tmpdir(), `verify-live-${(process.env.ALTO_DEPLOY_SHA ?? "page").slice(0, 8)}-${page.replace(/\W+/g, "") || "home"}-${n}.png`);
      const taken = seen && (await within(2_000, tab.screenshot({ path: shot, timeout: 2_000 }).then(() => true), false));
      say(`load ${n}: ${l.state} after ${((l.ms ?? Date.now() - from) / 1000).toFixed(1)} s${l.silent ? `, no answer from the page for ${((Date.now() - l.silent) / 1000).toFixed(1)} s` : ""}; saw ${seen ? JSON.stringify(seen) : "nothing"}${taken ? `; screenshot ${shot}` : ""}`);
      for (const [what, list] of [["threw", l.thrown], ["console", consoleErrors], ["request", bad], ["note", l.notes]]) for (const w of new Set(list)) say(`load ${n}: ${what}: ${w}`);
    } else if (l.lagged) console.log(`verify ${page}: drew, though ${l.lagged} request(s) for built files met a machine on another version`);
    void context?.close().catch(() => {});
  };
  return l;
}

/** Whether the check goes on after `page`: it loads and draws. Else what is wrong is in `problems`, or in `unsure` when that can't be told. */
async function look(page) {
  const from = Date.now();
  const say = (words) => console.log(`verify ${page}: ${words}`);
  const loads = [];
  const controls = [];
  let end = from + TRY_MS;
  let longer = false;
  const starts = [...STARTS];
  for (;;) {
    const at = Date.now() - from;
    // Never one more on a machine that hasn't drawn the last control page yet: it would only slow the others.
    if (starts.length && (!controls.length || controls.at(-1).ms !== undefined) && (at >= starts[0] || loads.every((l) => l.state === "failed"))) {
      starts.shift();
      if (loads.length >= STARTS.length) void loads.at(-STARTS.length).end(say);
      loads.push(load(page, loads.length + 1));
      controls.push(control());
      if (longer) starts.push(at + 10_000);
    }
    const good = loads.find((l) => l.state === "passed");
    const threw = loads.filter((l) => l.state === "failed" && l.thrown.length);
    const late = Date.now() >= end;
    if (late && !longer && (controls.some((c) => c.slow()) || loads.some((l) => l.lagged)) && patience > 0) {
      longer = true;
      end = Math.min(Date.now() + patience, DEADLINE - 10_000);
      starts.push(at);
      say(`not drawn in ${TRY_MS / 1000} s, but ${loads.some((l) => l.lagged) ? "some of its files came from another version" : `this machine or its network is slow (${controls.map((c) => c.words()).join("; ")})`}: ${Math.round((end - Date.now()) / 1000)} s more`);
      continue;
    }
    if (!good && threw.length < 2 && !late) {
      await wait(100);
      continue;
    }
    if (longer) patience -= Date.now() - from - TRY_MS;
    const quiet = good && loads.length === 1;
    const last = controls.at(-1);
    if (!quiet) for (const [i, c] of controls.entries()) say(`load ${i + 1} beside: ${c.words()}`);
    if (!quiet) say(`load average here ${loadavg().map((n) => n.toFixed(1)).join(" ")} (a container's own, not its host's)`);
    await Promise.all(loads.map((l) => l.end(quiet || l === good ? undefined : say)));
    if (good) {
      if (!quiet) say(`passed at load ${good.n}`);
      return true;
    }
    const wrong = (code) => {
      problems.push(`${page} ${code}`);
      return false;
    };
    if (threw.length >= 2) return wrong(`page-error x${threw.at(-1).thrown.length}`);
    // The last control may only just have begun: the one before it counts then.
    const knows = controls.some((c, i) => c.ms !== undefined && c.away !== Infinity && i >= controls.length - 2);
    if (!knows) {
      say(`unsure: neither it nor the control page (${last.words()}) worked: this machine or its network`);
      unsure.push(`${page} slow-machine, ${last.words()}`);
      return false;
    }
    if (loads.some((l) => l.silent)) return wrong("hung");
    if (!loads.some((l) => l.went)) return wrong("load-failed");
    return wrong(loads.some((l) => l.lagged) ? "blank not-everywhere-yet" : "blank");
  }
}

// The whole check ends at DEADLINE (the timer above prints the summary then). A browser that breaks says nothing of the site.
if (browser) {
  try {
    for (const page of Object.keys(PAGES)) {
      current = page;
      if (!(await look(page))) break;
    }
  } catch (e) {
    console.log(`verify ${current}: the browser broke: ${String(e?.message ?? e).split("\n")[0]}`);
    unsure.push(`${current} browser-error`);
  }
  await within(3_000, browser.close(), undefined);
}
report();
