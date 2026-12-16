// node --test workers/cloud/single-user-auth.test.ts
// A personal host's sign-in (auth.ts singleUserAuth) binds a CLI's login to the key the CLI proves at /device/token
// (DPoP, RFC 9449): its tokens stand only with a fresh proof from that key for each request, and its refresh token is
// spent only with one. aui-auth/cli itself signs in against it, as the appOS CLI does. A CLI that sends no proof
// (aui-auth 0.3.0) still gets an unbound login, until Jan 14, 2027.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { build } from "esbuild-wasm";
import { cli } from "aui-auth/cli";

const bundled = (await build({ entryPoints: [`${import.meta.dirname}/auth.ts`], bundle: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser", "import"], external: ["cloudflare:*", "node:*"], logLevel: "error" })).outputFiles[0]!.text;
const { singleUserAuth } = (await import(`data:text/javascript;base64,${Buffer.from(bundled).toString("base64")}`)) as typeof import("./auth.ts");

const HOST = "https://home.example.test";
const APP = "did:web:board.example";
const dir = mkdtempSync(join(tmpdir(), "single-user-auth-"));
after(() => rmSync(dir, { recursive: true, force: true }));

function host() {
  const kv = new Map<string, unknown>();
  const auth = singleUserAuth({ origin: HOST, user: { id: "simon", name: "Simon" }, store: { get: (k) => structuredClone(kv.get(k)) as never, put: (k, v) => void kv.set(k, structuredClone(v)) } });
  // The host's routes, as a CLI reaches them; a CLI's other requests are the host's own (verifyRequest).
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    return (await auth.handle(request)) ?? Response.json({ error: "not_found" }, { status: 404 });
  }) as typeof fetch;
  return { auth, fetcher };
}

/** Approves the code the CLI shows, as the owner does on the host's page. */
const approving = (auth: ReturnType<typeof host>["auth"]) => async (a: unknown) => {
  const code = (a as { userCode?: string; user_code?: string }).userCode ?? (a as { user_code: string }).user_code;
  assert.equal(await auth.approve(code, { agent: "nom", app: APP }), true);
};

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const enc = new TextEncoder();
const keyPair = () => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]) as Promise<CryptoKeyPair>;
async function proof(key: CryptoKeyPair, method: string, url: string, token?: string, iat = Math.floor(Date.now() / 1000)) {
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", key.publicKey);
  const part = (v: unknown) => b64url(enc.encode(JSON.stringify(v)));
  const claims = { jti: b64url(crypto.getRandomValues(new Uint8Array(16))), htm: method, htu: url, iat, ...(token && { ath: b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(token)))) }) };
  const input = `${part({ typ: "dpop+jwt", alg: "ES256", jwk: { kty, crv, x, y } })}.${part(claims)}`;
  return `${input}.${b64url(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, enc.encode(input))))}`;
}
const call = (url: string, headers: Record<string, string>, method = "POST") => new Request(url, { method, headers });
const form = (body: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(`${HOST}/api/auth/device/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(body) });

test("aui-auth/cli signs in bound, and each request stands only with its own proof", async () => {
  const { auth, fetcher } = host();
  const login = cli({ issuer: HOST, clientId: HOST, app: HOST, audience: APP, file: join(dir, "bound.json"), fetch: fetcher, sleep: async () => {} });
  await login.login(approving(auth));
  const route = `${HOST}/api/cloud/cli/token`;
  const headers = (await login.headers("POST", route))!;
  assert.match(headers.authorization!, /^DPoP /);
  const person = await auth.verifyRequest(call(route, headers));
  assert.equal(person?.login.agent, "nom");
  assert.equal(person?.login.app, APP);
  // The same proof again, the token as a bearer, alone, or with no proof, for another route or method: refused.
  assert.equal(await auth.verifyRequest(call(route, headers)), null);
  const token = headers.authorization!.slice(5);
  assert.equal(await auth.verifyRequest(call(route, { authorization: `Bearer ${token}` })), null);
  assert.equal(await auth.verify(token), null);
  assert.equal(await auth.verifyRequest(call(route, { authorization: `DPoP ${token}` })), null);
  const other = (await login.headers("POST", route))!;
  assert.equal(await auth.verifyRequest(call(`${HOST}/api/cloud/cli/host/apps`, other)), null);
  assert.equal(await auth.verifyRequest(call(route, other, "GET")), null);
  // Another key's proof for this very request: refused.
  const mallory = await keyPair();
  assert.equal(await auth.verifyRequest(call(route, { authorization: `DPoP ${token}`, dpop: await proof(mallory, "POST", route, token) })), null);
  // A proof over a minute old: refused.
  assert.equal(await auth.verifyRequest(call(route, { authorization: `DPoP ${token}`, dpop: await proof(mallory, "POST", route, token, Math.floor(Date.now() / 1000) - 120) })), null);
  // The request's own URL may be another (a tunnel's): the proof names the host's public origin.
  assert.ok(await auth.verifyRequest(call("http://127.0.0.1:8789/api/cloud/cli/token", (await login.headers("POST", route))!)));
  // userinfo, as aui-auth reads it.
  const info = await auth.handle(new Request(`${HOST}/api/auth/oauth2/userinfo`, { headers: (await login.headers("GET", `${HOST}/api/auth/oauth2/userinfo`))! }));
  assert.equal(info?.status, 200);
});

test("a bound login's refresh token is spent only with a proof from its key", async () => {
  const { auth } = host();
  const key = await keyPair();
  const code = (await (await auth.handle(new Request(`${HOST}/api/auth/device/code`, { method: "POST", body: new URLSearchParams({ resource: APP }) })))!.json()) as { device_code: string; user_code: string };
  await auth.approve(code.user_code, { agent: "nom", app: APP });
  const at = `${HOST}/api/auth/oauth2/token`;
  // A proof that isn't one is refused, not ignored.
  assert.equal((await auth.handle(form({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code }, { dpop: "x.y.z" })))!.status, 400);
  const got = (await (await auth.handle(form({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code }, { dpop: await proof(key, "POST", at) })))!.json()) as { token_type: string; refresh_token: string; access_token: string };
  assert.equal(got.token_type, "DPoP");
  const refresh = (refresh_token: string, headers?: Record<string, string>) => auth.handle(form({ grant_type: "refresh_token", refresh_token }, headers));
  for (const headers of [undefined, { dpop: await proof(await keyPair(), "POST", at) }]) {
    const no = (await (await refresh(got.refresh_token, headers))!.json()) as { error: string };
    assert.equal(no.error, "invalid_dpop_proof");
  }
  const again = (await (await refresh(got.refresh_token, { dpop: await proof(key, "POST", at) }))!.json()) as { token_type: string; access_token: string };
  assert.equal(again.token_type, "DPoP");
  const route = `${HOST}/api/cloud/cli/host/apps`;
  assert.ok(await auth.verifyRequest(call(route, { authorization: `DPoP ${again.access_token}`, dpop: await proof(key, "GET", route, again.access_token) }, "GET")));
});

test("a CLI with no proof (aui-auth 0.3.0) still gets an unbound login, as a bearer", async () => {
  const { auth } = host();
  const code = (await (await auth.handle(new Request(`${HOST}/api/auth/device/code`, { method: "POST", body: new URLSearchParams({ resource: APP }) })))!.json()) as { device_code: string; user_code: string };
  await auth.approve(code.user_code, { agent: "nom", app: APP });
  const got = (await (await auth.handle(form({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code })))!.json()) as { token_type: string; refresh_token: string; access_token: string };
  assert.equal(got.token_type, "Bearer");
  const route = `${HOST}/api/cloud/cli/token`;
  assert.equal((await auth.verify(got.access_token))?.login.agent, "nom");
  assert.ok(await auth.verifyRequest(call(route, { authorization: `Bearer ${got.access_token}` })));
  // Its token claimed as bound, with a proof of any key: refused.
  const key = await keyPair();
  assert.equal(await auth.verifyRequest(call(route, { authorization: `DPoP ${got.access_token}`, dpop: await proof(key, "POST", route, got.access_token) })), null);
  // Its refresh token, with no proof: still a bearer's.
  const again = (await (await auth.handle(form({ grant_type: "refresh_token", refresh_token: got.refresh_token })))!.json()) as { token_type: string };
  assert.equal(again.token_type, "Bearer");
});

/**
 * A host whose store answers late when asked to: `hold` gives the next `get` of a key (after `skip` of them) a value
 * read when it is called, and lets it answer only at `release`, as a slow disk does.
 */
function slowHost() {
  const kv = new Map<string, unknown>();
  let held: { key: string; skip: number; arrive: () => void; gate: Promise<void> } | undefined;
  const store = {
    async get<T>(k: string) {
      const v = structuredClone(kv.get(k)) as T | undefined;
      if (held?.key === k && held.skip-- === 0) {
        const { arrive, gate } = held;
        held = undefined;
        arrive();
        await gate;
      }
      return v;
    },
    async put(k: string, v: unknown) {
      kv.set(k, structuredClone(v));
    },
  };
  const hold = (key: string, skip = 0) => {
    let arrive!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((r) => (arrive = r));
    held = { key, skip, arrive, gate: new Promise<void>((r) => (release = r)) };
    return { reached, release };
  };
  return { auth: singleUserAuth({ origin: HOST, user: { id: "simon", name: "Simon" }, store }), hold };
}

test("a CLI refreshing as the owner revokes its login can't bring the login back", async () => {
  // Where the refresh's read of the logins answers late: the one that finds its login, or the one it writes back over.
  for (const [skip, expected] of [
    [0, 400],
    [1, 200],
  ] as const) {
    const { auth, hold } = slowHost();
    const code = (await (await auth.handle(new Request(`${HOST}/api/auth/device/code`, { method: "POST", body: new URLSearchParams({ resource: APP }) })))!.json()) as { device_code: string; user_code: string };
    await auth.approve(code.user_code, { agent: "nom", app: APP });
    const got = (await (await auth.handle(form({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code })))!.json()) as { refresh_token: string };
    const [login] = await auth.logins();
    const refresh = async (refresh_token: string) => {
      const answer = (await auth.handle(form({ grant_type: "refresh_token", refresh_token })))!;
      return { status: answer.status, body: (await answer.json()) as { error?: string; refresh_token?: string; access_token?: string } };
    };

    // The refresh reads the logins; the owner's revoke runs before that read answers.
    const read = hold("auth:logins", skip);
    const refreshing = refresh(got.refresh_token);
    await read.reached;
    const revoking = auth.revoke(login!.id);
    read.release();
    const [refreshed, revoked] = await Promise.all([refreshing, revoking]);

    assert.equal(revoked, true);
    assert.equal(refreshed.status, expected, `skip ${skip}: ${JSON.stringify(refreshed.body)}`);
    if (expected === 400) assert.equal(refreshed.body.error, "invalid_grant");
    // The login is gone, and so is every token it had: the old refresh token, and any the refresh got.
    assert.deepEqual(await auth.logins(), []);
    assert.equal((await refresh(got.refresh_token)).body.error, "invalid_grant");
    if (refreshed.body.refresh_token) assert.equal((await refresh(refreshed.body.refresh_token)).body.error, "invalid_grant");
    if (refreshed.body.access_token) assert.equal(await auth.verify(refreshed.body.access_token), null);
  }
});
