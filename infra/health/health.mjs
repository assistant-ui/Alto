#!/usr/bin/env node
// Whether alto-os.com works for a visitor: every 10 minutes Home, a docs page and an app are loaded as somebody signed
// out loads them, in a headless Chromium of its own container (compose.yaml), whatever version is live. It is apart
// from deploys: it holds none and changes nothing. nomOS's Alto alarm asks every minute, without a browser, whether the
// page, the sign-in and the files answer; this one sees a page that answers and stays empty.
//
// A page is broken when a person sees nothing of it for SHOWN_MS. One that is broken is loaded again a minute later in
// a new browser, and only when it is again is it said, once, in health.log, which nomOS's error sources read:
//   2026-12-29T16:00:00.000Z alto health: Home doesn't show for a visitor (nothing in 20 s; https://alto-os.com/)
// and the same after "over: " once it shows again. While another host doesn't answer either, it's the network here, and
// nothing is said. Each round that ran, that one too, writes health.json: when the check itself can't run (no Chromium, a
// stopped container) the file gets old, and the deploy runner's watchdog on the Mac says so.
// `node health.mjs --once` runs one round and says what it saw.
//
// Which browser sees what. Each look says in its own profile what it allows, since a browser's own default differs
// (Chrome allows third-party cookies; Debian's Chromium, which this container has, and Chrome's Incognito block them),
// and it is started as people have it, with third-party storage partitioned, which Playwright turns off by itself
// (browser.mjs `asPeopleHaveIt`). The app is looked at twice: by the ordinary visitor, who allows third-party cookies,
// and by one who blocks them, as many people do. For both it shows when its own page has something to see, once the
// sandbox's script in it says it painted (browser.mjs `drew`): the boot page before it in the same frame, with its
// "Checking signature…" or "Could not load app: …", is no app. (Dec 29: with partitioning off, no app opened for the
// one who blocks them, which looked like a fault of Alto's and was the test browser's.)
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { APP_HOST, appFrame, asPeopleHaveIt, drew as showsSomething } from "./browser.mjs";

const SITE = process.env.SITE ?? "https://alto-os.com";
const LOGS = process.env.LOG_DIR ?? "/logs";
const EVERY_MS = 10 * 60_000;
const AGAIN_MS = Number(process.env.AGAIN_MS ?? 60_000);
const SHOWN_MS = Number(process.env.SHOWN_MS ?? 20_000);
/** The shell drew: Home in the page itself is there without it, and does nothing. */
const shell = (tab) => tab.evaluate(() => !!document.querySelector("#root")?.innerText.trim());
/** The app's own page said it painted (heard below) and has something to see. */
const drew = async (tab) => {
  if (!(await tab.evaluate(() => !!window.appSaid?.painted))) return false;
  const app = appFrame(tab);
  return !!app && (await app.evaluate(showsSomething));
};
const APP = "/a/did:web:alto-os.com:apps:canvas";
/** Each page a visitor opens, and whether it shows. `blocked`: with third-party cookies blocked. */
const PAGES = {
  Home: { path: "/", shows: shell },
  "a docs page": { path: "/docs/what-is-alto", shows: (tab) => tab.evaluate(() => document.body.innerText.trim().length > 200) },
  "an app": { path: APP, shows: drew },
  "an app with third-party cookies blocked": { path: APP, blocked: true, shows: drew },
};
const once = process.argv.includes("--once");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** `promise`'s value, or undefined after `ms` or when it fails: a page that hangs answers nothing. */
const within = (ms, promise) => Promise.race([promise.catch(() => undefined), wait(ms)]);

/** Loads `names` at once, each in a browser and profile of its own; answers what is wrong with each that didn't show. */
async function look(names) {
  const found = await Promise.all(
    names.map(async (name) => {
      const { path, shows, blocked } = PAGES[name];
      const profile = mkdtempSync(join(tmpdir(), "alto-health-"));
      mkdirSync(join(profile, "Default"));
      writeFileSync(join(profile, "Default/Preferences"), JSON.stringify({ profile: { cookie_controls_mode: blocked ? 1 : 0, block_third_party_cookies: !!blocked } }));
      const context = await chromium.launchPersistentContext(profile, await asPeopleHaveIt(chromium, { executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium", timeout: 30_000, reducedMotion: "reduce" }));
      try {
        // The shell's own error report would count this as a visitor.
        await context.route("**/api/guest-error-reports", (route) => route.fulfill({ status: 202 }));
        await context.addInitScript((apps) => {
          if (window !== top) return;
          window.appSaid = {};
          addEventListener("message", (e) => {
            if (new RegExp(apps).test(new URL(e.origin).hostname) && e.data?.type === "alto:painted") window.appSaid.painted = true;
          });
        }, APP_HOST.source);
        const tab = await context.newPage();
        const from = Date.now();
        let status;
        tab.goto(SITE + path, { waitUntil: "commit", timeout: SHOWN_MS }).then((r) => (status = r?.status()), () => {});
        while (Date.now() - from < SHOWN_MS) {
          if (await within(3_000, shows(tab))) {
            if (once) console.log(`${name}: shows after ${((Date.now() - from) / 1000).toFixed(1)} s`);
            return [];
          }
          await wait(200);
        }
        return [[name, `${status === undefined ? "no answer" : status >= 400 ? `answered ${status}` : "nothing"} in ${SHOWN_MS / 1000} s`]];
      } finally {
        await within(5_000, context.close());
        rmSync(profile, { recursive: true, force: true });
      }
    }),
  );
  return Object.fromEntries(found.flat());
}
const elsewhere = () => fetch(process.env.ELSEWHERE ?? "https://www.gstatic.com/generate_204", { signal: AbortSignal.timeout(5_000) }).then(() => true, () => false);

const STATE = join(LOGS, "health.json");
/** The pages said to be broken, by name, each with its line: kept, so a restart neither says it twice nor forgets that it's over. */
let said = {};
try {
  said = JSON.parse(readFileSync(STATE, "utf8"));
} catch {}
const say = (line) => {
  const text = `${new Date().toISOString()} ${line}`;
  console.log(text);
  if (!once) appendFileSync(join(LOGS, "health.log"), `${text}\n`);
};

async function round() {
  const names = Object.keys(PAGES);
  let broken = await look(names);
  if (Object.keys(broken).length) {
    if (once) console.log("Not shown:", broken, `again in ${AGAIN_MS / 1000} s`);
    await wait(AGAIN_MS);
    broken = await look(Object.keys(broken));
    if (Object.keys(broken).length && !(await elsewhere())) return console.log(`${new Date().toISOString()} no other host answers either: nothing said`);
  }
  for (const name of names) {
    if (broken[name] && !said[name]) say((said[name] = `alto health: ${name} doesn't show for a visitor (${broken[name]}; ${SITE}${PAGES[name].path})`));
    else if (!broken[name] && said[name]) {
      say(`over: ${said[name]}`);
      delete said[name];
    }
  }
}

if (once) await round();
else
  for (;;) {
    const from = Date.now();
    try {
      await round();
      writeFileSync(STATE, JSON.stringify(said));
    } catch (e) {
      // Chromium not starting says nothing of the site: health.json stays as it was, and its age says it.
      console.log(`${new Date().toISOString()} this round didn't run: ${e.message.split("\n")[0]}`);
    }
    await wait(Math.max(0, from + EVERY_MS - Date.now()));
  }
