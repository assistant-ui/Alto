// node --test workers/dashboard/dbat-mint.test.mjs
// The broker's token route in this host's own shell (dbat.ts mint): each token names the sign-in its request carries
// (`current`), and only a definite answer counts. A sign-in that couldn't be resolved (it threw, or accounts couldn't
// renew it: `unsure`) fails that token alone, retryably (503), and the cloud is never asked, so nothing ends.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

const HOST = "https://appos.example";
let vite;
let dbatRoute;
let broker;
before(async () => {
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false } });
  ({ dbatRoute } = await vite.ssrLoadModule(new URL("./dbat.ts", import.meta.url).pathname));
  const { openBroker } = await vite.ssrLoadModule(new URL("../cloud/dbat-record.ts", import.meta.url).pathname);
  broker = await openBroker(() => ({ open: () => {} }), "simon", "ses_1");
});
after(() => vite?.close());

function deps(session) {
  const minted = [];
  return {
    minted,
    deps: {
      sandboxes: [],
      session,
      cloud: {
        dbatMint: async (input) => (minted.push(input), { ok: true, token: "t", expires_in: 600, refresh: "r1.x.y.z" }),
        dbatOpen: async () => undefined,
      },
    },
  };
}

const ask = (d) =>
  dbatRoute(
    new Request(`${HOST}/dbat/refresh`, {
      method: "POST",
      headers: { "x-dbat": "1", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie: `__Host-dbat_session=${broker}` },
      body: JSON.stringify({ client_id: `${HOST}/oauth-client.json`, origin: HOST }),
    }),
    d,
  );

test("a sign-in that couldn't be resolved fails this token alone, retryably, and ends nothing", async () => {
  for (const session of [async () => { throw new Error("accounts down"); }, async () => ({ session: null, setCookies: [], unsure: true })]) {
    const { deps: d, minted } = deps(session);
    const res = await ask(d);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: "temporarily_unavailable" });
    assert.equal(minted.length, 0, "the cloud isn't asked, so no sign-in ends");
  }
});

test("a definite answer is the token's: the request's own sign-in, or none", async () => {
  const signedIn = deps(async () => ({ session: { accessToken: "at", sid: "ses_1" }, setCookies: [] }));
  assert.equal((await ask(signedIn.deps)).status, 200);
  assert.equal(signedIn.minted[0].current, "ses_1");
  const signedOut = deps(async () => ({ session: null, setCookies: [] }));
  await ask(signedOut.deps);
  assert.equal(signedOut.minted[0].current, null);
});
