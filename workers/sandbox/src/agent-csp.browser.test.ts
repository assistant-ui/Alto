// node --test workers/sandbox/src/agent-csp.browser.test.ts (needs Playwright's Chromium and WebKit)
// An app's own Content-Security-Policy can't turn the agent off (inject.ts withAgent): under each strict form of it, a
// page served as the service worker serves it runs the agent first and then the app's own script, in a frame of the
// parent its origin was made for; and in a frame of any other parent the agent stops it before the app runs.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { chromium, webkit, type Browser } from "playwright";
import { agentSource, withAgent } from "./inject.ts";

const APP_NONCE = "appnonce123";
const app = (head: string) => `<!doctype html><html><head>${head}<title>t</title></head><body>app</body></html>`;

/** Each case: the app's page and the CSP headers it sends (each one a header of its own). */
const CASES: Record<string, { html: string; csp: string[] }> = {
  "script-src 'self'": { html: app(`<script src="/app.js"></script>`), csp: ["script-src 'self'"] },
  "default-src 'self' only": { html: app(`<script src="/app.js"></script>`), csp: ["default-src 'self'"] },
  "the app's own nonce": { html: app(`<script nonce="${APP_NONCE}" src="/app.js"></script>`), csp: [`script-src 'nonce-${APP_NONCE}'`] },
  "'strict-dynamic'": { html: app(`<script nonce="${APP_NONCE}" src="/app.js"></script>`), csp: [`script-src 'nonce-${APP_NONCE}' 'strict-dynamic' 'unsafe-inline' https:`] },
  "a <meta> policy": {
    html: `<!doctype html><html><meta http-equiv="Content-Security-Policy" content="script-src 'self'"><head><script src="/app.js"></script></head></html>`,
    csp: [],
  },
  "two policies": { html: app(`<script src="/app.js"></script>`), csp: ["default-src 'self'", "script-src 'self' 'unsafe-eval'; object-src 'none'"] },
  "'unsafe-inline'": { html: app(`<script>parent.postMessage({ type: "app-inline" }, "*")</script><script src="/app.js"></script>`), csp: ["script-src 'self' 'unsafe-inline'"] },
};

const servers: Server[] = [];
const listen = async (handle: (path: string, res: import("node:http").ServerResponse) => void) => {
  const server = createServer((req, res) => handle(new URL(req.url!, "http://x").pathname + new URL(req.url!, "http://x").search, res));
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

let appOrigin = "";
let shell = "";
let attacker = "";
let browsers: [string, Browser][] = [];

before(async () => {
  // The parent's page: frames the app's page and keeps what it says.
  const parentPage = (path: string, res: import("node:http").ServerResponse) => {
    const q = new URLSearchParams(path.split("?")[1]);
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><script>window.msgs=[];addEventListener("message",e=>msgs.push(e.data&&e.data.type))</script><iframe src="${appOrigin}/page?${q}"></iframe>`);
  };
  shell = await listen(parentPage);
  attacker = await listen(parentPage);
  appOrigin = await listen((path, res) => {
    if (path === "/app.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end(`parent.postMessage({ type: "app-ran", agent: window["appos:parent"] ?? null }, "*");`);
      return;
    }
    const q = new URLSearchParams(path.split("?")[1]);
    const c = CASES[q.get("case") ?? ""];
    if (!path.startsWith("/page?") || !c) {
      res.writeHead(404).end();
      return;
    }
    const headers: Record<string, string> = { "content-type": "text/html" };
    c.csp.forEach((v, i) => (headers[`${i % 2 ? "content-security-policy" : "Content-Security-Policy"}`] = v));
    // As the service worker serves it, for the origin made for `shell`; "control" keeps the app's policies unchanged.
    const page = withAgent(c.html, "text/html", headers, { source: agentSource(shell) });
    const policies = q.get("control") ? c.csp : Object.entries(page.headers).filter(([k]) => k.toLowerCase() === "content-security-policy").map(([, v]) => v);
    // Each policy its own header line.
    res.writeHead(200, ["content-type", "text/html", ...policies.flatMap((v) => ["Content-Security-Policy", v])]);
    res.end(page.html);
  });
  for (const [name, type] of [["chromium", chromium], ["webkit", webkit]] as const) browsers.push([name, await type.launch()]);
});

after(async () => {
  for (const [, b] of browsers) await b.close();
  for (const s of servers) s.close();
});

/** What the parent at `parent` heard from the app's page for case `c` within a moment. */
async function heard(browser: Browser, parent: string, c: string, control = false): Promise<string[]> {
  const page = await browser.newPage();
  try {
    await page.goto(`${parent}/?case=${encodeURIComponent(c)}${control ? "&control=1" : ""}`, { waitUntil: "commit" });
    await page.waitForFunction(() => (window as unknown as { msgs: string[] }).msgs.includes("app-ran") || (window as unknown as { msgs: string[] }).msgs.includes("appos:empty"), undefined, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    return await page.evaluate(() => (window as unknown as { msgs: string[] }).msgs);
  } finally {
    await page.close();
  }
}

for (const c of Object.keys(CASES)) {
  test(`${c}: the agent runs, then the app; another parent is stopped`, async () => {
    for (const [name, browser] of browsers) {
      const ok = await heard(browser, shell, c);
      assert.ok(ok.includes("appos:location"), `${name}: the agent ran (${ok})`);
      assert.ok(ok.includes("app-ran"), `${name}: the app ran (${ok})`);
      if (c === "'unsafe-inline'") assert.ok(ok.includes("app-inline"), `${name}: the app's inline script ran (${ok})`);
      const stopped = await heard(browser, attacker, c);
      assert.ok(stopped.includes("appos:empty"), `${name}: stopped under another parent (${stopped})`);
      assert.ok(!stopped.includes("app-ran"), `${name}: the app didn't run under another parent (${stopped})`);
    }
  });
}

test("control: the app's policy as it was refuses the agent, and the app runs under any parent", async () => {
  for (const [name, browser] of browsers) {
    const msgs = await heard(browser, attacker, "script-src 'self'", true);
    assert.ok(msgs.includes("app-ran") && !msgs.includes("appos:empty") && !msgs.includes("appos:location"), `${name}: ${msgs}`);
  }
});
