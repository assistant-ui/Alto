// A fake Atmosphere: one account's PLC entry, its PDS and the PDS's authorization server, as a fetch function. The unit
// tests hand it to the atproto OAuth client as its fetch; the cloud suites serve it from the mock server
// (tests/cloud/mock-accounts.ts). No network: every host below is made up.
//
// It checks what a real one checks, so appOS's client is tested against the protocol, not against itself: PAR with a
// private_key_jwt client assertion signed by a key in the client's JWKS, PKCE S256, DPoP proofs (signature, htm, htu,
// ath, and the server's nonce, which it demands once per host), tokens bound to the DPoP key, refresh, revocation, and
// granular scopes on the PDS (repo:<collection>, blob:<mime>). The authorization page approves at once and sends the
// browser back with the code, as a person clicking Allow would. Scopes are read with @atproto/oauth-scopes, the parser
// Bluesky's PDS uses.
import { ScopePermissions } from "@atproto/oauth-scopes";

export const FAKE_PLC = "https://plc.atproto.test";
export const FAKE_PDS = "https://pds.atproto.test";
export const FAKE_AUTH = "https://auth.atproto.test";
/** Another PDS host's authorization server, for an account that moved there (moveAccount). */
export const FAKE_AUTH_ELSEWHERE = "https://auth.elsewhere.atproto.test";
export const FAKE_DOH = "https://doh.atproto.test/resolve";

export interface FakeRecord {
  uri: string;
  cid: string;
  value: Record<string, unknown>;
}

export interface FakeAtprotoOptions {
  did?: string;
  handle?: string;
  /** The client's metadata document by client_id (the cloud suite fetches appOS's; unit tests pass it). */
  clientMetadata(clientId: string): Promise<{ jwks?: { keys: JsonWebKey[] }; jwks_uri?: string; redirect_uris: string[]; scope?: string }>;
  /** The client's JWKS by jwks_uri, when the metadata names one. */
  clientJwks?(uri: string): Promise<{ keys: JsonWebKey[] }>;
  /** Where the authorization page sends the browser instead of redirect_uri's origin (the cloud suite's http shell). */
  redirectOrigin?: string;
  /** A proxied service's own answer (atproto-proxy), passed through as a PDS does; by default the call echoed back. */
  service?(nsid: string, aud: string): Response | undefined;
}

interface Token {
  access: string;
  refresh: string;
  jkt: string;
  scope: string;
  exp: number;
  clientId: string;
}

const enc = new TextEncoder();
const b64u = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");
const unb64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const random = (n = 16) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

async function jwkThumbprint(jwk: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  return b64u(await crypto.subtle.digest("SHA-256", enc.encode(canonical)));
}

/** A compact ES256 JWS, verified against `key` (or the jwk in its header when none is given). */
async function verifyJws(jws: string, key?: JsonWebKey): Promise<{ header: Record<string, unknown>; payload: Record<string, unknown> }> {
  const [h, p, s] = jws.split(".");
  if (!h || !p || !s) throw new Error("not a JWS");
  const header = JSON.parse(Buffer.from(h, "base64url").toString()) as Record<string, unknown>;
  const payload = JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, unknown>;
  if (header.alg !== "ES256") throw new Error(`alg ${String(header.alg)}`);
  const jwk = key ?? (header.jwk as JsonWebKey | undefined);
  if (!jwk) throw new Error("no key");
  const { d: _d, ...pub } = jwk;
  const k = await crypto.subtle.importKey("jwk", pub, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, k, unb64u(s), enc.encode(`${h}.${p}`));
  if (!ok) throw new Error("bad signature");
  return { header, payload };
}

export function createFakeAtproto(options: FakeAtprotoOptions) {
  const did = options.did ?? "did:plc:fakeatmospherealice23456";
  const handle = options.handle ?? "alice.atproto.test";
  const pars = new Map<string, { clientId: string; redirectUri: string; state: string; scope: string; challenge: string; jkt: string; loginHint?: string }>();
  const codes = new Map<string, { clientId: string; redirectUri: string; scope: string; challenge: string; jkt: string }>();
  const tokens = new Map<string, Token>();
  /** Nonces each host accepts: the ones it gave out in the last 5 minutes, as a real server rotates them. */
  const nonces = new Map<string, Map<string, number>>();
  const records = new Map<string, FakeRecord>();
  /** Spaces this account made (by ref), with their policy and members, and the records written into them. */
  const spaces = new Map<string, { policy: unknown; members: { did: string; read: boolean; write: boolean }[] }>();
  const spaceRecords = new Map<string, FakeRecord>();
  const blobs: { mime: string; size: number; cid: string }[] = [];
  const seenJtis = new Set<string>();
  /** What reached the PDS, for tests: method, NSID, and the token's scope. */
  const calls: { nsid: string; method: string; scope?: string; status: number }[] = [];
  /** Revoked tokens' grants and refreshes the server refuses from now on (the person revoked appOS at their PDS). */
  let revokedAll = false;
  /** The account moved to a PDS whose authorization server is another issuer (moveAccount). */
  let moved = false;

  const didDoc = () => ({
    "@context": ["https://www.w3.org/ns/did/v1"],
    id: did,
    alsoKnownAs: [`at://${handle}`],
    verificationMethod: [],
    service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: FAKE_PDS }],
  });

  /** A DPoP proof for `method url` with the server's current nonce for that host; answers the key's thumbprint. */
  async function checkDpop(req: Request, url: URL, accessToken?: string): Promise<{ jkt: string } | Response> {
    const proof = req.headers.get("dpop");
    if (!proof) return json(400, { error: "invalid_dpop_proof", error_description: "DPoP proof required" });
    let header: Record<string, unknown>, payload: Record<string, unknown>;
    try {
      ({ header, payload } = await verifyJws(proof));
    } catch (e) {
      return json(400, { error: "invalid_dpop_proof", error_description: String(e) });
    }
    if (header.typ !== "dpop+jwt") return json(400, { error: "invalid_dpop_proof", error_description: "typ" });
    if (payload.htm !== req.method || payload.htu !== `${url.origin}${url.pathname}`) return json(400, { error: "invalid_dpop_proof", error_description: "htm/htu" });
    if (typeof payload.jti !== "string" || seenJtis.has(payload.jti)) return json(400, { error: "invalid_dpop_proof", error_description: "jti replay" });
    seenJtis.add(payload.jti);
    if (accessToken !== undefined && payload.ath !== b64u(await crypto.subtle.digest("SHA-256", enc.encode(accessToken)))) {
      return json(400, { error: "invalid_dpop_proof", error_description: "ath" });
    }
    const now = Date.now();
    const valid = nonces.get(url.origin) ?? new Map<string, number>();
    for (const [n, at] of valid) if (now - at > 5 * 60_000) valid.delete(n);
    nonces.set(url.origin, valid);
    if (typeof payload.nonce !== "string" || !valid.has(payload.nonce)) {
      const nonce = random();
      valid.set(nonce, now);
      const resource = url.origin === FAKE_PDS;
      return resource
        ? json(401, { error: "use_dpop_nonce" }, { "dpop-nonce": nonce, "www-authenticate": 'DPoP error="use_dpop_nonce"' })
        : json(400, { error: "use_dpop_nonce" }, { "dpop-nonce": nonce });
    }
    return { jkt: await jwkThumbprint(header.jwk as JsonWebKey) };
  }

  /**
   * A client's metadata: a loopback client's is its client_id's own query (http://localhost?redirect_uri=…&scope=…, as
   * the atproto OAuth spec defines it, with no document to fetch); anyone else's is fetched.
   */
  async function metadataOf(clientId: string): Promise<Awaited<ReturnType<FakeAtprotoOptions["clientMetadata"]>> & { loopback?: true }> {
    if (!clientId.startsWith("http://localhost")) return options.clientMetadata(clientId);
    const q = new URL(clientId).searchParams;
    return { redirect_uris: q.getAll("redirect_uri"), scope: q.get("scope") ?? "atproto", loopback: true };
  }

  async function checkClient(form: URLSearchParams): Promise<string | Response> {
    const clientId = form.get("client_id") ?? "";
    // A loopback client is public: no assertion, nothing to verify it by but its redirect and DPoP.
    if (clientId.startsWith("http://localhost")) return form.has("client_assertion") ? json(401, { error: "invalid_client", error_description: "a public client sends no assertion" }) : clientId;
    if (form.get("client_assertion_type") !== "urn:ietf:params:oauth:client-assertion-type:jwt-bearer") return json(401, { error: "invalid_client", error_description: "private_key_jwt required" });
    const meta = await options.clientMetadata(clientId);
    const jwks = meta.jwks ?? (meta.jwks_uri && options.clientJwks ? await options.clientJwks(meta.jwks_uri) : undefined);
    try {
      const unsigned = JSON.parse(Buffer.from((form.get("client_assertion") ?? "").split(".")[0] ?? "", "base64url").toString()) as { kid?: string };
      const key = jwks?.keys.find((k) => (k as { kid?: string }).kid === unsigned.kid);
      if (!key) throw new Error(`no client key ${String(unsigned.kid)}`);
      const { payload } = await verifyJws(form.get("client_assertion") ?? "", key);
      if (payload.iss !== clientId || payload.sub !== clientId || payload.aud !== FAKE_AUTH) throw new Error("assertion claims");
    } catch (e) {
      return json(401, { error: "invalid_client", error_description: String(e) });
    }
    return clientId;
  }

  function issue(clientId: string, scope: string, jkt: string) {
    const t: Token = { access: `at_${random()}`, refresh: `rt_${random()}`, jkt, scope, exp: Date.now() + 3600_000, clientId };
    tokens.set(t.access, t);
    tokens.set(t.refresh, t);
    return json(200, { access_token: t.access, token_type: "DPoP", expires_in: 3600, refresh_token: t.refresh, scope, sub: did });
  }

  async function pds(req: Request, url: URL): Promise<Response> {
    const nsid = url.pathname.slice("/xrpc/".length);
    const auth = req.headers.get("authorization") ?? "";
    const token = auth.startsWith("DPoP ") ? tokens.get(auth.slice(5)) : undefined;
    const record = (status: number, body: unknown, scope?: string) => {
      calls.push({ nsid, method: req.method, ...(scope ? { scope } : {}), status });
      return json(status, body);
    };
    if (!token || token.access !== auth.slice(5) || token.exp < Date.now() || revokedAll) {
      calls.push({ nsid, method: req.method, status: 401 });
      return json(401, { error: "InvalidToken", message: "Bad token" }, { "www-authenticate": 'DPoP error="invalid_token", error_description="Bad token"' });
    }
    const dpop = await checkDpop(req, url, token.access);
    if (dpop instanceof Response) return dpop;
    if (dpop.jkt !== token.jkt) return record(401, { error: "InvalidToken", message: "DPoP key mismatch" });
    const q = url.searchParams;
    const allowed = new ScopePermissions(token.scope);
    // A query for another service, through the PDS (atproto-proxy): the service's answer is the call echoed back.
    const proxy = req.headers.get("atproto-proxy");
    if (proxy) {
      if (!allowed.allowsRpc({ lxm: nsid, aud: proxy })) return record(403, { error: "ScopeMissingError", message: `Missing required scope "rpc:${nsid}?aud=${proxy}"` }, token.scope);
      const own = options.service?.(nsid, proxy);
      if (own) {
        calls.push({ nsid, method: req.method, scope: token.scope, status: own.status });
        return own;
      }
      return record(200, { proxied: proxy, nsid, params: Object.fromEntries(q) }, token.scope);
    }
    if (nsid === "com.atproto.repo.getRecord" || nsid === "com.atproto.repo.listRecords") {
      if (q.get("repo") !== did) return record(400, { error: "InvalidRequest", message: "Could not find repo" }, token.scope);
      if (nsid === "com.atproto.repo.getRecord") {
        const r = records.get(`at://${did}/${q.get("collection")}/${q.get("rkey")}`);
        return r ? record(200, r, token.scope) : record(400, { error: "RecordNotFound", message: "Could not locate record" }, token.scope);
      }
      const prefix = `at://${did}/${q.get("collection")}/`;
      return record(200, { records: [...records.values()].filter((r) => r.uri.startsWith(prefix)) }, token.scope);
    }
    if (nsid === "com.atproto.repo.uploadBlob") {
      const mime = req.headers.get("content-type") ?? "";
      if (!allowed.allowsBlob({ mime })) return record(403, { error: "ScopeMissingError", message: `Missing required scope "blob:${mime}"` }, token.scope);
      const bytes = new Uint8Array(await req.arrayBuffer());
      const cid = `bafkrei${b64u(await crypto.subtle.digest("SHA-256", bytes)).toLowerCase().replace(/[^a-z2-7]/g, "a").slice(0, 52)}`;
      blobs.push({ mime, size: bytes.byteLength, cid });
      return record(200, { blob: { $type: "blob", ref: { $link: cid }, mimeType: mime, size: bytes.byteLength } }, token.scope);
    }
    if (nsid === "com.atproto.repo.createRecord" || nsid === "com.atproto.repo.putRecord" || nsid === "com.atproto.repo.deleteRecord") {
      const body = (await req.json()) as { repo?: string; collection?: string; rkey?: string; record?: Record<string, unknown> };
      if (body.repo !== did) return record(400, { error: "InvalidRequest", message: "Wrong repo" }, token.scope);
      const action = nsid === "com.atproto.repo.createRecord" ? "create" : nsid === "com.atproto.repo.putRecord" ? "update" : "delete";
      if (!allowed.allowsRepo({ collection: body.collection ?? "", action })) return record(403, { error: "ScopeMissingError", message: `Missing required scope "repo:${body.collection}"` }, token.scope);
      const rkey = body.rkey ?? `3k${random(6).toLowerCase().replace(/[^a-z2-7]/g, "a")}`;
      const uri = `at://${did}/${body.collection}/${rkey}`;
      if (nsid === "com.atproto.repo.deleteRecord") {
        records.delete(uri);
        return record(200, {}, token.scope);
      }
      const cid = `bafyrei${random(20).toLowerCase().replace(/[^a-z2-7]/g, "a")}`;
      records.set(uri, { uri, cid, value: body.record ?? {} });
      return record(200, { uri, cid }, token.scope);
    }
    if (nsid.startsWith("com.atproto.space.") || nsid.startsWith("com.atproto.memberspace.")) return space(req, nsid, q, allowed, token.scope, record);
    return record(501, { error: "MethodNotImplemented", message: nsid }, token.scope);
  }

  /**
   * Spaces, as the spaces proposal's XRPC methods and com.atproto.space.* lexicons have them: memberspaces the account
   * makes and manages, and records each member writes into their own repo in a space. Scopes are checked as the PDS
   * does (allowsSpace), with "self" meaning this account.
   */
  async function space(req: Request, nsid: string, q: URLSearchParams, allowed: ScopePermissions, scope: string, record: (status: number, body: unknown, scope?: string) => Response): Promise<Response> {
    const input = req.method === "POST" ? ((await req.json()) as Record<string, unknown>) : {};
    const raw = String(input.space ?? q.get("space") ?? "");
    const parts = /^at:space\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(raw);
    const target = (authority: string) => ({ spaceType: (parts?.[2] ?? "") as never, authority: authority as never, skey: (parts?.[3] ?? "") as never });
    const missing = (what: string) => record(403, { error: "ScopeMissingError", message: `Missing required scope for ${what}` }, scope);
    if (nsid === "com.atproto.space.createSpace") {
      const type = String(input.spaceType);
      if (!allowed.allowsSpace({ spaceType: type as never, authority: "self", skey: "*" }, { manage: "create" })) return missing("space create");
      const ref = `at:space/${did}/${type}/${String(input.skey ?? `3k${random(6).toLowerCase().replace(/[^a-z2-7]/g, "a")}`)}`;
      if (spaces.has(ref)) return record(400, { error: "SpaceAlreadyExists" }, scope);
      spaces.set(ref, { policy: input.policy, members: [] });
      return record(200, { space: ref }, scope);
    }
    if (!parts || !spaces.has(raw)) return record(400, { error: "SpaceNotFound", message: raw }, scope);
    const self = parts[1] === did ? "self" : parts[1]!;
    if (nsid === "com.atproto.memberspace.putMembers" || nsid === "com.atproto.memberspace.removeMembers") {
      if (self !== "self") return record(403, { error: "NotAuthorized" }, scope);
      if (!allowed.allowsSpace(target("self"), { manage: "update" })) return missing("space update");
      const sp = spaces.get(raw)!;
      if (nsid === "com.atproto.memberspace.putMembers") {
        for (const m of input.members as { did: string; read: boolean; write: boolean }[]) sp.members = [...sp.members.filter((x) => x.did !== m.did), m];
      } else sp.members = sp.members.filter((x) => !(input.dids as string[]).includes(x.did));
      return record(200, {}, scope);
    }
    if (nsid === "com.atproto.memberspace.listMembers") return record(200, { members: spaces.get(raw)!.members }, scope);
    const action = nsid === "com.atproto.space.createRecord" ? "create" : nsid === "com.atproto.space.putRecord" ? "update" : nsid === "com.atproto.space.deleteRecord" ? "delete" : undefined;
    if (action) {
      if (input.repo !== did) return record(400, { error: "InvalidRequest", message: "Wrong repo" }, scope);
      const collection = String(input.collection);
      if (!allowed.allowsSpace(target(self), { action, collection: collection as never })) return missing(`space ${action} ${collection}`);
      const rkey = String(input.rkey ?? `3k${random(6).toLowerCase().replace(/[^a-z2-7]/g, "a")}`);
      const key = `${raw}/${did}/${collection}/${rkey}`;
      if (action === "delete") spaceRecords.delete(key);
      else spaceRecords.set(key, { uri: `${raw}/${did}/${collection}/${rkey}`, cid: `bafyrei${random(20).toLowerCase().replace(/[^a-z2-7]/g, "a")}`, value: (input.record ?? {}) as Record<string, unknown> });
      return record(200, action === "delete" ? {} : { uri: key, cid: spaceRecords.get(key)!.cid }, scope);
    }
    if (nsid === "com.atproto.space.listRecords" || nsid === "com.atproto.space.getRecord") {
      if (q.get("repo") !== did || !allowed.allowsSpace(target(self), { action: "read_self" })) return missing("space read_self");
      const prefix = `${raw}/${did}/${q.get("collection") ?? ""}`;
      const found = [...spaceRecords.values()].filter((r) => r.uri.startsWith(prefix) && (nsid === "com.atproto.space.listRecords" || r.uri === `${prefix}/${q.get("rkey")}`));
      return nsid === "com.atproto.space.listRecords" ? record(200, { records: found }, scope) : found[0] ? record(200, found[0], scope) : record(400, { error: "RecordNotFound" }, scope);
    }
    return record(501, { error: "MethodNotImplemented", message: nsid }, scope);
  }

  async function authServer(req: Request, url: URL): Promise<Response> {
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json(200, {
        issuer: FAKE_AUTH,
        authorization_endpoint: `${FAKE_AUTH}/oauth/authorize`,
        token_endpoint: `${FAKE_AUTH}/oauth/token`,
        pushed_authorization_request_endpoint: `${FAKE_AUTH}/oauth/par`,
        revocation_endpoint: `${FAKE_AUTH}/oauth/revoke`,
        require_pushed_authorization_requests: true,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
        token_endpoint_auth_signing_alg_values_supported: ["ES256"],
        dpop_signing_alg_values_supported: ["ES256"],
        scopes_supported: ["atproto"],
        authorization_response_iss_parameter_supported: true,
        client_id_metadata_document_supported: true,
        response_modes_supported: ["query", "fragment"],
        protected_resources: [FAKE_PDS],
      });
    }
    if (url.pathname === "/oauth/authorize" && req.method === "GET") {
      const par = pars.get(url.searchParams.get("request_uri") ?? "");
      if (!par || par.clientId !== url.searchParams.get("client_id")) return json(400, { error: "invalid_request", error_description: "unknown request_uri" });
      pars.delete(url.searchParams.get("request_uri")!);
      const code = `code_${random()}`;
      codes.set(code, par);
      const back = new URL(par.redirectUri);
      const target = options.redirectOrigin ? new URL(`${back.pathname}${back.search}`, options.redirectOrigin) : back;
      target.searchParams.set("code", code);
      target.searchParams.set("state", par.state);
      target.searchParams.set("iss", FAKE_AUTH);
      return new Response(null, { status: 302, headers: { location: target.toString() } });
    }
    if (req.method !== "POST") return json(405, { error: "invalid_request" });
    const form = new URLSearchParams(await req.text());
    if (url.pathname === "/oauth/revoke") {
      const t = tokens.get(form.get("token") ?? "");
      if (t) {
        tokens.delete(t.access);
        tokens.delete(t.refresh);
      }
      return new Response(null, { status: 200 });
    }
    const dpop = await checkDpop(req, url);
    if (dpop instanceof Response) return dpop;
    const client = await checkClient(form);
    if (client instanceof Response) return client;
    if (url.pathname === "/oauth/par") {
      const meta = await metadataOf(client);
      const redirectUri = form.get("redirect_uri") ?? "";
      if (!meta.redirect_uris.includes(redirectUri)) return json(400, { error: "invalid_request", error_description: "redirect_uri" });
      if (form.get("code_challenge_method") !== "S256" || !form.get("code_challenge")) return json(400, { error: "invalid_request", error_description: "PKCE S256 required" });
      const scope = form.get("scope") ?? "";
      if (!scope.split(" ").includes("atproto")) return json(400, { error: "invalid_scope", error_description: "atproto scope required" });
      // As @atproto/oauth-provider: every scope asked for is listed, word for word, in the client's metadata.
      const declared = ((meta as { scope?: string }).scope ?? "").split(" ");
      const undeclared = scope.split(" ").find((s) => !declared.includes(s));
      if (undeclared) return json(400, { error: "invalid_scope", error_description: `Scope "${undeclared}" is not declared in the client metadata` });
      const requestUri = `urn:ietf:params:oauth:request_uri:${random()}`;
      pars.set(requestUri, { clientId: client, redirectUri, state: form.get("state") ?? "", scope, challenge: form.get("code_challenge")!, jkt: dpop.jkt, ...(form.get("login_hint") ? { loginHint: form.get("login_hint")! } : {}) });
      return json(201, { request_uri: requestUri, expires_in: 300 });
    }
    if (url.pathname === "/oauth/token") {
      if (form.get("grant_type") === "authorization_code") {
        const c = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        if (!c || c.clientId !== client || c.redirectUri !== form.get("redirect_uri")) return json(400, { error: "invalid_grant" });
        const challenge = b64u(await crypto.subtle.digest("SHA-256", enc.encode(form.get("code_verifier") ?? "")));
        if (challenge !== c.challenge) return json(400, { error: "invalid_grant", error_description: "PKCE" });
        if (c.jkt !== dpop.jkt) return json(400, { error: "invalid_dpop_proof", error_description: "key changed" });
        return issue(client, c.scope, dpop.jkt);
      }
      if (form.get("grant_type") === "refresh_token") {
        const t = tokens.get(form.get("refresh_token") ?? "");
        if (!t || t.refresh !== form.get("refresh_token") || revokedAll) return json(400, { error: "invalid_grant", error_description: "refresh token revoked" });
        if (t.jkt !== dpop.jkt) return json(400, { error: "invalid_dpop_proof", error_description: "key changed" });
        tokens.delete(t.access);
        tokens.delete(t.refresh);
        return issue(client, t.scope, dpop.jkt);
      }
    }
    return json(400, { error: "unsupported_grant_type" });
  }

  async function fetchFake(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin === FAKE_PLC) return decodeURIComponent(url.pathname) === `/${did}` ? json(200, didDoc()) : json(404, { message: "DID not registered" });
    if (`${url.origin}${url.pathname}` === FAKE_DOH) {
      const name = url.searchParams.get("name");
      const answer = name === `_atproto.${handle}` ? [{ name, type: 16, TTL: 300, data: `"did=${did}"` }] : [];
      // A DNS-over-HTTPS JSON answer as Cloudflare's 1.1.1.1 gives it.
      return json(200, { Status: answer.length ? 0 : 3, TC: false, RD: true, RA: true, AD: false, CD: false, Question: [{ name, type: 16 }], ...(answer.length ? { Answer: answer } : {}) }, { "content-type": "application/dns-json" });
    }
    if (url.origin === FAKE_PDS) {
      if (url.pathname === "/.well-known/oauth-protected-resource") return json(200, { resource: FAKE_PDS, authorization_servers: [moved ? FAKE_AUTH_ELSEWHERE : FAKE_AUTH] });
      if (url.pathname.startsWith("/xrpc/")) return pds(req, url);
    }
    if (url.origin === FAKE_AUTH) return authServer(req, url);
    // The other host's authorization server: the same server under its own issuer, enough for an issuer check.
    if (url.origin === FAKE_AUTH_ELSEWHERE && url.pathname === "/.well-known/oauth-authorization-server") {
      const meta = (await (await authServer(req, new URL(`${FAKE_AUTH}${url.pathname}`))).json()) as Record<string, unknown>;
      return json(200, { ...meta, issuer: FAKE_AUTH_ELSEWHERE });
    }
    if (url.hostname.endsWith(".atproto.test") && url.pathname === "/.well-known/atproto-did") return url.hostname === handle ? new Response(did) : new Response("", { status: 404 });
    return json(404, { error: "NotFound", message: `${url.origin} isn't part of the fake` });
  }

  return {
    did,
    handle,
    fetch: fetchFake,
    records,
    spaces,
    spaceRecords,
    blobs,
    calls,
    /** The person revoked appOS at their PDS: every token and refresh stops working. */
    /** The account moved to a PDS behind another authorization server: its tokens' issuer is no longer its own. */
    moveAccount() {
      moved = true;
    },
    revokeAll() {
      revokedAll = true;
    },
    /** Every access token expires now, so the next call refreshes. */
    expireAccess() {
      for (const t of tokens.values()) t.exp = 0;
    },
  };
}

export type FakeAtproto = ReturnType<typeof createFakeAtproto>;
