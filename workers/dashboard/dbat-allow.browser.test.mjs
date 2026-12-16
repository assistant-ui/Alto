// node --test workers/dashboard/dbat-allow.browser.test.mjs (needs Playwright's Chromium and WebKit)
// A host's broker framed in another site's shell, as the shell frames it right after connecting the host (dbat.ts
// takeConnectReturn): in WebKit, which keeps a cross-site frame's cookies until the person allows it, it asks for its
// Allow tap at once (onAllowNeeded), so the shell's Allow sheet is part of connecting; in Chromium, which lets them
// through, it asks nothing and goes straight to the host's answer. The host is this repo's own DBAT routes (dbat.ts),
// the shell page uses appos-host's unstable_dbatBroker, each on its own site (localhost and 127.0.0.1).
import assert from "node:assert/strict";
import { createServer as httpServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium, webkit } from "playwright";
import { createServer } from "vite";

const root = new URL("../../", import.meta.url).pathname;
let vite;
const servers = [];
let host = "";
let shell = "";

const listen = async (hostname, handle) => {
  const server = httpServer(handle);
  servers.push(server);
  await new Promise((done) => server.listen(0, hostname, done));
  return `http://${hostname === "127.0.0.1" ? "127.0.0.1" : "localhost"}:${server.address().port}`;
};

before(async () => {
  vite = await createServer({ root, configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false }, appType: "custom" });
  const { dbatRoute } = await vite.ssrLoadModule(new URL("./dbat.ts", import.meta.url).pathname);
  shell = await listen("127.0.0.1", (req, res) => {
    if (req.url === "/") {
      res.setHeader("content-type", "text/html");
      return res.end(`<!doctype html><body><script type="module">
import { unstable_dbatBroker } from "/packages/appos-host/src/dbat.ts";
const said = (word) => console.log("said " + word);
unstable_dbatBroker({ host: ${JSON.stringify(host)}, clientId: "/oauth-client.json", redirectUri: "/accounts",
  onAllowNeeded: (on) => said(on ? "allow-needed" : "allow-done"), onSignInRequired: said, onReady: () => said("ready") });
</script></body>`);
    }
    vite.middlewares(req, res);
  });
  const deps = {
    sandboxes: [],
    // A frame in another site's page carries no sign-in.
    session: async () => ({ session: null, setCookies: [] }),
    fetch: async () => Response.json({ client_id: `${shell}/oauth-client.json`, client_name: "Shell", redirect_uris: [`${shell}/accounts`] }),
    cloud: { dbatMint: async () => ({ ok: false, error: "login_required" }) },
  };
  host = await listen("localhost", async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks);
    const r = (await dbatRoute(new Request(new URL(req.url, host), { method: req.method, headers, body }), deps)) ?? new Response("no", { status: 404 });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
});
after(async () => {
  await vite?.close();
  for (const s of servers) s.close();
});

/** What the shell's broker first said beyond "no tap wanted" (which its dbat:ready says too): its Allow tap wanted, or the host's own answer. */
async function firstWord(type) {
  const browser = await type.launch();
  try {
    const page = await browser.newPage();
    const word = new Promise((done) => page.on("console", (m) => m.text().startsWith("said ") && m.text() !== "said allow-done" && done(m.text().slice(5))));
    await page.goto(shell);
    return await Promise.race([word, new Promise((done) => setTimeout(() => done("nothing"), 15_000))]);
  } finally {
    await browser.close();
  }
}

test("WebKit: the broker framed right after connecting asks for its Allow tap at once", { timeout: 60_000 }, async () => {
  assert.equal(await firstWord(webkit), "allow-needed");
});

test("Chromium: no Allow tap; the host answers straight away (here: sign in there)", { timeout: 60_000 }, async () => {
  assert.equal(await firstWord(chromium), "login_required");
});
