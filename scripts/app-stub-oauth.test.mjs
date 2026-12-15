// node --test scripts/app-stub-oauth.test.mjs
// Host-owned sign-in's file side, the runtime (workers/cloud/runtime.ts) as the cloud wraps a backend, on Mail through
// app-stub (the stub is the host, workers/cloud/oauth-signin.ts's rules) against a fake Google in this process: the
// owner's client bound to its token URL, the flow once and with its cookie, the code redeemed with the verifier, a
// refresh under a minute (one at a time, the rotated refresh token kept), invalid_grant and a missing scope signed out.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { startStub } from "./app-stub.mjs";

const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const GMAIL = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  scopes: [SCOPE],
  params: { access_type: "offline", prompt: "consent" },
  clientId: "GOOGLE_CLIENT_ID",
  clientSecret: "GOOGLE_CLIENT_SECRET",
};

// ---- Fake Google, for the stub's runtime (Node's fetch)
const google = {
  codes: new Map(),
  calls: [],
  access: new Set(),
  /** What the next token answers carry. */
  scope: SCOPE,
  expiresIn: 3600,
  refresh: (n) => ({ access_token: `at-r${n}`, refresh_token: `rt-${n + 1}`, expires_in: 61 }),
};
const j = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const real = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : (input.url ?? String(input)));
  if (url.href === GMAIL.token) {
    const f = Object.fromEntries(new URLSearchParams(String(init.body)));
    google.calls.push(f);
    if (f.client_id !== "owner-id" || f.client_secret !== "owner-secret") return j(401, { error: "invalid_client" });
    if (f.grant_type === "refresh_token") {
      const n = google.calls.filter((c) => c.grant_type === "refresh_token").length;
      const answer = google.refresh(n, f);
      if (answer.access_token) google.access.add(answer.access_token);
      return j(answer.error ? 400 : 200, answer);
    }
    const c = google.codes.get(f.code);
    google.codes.delete(f.code);
    if (!c || createHash("sha256").update(f.code_verifier ?? "").digest("base64url") !== c.challenge || f.redirect_uri !== c.redirect) return j(400, { error: "invalid_grant" });
    const access = `at-${randomBytes(6).toString("hex")}`;
    google.access.add(access);
    return j(200, { access_token: access, refresh_token: "rt-1", expires_in: google.expiresIn, scope: google.scope });
  }
  if (url.href === GMAIL.revoke) return j(200, {});
  if (url.hostname === "gmail.googleapis.com") {
    const token = new Headers(init.headers).get("authorization")?.replace("Bearer ", "");
    if (!google.access.has(token)) return j(401, {});
    if (url.pathname.endsWith("/profile")) return j(200, { emailAddress: "simon@example.com" });
    return j(200, {});
  }
  return real(input, init);
};

let stub;
before(async () => {
  stub = await startStub("mail", { env: {} });
});
after(() => stub?.close());

const oauth = async (op, client = GMAIL, input) => {
  const res = await real(`${stub.url}/__appos/actor/stub/_oauth`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, client, ...(input ? { input } : {}) }) });
  return { status: res.status, body: await res.json() };
};
const rpc = async (method) => (await (await real(`${stub.url}/__appos/actor/stub/_rpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method, args: [] }) })).json()).result;

/** One sign-in, as the browser makes it: /start (its cookie), Google's code, the callback with the cookie. */
async function signIn({ deny = false, cookie = true } = {}) {
  const { body } = await oauth("start");
  const start = await real(body.startUrl, { redirect: "manual" });
  const set = start.headers.get("set-cookie") ?? "";
  const authorize = new URL(start.headers.get("location"));
  const q = authorize.searchParams;
  const back = new URL(q.get("redirect_uri"));
  if (deny) back.searchParams.set("error", "access_denied");
  else {
    const code = `code-${randomBytes(6).toString("hex")}`;
    google.codes.set(code, { challenge: q.get("code_challenge"), redirect: q.get("redirect_uri") });
    back.searchParams.set("code", code);
  }
  back.searchParams.set("state", q.get("state"));
  const headers = cookie ? { cookie: set.split(";")[0] } : {};
  const cb = await real(back, { redirect: "manual", headers });
  return { authorize, callback: back.href, headers, outcome: new URL(cb.headers.get("location")).searchParams.get("dbcr") };
}

test("needs a client, then the owner's own, bound to its token URL", async () => {
  assert.deepEqual((await oauth("state")).body, { status: "needs-client", redirectUri: `${stub.url}/dbcr/did:web:appos.assistant-ui.workers.dev:apps:mail/callback` });
  assert.equal((await oauth("set-client", GMAIL, { id: "owner-id", secret: "has space" })).status, 400);
  assert.deepEqual((await oauth("set-client", GMAIL, { id: "owner-id", secret: "owner-secret" })).body, { status: "signed-out", own: true });
  // The same config name with another token URL (on a host the app lists) or another sign-in page: not that client.
  assert.equal((await oauth("state", { ...GMAIL, token: "https://oauth2.googleapis.com/elsewhere" })).body.status, "needs-client");
  assert.equal((await oauth("state", { ...GMAIL, authorize: "https://gmail.googleapis.com/auth" })).body.status, "needs-client");
  // A token URL off the app's network list is refused outright.
  const off = await oauth("state", { ...GMAIL, token: "https://evil.example/token" });
  assert.equal(off.status, 400);
  assert.match(off.body.message, /evil\.example is not in this app's appos\.network/);
});

test("a callback without the flow cookie isn't redeemed; a denied one says so once", async () => {
  const before = google.calls.length;
  assert.equal((await signIn({ cookie: false })).outcome, "other-browser");
  assert.equal(google.calls.length, before, "nothing redeemed");
  assert.equal((await signIn({ deny: true })).outcome, "access_denied");
  assert.equal((await oauth("state")).body.error, "denied");
  assert.equal((await oauth("state")).body.error, undefined, "told once");
});

test("the runtime redeems the code with the verifier, once", async () => {
  const before = google.calls.length;
  const s = await signIn();
  assert.equal(s.outcome, "done");
  assert.equal(s.authorize.searchParams.get("code_challenge_method"), "S256");
  const redeem = google.calls.slice(before).find((c) => c.grant_type === "authorization_code");
  assert.ok(redeem?.code_verifier && redeem.redirect_uri === s.authorize.searchParams.get("redirect_uri"));
  assert.equal((await oauth("state")).body.status, "signed-in");
  // The same callback again: the flow is gone.
  const again = await real(s.callback, { redirect: "manual", headers: s.headers });
  assert.equal(new URL(again.headers.get("location")).searchParams.get("dbcr"), "expired");
  assert.equal((await rpc("status")).source, "google");
});

test("a token with under a minute left is refreshed, one at a time, keeping the rotated refresh token", async () => {
  await oauth("sign-out");
  google.expiresIn = 30;
  assert.equal((await signIn()).outcome, "done");
  google.expiresIn = 3600;
  const refreshes = () => google.calls.filter((c) => c.grant_type === "refresh_token");
  const before = refreshes().length;
  // Three calls at once, each asking for the token: one refresh. The answer lasts 61 s, so it's fresh for a second.
  await Promise.all([rpc("status"), rpc("status"), rpc("status")]);
  assert.equal(refreshes().length, before + 1);
  assert.equal(refreshes().at(-1).refresh_token, "rt-1");
  await new Promise((done) => setTimeout(done, 1200));
  await rpc("status");
  assert.equal(refreshes().length, before + 2);
  assert.equal(refreshes().at(-1).refresh_token, `rt-${before + 2}`, "the rotated refresh token");
});

test("invalid_grant on a refresh signs the file out", async () => {
  await new Promise((done) => setTimeout(done, 1200));
  google.refresh = () => ({ error: "invalid_grant" });
  assert.equal((await rpc("status")).source, "none");
  assert.equal((await oauth("state")).body.status, "signed-out");
});

test("a sign-in without every scope asked for counts as signed out, and says why once", async () => {
  google.scope = "openid";
  assert.equal((await signIn()).outcome, "failed");
  assert.deepEqual((await oauth("state")).body, { status: "signed-out", own: true, error: "scope" });
  google.scope = SCOPE;
});

test("forgetting the client signs out too", async () => {
  assert.equal((await signIn()).outcome, "done");
  assert.equal((await oauth("forget-client")).body.status, "needs-client");
  assert.equal((await oauth("set-client", GMAIL, { id: "owner-id", secret: "owner-secret" })).body.status, "signed-out");
});
