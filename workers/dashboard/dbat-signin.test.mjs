// node --test workers/dashboard/dbat-signin.test.mjs
// The host's sign-in for another site's shell (dbat.ts signin), as the shell's Connect reaches it: the whole tab,
// navigated from the shell's site. That visit sets the broker cookie, so the broker framed in the shell has one to use;
// a frame or a POST from another site changes nothing.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

const HOST = "https://home.example";
const SHELL = "https://shell.example";
const CLIENT = `${SHELL}/oauth-client.json`;
let vite;
let dbatRoute;
let syncBrokerCookie;
before(async () => {
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false } });
  ({ dbatRoute, syncBrokerCookie } = await vite.ssrLoadModule(new URL("./dbat.ts", import.meta.url).pathname));
});
after(() => vite?.close());

function deps() {
  const opened = [];
  return {
    opened,
    deps: {
      sandboxes: [],
      session: async () => ({ session: { accessToken: "at", sid: "ses_1" }, setCookies: [] }),
      fetch: async () => Response.json({ client_id: CLIENT, client_name: "Shell", redirect_uris: [`${SHELL}/accounts`] }),
      cloud: {
        dbatOpen: async (_at, sid) => (opened.push(sid), "b1.c2ltb24.tag.1.secret"),
        dbatClose: async () => {},
        dbatApproved: async () => true,
      },
    },
  };
}

const crossSite = (dest) => ({ "sec-fetch-site": "cross-site", "sec-fetch-dest": dest, "sec-fetch-mode": "navigate" });

test("Connect's visit, navigated from the shell's site, sets the broker cookie and goes back to the shell", async () => {
  const { deps: d, opened } = deps();
  const url = `${HOST}/dbat/signin?${new URLSearchParams({ client_id: CLIENT, redirect_uri: `${SHELL}/accounts` })}`;
  const res = await dbatRoute(new Request(url, { headers: crossSite("document") }), d);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), `${SHELL}/accounts`);
  assert.deepEqual(opened, ["ses_1"]);
  assert.match(res.headers.get("set-cookie") ?? "", /__Host-dbat_session=b1\./);
});

test("a frame or a POST from another site neither sets nor ends the broker cookie", async () => {
  const { deps: d, opened } = deps();
  const closed = [];
  d.cloud.dbatClose = async (v) => void closed.push(v);
  const at = (headers, method = "GET") => new Request(`${HOST}/`, { method, headers: { ...headers, cookie: "__Host-dbat_session=b1.c2ltb24.tag.1.secret" } });
  assert.deepEqual(await syncBrokerCookie(at(crossSite("iframe")), { accessToken: "at", sid: "ses_1" }, d.cloud), []);
  assert.deepEqual(await syncBrokerCookie(at(crossSite("document"), "POST"), null, d.cloud), []);
  assert.deepEqual([opened, closed], [[], []]);
});
