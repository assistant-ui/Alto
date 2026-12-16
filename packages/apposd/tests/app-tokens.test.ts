// App tokens (appOS spec 08-live-workers.md, "App tokens"), as appOS's broker page and an app's frame use them:
// approving a shell signs the owner in here, the broker trades that for an app's own short token, and the app calls
// its file at /api/cloud/app/v1 with it, from its own origin only.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { authorizeUrl, discoverHost, newAuthorization, parseLiveWorkerId, revokeHostToken } from "../src/kit.ts";
import { type Host, type Shell, type Signed, type SignedIn, PASSWORD, approve, newKey, signIn, signed, startHost, startShell } from "./helpers.ts";

let host: Host;
let shell: Shell;
let me: SignedIn;
let probe: Signed;
let other: Signed;
let fileId: string;
/** How far ahead of the wall clock the host's clock runs. */
let skewMs = 0;

before(async () => {
  host = await startHost({ now: () => Date.now() + skewMs });
  shell = await startShell();
  me = await signIn(host, shell);
  probe = await signed(await newKey(), "probe", "Probe", 1);
  other = await signed(await newKey(), "probe", "Probe", 1);
  fileId = (await me.client.create(probe.app, "Probe")).id;
});
after(async () => {
  await host?.close();
  await shell?.close();
});

type Jar = Map<string, string>;
function keep(from: Response | string[], jar: Jar = new Map()): Jar {
  for (const c of Array.isArray(from) ? from : from.headers.getSetCookie()) {
    const pair = c.split(";")[0]!;
    const i = pair.indexOf("=");
    if (/;\s*Max-Age=0/i.test(c)) jar.delete(pair.slice(0, i));
    else jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
  return jar;
}
const cookies = (jar: Jar) => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

/** Where Add account → Custom sends the owner to approve the shell. */
async function approvePage(): Promise<string> {
  const info = await discoverHost(host.origin, shell.fetch);
  const a = await newAuthorization();
  return authorizeUrl(info, { clientId: shell.clientId, redirectUri: shell.redirectUri, challenge: a.challenge, state: a.state });
}

/** The owner approves the shell on the host's page: the cookies it leaves. */
async function approved(): Promise<Jar> {
  const res = await approve(await approvePage(), PASSWORD);
  assert.equal(res.status, 303);
  return keep(res);
}

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}
/** An app's frame on appOS's dev sandbox: the origin its DID and chain prove (the kit's labelInChain). */
function appFrame(did: string, chain = randomBytes(32).toString("base64url").slice(0, 43)) {
  const label = base32(
    createHash("sha256")
      .update(JSON.stringify(["appos:chained", chain, did]))
      .digest(),
  ).slice(0, 52);
  return { did, chain, origin: `http://${label}.localhost:10032` };
}

/** What the broker page posts for an asker (its own fetch: x-dbat, same origin). */
function broker(path: "/dbat/token" | "/dbat/refresh", jar: Jar, body: unknown) {
  return fetch(`${host.origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-dbat": "1", cookie: cookies(jar) },
    body: JSON.stringify(body),
  });
}

/** An app's token, as the broker gets one the first time: no refresh cookie yet, so the broker cookie. */
async function tokenFor(frame: ReturnType<typeof appFrame>, jar: Jar, from = shell.origin): Promise<string> {
  const res = await broker("/dbat/refresh", jar, { did: frame.did, chain: frame.chain, origin: frame.origin, shell: from });
  const body = (await res.json()) as { token?: string; error?: string };
  assert.equal(res.status, 200, JSON.stringify(body));
  keep(res, jar);
  return body.token!;
}

/** The app's own call to its file, from its frame. */
function door(path: string, init: { token?: string; origin?: string; method?: string; body?: unknown; hash?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-appos-client-hash": init.hash ?? probe.hash };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.origin) headers.origin = init.origin;
  return fetch(`${host.origin}/api/cloud/app/v1${path}`, {
    method: init.method ?? "POST",
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
}
/** A file's id as appOS names it (its host's part first), on the door's path. */
const full = (id: string) => encodeURIComponent(id);
/** The id on the host's own wire. */
const local = (id: string) => {
  const ref = parseLiveWorkerId(id)!;
  return `${ref.name}-${ref.key}`;
};

test("the host's metadata names its broker and the key its app tokens are signed with", async () => {
  const meta = (await (await fetch(`${host.origin}/.well-known/openid-configuration`)).json()) as Record<string, string>;
  assert.deepEqual(meta, {
    issuer: host.origin,
    jwks_uri: `${host.origin}/.well-known/jwks.json`,
    dbat_frame_endpoint: `${host.origin}/dbat/frame`,
    dbat_signin_endpoint: `${host.origin}/dbat/signin`,
  });
  const jwks = (await (await fetch(meta.jwks_uri!)).json()) as { keys: { kty: string; crv: string; alg: string; d?: string }[] };
  assert.equal(jwks.keys.length, 1);
  assert.deepEqual([jwks.keys[0]!.kty, jwks.keys[0]!.crv, jwks.keys[0]!.alg, jwks.keys[0]!.d], ["OKP", "Ed25519", "EdDSA", undefined]);
  const frame = await fetch(meta.dbat_frame_endpoint!);
  assert.equal(frame.status, 200);
  assert.match(frame.headers.get("content-security-policy") ?? "", /frame-ancestors \*/);
});

test("approving a shell signs the owner in here: its app gets a token of its own and calls its file directly", async () => {
  const jar = await approved();
  assert.ok(jar.has("__Host-apposd_session") && jar.has("__Host-dbat_session"), [...jar.keys()].join(","));
  const frame = appFrame(probe.did);
  const token = await tokenFor(frame, jar);
  assert.ok(jar.has("__Host-dbat_refresh"));
  const rpc = await door(`/actor/${full(fileId)}/_rpc`, { token, origin: frame.origin, body: { method: "count", args: [] } });
  assert.equal(rpc.status, 200, await rpc.clone().text());
  assert.equal(rpc.headers.get("access-control-allow-origin"), frame.origin);
  assert.equal(((await rpc.json()) as { result: number }).result, 1);
  const res = await door(`/actor/${full(fileId)}/whoami`, { token, origin: frame.origin, method: "GET" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), frame.origin);
});

test("an app's answer streams while its token lasts: past the token's expiry, the stream ends in an error", async () => {
  const frame = appFrame(probe.did);
  const token = await tokenFor(frame, await approved());
  const res = await door(`/actor/${full(fileId)}/drip`, { token, origin: frame.origin, method: "GET" });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), "drip\n");
  skewMs = 11 * 60_000;
  try {
    await assert.rejects(async () => {
      for (let i = 0; i < 50; i++) if ((await reader.read()).done) return;
    });
  } finally {
    skewMs = 0;
  }
});

test("Draw's page streams its board straight from its own origin, with its own token", async () => {
  const draw = await signed(await newKey(), "draw", "Board", 1);
  const { id } = await me.client.create(draw.app, "Board");
  const frame = appFrame(draw.did);
  const token = await tokenFor(frame, await approved());
  // Statewire's HTTP transport as cloudTransport sends it through appos-client's directFetch: from the app's frame.
  const page: typeof fetch = (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    headers.set("origin", frame.origin);
    headers.set("x-appos-client-hash", draw.hash);
    return fetch(`${host.origin}/api/cloud/app/v1/actor/${full(id)}${String(input)}`, { ...init, headers });
  };
  const board = new StatewireClient<{ strokes: unknown[]; live: Record<string, unknown> } | undefined, { commit(stroke: unknown): void }>({
    transport: StatewireHttp({ url: "/sw", fetch: page }),
  });
  try {
    assert.deepEqual(await board.until(), { strokes: [], live: {} });
    await board.commands.commit({ id: "s1", color: "#111111", size: 0.009, points: [0.1, 0.1, 0.4, 0.3] });
    assert.equal((await board.until((s) => s.strokes.length > 0)).strokes.length, 1);
  } finally {
    board.dispose();
  }
});

test("each refresh cookie is good once: used again, its family ends", async () => {
  const jar = await approved();
  const frame = appFrame(probe.did);
  await tokenFor(frame, jar);
  const old = new Map(jar);
  const ask = { did: frame.did, chain: frame.chain, origin: frame.origin, shell: shell.origin };
  const next = await broker("/dbat/token", jar, ask);
  assert.equal(next.status, 200);
  keep(next, jar);
  const replayed = await broker("/dbat/token", old, ask);
  assert.notEqual(replayed.status, 200);
  // The family ended with the replay: the newer cookie of it is no good either.
  const after = await broker("/dbat/token", jar, ask);
  assert.notEqual(after.status, 200);
});

test("an app's token is for its own origin and its own files", async () => {
  const jar = await approved();
  const frame = appFrame(probe.did);
  const token = await tokenFor(frame, jar);
  const call = (origin: string, id = fileId) => door(`/actor/${full(id)}/_rpc`, { token, origin, body: { method: "count", args: [] } });
  // Another app's frame holding this token.
  const elsewhere = await call(appFrame(other.did).origin);
  assert.equal(elsewhere.status, 403);
  assert.equal(((await elsewhere.json()) as { error: string }).error, "wrong-origin");
  // Another app's file.
  const theirs = (await me.client.create(other.app, "Probe")).id;
  const notMine = await call(frame.origin, theirs);
  assert.equal(notMine.status, 404);
  // A file named as another host's.
  const res = await door(`/actor/${encodeURIComponent(`other.example-${local(fileId)}`)}/_rpc`, {
    token,
    origin: frame.origin,
    body: { method: "count", args: [] },
  });
  assert.equal(res.status, 404);
  // Only the shell deletes a file.
  const del = await door(`/actor/${full(fileId)}/_delete`, { token, origin: frame.origin });
  assert.equal(del.status, 403);
  assert.equal(((await del.json()) as { error: string }).error, "shell-only");
  assert.ok(host.host.store.file(local(fileId)));
  // No token, or a page that isn't an app's: refused, and readable by nobody.
  for (const r of [
    await door(`/actor/${full(fileId)}/_rpc`, { origin: frame.origin }),
    await door(`/actor/${full(fileId)}/_rpc`, { token, origin: "https://evil.example" }),
  ]) {
    assert.equal(r.status, 403);
    assert.equal(r.headers.get("access-control-allow-origin"), null);
  }
  // A token this host didn't sign.
  const forged = `${token.slice(0, token.lastIndexOf(".") + 1)}${"A".repeat(86)}`;
  const bad = await door(`/actor/${full(fileId)}/_rpc`, { token: forged, origin: frame.origin, body: { method: "count", args: [] } });
  assert.equal(bad.status, 401);
  assert.equal(((await bad.json()) as { error: string }).error, "bad-token");
});

test("an app can't take another app's origin, and a shell nobody approved gets nothing", async () => {
  const jar = await approved();
  const mine = appFrame(probe.did);
  const theirs = appFrame(other.did);
  const posing = await broker("/dbat/refresh", jar, { did: probe.did, chain: mine.chain, origin: theirs.origin, shell: shell.origin });
  assert.equal(posing.status, 403);
  assert.equal(((await posing.json()) as { error: string }).error, "wrong_origin");
  const unknownShell = await broker("/dbat/refresh", jar, { did: mine.did, chain: mine.chain, origin: mine.origin, shell: "http://localhost:9" });
  assert.equal(unknownShell.status, 403);
  assert.equal(((await unknownShell.json()) as { error: string }).error, "consent_required");
});

test("the door's preflight answers an app's origin only", async () => {
  const frame = appFrame(probe.did);
  const ask = (origin: string) =>
    fetch(`${host.origin}/api/cloud/app/v1/actor/${full(fileId)}/_rpc`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type" },
    });
  const ok = await ask(frame.origin);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get("access-control-allow-origin"), frame.origin);
  assert.equal((await ask("https://evil.example")).status, 403);
});

test("/login signs the owner in, /logout ends it, and a new password ends every sign-in here", async () => {
  const page = await fetch(`${host.origin}/login?return=${encodeURIComponent("//evil.example/x")}`);
  assert.match(await page.text(), /name="return" value="\/"/);
  const post = (password: string, to: string) =>
    fetch(`${host.origin}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: host.origin },
      body: new URLSearchParams({ password, return: to }),
    });
  assert.equal((await post("not the password", "/")).status, 401);
  const forged = await fetch(`${host.origin}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example" },
    body: new URLSearchParams({ password: PASSWORD, return: "/" }),
  });
  assert.equal(forged.status, 403);
  assert.equal(forged.headers.getSetCookie().length, 0);
  const signedIn = await post(PASSWORD, "/dbat/signin?x=1");
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get("location"), `${host.origin}/dbat/signin?x=1`);
  const jar = keep(signedIn);
  const frame = appFrame(probe.did);
  await tokenFor(frame, jar);

  const out = await fetch(`${host.origin}/logout`, { method: "POST", redirect: "manual", headers: { origin: host.origin, cookie: cookies(jar) } });
  assert.equal(out.status, 303);
  keep(out, jar);
  assert.ok(!jar.has("__Host-apposd_session") && !jar.has("__Host-dbat_session"));

  const again = await approved();
  await tokenFor(frame, again);
  host.host.store.endAllSessions();
  const ended = await broker("/dbat/token", again, { did: frame.did, chain: frame.chain, origin: frame.origin, shell: shell.origin });
  assert.equal(ended.status, 401);
});

test("a sign-in that ends here (expired, or ended on the host) ends its app tokens at their next ask", async () => {
  const jar = await approved();
  const frame = appFrame(probe.did);
  await tokenFor(frame, jar);
  const ask = { did: frame.did, chain: frame.chain, origin: frame.origin, shell: shell.origin };
  const fine = await broker("/dbat/token", jar, ask);
  assert.equal(fine.status, 200);
  keep(fine, jar);
  const sid = jar.get("__Host-apposd_session")!.split(".")[0]!;
  host.host.store.endSession(sid);
  const ended = await broker("/dbat/token", jar, ask);
  assert.equal(ended.status, 401);
  assert.equal(((await ended.json()) as { error: string }).error, "login_required");
});

test("behind a proxy the host is still its own origin: the app tokens' metadata never takes the request's address", async () => {
  // What tailscale serve hands apposd: plain http, and the Host the browser used (or anything a caller sends).
  for (const at of ["http://proxied.example:8443", "http://evil.example"]) {
    const meta = (await (await host.host.fetch(new Request(`${at}/.well-known/openid-configuration`))).json()) as Record<string, string>;
    assert.equal(meta.issuer, host.origin);
    assert.equal(meta.dbat_frame_endpoint, `${host.origin}/dbat/frame`);
  }
  // A body still arrives: the approve form, posted through the proxy.
  const posted = await host.host.fetch(
    new Request("http://proxied.example/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: host.origin },
      body: new URLSearchParams({ password: "not the password", return: "/" }),
    }),
  );
  assert.equal(posted.status, 401);
});

test("signing a device out ends every sign-in on the host's pages, and its shell's approval goes with its last device", async () => {
  const laptopShell = await startShell("Laptop");
  try {
    const laptop = await signIn(host, laptopShell);
    const jar = keep(laptop.setCookies);
    const frame = appFrame(probe.did);
    await tokenFor(frame, jar, laptopShell.origin);
    // The owner had also allowed that shell on the consent page.
    host.host.store.dbat.exec("INSERT INTO shells (origin, at) VALUES (?, ?)", laptopShell.origin, Date.now());
    const elsewhere = await approved();
    await tokenFor(frame, elsewhere);

    // The laptop is lost: signed out from the host (apposd revoke) or from appOS, the same row goes.
    await revokeHostToken(host.origin, laptop.token, laptop.key, laptopShell.fetch);
    const ask = (j: Jar, from: string) => broker("/dbat/token", j, { did: frame.did, chain: frame.chain, origin: frame.origin, shell: from });
    assert.notEqual((await ask(jar, laptopShell.origin)).status, 200);
    // Its sign-in here is gone too, so the consent page asks for the password before anything is allowed again.
    const consent = await fetch(
      `${host.origin}/dbat/signin?${new URLSearchParams({ client_id: laptopShell.clientId, redirect_uri: laptopShell.redirectUri })}`,
      {
        redirect: "manual",
        headers: { cookie: cookies(jar) },
      },
    );
    assert.ok(consent.status === 302 || consent.status === 303, `${consent.status}`);
    assert.match(consent.headers.get("location") ?? "", /^\/login\?/);
    assert.equal(host.host.store.dbat.exec("SELECT 1 FROM shells WHERE origin = ?", laptopShell.origin).toArray().length, 0);
    // Other devices keep their place in appOS; their apps sign in here once more.
    assert.equal((await ask(elsewhere, shell.origin)).status, 401);
    assert.ok(await me.client.list(probe.app));
  } finally {
    await laptopShell.close();
  }
});

test("signing in again ends the sign-in this browser had, so signing out ends everything it made", async () => {
  const jar = await approved();
  const frame = appFrame(probe.did);
  await tokenFor(frame, jar);
  const older = new Map(jar);
  keep(await approve(await approvePage(), PASSWORD, "approve", undefined, cookies(jar)), jar);
  assert.notEqual(jar.get("__Host-apposd_session"), older.get("__Host-apposd_session"));
  const ask = { did: frame.did, chain: frame.chain, origin: frame.origin, shell: shell.origin };
  assert.equal((await broker("/dbat/token", older, ask)).status, 401);
});

test("the broker reads at most 16 KB of a request", async () => {
  const big = await fetch(`${host.origin}/dbat/token`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-dbat": "1" },
    body: JSON.stringify({ origin: "https://x.example", pad: "x".repeat(17 * 1024) }),
  });
  assert.equal(big.status, 413);
  // Sent in pieces, with no length up front.
  const streamed = await fetch(`${host.origin}/dbat/signin`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new ReadableStream({
      start(c) {
        for (let i = 0; i < 64; i++) c.enqueue(new Uint8Array(1024).fill(0x61));
        c.close();
      },
    }),
    duplex: "half",
  } as RequestInit);
  assert.equal(streamed.status, 413);
});

test("asked about many shells at once, the broker looks up a few of their client documents at a time", async () => {
  let now = 0;
  let most = 0;
  let asked = 0;
  const other = await startHost({
    lookup: async () => {
      asked += 1;
      now += 1;
      most = Math.max(most, now);
      await new Promise((r) => setTimeout(r, 50));
      now -= 1;
      throw new Error("no such host");
    },
  });
  try {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        fetch(`${other.origin}/dbat/token`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-dbat": "1" },
          body: JSON.stringify({ origin: `https://shell${i}.example`, client_id: `https://shell${i}.example/client.json` }),
        }).then((r) => r.body?.cancel()),
      ),
    );
  } finally {
    await other.close();
  }
  assert.ok(asked > 0 && most <= 4, `${asked} lookups, ${most} at once`);
});
