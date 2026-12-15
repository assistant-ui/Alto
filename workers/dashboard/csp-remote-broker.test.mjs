// node --test workers/dashboard/csp-remote-broker.test.mjs (Playwright's Chromium: `pnpm exec playwright install chromium` once)
// The shell's CSP (csp.ts) against a real remote host: another host's DBAT broker (/dbat/frame) loads in the shell's
// page and speaks, and no other page of that host does. HOST is a live appOS host (nomOS); it's on a private network
// there, so the page is granted Local Network Access, as the person grants it from the shell's Connect sheet.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

const HOST = process.env.REMOTE_HOST ?? "https://home.simonfarshid.com";
const SHELL = "https://appos.example";

let browser;
let policy;
before(async () => {
  const vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false } });
  try {
    const { csp } = await vite.ssrLoadModule(new URL("./csp.ts", import.meta.url).pathname);
    policy = csp("https://*.apps.example", undefined, `${SHELL}/dbat/frame`);
  } finally {
    await vite.close();
  }
  browser = await chromium.launch();
});
after(() => browser?.close());

/** What a frame of `src` in the shell's page says within a few seconds, and whether the CSP refused it. */
async function frame(src) {
  const ctx = await browser.newContext();
  await ctx.grantPermissions(["local-network-access"], { origin: SHELL });
  const page = await ctx.newPage();
  await page.route(`${SHELL}/`, (r) => r.fulfill({ contentType: "text/html", headers: { "content-security-policy": policy }, body: "<!doctype html><body></body>" }));
  await page.goto(`${SHELL}/`);
  try {
    return await page.evaluate(
      (src) =>
        new Promise((done) => {
          const out = { said: [], refused: false };
          document.addEventListener("securitypolicyviolation", (e) => {
            if (e.effectiveDirective === "frame-src") out.refused = true;
          });
          addEventListener("message", (e) => e.origin === new URL(src).origin && out.said.push(e.data?.type));
          const f = document.createElement("iframe");
          f.src = src;
          document.body.append(f);
          setTimeout(() => done(out), 6000);
        }),
      src,
    );
  } finally {
    await ctx.close();
  }
}

test("another host's broker loads in the shell's page and speaks", async () => {
  const r = await frame(`${HOST}/dbat/frame`);
  assert.equal(r.refused, false);
  assert.ok(r.said.includes("dbat:ready"), `said ${JSON.stringify(r.said)}`);
});

test("no other page of that host may be framed", async () => {
  for (const path of ["/", "/dbat/frame/x", "/dbat/signin"]) {
    const r = await frame(`${HOST}${path}`);
    assert.equal(r.refused, true, path);
  }
});
