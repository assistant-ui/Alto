// One user's Atmosphere account (cloud/atproto-client.ts) against the fake Atmosphere (tests/fake-atproto.ts): the
// sign-in (PAR, PKCE, DPoP, private_key_jwt), every call's checks, the scope a sign-in asks for, step-up, refresh,
// revocation, and what is kept sealed. No network.
import { describe, expect, it } from "vitest";
import { generateClientAssertionKey } from "@atcute/oauth-node-client";
import { AtprotoAccountCore, parseAtprotoPolicy, type AtprotoResult, type AtprotoStore } from "../../cloud/atproto-client";
import { ATPROTO_CALLBACK_PATH, TEST_ATPROTO_CLIENT, TEST_ATPROTO_DOH, TEST_ATPROTO_PLC, scopeOfClientPath, type AtprotoPolicy } from "../../cloud/atproto";
import { keysKey, openKey, sealKey } from "../../cloud/ai-keys";
import { createFakeAtproto } from "../fake-atproto";

const SECRET = "YXBwb3MtdGVzdC1haS1rZXlzLXNlY3JldC0zMmJ5dGU=";
const APP = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
const OTHER = "did:key:z6MkjchhfUsD6mmvni8mCdXHw216Xrm9bQe2mBH1P5RDjVJG";
const REDIRECT = `${TEST_ATPROTO_CLIENT}${ATPROTO_CALLBACK_PATH}`;
const DOCS = { collections: ["site.standard.document"], blobs: ["image/*"], rpc: [] };

const memory = (): AtprotoStore & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>();
  return { data, get: (k) => structuredClone(data.get(k)) as never, put: (k, v) => void data.set(k, structuredClone(v)), delete: (k) => void data.delete(k) };
};

async function setup(opts: { clientKey?: boolean; service?: Parameters<typeof createFakeAtproto>[0]["service"]; spacesPilot?: (app: string) => boolean } = {}) {
  const key = await generateClientAssertionKey("k1", "ES256");
  const store = memory();
  const aes = await keysKey(SECRET);
  /** Set to make the PDS unreachable. */
  const down = { pds: false };
  let account!: AtprotoAccountCore;
  const fake = createFakeAtproto({
    ...(opts.service ? { service: opts.service } : {}),
    // The authorization server reads appOS's metadata from its client_id URL, as a real one does.
    async clientMetadata(clientId) {
      const scope = scopeOfClientPath(new URL(clientId).pathname);
      if (!scope) throw new Error(`not appOS's client: ${clientId}`);
      const { buildClientMetadata, Keyset } = await import("@atcute/oauth-node-client");
      const { clientMetadataInput } = await import("../../cloud/atproto");
      return buildClientMetadata(clientMetadataInput(TEST_ATPROTO_CLIENT, [TEST_ATPROTO_CLIENT], scope) as never, new Keyset([key])) as never;
    },
  });
  account = new AtprotoAccountCore({
    store,
    seal: (p) => sealKey(aes, "atproto:u1", p),
    open: (s) => openKey(aes, "atproto:u1", s),
    ...(opts.clientKey === false ? {} : { client: { kind: "confidential" as const, key, origin: TEST_ATPROTO_CLIENT, redirectOrigins: [TEST_ATPROTO_CLIENT] } }),
    plc: TEST_ATPROTO_PLC,
    doh: TEST_ATPROTO_DOH,
    ...(opts.spacesPilot ? { spacesPilot: opts.spacesPilot } : {}),
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => (down.pds && new Request(input, init).url.startsWith("https://pds.atproto.test/xrpc/") ? Promise.reject(new TypeError("fetch failed")) : fake.fetch(input, init))) as typeof fetch,
  });
  /** The person signs in at their PDS and the browser comes back to Settings. */
  const connect = async (o: Parameters<AtprotoAccountCore["startConnect"]>[2] = {}) => {
    const started = await account.startConnect("u1", REDIRECT, o);
    if (!("url" in started)) throw new Error(`refused: ${started.message}`);
    const back = await fake.fetch(started.url, { redirect: "manual" });
    const location = new URL(back.headers.get("location")!);
    return { url: new URL(started.url), result: await account.finishConnect("u1", location.searchParams) };
  };
  const allow = (did: string, p: Omit<AtprotoPolicy, "allowed"> = DOCS, allowed = true) => account.setPolicies("u1", { [did]: { allowed, ...p } });
  /** Rewrites the sealed session in the store, as if time or the PDS had moved on. */
  const editSession = async (edit: (s: { tokenSet: { expires_at?: number } }) => void) => {
    const id = (store.get<{ session: string }>("connected") as { session: string }).session;
    const session = JSON.parse(await openKey(aes, "atproto:u1", store.get(`session:${id}`)!)) as { tokenSet: { expires_at?: number } };
    edit(session);
    store.put(`session:${id}`, await sealKey(aes, "atproto:u1", JSON.stringify(session)));
  };
  return { account, fake, store, connect, allow, down, editSession };
}

const xrpc = (nsid: string, input?: Record<string, unknown>, params?: Record<string, string>) => ({
  method: input ? "POST" : "GET",
  path: `/xrpc/${nsid}${params ? `?${new URLSearchParams(params)}` : ""}`,
  headers: input ? { "content-type": "application/json" } : {},
  body: input ? JSON.stringify(input) : null,
});
const code = (r: AtprotoResult) => ("refused" in r ? r.refused : "ok" in r ? r.ok.status : "whoami");

describe("AtprotoAccountCore", () => {
  it("signs in with the handle, asks for what allowed apps need, and keeps the session sealed", async () => {
    const { account, fake, store, connect, allow } = await setup();
    allow(APP);
    const { url, result } = await connect({ identifier: "@Alice.atproto.test" });
    expect(url.origin + url.pathname).toBe("https://auth.atproto.test/oauth/authorize");
    expect(result).toEqual({ did: fake.did, handle: fake.handle });
    const s = account.summary();
    expect(s.connected).toMatchObject({ did: fake.did, handle: fake.handle, scope: "atproto repo:site.standard.document blob:image/*" });
    // The tokens and the DPoP key are only ever in the store sealed.
    const raw = JSON.stringify([...store.data]);
    expect(raw).not.toContain("at_");
    expect(raw).not.toContain('"d":');
    expect(raw).not.toContain("rt_");
  });

  it("starts from the account the assistant-ui account links, and needs one to start", async () => {
    const { account, fake, connect } = await setup();
    expect(await account.startConnect("u1", REDIRECT)).toMatchObject({ refused: "bad-request" });
    account.link("u1", { did: fake.did, handle: "stale.example.com" });
    const { result } = await connect();
    // The handle comes from resolving the DID, not from the claim.
    expect(result).toEqual({ did: fake.did, handle: fake.handle });
    expect(await account.startConnect("u1", REDIRECT, { identifier: "not a handle" })).toMatchObject({ refused: "bad-request" });
    expect(await account.startConnect("u1", REDIRECT, { identifier: "nobody.atproto.test" })).toMatchObject({ refused: "bad-request", message: expect.stringContaining("couldn't find") });
  });

  it("answers whoami from the link before any sign-in, but only for an allowed app", async () => {
    const { account, fake } = await setup();
    const caller = { app: APP, declared: DOCS };
    expect(code(await account.call(caller, { whoami: true }))).toBe("not-connected");
    account.link("u1", { did: fake.did, handle: fake.handle });
    expect(code(await account.call(caller, { whoami: true }))).toBe("ask");
    account.setPolicies("u1", { [APP]: { allowed: false, ...DOCS } });
    expect(code(await account.call(caller, { whoami: true }))).toBe("denied");
    account.setPolicies("u1", { [APP]: { allowed: true, ...DOCS } });
    expect(await account.call(caller, { whoami: true })).toEqual({ whoami: { did: fake.did, handle: fake.handle } });
    // Unlinked in accounts: the next token says so.
    account.link("u1", null);
    expect(code(await account.call(caller, { whoami: true }))).toBe("not-connected");
  });

  it("writes, reads and uploads within the ceiling, as the session's DID", async () => {
    const { account, fake, connect, allow } = await setup();
    allow(APP);
    await connect({ identifier: fake.handle });
    const caller = { app: APP, declared: DOCS };
    const created = await account.call(caller, xrpc("com.atproto.repo.createRecord", { repo: fake.did, collection: "site.standard.document", record: { title: "Hello" } }));
    expect(code(created)).toBe(200);
    const { uri } = JSON.parse((created as { ok: { body: string } }).ok.body) as { uri: string };
    const rkey = uri.split("/").pop()!;
    const got = await account.call(caller, xrpc("com.atproto.repo.getRecord", undefined, { repo: fake.did, collection: "site.standard.document", rkey }));
    expect(JSON.parse((got as { ok: { body: string } }).ok.body)).toMatchObject({ uri, value: { title: "Hello" } });
    expect(code(await account.call(caller, xrpc("com.atproto.repo.listRecords", undefined, { repo: fake.did, collection: "site.standard.document" })))).toBe(200);
    const png = new Uint8Array([137, 80, 78, 71]).buffer;
    expect(code(await account.call(caller, { method: "POST", path: "/xrpc/com.atproto.repo.uploadBlob", headers: { "content-type": "image/png" }, body: png }))).toBe(200);
    expect(fake.blobs).toEqual([expect.objectContaining({ mime: "image/png", size: 4 })]);
    // A PDS error is the PDS's answer, for the app's client to read.
    const missing = await account.call(caller, xrpc("com.atproto.repo.getRecord", undefined, { repo: fake.did, collection: "site.standard.document", rkey: "nope" }));
    expect((missing as { ok: { status: number; body: string } }).ok).toMatchObject({ status: 400, body: expect.stringContaining("RecordNotFound") });
  });

  it("refuses what the manifest doesn't declare, and asks again for what the user hasn't seen", async () => {
    const { account, fake, connect, allow } = await setup();
    allow(APP);
    await connect({ identifier: fake.handle });
    const post = xrpc("com.atproto.repo.createRecord", { repo: fake.did, collection: "app.bsky.feed.post", record: {} });
    expect(code(await account.call({ app: APP, declared: DOCS }, post))).toBe("scope");
    // A newer build declares app.bsky.feed.post: declared, but not what the user allowed.
    const wider = { ...DOCS, collections: [...DOCS.collections, "app.bsky.feed.post"] };
    expect(code(await account.call({ app: APP, declared: wider }, post))).toBe("ask");
    // Allowed now, but the session's scope doesn't cover it: connect again, asking for more.
    allow(APP, wider);
    expect(code(await account.call({ app: APP, declared: wider }, post))).toBe("more-scope");
    const { url } = await connect();
    expect(code(await account.call({ app: APP, declared: wider }, post))).toBe(200);
    expect(url.searchParams.get("request_uri")).toBeTruthy();
    // The sign-in before was revoked at the PDS: one session per user.
    expect(account.summary().connected?.scope).toBe("atproto repo?collection=app.bsky.feed.post&collection=site.standard.document blob:image/*");
    expect(code(await account.call({ app: OTHER, declared: DOCS }, post))).toBe("ask");
    expect(code(await account.call({ app: APP, declared: undefined }, post))).toBe("not-declared");
  });

  it("asks for an app being allowed now, and proxies its declared queries", async () => {
    const { account, fake, connect } = await setup();
    const knot = { collections: [], blobs: [], rpc: [{ lxm: ["dev.knotless.getFeed"], aud: "did:web:knotless.dev#knotless_appview" }] };
    await connect({ identifier: fake.handle, add: knot });
    expect(account.summary().connected?.scope).toBe("atproto rpc:dev.knotless.getFeed?aud=did:web:knotless.dev%23knotless_appview");
    account.setPolicies("u1", { [APP]: { allowed: true, ...knot } });
    const feed = { method: "GET", path: "/xrpc/dev.knotless.getFeed?limit=5", headers: { "atproto-proxy": "did:web:knotless.dev#knotless_appview" }, body: null };
    const r = await account.call({ app: APP, declared: knot }, feed);
    expect(JSON.parse((r as { ok: { body: string } }).ok.body)).toEqual({ proxied: "did:web:knotless.dev#knotless_appview", nsid: "dev.knotless.getFeed", params: { limit: "5" } });
    expect(code(await account.call({ app: APP, declared: knot }, { ...feed, headers: { "atproto-proxy": "did:web:evil.example#svc" } }))).toBe("scope");
  });

  it("passes a proxied service's 401 back to the app, and keeps the session", async () => {
    const knot = { collections: [], blobs: [], rpc: [{ lxm: ["dev.knotless.getFeed"], aud: "did:web:knotless.dev#knotless_appview" }] };
    const { account, fake, connect } = await setup({
      service: (nsid) =>
        nsid === "dev.knotless.getFeed"
          ? new Response(JSON.stringify({ error: "ScopeMissingError", message: "no" }), { status: 401, headers: { "content-type": "application/json", "www-authenticate": 'DPoP error="invalid_token"' } })
          : undefined,
    });
    await connect({ identifier: fake.handle, add: knot });
    account.setPolicies("u1", { [APP]: { allowed: true, ...knot } });
    const feed = { method: "GET", path: "/xrpc/dev.knotless.getFeed", headers: { "atproto-proxy": "did:web:knotless.dev#knotless_appview" }, body: null };
    const r = await account.call({ app: APP, declared: knot }, feed);
    expect(code(r)).toBe(401);
    expect(account.summary().connected).not.toBeNull();
  });

  it("refreshes an expired token, and asks to reconnect once the PDS revoked appOS", async () => {
    const { account, fake, connect, allow } = await setup();
    allow(APP);
    await connect({ identifier: fake.handle });
    const caller = { app: APP, declared: DOCS };
    const list = xrpc("com.atproto.repo.listRecords", undefined, { repo: fake.did, collection: "site.standard.document" });
    fake.expireAccess();
    expect(code(await account.call(caller, list))).toBe(200);
    fake.revokeAll();
    expect(code(await account.call(caller, list))).toBe("reconnect");
    expect(account.summary().connected).toBeNull();
    expect(code(await account.call(caller, list))).toBe("not-connected");
  });

  it("disconnects at the PDS, and refuses a sign-in that isn't this account's", async () => {
    const { account, fake, connect, allow } = await setup();
    allow(APP);
    await connect({ identifier: fake.handle });
    expect(await account.disconnect()).toEqual({ revoked: true });
    expect(account.summary().connected).toBeNull();
    expect(await account.finishConnect("u1", new URLSearchParams({ code: "x", state: "forged", iss: "https://auth.atproto.test" }))).toMatchObject({ refused: "bad-request" });
    expect(() => account.link("u2", null)).toThrow(/mismatch/);
  });

  it("asks to reconnect when the PDS refuses to refresh an expired session", async () => {
    const { account, fake, connect, allow, editSession } = await setup();
    allow(APP);
    await connect({ identifier: fake.handle });
    fake.revokeAll();
    // The session's own clock says it expired: the client refreshes before calling, and the refresh is refused.
    await editSession((s) => (s.tokenSet.expires_at = Date.now() - 1000));
    const list = xrpc("com.atproto.repo.listRecords", undefined, { repo: fake.did, collection: "site.standard.document" });
    expect(code(await account.call({ app: APP, declared: DOCS }, list))).toBe("reconnect");
    expect(account.summary().connected).toBeNull();
  });

  it("asks to reconnect when the account moved to a host with another authorization server", async () => {
    const { account, fake, connect, allow, editSession } = await setup();
    allow(APP);
    await connect({ identifier: fake.handle });
    fake.moveAccount();
    // Its next refresh finds the DID's PDS behind another issuer than the one that granted the session.
    await editSession((s) => (s.tokenSet.expires_at = Date.now() - 1000));
    const list = xrpc("com.atproto.repo.listRecords", undefined, { repo: fake.did, collection: "site.standard.document" });
    expect(code(await account.call({ app: APP, declared: DOCS }, list))).toBe("reconnect");
    expect(account.summary().connected).toBeNull();
  });

  it("says the PDS is unavailable when it doesn't answer, and keeps the session", async () => {
    const { account, fake, connect, allow, down } = await setup();
    allow(APP);
    await connect({ identifier: fake.handle });
    down.pds = true;
    const list = xrpc("com.atproto.repo.listRecords", undefined, { repo: fake.did, collection: "site.standard.document" });
    expect(code(await account.call({ app: APP, declared: DOCS }, list))).toBe("unavailable");
    expect(account.summary().connected).not.toBeNull();
    down.pds = false;
    expect(code(await account.call({ app: APP, declared: DOCS }, list))).toBe(200);
  });

  it("asks for more when the PDS itself refuses a scope appOS thought it had", async () => {
    const { account, fake, store, connect, allow } = await setup();
    const wider = { ...DOCS, collections: [...DOCS.collections, "app.bsky.feed.post"] };
    allow(APP);
    await connect({ identifier: fake.handle });
    allow(APP, wider);
    // appOS's record of the scope says posts; the PDS granted only documents.
    store.put("connected", { ...store.get<Record<string, unknown>>("connected"), scope: "atproto repo:*" });
    const post = xrpc("com.atproto.repo.createRecord", { repo: fake.did, collection: "app.bsky.feed.post", record: {} });
    expect(code(await account.call({ app: APP, declared: wider }, post))).toBe("more-scope");
  });

  it("refuses an answer over 8 MB", async () => {
    const { account, fake, connect, allow } = await setup();
    allow(APP);
    await connect({ identifier: fake.handle });
    const caller = { app: APP, declared: DOCS };
    const big = "x".repeat(1000 * 1000 - 200);
    for (let i = 0; i < 9; i++) expect(code(await account.call(caller, xrpc("com.atproto.repo.createRecord", { repo: fake.did, collection: "site.standard.document", record: { big } })))).toBe(200);
    expect(code(await account.call(caller, xrpc("com.atproto.repo.listRecords", undefined, { repo: fake.did, collection: "site.standard.document" })))).toBe("too-large");
  });

  it("refuses a sign-in the person declined at their PDS", async () => {
    const { account, fake, store } = await setup();
    expect(await account.startConnect("u1", REDIRECT, { identifier: fake.handle })).toHaveProperty("url");
    const [state] = Object.keys(store.get<Record<string, unknown>>("states")!);
    expect(await account.finishConnect("u1", new URLSearchParams({ error: "access_denied", error_description: "The user said no", state: state!, iss: "https://auth.atproto.test" }))).toMatchObject({ refused: "bad-request" });
    expect(account.summary().connected).toBeNull();
  });

  it("forgets a decision, keeps an unchanged link as it is, and disconnects with nothing connected", async () => {
    const { account, fake, store, allow } = await setup();
    allow(APP);
    account.setPolicies("u1", { [APP]: null });
    expect(account.summary().apps).toEqual({});
    account.link("u1", { did: fake.did });
    const before = store.data.get("linked");
    account.link("u1", { did: fake.did });
    expect(store.data.get("linked")).toBe(before);
    expect(await account.disconnect()).toEqual({ revoked: false });
  });

  it("is off without a client key", async () => {
    const { account } = await setup({ clientKey: false });
    expect(account.summary().configured).toBe(false);
    expect(code(await account.call({ app: APP, declared: DOCS }, { whoami: true }))).toBe("not-configured");
    expect(await account.startConnect("u1", REDIRECT, { identifier: "alice.atproto.test" })).toMatchObject({ refused: "not-configured" });
  });
});

describe("AtprotoAccountCore with spaces (the pilot)", () => {
  const TYPE = "com.assistant-ui.appos.baseline.notes";
  const NOTE = "com.assistant-ui.appos.baseline.note";
  const NOTES = { collections: [], blobs: [], rpc: [], spaces: [{ type: TYPE, collections: [NOTE] }] };
  const post = (nsid: string, input: Record<string, unknown>) => xrpc(nsid, input);

  it("makes a memberspace, writes the person's note into it, and manages its members, for an app in the pilot", async () => {
    const { account, fake, connect, allow } = await setup({ spacesPilot: (app) => app === APP });
    allow(APP, NOTES);
    await connect({ identifier: fake.handle });
    expect(account.summary().connected?.scope).toBe(
      `atproto space:${TYPE}?authority=*&collection=${NOTE}&action=read_self&action=create&action=update&action=delete space:${TYPE}?action=read_self&manage=create&manage=update`,
    );
    const caller = { app: APP, declared: NOTES };
    const made = await account.call(caller, post("com.atproto.space.createSpace", { spaceType: TYPE, policy: { $type: "com.atproto.memberspace.policy" } }));
    const { space } = JSON.parse((made as { ok: { body: string } }).ok.body) as { space: string };
    expect(space).toMatch(new RegExp(`^at:space/${fake.did}/${TYPE}/`));
    expect(code(await account.call(caller, post("com.atproto.space.createRecord", { space, repo: fake.did, collection: NOTE, record: { $type: NOTE, text: "hi" } })))).toBe(200);
    expect(code(await account.call(caller, post("com.atproto.memberspace.putMembers", { space, members: [{ did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb", read: true, write: false }] })))).toBe(200);
    expect([...fake.spaceRecords.values()].map((r) => r.value)).toEqual([{ $type: NOTE, text: "hi" }]);
    expect(fake.spaces.get(space)?.members).toEqual([{ did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb", read: true, write: false }]);
    // Outside the declared type or collection, another policy, or someone else's members: never.
    expect(code(await account.call(caller, post("com.atproto.space.createRecord", { space, repo: fake.did, collection: "app.bsky.feed.post", record: {} })))).toBe("scope");
    expect(code(await account.call(caller, post("com.atproto.space.createSpace", { spaceType: TYPE, policy: { $type: "com.atproto.personalspace.policy" } })))).toBe("bad-request");
    expect(code(await account.call(caller, post("com.atproto.memberspace.putMembers", { space: `at:space/did:plc:bbbbbbbbbbbbbbbbbbbbbbbb/${TYPE}/x`, members: [] })))).toBe("bad-request");
  });

  it("leaves spaces out for an app the host hasn't put in the pilot: not asked for, and refused", async () => {
    const { account, fake, connect, allow } = await setup();
    allow(APP, NOTES);
    await connect({ identifier: fake.handle });
    expect(account.summary().connected?.scope).toBe("atproto");
    expect(code(await account.call({ app: APP, declared: NOTES }, post("com.atproto.space.createSpace", { spaceType: TYPE, policy: { $type: "com.atproto.memberspace.policy" } })))).toBe("scope");
    expect(fake.spaces.size).toBe(0);
  });
});

describe("AtprotoAccountCore as a loopback client (a personal host)", () => {
  it("signs in with no key and no metadata to serve, back to 127.0.0.1, and writes as the account", async () => {
    const aes = await keysKey(SECRET);
    const fake = createFakeAtproto({ clientMetadata: async () => Promise.reject(new Error("a loopback client has no document")) });
    const redirectUri = "http://127.0.0.1:7700/settings/atmosphere";
    const account = new AtprotoAccountCore({
      store: memory(),
      seal: (p) => sealKey(aes, "atproto:me", p),
      open: (s) => openKey(aes, "atproto:me", s),
      client: { kind: "loopback", redirectUri },
      plc: TEST_ATPROTO_PLC,
      doh: TEST_ATPROTO_DOH,
      fetch: fake.fetch as typeof fetch,
    });
    account.setPolicies("me", { [APP]: { allowed: true, ...DOCS } });
    const started = await account.startConnect("me", redirectUri, { identifier: fake.handle });
    const url = new URL((started as { url: string }).url);
    expect(url.searchParams.get("client_id")).toMatch(/^http:\/\/localhost\?/);
    const back = new URL((await fake.fetch(url, { redirect: "manual" })).headers.get("location")!);
    expect(`${back.origin}${back.pathname}`).toBe(redirectUri);
    expect(await account.finishConnect("me", back.searchParams)).toEqual({ did: fake.did, handle: fake.handle });
    const made = await account.call({ app: APP, declared: DOCS }, xrpc("com.atproto.repo.createRecord", { repo: fake.did, collection: "site.standard.document", record: { title: "From a Mac" } }));
    expect(code(made)).toBe(200);
  });
});

describe("parseAtprotoPolicy", () => {
  it("takes { allowed, …ceiling }, and null to forget", () => {
    expect(parseAtprotoPolicy(null)).toBeNull();
    expect(parseAtprotoPolicy({ allowed: true, collections: ["site.standard.document", "bad nsid"] })).toEqual({ allowed: true, collections: ["site.standard.document"], blobs: [], rpc: [] });
    expect(parseAtprotoPolicy({ collections: [] })).toBeUndefined();
    expect(parseAtprotoPolicy("yes")).toBeUndefined();
  });
});
