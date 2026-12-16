// node --test workers/cloud/oauth-routes.test.ts
// The consent page's check of an authorization request (oauth-routes.ts authorizeRequest), through oauthRoute as
// ShellEntry calls it: a client that isn't appOS's own never returns to appOS's own hosts, where its "Returns to" would
// read as appOS itself and a file anyone can put there would read the code. appOS's own clients still do as before.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild-wasm";

const ORIGIN = "https://appos.example.test";
// What ShellEntry's ownHost answers: the shell's host, and app origins (identity.ts isPlatformHost).
const ownHost = (h: string) => h === "appos.example.test" || /(^|\.)auiusercontent\.com$/.test(h);

const bundled = (await build({ entryPoints: [`${import.meta.dirname}/oauth-routes.ts`], bundle: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser", "import"], external: ["cloudflare:*", "node:*"], logLevel: "error" })).outputFiles[0]!.text;
const { oauthRoute } = (await import(`data:text/javascript;base64,${Buffer.from(bundled).toString("base64")}`)) as typeof import("./oauth-routes.ts");

const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"])) as CryptoKeyPair;
const keys = { signing: { kid: "test", privateKey: pair.privateKey }, verifying: { kid: "test", publicKey: pair.publicKey } };

const client = (id: string, kind: "dcr" | "cimd", redirect: string) => ({ client_id: id, client_name: "appOS", redirect_uris: [redirect], grant_types: ["authorization_code"], kind, native: false });
const clients: Record<string, ReturnType<typeof client>> = {
  dcr_shell: client("dcr_shell", "dcr", `${ORIGIN}/mallory/page`),
  dcr_own_site: client("dcr_own_site", "dcr", "https://client.example/callback"),
  "https://client.example/oauth.json": client("https://client.example/oauth.json", "cimd", "https://k1.apps.auiusercontent.com/callback"),
};

// Bob is an editor of alice/notes.
const exports = {
  OAuthClients: { getByName: () => ({ registered: async (id: string) => clients[id] ?? null, document: async (url: string) => clients[url] ?? null }) },
  Directory: { getByName: () => ({ userOf: async (handle: string) => (handle === "alice" ? "user-alice" : null) }) },
  Drive: { getByName: () => ({ locate: async () => ({ app: "did:web:notes.example", id: "cloud-Notes-k1", name: "notes", rest: [] }) }) },
  AppStore: { getByName: () => ({ roleOf: async () => "editor" }) },
  // Bob's agent session as_… (agent-session.ts view): his own, live; anyone else gets null.
  AgentSession: {
    getByName: (id: string) => ({
      view: async (user: string) => (id === SESSION && user === "user-bob" ? { name: "nom", url: `${ORIGIN}/agents/${id}/mcp` } : null),
    }),
  },
};
const SESSION = "as_AAAAAAAAAAAAAAAAAAAAAA";
const deps = {
  origin: ORIGIN,
  exports,
  keys: async () => keys,
  fetchDoc: async () => assert.fail("no client document is fetched"),
  ownHost,
  person: async () => ({ sub: "user-bob", handle: "bob" }),
  log: () => {},
};

/** The consent page's first call, for `clientId` returning to `redirect`. */
async function ask(clientId: string, redirect: string, resource = `${ORIGIN}/alice/notes`) {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    resource,
    state: "s1",
  });
  const res = await oauthRoute(new Request(`${ORIGIN}/api/cloud/oauth/request`, { method: "POST", body: JSON.stringify({ query: `?${query}` }) }), "/oauth/request", deps);
  assert.ok(res);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

test("a registered client can't return to the shell's own host", async () => {
  const { status, body } = await ask("dcr_shell", `${ORIGIN}/mallory/page`);
  assert.equal(status, 400);
  assert.deepEqual(body, { error: "invalid_request", message: "A client's redirect URI can't be on appOS's own hosts." });
});

test("a metadata-document client can't return to an app's origin, not even with an error", async () => {
  const { status, body } = await ask("https://client.example/oauth.json", "https://k1.apps.auiusercontent.com/callback");
  assert.equal(status, 400);
  assert.deepEqual(body, { error: "invalid_request", message: "A client's redirect URI can't be on appOS's own hosts." });
});

test("a registered client returning to its own site gets the consent page", async () => {
  const { status, body } = await ask("dcr_own_site", "https://client.example/callback");
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.client.redirectHost, "client.example");
  assert.equal(typeof body.request, "string");
});

test("appOS's own git client, on a loopback port, gets the consent page", async () => {
  const { status, body } = await ask("appos-git", "http://127.0.0.1:53682/callback");
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.client, { name: "git", kind: "appos", redirectHost: "127.0.0.1:53682", localhost: true });
  assert.equal(body.via, "git");
});

test("an agent session's URL is a resource for its owner, shown as the session", async () => {
  const { status, body } = await ask("dcr_own_site", "https://client.example/callback", `${ORIGIN}/agents/${SESSION}/mcp`);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.session, true);
  assert.deepEqual(body.file, { name: "nom", app: "agent-session", path: `${ORIGIN}/agents/${SESSION}/mcp` });
  assert.equal(body.via, "mcp");
});

test("someone else's agent session, or one that isn't there, is refused alike", async () => {
  const { status, body } = await ask("dcr_own_site", "https://client.example/callback", `${ORIGIN}/agents/as_BBBBBBBBBBBBBBBBBBBBBB/mcp`);
  assert.equal(status, 400);
  assert.equal(body.error, "invalid_target");
});

test("a session URL with anything more is no session resource", async () => {
  const { status, body } = await ask("dcr_own_site", "https://client.example/callback", `${ORIGIN}/agents/${SESSION}/mcp/x`);
  assert.equal(status, 400);
  assert.equal(body.error, "invalid_target");
});
