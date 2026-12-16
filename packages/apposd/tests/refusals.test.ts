// What apposd refuses: sign-ins the owner didn't approve, requests that aren't the signed-in shell's, and builds that
// aren't what they say.
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { after, before, test } from "node:test";
import { authorizeUrl, discoverHost, dpopProof, newAuthorization, newDpopKey, redeemCode, type HostedApp } from "../src/kit.ts";
import { type Host, type Shell, type Signed, type SignedIn, PASSWORD, approve, newKey, rpc, signIn, signed, startHost, startShell } from "./helpers.ts";

let host: Host;
let shell: Shell;
let me: SignedIn;
let markdown: Signed;
let docId: string;

before(async () => {
  host = await startHost();
  shell = await startShell();
  me = await signIn(host, shell);
  markdown = await signed(await newKey(), "markdown", "Doc", 1);
  docId = (await me.client.create(markdown.app, "Doc")).id;
});
after(async () => {
  await host?.close();
  await shell?.close();
});

const local = (id: string) => id.slice(id.indexOf("-") + 1);

async function authorization() {
  const info = await discoverHost(host.origin, shell.fetch);
  const a = await newAuthorization();
  return { ...a, url: authorizeUrl(info, { clientId: shell.clientId, redirectUri: shell.redirectUri, challenge: a.challenge, state: a.state }) };
}

test("discovery is what appOS's shell takes as an appOS host", async () => {
  const info = await discoverHost(host.origin, shell.fetch);
  assert.deepEqual(info, { origin: host.origin, authorizationEndpoint: `${host.origin}/authorize`, iss: true, alwaysOn: false, localNetwork: false });
});

test("the approve page: a wrong password gives no code, and the right one after it does", async () => {
  const a = await authorization();
  const page = await fetch(a.url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  const html = await page.text();
  assert.match(html, /<b>appOS<\/b> \(http:\/\/127\.0\.0\.1:\d+\) wants to run apps on this machine as <b>Kinfe<\/b>/);
  const wrong = await approve(a.url, "not the password");
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get("location"), null);
  assert.match(await wrong.text(), /That isn&#39;t the password/);
  const right = await approve(a.url, PASSWORD);
  assert.equal(right.status, 303);
  assert.ok(new URL(right.headers.get("location")!).searchParams.get("code"));
});

test("deny sends the shell back with access_denied", async () => {
  const a = await authorization();
  const res = await approve(a.url, "", "deny");
  assert.equal(res.status, 303);
  const back = new URL(res.headers.get("location")!);
  assert.equal(`${back.origin}${back.pathname}`, shell.redirectUri);
  assert.equal(back.searchParams.get("error"), "access_denied");
  assert.equal(back.searchParams.get("state"), a.state);
  assert.equal(back.searchParams.get("iss"), host.origin);
});

test("an answer posted from another site approves nothing", async () => {
  const a = await authorization();
  const res = await approve(a.url, PASSWORD, "approve", "https://evil.example");
  assert.equal(res.status, 403);
  assert.equal(res.headers.get("location"), null);
});

test("a redirect_uri the shell doesn't list, or a client_id that isn't its document's, never gets a redirect", async () => {
  const a = await authorization();
  const bad = new URL(a.url);
  bad.searchParams.set("redirect_uri", "https://evil.example/cb");
  const res = await fetch(bad, { redirect: "manual" });
  assert.equal(res.status, 400);
  assert.equal(res.headers.get("location"), null);
  const other = new URL(a.url);
  other.searchParams.set("client_id", `${shell.origin}/nope.json`);
  assert.equal((await fetch(other, { redirect: "manual" })).status, 400);
  // A client on the public web is fetched under the boxes' rule: a private address is refused.
  const local = new URL(a.url);
  local.searchParams.set("client_id", "https://localhost/oauth-client.json");
  const refused = await fetch(local, { redirect: "manual" });
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /appOS or private host|private address/);
});

test("a code is good once, for its own verifier, client, redirect and key's proof", async () => {
  const codeFor = async () => {
    const a = await authorization();
    const res = await approve(a.url, PASSWORD);
    return { ...a, code: new URL(res.headers.get("location")!).searchParams.get("code")! };
  };
  const key = await newDpopKey();
  const p = { clientId: shell.clientId, redirectUri: shell.redirectUri, key };
  const a = await codeFor();
  await assert.rejects(redeemCode(host.origin, { ...p, code: a.code, verifier: "x".repeat(43) }, shell.fetch), { code: "invalid_grant" });
  // Used once (by the wrong verifier), it's gone for the right one too.
  await assert.rejects(redeemCode(host.origin, { ...p, code: a.code, verifier: a.verifier }, shell.fetch), { code: "invalid_grant" });
  const b = await codeFor();
  await assert.rejects(redeemCode(host.origin, { ...p, code: b.code, verifier: b.verifier, redirectUri: `${shell.origin}/elsewhere` }, shell.fetch), {
    code: "invalid_grant",
  });
  const c = await codeFor();
  // A token request from a page on another origin.
  await assert.rejects(
    redeemCode(host.origin, { ...p, code: c.code, verifier: c.verifier }, (input, init) =>
      fetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), origin: "https://evil.example" } }),
    ),
    { status: 403 },
  );
  const d = await codeFor();
  const ok = await redeemCode(host.origin, { ...p, code: d.code, verifier: d.verifier }, shell.fetch);
  assert.match(ok.token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(ok.account, { name: "Kinfe" });
});

/** A raw request to the host's API, with the shell's token and a proof the test controls. */
async function raw(path: string, init: { method?: string; proof?: string | null; token?: string; origin?: string; headers?: Record<string, string> } = {}) {
  const url = `${host.origin}/appos-host/v1${path}`;
  const method = init.method ?? "GET";
  const token = init.token ?? me.token;
  const proof = init.proof === undefined ? await dpopProof(me.key, method, url, token) : init.proof;
  const headers: Record<string, string> = { authorization: `DPoP ${token}`, origin: init.origin ?? shell.origin, "x-appos-app": markdown.did, ...init.headers };
  if (proof) headers.dpop = proof;
  return fetch(url, { method, headers });
}

test("a request stands only with a fresh proof from the token's key, from the shell's origin", async () => {
  assert.equal((await raw("/actors")).status, 200);
  assert.equal((await raw("/actors", { proof: null })).status, 401);
  const used = await dpopProof(me.key, "GET", `${host.origin}/appos-host/v1/actors`, me.token);
  assert.equal((await raw("/actors", { proof: used })).status, 200);
  assert.equal((await raw("/actors", { proof: used })).status, 401, "a proof is good once");
  const otherKey = await newDpopKey();
  assert.equal((await raw("/actors", { proof: await dpopProof(otherKey, "GET", `${host.origin}/appos-host/v1/actors`, me.token) })).status, 401);
  assert.equal(
    (await raw("/actors", { proof: await dpopProof(me.key, "GET", `${host.origin}/appos-host/v1/files`, me.token) })).status,
    401,
    "a proof for another URL",
  );
  assert.equal(
    (await raw("/actors", { proof: await dpopProof(me.key, "POST", `${host.origin}/appos-host/v1/actors`, me.token) })).status,
    401,
    "a proof for another method",
  );
  assert.equal(
    (await raw("/actors", { proof: await dpopProof(me.key, "GET", `${host.origin}/appos-host/v1/actors`, "B".repeat(43)) })).status,
    401,
    "a proof for another token",
  );
  const wrongOrigin = await raw("/actors", { origin: "https://evil.example" });
  assert.equal(wrongOrigin.status, 403);
  assert.equal(((await wrongOrigin.json()) as { error: string }).error, "wrong-origin");
  assert.equal((await raw("/actors", { token: "A".repeat(43) })).status, 401);
});

test("a proof signed up to 5 minutes ahead of sending stands, as the shell's error reports need", async () => {
  const url = `${host.origin}/appos-host/v1/actors`;
  const realNow = Date.now;
  Date.now = () => realNow() - 4 * 60_000;
  let old: string;
  try {
    old = await dpopProof(me.key, "GET", url, me.token);
  } finally {
    Date.now = realNow;
  }
  assert.equal((await raw("/actors", { proof: old })).status, 200);
  Date.now = () => realNow() - 6 * 60_000;
  let older: string;
  try {
    older = await dpopProof(me.key, "GET", url, me.token);
  } finally {
    Date.now = realNow;
  }
  assert.equal((await raw("/actors", { proof: older })).status, 401);
});

test("CORS: any origin may ask, the authorization header included", async () => {
  const res = await fetch(`${host.origin}/appos-host/v1/actors`, {
    method: "OPTIONS",
    headers: { origin: shell.origin, "access-control-request-method": "GET", "access-control-request-headers": "authorization, dpop, x-appos-app" },
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(res.headers.get("access-control-allow-headers"), "authorization, dpop, x-appos-app");
  assert.equal((await raw("/actors")).headers.get("access-control-allow-origin"), "*");
});

test("a revoked token stands for nothing", async () => {
  const other = await signIn(host, shell);
  assert.deepEqual(await rpc(other, markdown.app, docId, "read"), { text: "", rev: 0 });
  const url = `${host.origin}/appos-host/v1/token`;
  const res = await shell.fetch(url, {
    method: "DELETE",
    headers: { authorization: `DPoP ${other.token}`, dpop: await dpopProof(other.key, "DELETE", url, other.token) },
  });
  assert.equal(res.status, 204);
  await assert.rejects(rpc(other, markdown.app, docId, "read"), { status: 401 });
  // The other shell's sign-in is its own: it still stands.
  assert.deepEqual(await rpc(me, markdown.app, docId, "read"), { text: "", rev: 0 });
});

test("a live socket to a file is refused for now (appOS's spec: not yet on other hosts)", async () => {
  const path = `/appos-host/v1/actor/${local(docId)}/sync`;
  const url = `${host.origin}${path}`;
  const proof = await dpopProof(me.key, "GET", url, me.token);
  const status = await new Promise<number>((resolve, reject) => {
    const req = httpRequest(url, {
      headers: {
        authorization: `DPoP ${me.token}`,
        dpop: proof,
        origin: shell.origin,
        "x-appos-app": markdown.did,
        "x-appos-client-hash": markdown.hash,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("upgrade", () => resolve(101));
    req.on("error", reject);
    req.end();
  });
  assert.equal(status, 501);
});

test("a path that climbs out of its file reaches nothing else", async () => {
  for (const sub of ["/%2e%2e/%2e%2e/control/stop", "/..%2f..%2fcontrol%2fstop", "/%252e%252e/x", "/a%5c..%5c..%5ccontrol"]) {
    const res = await raw(`/actor/${local(docId)}${sub}`, { method: "POST", headers: { "x-appos-client-hash": markdown.hash } });
    // The file's own fetch() may answer (Markdown has none: an error), but the file keeps running.
    assert.notEqual(res.status, 200, sub);
  }
  assert.deepEqual(await rpc(me, markdown.app, docId, "read"), { text: "", rev: 0 });
});

test("builds that aren't what they say are refused", async () => {
  const key = await newKey();
  const good = await signed(key, "probe", "Probe", 1);
  // Bytes changed after signing.
  const tampered = good.bytes.slice();
  const at = tampered.length - 10;
  tampered[at] = tampered[at]! ^ 1;
  const put = async (hash: string, bytes: Uint8Array, did = good.did) => {
    const url = `${host.origin}/appos-host/v1/bundles/${hash}`;
    return shell.fetch(url, {
      method: "PUT",
      body: new Blob([bytes.slice()]),
      headers: {
        authorization: `DPoP ${me.token}`,
        dpop: await dpopProof(me.key, "PUT", url, me.token),
        "x-appos-app": did,
        "content-type": "application/octet-stream",
      },
    });
  };
  const t = await put(good.hash, tampered);
  assert.equal(t.status >= 400 && t.status < 500, true, `tampered: ${t.status}`);
  // Sent as another build's hash.
  const h = await put("0".repeat(128), good.bytes);
  assert.equal(((await h.json()) as { error: string }).error, "hash-mismatch");
  // Sent for another app.
  const w = await put(good.hash, good.bytes, markdown.did);
  assert.equal(((await w.json()) as { error: string }).error, "wrong-app");
  // ...and for an app with no build here yet, which the kit's own check (against the app's newest build) can't see.
  const fresh = await put(good.hash, good.bytes, (await newKey()).did);
  assert.equal(((await fresh.json()) as { error: string }).error, "wrong-app");
  // The same build, signed by a key that isn't the DID's: the same hash, refused all the same.
  const forged = await signed(key, "probe", "Probe", 1, { signer: await newKey() });
  assert.equal(forged.hash, good.hash);
  const f = await put(forged.hash, forged.bytes);
  assert.ok(f.status >= 400 && f.status < 500, `forged: ${f.status}`);
  // Nothing a refused upload carried was kept.
  assert.equal(host.host.store.build(good.hash), undefined);
  // An app whose build the host refused can't make a file from it.
  const app: HostedApp = { did: good.did };
  await assert.rejects(me.client.create(app, "Probe"));
});
