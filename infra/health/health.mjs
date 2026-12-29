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
// stopped container) the file gets old, and the deploy runner's watchdog on the Mac (infra/deploy-runner/watch.mjs) says so.
// `node health.mjs --once` runs one round and says what it saw.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const SITE = process.env.SITE ?? "https://alto-os.com";
const LOGS = process.env.LOG_DIR ?? "/logs";
const EVERY_MS = 10 * 60_000;
const AGAIN_MS = Number(process.env.AGAIN_MS ?? 60_000);
const SHOWN_MS = Number(process.env.SHOWN_MS ?? 20_000);
/** The shell drew: Home in the page itself (scripts/build/first-home.ts) is there without it, and does nothing. */
const shell = (tab) => tab.evaluate(() => !!document.querySelector("#root")?.innerText.trim());
/** Each page a visitor opens, and whether it shows. */
const PAGES = {
  Home: { path: "/", shows: shell },
  "a docs page": { path: "/docs/what-is-alto", shows: (tab) => tab.evaluate(() => document.body.innerText.trim().length > 200) },
  "an app": {
    path: "/a/did:web:alto-os.com:apps:canvas",
    shows: async (tab) => {
      const app = tab.frames().find((f) => /\.apps\.auiusercontent\.com$/.test(new URL(f.url() || "about:blank", SITE).hostname));
      return !!app && (await app.evaluate(() => !!document.body.innerText.trim()));
    },
  },
};
const once = process.argv.includes("--once");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** `promise`'s value, or undefined after `ms` or when it fails: a page that hangs answers nothing. */
const within = (ms, promise) => Promise.race([promise.catch(() => undefined), wait(ms)]);

/** Loads `names` at once, each in a context of its own; answers what is wrong with each that didn't show. */
async function look(names) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium", timeout: 30_000 });
  try {
    const found = await Promise.all(
      names.map(async (name) => {
        const { path, shows } = PAGES[name];
        const context = await browser.newContext({ reducedMotion: "reduce" });
        // The shell's own error report would count this as a visitor.
        await context.route("**/api/guest-error-reports", (route) => route.fulfill({ status: 202 }));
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
      }),
    );
    return Object.fromEntries(found.flat());
  } finally {
    await within(5_000, browser.close());
  }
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
