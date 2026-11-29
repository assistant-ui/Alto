// The shell's host client (src/lib/live-workers/host-client.ts) against
// a fake host: adding a host (authorize URL, PKCE, DPoP-bound token), the
// credentials every request carries, the bundle round, revoking, errors, and
// the router placing LiveWorkers on two of them. The host side's own tests (and the
// end-to-end run with a real host) are nomOS's (apps/web/server/appos-host).
import { describe, expect, it, vi } from "vitest";
import { registerLiveWorkerHost, routeLiveWorker, setDefaultLiveWorkerHost, type LiveWorkerHostRequest, type CloudSide } from "../../src/lib/live-workers/hosts";
import {
  APP_HEADER,
  LiveWorkerHostClient,
  authorizeUrl,
  discoverHost,
  hostAccount,
  hostOrigin,
  isHostToken,
  newAuthorization,
  newDpopKey,
  parseHostInput,
  redeemCode,
  revokeHostToken,
} from "../../src/lib/live-workers/host-client";
import { makeApp, newSigner } from "../cloud/apps";

const TOKEN = "t".repeat(43);
const URL_ = "https://home.example.com";
const CLIENT = "https://appos.test/oauth-client.json";
const REDIRECT = "https://appos.test/accounts";

interface Seen {
  method: string;
  path: string;
  auth: string | null;
  dpop: Record<string, unknown> | null;
  dpopKey: JsonWebKey | null;
  app: string | null;
  hash: string | null;
  leaked: string[];
  credentials?: RequestCredentials;
  bytes: number;
  form?: Record<string, string>;
}

const dec = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString()) as Record<string, unknown>;
const sha = async (s: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))).toString("base64url");

/** A host that wants the bundle once, then answers. */
function fakeHost() {
  const seen: Seen[] = [];
  const bundles = new Set<string>();
  const hostFetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const h = new Headers(init.headers);
    const body = init.body as ArrayBuffer | URLSearchParams | undefined;
    const proof = h.get("dpop");
    seen.push({
      method: init.method ?? "GET",
      path: url.pathname + url.search,
      auth: h.get("authorization"),
      dpop: proof ? dec(proof.split(".")[1]) : null,
      dpopKey: proof ? (dec(proof.split(".")[0]).jwk as JsonWebKey) : null,
      app: h.get(APP_HEADER),
      hash: h.get("x-appos-client-hash"),
      leaked: [...h.keys()].filter((k) => k === "x-appos-roles" || k === "x-appos-user"),
      credentials: init.credentials,
      bytes: body instanceof ArrayBuffer ? body.byteLength : 0,
      form: body instanceof URLSearchParams ? Object.fromEntries(body) : undefined,
    });
    const path = url.pathname.replace("/appos-host/v1", "");
    if (path === "/token" && init.method === "POST")
      return Response.json({ access_token: TOKEN, token_type: "DPoP", account: { name: "Simon", email: "simon@example.com", picture: "https://home.example.com/me.png", extra: 1 } });
    if (path === "/token" && init.method === "DELETE") return new Response(null, { status: 204 });
    if (path.startsWith("/bundles/")) {
      bundles.add(path.slice("/bundles/".length));
      return Response.json({ ok: true });
    }
    if (path === "/actors") return Response.json({ actors: [{ id: "Board-k1", name: "Board", role: "owner" }, { id: "not an id", name: "X", role: "owner" }] });
    const hash = h.get("x-appos-client-hash") ?? "";
    if (!bundles.has(hash)) return Response.json({ error: "bundle-unknown", hash }, { status: 409 });
    if (path === "/actors/Board") return Response.json({ id: "Board-k1", name: "Board", role: "owner" }, { status: 201 });
    if (path === "/actors/Nope") return Response.json({ error: "no-class", message: "No actor Nope." }, { status: 404 });
    if (path === "/actor/Board-k1/_rpc") return Response.json({ result: { user: "simon", roles: ["owner"] } });
    if (path === "/actor/Board-k1/_info") return Response.json({ id: "Board-k1", className: "Board", roles: ["owner"] });
    return Response.json({ error: "not-found" }, { status: 404 });
  }) as typeof globalThis.fetch;
  return { seen, fetch: hostFetch };
}

const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): LiveWorkerHostRequest => ({
  method,
  path,
  headers: new Headers({ "content-type": "application/json", ...headers }),
  body: body === undefined ? undefined : (new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer),
});

const cloud = (signedIn = true): CloudSide => ({
  fetch: async () => Response.json({ actors: [] }),
  signedIn: async () => signedIn,
  declared: async () => true,
  link: async (id) => `https://appos.test/a/app/${id}`,
});

describe("adding a host", () => {
  it("takes https hosts (http only on loopback) and opaque tokens", async () => {
    expect(hostOrigin("https://home.example.com/some/path")).toBe("https://home.example.com");
    expect(hostOrigin("http://localhost:8787")).toBe("http://localhost:8787");
    expect(hostOrigin("http://home.example.com")).toBeUndefined();
    expect(hostOrigin("https://user:pw@home.example.com")).toBeUndefined();
    expect(hostOrigin("javascript:alert(1)")).toBeUndefined();
    // A host's name goes in LiveWorker ids: no IPv6 literals, never "cloud".
    expect(hostOrigin("https://[2001:db8::1]")).toBeUndefined();
    expect(hostOrigin("https://cloud")).toBeUndefined();
    expect(isHostToken(TOKEN)).toBe(true);
    expect(isHostToken("short")).toBe(false);
    const key = await newDpopKey();
    expect(() => new LiveWorkerHostClient({ url: "http://evil.example", token: TOKEN, key })).toThrow();
    expect(() => new LiveWorkerHostClient({ url: URL_, token: "x y", key })).toThrow();
  });

  it("reads what was typed as a host: an address, a URL, or you@host (its login_hint); nothing else", () => {
    expect(parseHostInput(" home.example.com ")).toEqual({ origin: URL_ });
    expect(parseHostInput("https://home.example.com/some/path?x#y")).toEqual({ origin: URL_ });
    expect(parseHostInput("simon@home.example.com")).toEqual({ origin: URL_, loginHint: "simon@home.example.com" });
    expect(parseHostInput("localhost:8787")).toEqual({ origin: "https://localhost:8787" });
    expect(parseHostInput("http://localhost:8787")).toEqual({ origin: "http://localhost:8787" });
    for (const bad of ["", "javascript:alert(1)", "http://home.example.com", "https://u:p@home.example.com", "a@b@home.example.com", "simon@home.example.com/x", "home example.com", "cloud", "data:text/html,hi"]) {
      expect(parseHostInput(bad), bad).toBeUndefined();
    }
  });

  const metadata = (over: Record<string, unknown> = {}) => ({
    issuer: URL_,
    authorization_endpoint: `${URL_}/appos-host/authorize`,
    token_endpoint: `${URL_}/appos-host/v1/token`,
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
    dpop_signing_alg_values_supported: ["ES256"],
    authorization_response_iss_parameter_supported: true,
    ...over,
  });
  const serving = (body: unknown, status = 200) => {
    const seen: { url: string; init: RequestInit }[] = [];
    const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      seen.push({ url: String(input), init });
      return typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status });
    }) as typeof fetch;
    return { seen, fetch: f };
  };

  it("finds a host's sign-in in its RFC 8414 metadata, fetched without credentials or redirects", async () => {
    const host = serving(metadata());
    expect(await discoverHost(URL_, host.fetch)).toEqual({ origin: URL_, authorizationEndpoint: `${URL_}/appos-host/authorize`, iss: true, alwaysOn: false });
    expect(host.seen[0].url).toBe(`${URL_}/.well-known/oauth-authorization-server`);
    expect(host.seen[0].init).toMatchObject({ credentials: "omit", redirect: "error" });
    expect((await discoverHost(URL_, serving(metadata({ authorization_response_iss_parameter_supported: undefined })).fetch)).iss).toBe(false);
    // A host that stays up says so; only true counts.
    expect((await discoverHost(URL_, serving(metadata({ appos_always_on: true })).fetch)).alwaysOn).toBe(true);
    expect((await discoverHost(URL_, serving(metadata({ appos_always_on: "yes" })).fetch)).alwaysOn).toBe(false);
  });

  it("refuses a host that isn't an appOS host or would sign in somewhere else", async () => {
    const refused = async (body: unknown, re: RegExp, status = 200) => expect(discoverHost(URL_, serving(body, status).fetch)).rejects.toThrow(re);
    await refused({ error: "not-found" }, /no sign-in for appOS/, 404);
    await refused("<html>", /isn't JSON/);
    await refused("x".repeat(17 * 1024), /too big/);
    await refused(metadata({ issuer: "https://evil.example" }), /another issuer/);
    await refused(metadata({ authorization_endpoint: "https://evil.example/authorize" }), /another site/);
    await refused(metadata({ authorization_endpoint: "javascript:alert(1)" }), /another site/);
    await refused(metadata({ authorization_endpoint: `${URL_}/authorize#x` }), /another site/);
    await refused(metadata({ token_endpoint: `${URL_}/oauth/token` }), /token endpoint/);
    await refused(metadata({ code_challenge_methods_supported: ["plain"] }), /PKCE/);
    await refused(metadata({ dpop_signing_alg_values_supported: undefined }), /DPoP/);
    await refused(metadata({ response_types_supported: ["token"] }), /authorization code/);
    const down = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    await expect(discoverHost(URL_, down)).rejects.toThrow(/Couldn't reach home\.example\.com's sign-in\. Check the address\. If the host is on your own network, allow appOS/);
  });

  it("sends the user to the host's authorization endpoint with the metadata URL as client_id, PKCE S256, a state and the login hint", async () => {
    const a = await newAuthorization();
    const signIn = { origin: URL_, authorizationEndpoint: `${URL_}/signin?tenant=me&state=old`, iss: true, alwaysOn: false };
    const u = new URL(authorizeUrl(signIn, { clientId: CLIENT, redirectUri: REDIRECT, challenge: a.challenge, state: a.state, loginHint: "simon@home.example.com" }));
    expect(u.origin + u.pathname).toBe(`${URL_}/signin`);
    expect(Object.fromEntries(u.searchParams)).toEqual({
      tenant: "me",
      response_type: "code",
      client_id: CLIENT,
      redirect_uri: REDIRECT,
      code_challenge: a.challenge,
      code_challenge_method: "S256",
      state: a.state,
      login_hint: "simon@home.example.com",
    });
    expect(a.challenge).toBe(await sha(a.verifier));
    expect(a.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Never off the host's own origin.
    expect(() => authorizeUrl({ ...signIn, authorizationEndpoint: "https://evil.example/x" }, { clientId: CLIENT, redirectUri: REDIRECT, challenge: "c", state: "s" })).toThrow();
  });

  it("trades the code (with the verifier and a DPoP proof) for a token and who signed in, and revokes it with the same key", async () => {
    const host = fakeHost();
    const key = await newDpopKey();
    const { token, account } = await redeemCode(URL_, { code: "c1", verifier: "v".repeat(43), clientId: CLIENT, redirectUri: REDIRECT, key }, host.fetch);
    expect(token).toBe(TOKEN);
    expect(account).toEqual({ name: "Simon", email: "simon@example.com", picture: "https://home.example.com/me.png" });
    expect(host.seen[0]).toMatchObject({
      method: "POST",
      path: "/appos-host/v1/token",
      auth: null,
      credentials: "omit",
      form: { grant_type: "authorization_code", code: "c1", code_verifier: "v".repeat(43), client_id: CLIENT, redirect_uri: REDIRECT },
      dpop: { htm: "POST", htu: `${URL_}/appos-host/v1/token` },
    });
    expect(host.seen[0].dpop!.ath).toBeUndefined();
    await revokeHostToken(URL_, token, key, host.fetch);
    expect(host.seen[1]).toMatchObject({ method: "DELETE", auth: `DPoP ${TOKEN}`, dpop: { htm: "DELETE", ath: await sha(TOKEN) } });
    expect(host.seen[1].dpopKey).toEqual(host.seen[0].dpopKey);
  });

  it("keeps only a usable account from the token answer", () => {
    expect(hostAccount(undefined)).toBeUndefined();
    expect(hostAccount({})).toBeUndefined();
    expect(hostAccount({ name: "  ", picture: "javascript:alert(1)" })).toBeUndefined();
    expect(hostAccount({ name: "x".repeat(300), picture: "http://home.example.com/me.png" })).toEqual({ name: "x".repeat(100) });
    expect(hostAccount({ email: "a@b.c", picture: "data:image/png;base64,AA" })).toEqual({ email: "a@b.c" });
  });

  it("passes on the host's refusal", async () => {
    const refuse = (async () => Response.json({ error: "invalid_grant", error_description: "That code is used or expired." }, { status: 400 })) as typeof fetch;
    await expect(redeemCode(URL_, { code: "c", verifier: "v".repeat(43), clientId: CLIENT, redirectUri: REDIRECT, key: await newDpopKey() }, refuse)).rejects.toThrow(/used or expired/);
  });
});

describe("LiveWorkerHostClient", () => {
  it("a stream attach the host doesn't answer is given up after the dial limit with a 503 (Statewire redials); once it's back the next attach goes through", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { swbn, did } = await makeApp({ signer: await newSigner(), version: "1.0.0", classes: ["Board"] });
      const app = { did, bundle: swbn.slice().buffer as ArrayBuffer };
      let up = false;
      const dials: string[] = [];
      const fetchStub = ((input: RequestInfo | URL, init?: RequestInit) => {
        dials.push(new URL(String(input)).pathname);
        if (up) return Promise.resolve(new Response("ok"));
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
      }) as typeof fetch;
      const local = new LiveWorkerHostClient({ url: URL_, token: TOKEN, key: await newDpopKey() }, { fetch: fetchStub });
      const ref = { host: "home.example.com", name: "Board", key: "k1" };
      const first = local.fetch(app, ref, { method: "GET", path: "/sw/stream", headers: new Headers() });
      // Real time for the proof's crypto; the dial's own clock is the fake one.
      while (dials.length === 0) await new Promise((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(5_900);
      let settled = false;
      void first.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled, "still dialing before the limit").toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      const res = await first;
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("1");
      up = true;
      expect((await local.fetch(app, ref, { method: "GET", path: "/sw/stream", headers: new Headers() })).status).toBe(200);
      expect(dials.length).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends the bundle when the host asks, then runs the request; every request carries the token, a fresh proof and the app", async () => {
    const signer = await newSigner();
    const { swbn, did, hash } = await makeApp({ signer, version: "1.0.0", classes: ["Board"] });
    const app = { did, bundle: swbn.slice().buffer as ArrayBuffer };
    const host = fakeHost();
    const local = new LiveWorkerHostClient({ url: URL_, token: TOKEN, key: await newDpopKey() }, { fetch: host.fetch });
    expect(local.id).toBe("home.example.com");
    // The wire's ids have no host part; the app's do.
    expect(await local.create(app, "Board")).toEqual({ id: "home.example.com-Board-k1" });
    expect(host.seen.map((s) => `${s.method} ${s.path}`)).toEqual([
      "POST /appos-host/v1/actors/Board",
      `PUT /appos-host/v1/bundles/${hash}`,
      "POST /appos-host/v1/actors/Board",
    ]);
    const ath = await sha(TOKEN);
    for (const s of host.seen) {
      expect(s).toMatchObject({ auth: `DPoP ${TOKEN}`, app: did, credentials: "omit", dpop: { htm: s.method, htu: `${URL_}${s.path}`, ath } });
    }
    expect(new Set(host.seen.map((s) => s.dpop!.jti)).size).toBe(3);
    expect(host.seen[0].hash).toBe(hash);
    expect(host.seen[1].bytes).toBe(swbn.byteLength);
    // The host has it now: no second upload. What the app says about who it is never goes along.
    const res = await local.fetch(app, { host: "home.example.com", name: "Board", key: "k1" }, req("POST", "/_rpc", { method: "identity", args: [] }, { "x-appos-roles": "viewer", "x-appos-user": "mallory", [APP_HEADER]: "did:key:other", authorization: "Bearer stolen" }));
    expect(await res.json()).toEqual({ result: { user: "simon", roles: ["owner"] } });
    expect(host.seen.at(-1)).toMatchObject({ path: "/appos-host/v1/actor/Board-k1/_rpc", app: did, auth: `DPoP ${TOKEN}`, leaked: [] });
    expect(host.seen.filter((s) => s.method === "PUT")).toHaveLength(1);
    expect(await local.list(app)).toEqual([{ id: "home.example.com-Board-k1", name: "Board", role: "owner" }]);
    const info = await local.fetch(app, { host: "home.example.com", name: "Board", key: "k1" }, req("GET", "/_info"));
    expect(await info.json()).toMatchObject({ id: "home.example.com-Board-k1", host: "home.example.com" });
    const elsewhere = await local.fetch(app, { host: "work.example.com", name: "Board", key: "k1" }, req("GET", "/_info"));
    expect(elsewhere.status).toBe(404);
  });

  it("files: every app's LiveWorkers, with no app named, each with its app's DID, name and src (resolved against the host)", async () => {
    const seen: (string | null)[] = [];
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      seen.push(`${init.method} ${new URL(String(input)).pathname}`, new Headers(init.headers).get(APP_HEADER));
      return Response.json({
        files: [
          { id: "Board-main", name: "Board", role: "owner", home: true, app: { did: "did:key:zBoard", name: "Life Board", src: "/board-app/board.swbn" } },
          { id: "Notes-n1", name: "Notes", role: "owner", app: { did: "did:key:zNotes", src: "https://feeds.example/notes/updates.json" } },
          // Unusable: no src, a script URL, a bad id.
          { id: "Notes-n2", name: "Notes", role: "owner", app: { did: "did:key:zNotes" } },
          { id: "Notes-n3", name: "Notes", role: "owner", app: { did: "did:key:zNotes", src: "javascript:alert(1)" } },
          { id: "../x", name: "Notes", role: "owner", app: { did: "did:key:zNotes", src: "/n.swbn" } },
        ],
      });
    }) as typeof globalThis.fetch;
    const client = new LiveWorkerHostClient({ url: URL_, token: TOKEN, key: await newDpopKey() }, { fetch });
    expect(await client.files()).toEqual([
      { id: "home.example.com-Board-main", name: "Board", role: "owner", home: true, app: { did: "did:key:zBoard", name: "Life Board", src: `${URL_}/board-app/board.swbn` } },
      { id: "home.example.com-Notes-n1", name: "Notes", role: "owner", app: { did: "did:key:zNotes", src: "https://feeds.example/notes/updates.json" } },
    ]);
    expect(seen).toEqual(["GET /appos-host/v1/files", null]);
  });

  it("a host that doesn't answer is a 503", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const out = new LiveWorkerHostClient({ url: URL_, token: TOKEN, key: await newDpopKey() }, { fetch: down });
    const res = await out.fetch({ did: "x" }, { host: "home.example.com", name: "Board", key: "k1" }, req("GET", "/_info"));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("no-host");
  });
});

describe("the router with two hosts", () => {
  it("places LiveWorkers on the default one, routes each id to its host, and passes on the host's refusals", async () => {
    const signer = await newSigner();
    const { swbn, did } = await makeApp({ signer, version: "1.0.0", classes: ["Board"] });
    const app = { did, bundle: swbn.slice().buffer as ArrayBuffer };
    const home = fakeHost();
    const work = fakeHost();
    const offs = [
      registerLiveWorkerHost(new LiveWorkerHostClient({ url: URL_, token: TOKEN, key: await newDpopKey() }, { fetch: home.fetch })),
      registerLiveWorkerHost(new LiveWorkerHostClient({ url: "https://work.example.com", token: TOKEN, key: await newDpopKey() }, { fetch: work.fetch })),
    ];
    try {
      setDefaultLiveWorkerHost("work.example.com");
      const made = (await routeLiveWorker(app, req("POST", "/actors/Board"), cloud()))!;
      expect(made.status).toBe(201);
      expect(await made.json()).toMatchObject({ id: "work.example.com-Board-k1", host: "work.example.com", url: "https://appos.test/a/app/work.example.com-Board-k1" });
      const refused = (await routeLiveWorker(app, req("POST", "/actors/Nope"), cloud()))!;
      expect(refused.status).toBe(404);
      expect(await refused.json()).toEqual({ error: "no-class", message: "No actor Nope." });
      const call = (await routeLiveWorker(app, req("POST", "/actor/home.example.com-Board-k1/_rpc", { method: "identity" }), cloud()))!;
      expect(await call.json()).toEqual({ result: { user: "simon", roles: ["owner"] } });
      expect(home.seen.at(-1)!.path).toBe("/appos-host/v1/actor/Board-k1/_rpc");
      const list = (await (await routeLiveWorker(app, req("GET", "/actors"), cloud(false)))!.json()) as { actors: { id: string }[] };
      expect(list.actors.map((a) => a.id)).toEqual(["home.example.com-Board-k1", "work.example.com-Board-k1"]);
    } finally {
      setDefaultLiveWorkerHost(undefined);
      for (const off of offs) off();
    }
  });
});
