// node --test workers/cloud/oauth-signin.test.ts
// Host-owned sign-in's host side: the client definition, the token URL a kept client is bound to, and the flow
// (single use, the owner's only, this browser's only).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FLOW_COOKIE,
  backToShell,
  clientFor,
  clientInput,
  cookieOf,
  dbcrRoute,
  flowCookie,
  keepFlow,
  keptClient,
  networkRefusal,
  oauthDefinition,
  parseFileRef,
  shellReturn,
  startFlow,
  takeFlow,
  type FlowStore,
  type OAuthDefinition,
} from "./oauth-signin.ts";

const GOOGLE = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
  params: { access_type: "offline" },
  clientId: "GOOGLE_CLIENT_ID",
  clientSecret: "GOOGLE_CLIENT_SECRET",
};
const def = oauthDefinition(GOOGLE) as OAuthDefinition;
const FILE = "cloud-Mail-home";
const memory = (): FlowStore & { rows: Map<string, unknown> } => {
  const rows = new Map<string, unknown>();
  return { rows, get: <T>(k: string) => rows.get(k) as T | undefined, put: (k, v) => void rows.set(k, v), delete: (k) => void rows.delete(k) };
};
/** A flow kept as AppRunner keeps one, started at `at`. */
const flow = (kv: FlowStore, at = Date.now()) => {
  keepFlow(kv, "flowNonce-0123456789", { owner: "simon", state: `${FILE}.stateNonce-0123456789`, url: "https://accounts.google.com/o/oauth2/v2/auth?state=x", at }, "stateNonce-0123456789");
};

test("a definition names config values, never an id; its endpoints are https", () => {
  assert.equal(typeof def, "object");
  assert.match(String(oauthDefinition({ ...GOOGLE, clientId: "1234-abc.apps.googleusercontent.com" })), /clientId names a config value/);
  assert.match(String(oauthDefinition({ ...GOOGLE, clientSecret: "GOCSPX-xyz" })), /clientSecret names a config value/);
  assert.match(String(oauthDefinition({ ...GOOGLE, token: "http://oauth2.googleapis.com/token" })), /token/);
  assert.match(String(oauthDefinition({ ...GOOGLE, params: { redirect_uri: "https://evil.example/cb" } })), /platform's to set/);
  assert.deepEqual(clientInput(def, { id: "abc", secret: "has space" }), "The client secret is the one the provider shows: no spaces, 512 characters at most.");
  assert.deepEqual(clientInput(def, { id: "abc", secret: "s3cret" }), { id: "abc", secret: "s3cret" });
});

test("the token and revoke hosts must be in the app's network list", () => {
  assert.equal(networkRefusal(def, ["oauth2.googleapis.com", "gmail.googleapis.com"]), undefined);
  assert.equal(networkRefusal(def, "public"), undefined);
  assert.match(String(networkRefusal(def, ["gmail.googleapis.com"])), /oauth2\.googleapis\.com is not in this app's appos\.network/);
  assert.match(String(networkRefusal({ ...def, token: "https://evil.example/token" }, ["oauth2.googleapis.com"])), /evil\.example/);
  assert.match(String(networkRefusal(def, undefined)), /not in this app's appos\.network/);
});

test("the owner's client is bound to the token URL and authorize origin it was given for", () => {
  const kept = keptClient(def, { id: "id-1", secret: "secret-1" });
  assert.deepEqual(clientFor(def, kept), { id: "id-1", secret: "secret-1" });
  // Another token URL (where the secret would go) or another sign-in page: not this client.
  assert.equal(clientFor({ ...def, token: "https://evil.example/token" }, kept), undefined);
  assert.equal(clientFor({ ...def, authorize: "https://evil.example/auth" }, kept), undefined);
  assert.equal(clientFor(def, undefined), undefined);
});

test("a flow starts once, for its owner only", () => {
  const kv = memory();
  flow(kv);
  assert.deepEqual(startFlow(kv, "flowNonce-0123456789", "mallory", undefined), { refused: "not-yours" });
  assert.deepEqual(startFlow(kv, "flowNonce-0123456789", undefined, undefined), { refused: "signed-out" });
  assert.deepEqual(startFlow(kv, "flowNonce-0123456789", "simon", undefined), { url: "https://accounts.google.com/o/oauth2/v2/auth?state=x" });
  assert.deepEqual(startFlow(kv, "flowNonce-0123456789", "simon", undefined), { refused: "expired" }, "a second start");
  assert.deepEqual(startFlow(kv, "nope-0123456789abcdef", "simon", undefined), { refused: "expired" });
});

test("a callback takes the flow once, only in the browser that started it and for its owner", () => {
  const started = () => {
    const kv = memory();
    flow(kv);
    startFlow(kv, "flowNonce-0123456789", "simon", undefined);
    return kv;
  };
  // Never started (the shell or an attacker skipped /start): nothing to take.
  const fresh = memory();
  flow(fresh);
  assert.deepEqual(takeFlow(fresh, "stateNonce-0123456789", "flowNonce-0123456789", "simon"), { refused: "expired" });
  // Without this browser's flow cookie, or another's: refused, and the flow is gone (no second try with the same code).
  let kv = started();
  assert.equal((takeFlow(kv, "stateNonce-0123456789", undefined, "simon") as { refused: string }).refused, "other-browser");
  assert.equal(kv.rows.size, 0);
  kv = started();
  assert.equal((takeFlow(kv, "stateNonce-0123456789", "otherFlow-0123456789", "simon") as { refused: string }).refused, "other-browser");
  // Someone else signed in to the host: refused.
  kv = started();
  assert.equal((takeFlow(kv, "stateNonce-0123456789", "flowNonce-0123456789", "mallory") as { refused: string }).refused, "not-yours");
  // The owner, in the browser that started it: taken, once.
  kv = started();
  const taken = takeFlow(kv, "stateNonce-0123456789", "flowNonce-0123456789", "simon");
  assert.ok("flow" in taken && taken.flow.state === `${FILE}.stateNonce-0123456789`);
  assert.deepEqual(takeFlow(kv, "stateNonce-0123456789", "flowNonce-0123456789", "simon"), { refused: "expired" });
  // Past 10 minutes: over.
  const old = memory();
  flow(old, Date.now() - 11 * 60_000);
  assert.deepEqual(startFlow(old, "flowNonce-0123456789", "simon", undefined), { refused: "expired" });
});

test("routes, refs, the cookie and the way back", () => {
  assert.deepEqual(dbcrRoute("/dbcr/did:web:appos.assistant-ui.workers.dev:apps:mail/callback"), { app: "did:web:appos.assistant-ui.workers.dev:apps:mail", route: "callback" });
  assert.equal(dbcrRoute("/dbcr/not-a-did/start"), undefined);
  assert.deepEqual(parseFileRef(`${FILE}.stateNonce-0123456789`), { file: FILE, nonce: "stateNonce-0123456789" });
  assert.equal(parseFileRef(`${FILE}.short`), undefined);
  assert.match(flowCookie("abc"), new RegExp(`^${FLOW_COOKIE}=abc; Path=/; Secure; HttpOnly; SameSite=Lax`));
  assert.equal(cookieOf(`a=1; ${FLOW_COOKIE}=abc`, FLOW_COOKIE), "abc");
  const shell = "https://appos.assistant-ui.workers.dev";
  const back = shellReturn(new URLSearchParams({ redirect_uri: `${shell}/dbcr/callback`, state: "1b4e28ba-2fa1-11d2-883f-0016d3cca427" }), [shell]);
  assert.ok(back);
  assert.equal(shellReturn(new URLSearchParams({ redirect_uri: "https://evil.example/dbcr/callback", state: "x" }), [shell]), undefined);
  // Back to the shell with how it went only: never a code.
  const to = new URL(backToShell(back, "done").headers.get("location")!);
  assert.deepEqual([...to.searchParams.keys()].sort(), ["dbcr", "state"]);
  assert.equal(new URL(backToShell(back, "not-yours").headers.get("location")!).searchParams.get("error"), "not_yours");
});
