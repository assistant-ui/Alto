// The shell's client for one host: a backend the user signed this
// shell in to, like nomOS (01-spec/08-live-workers.md, "Hosts"). The shell
// registers one per host the user adds (Settings → Hosts), each with
// its own token and DPoP key.
//
// A host is its own OAuth authorization server, and any shell is a public
// client with no registration: its client_id is the URL of its client
// metadata document (OAuth Client ID Metadata Document, as ATProto does it),
// e.g. https://appos.example/oauth-client.json:
//
//   { client_id, client_name, client_uri, redirect_uris: [...],
//     dpop_bound_access_tokens: true, token_endpoint_auth_method: "none" }
//
// Adding a host is an authorization code flow with PKCE (S256) and DPoP:
//
//   GET  <host>/appos-host/authorize?response_type=code&client_id=<doc URL>
//        &redirect_uri=<one of its redirect_uris>&code_challenge=…
//        &code_challenge_method=S256&state=…
//        the host fetches the document, signs its user in however it likes,
//        asks them ("<client_name> (<origin>) wants to run apps here"), and
//        redirects back with ?code=…&state=… (or ?error=…&state=…)
//   POST <host>/appos-host/v1/token   (form: grant_type=authorization_code,
//        code, code_verifier, client_id, redirect_uri; a DPoP proof)
//        → { access_token, token_type: "DPoP" }, bound to the proof's key
//   DELETE <host>/appos-host/v1/token  (with the token) revokes it
//
// The DPoP key is the shell's own (ES256, its private half not extractable,
// kept with the token), so a token that leaks is no use anywhere else.
//
// The LiveWorker API (base = <host>/appos-host/v1). Every request carries:
//   authorization: DPoP <host token>     this shell's, from the flow above
//   dpop: <proof>                        for this method and URL, with ath
//   x-appos-app: <app DID>               the app the shell is running (it
//                                        verified the bundle's signature)
//
//   GET  /actors                  this app's LiveWorkers there → { actors }
//   POST /actors/<Class>          a new LiveWorker → 201 { id, name, role }
//   POST /actors/<Class>?home     the app's home file: 201 when new, 200 after
//                                 (GET /actors marks it home: true)
//   GET  /files                   (no x-appos-app) the user's LiveWorkers of every
//                                 app → { files: [{ ...entry, app: { did,
//                                 name?, src } }] }: src is the app's .swbn or
//                                 update feed, so a shell without the app can
//                                 show the file and get the app
//
// Ids on this wire have no host part ("Board-<key>"); this client adds the
// host's name for the app ("home.example.com-Board-<key>") and takes it off.
//   PUT  /bundles/<hash>          the signed bundle (.swbn); the host checks it
//   POST /actor/<id>/_delete      the shell's Delete: gone with its data, or 403
//                                 for a user who doesn't own it
//   *    /actor/<id>/<rest>       one LiveWorker: _rpc, _info, or its fetch handler
//
// Requests for an app's LiveWorker code send x-appos-client-hash (the bundle's
// SHA-512). The host answers 409 bundle-unknown once per new build; this
// sends the bundle and asks again. The host runs only code the bundle's own
// signature vouches for, under the DID the shell names, and keeps each app's
// LiveWorkers apart. Who the user is, is the host's own business: no appOS
// account is involved.
//
// The host token stays in the shell. App frames never see it.
//
// Pure: no DOM, no IndexedDB. The shell's wiring is saved-hosts.ts.
import { CLOUD, HOST_RE, liveWorkerId, hostLiveWorkerId, parseHostLiveWorkerId, type LiveWorkerRef } from "./model";
import type { LiveWorkerEntry, LiveWorkerHost, LiveWorkerHostRequest, HostFile, HostedApp } from "./hosts";
import { innerBundle, sha512 } from "../swbn/integrity";
import { dialLimit } from "../dial";

export const HOST_API = "/appos-host/v1";
export const AUTHORIZE_PATH = "/appos-host/authorize";
export const APP_HEADER = "x-appos-app";

export interface HostConfig {
  /** The host's origin, https (http only for localhost). */
  url: string;
  /** This shell's host token. */
  token: string;
  /** The DPoP key the token is bound to (ES256). */
  key: CryptoKeyPair;
}

export interface HostDeps {
  fetch?: typeof fetch;
}

export class HostError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

/** A host URL the shell may add: https, or http on localhost. Its origin, or undefined. */
export function hostOrigin(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return undefined;
  }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) return undefined;
  if (url.username || url.password) return undefined;
  // Its host names its LiveWorkers: a DNS name (no IPv6 literals), never "cloud".
  if (!HOST_RE.test(url.host) || url.host === CLOUD) return undefined;
  return url.origin;
}

/** A host token as hosts hand them out: opaque, url-safe. */
export const isHostToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{32,256}$/.test(t);

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const enc = new TextEncoder();
const b64json = (v: unknown) => b64url(enc.encode(JSON.stringify(v)));

/** A new DPoP key: ES256, the private half never leaves WebCrypto. */
export function newDpopKey(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]) as Promise<CryptoKeyPair>;
}

/** A DPoP proof (RFC 9449) for one request: its method and URL (no query), and `ath` with an access token. */
export async function dpopProof(key: CryptoKeyPair, method: string, url: string, accessToken?: string): Promise<string> {
  const { kty, crv, x, y } = (await crypto.subtle.exportKey("jwk", key.publicKey)) as JsonWebKey;
  const u = new URL(url);
  const payload: Record<string, unknown> = {
    jti: b64url(crypto.getRandomValues(new Uint8Array(16))),
    htm: method.toUpperCase(),
    htu: u.origin + u.pathname,
    iat: Math.floor(Date.now() / 1000),
  };
  if (accessToken) payload.ath = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(accessToken))));
  const input = `${b64json({ typ: "dpop+jwt", alg: "ES256", jwk: { kty, crv, x, y } })}.${b64json(payload)}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, enc.encode(input)));
  return `${input}.${b64url(sig)}`;
}

/** A PKCE pair (S256) and a state for one authorization. */
export async function newAuthorization(): Promise<{ verifier: string; challenge: string; state: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge, state: b64url(crypto.getRandomValues(new Uint8Array(16))) };
}

/** Where the shell sends the user to approve it on the host. */
export function authorizeUrl(host: string, p: { clientId: string; redirectUri: string; challenge: string; state: string }): string {
  const origin = hostOrigin(host);
  if (!origin) throw new Error("A host is https (or http on localhost).");
  const q = new URLSearchParams({
    response_type: "code",
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    code_challenge: p.challenge,
    code_challenge_method: "S256",
    state: p.state,
  });
  return `${origin}${AUTHORIZE_PATH}?${q}`;
}

/** Trades the code the host redirected back with for this shell's host token, bound to `key`. */
export async function redeemCode(
  host: string,
  p: { code: string; verifier: string; clientId: string; redirectUri: string; key: CryptoKeyPair },
  doFetch: typeof fetch = fetch,
): Promise<string> {
  const origin = hostOrigin(host);
  if (!origin) throw new Error("A host is https (or http on localhost).");
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: p.code,
    code_verifier: p.verifier,
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
  });
  const url = `${origin}${HOST_API}/token`;
  const res = await doFetch(url, {
    method: "POST",
    body,
    headers: { dpop: await dpopProof(p.key, "POST", url) },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
  });
  if (!res.ok) throw await errorOf(res);
  const out = (await res.json().catch(() => null)) as { access_token?: unknown } | null;
  if (!isHostToken(out?.access_token)) throw new HostError("bad-token", "The host sent no usable token.");
  return out.access_token;
}

/** Revokes a host token (removing the host). */
export async function revokeHostToken(host: string, token: string, key: CryptoKeyPair, doFetch: typeof fetch = fetch): Promise<void> {
  const origin = hostOrigin(host);
  if (!origin) return;
  const url = `${origin}${HOST_API}/token`;
  const res = await doFetch(url, {
    method: "DELETE",
    headers: { authorization: `DPoP ${token}`, dpop: await dpopProof(key, "DELETE", url, token) },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
  });
  if (!res.ok && res.status !== 401) throw await errorOf(res);
}

const hashes = new WeakMap<ArrayBuffer, Promise<string>>();
async function hashOf(bundle: ArrayBuffer): Promise<string> {
  let h = hashes.get(bundle);
  if (!h) {
    h = sha512(innerBundle(new Uint8Array(bundle))).then((d) => [...d].map((b) => b.toString(16).padStart(2, "0")).join(""));
    hashes.set(bundle, h);
  }
  return h;
}

const jsonError = (status: number, error: string, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error, message }), { status, headers: { "content-type": "application/json", ...headers } });

export class LiveWorkerHostClient implements LiveWorkerHost {
  /** The host's name in LiveWorker ids: its URL's host. */
  readonly id: string;
  readonly #origin: string;
  readonly #token: string;
  readonly #key: CryptoKeyPair;
  readonly #deps: HostDeps;

  constructor(config: HostConfig, deps: HostDeps = {}) {
    const origin = hostOrigin(config.url);
    if (!origin) throw new Error("A host is https (or http on localhost).");
    if (!isHostToken(config.token)) throw new Error("That is not a host token.");
    this.#origin = origin;
    this.id = new URL(origin).host;
    this.#token = config.token;
    this.#key = config.key;
    this.#deps = deps;
  }

  get origin() {
    return this.#origin;
  }

  /** A wire id ("Board-<key>") as the app sees it, with this host's name; undefined for one that isn't an id. */
  #whole(id: unknown): string | undefined {
    const ref = parseHostLiveWorkerId(id);
    return ref && liveWorkerId({ host: this.id, ...ref });
  }

  async create(app: HostedApp, name: string, { home = false }: { home?: boolean } = {}): Promise<{ id: string }> {
    const res = await this.#withBundle(app, "POST", `/actors/${name}${home ? "?home" : ""}`);
    if (!res.ok) throw await errorOf(res);
    const id = this.#whole(((await res.json()) as { id?: unknown }).id);
    if (!id) throw new HostError("bad-actor", "The host sent no usable live file id.");
    return { id };
  }

  async list(app: HostedApp): Promise<LiveWorkerEntry[]> {
    const res = await this.#send(app, "GET", "/actors");
    if (!res.ok) throw await errorOf(res);
    const out: LiveWorkerEntry[] = [];
    for (const e of ((await res.json()) as { actors: LiveWorkerEntry[] }).actors) {
      const id = this.#whole(e.id);
      if (id) out.push({ ...e, id });
    }
    return out;
  }

  async files(): Promise<HostFile[]> {
    const res = await this.#send(undefined, "GET", "/files");
    if (!res.ok) throw await errorOf(res);
    const out: HostFile[] = [];
    for (const e of ((await res.json()) as { files: HostFile[] }).files) {
      const id = this.#whole(e.id);
      const src = webUrl(e.app?.src, this.#origin);
      if (id && src && typeof e.app.did === "string") out.push({ ...e, id, app: { did: e.app.did, src, ...(typeof e.app.name === "string" && { name: e.app.name }) } });
    }
    return out;
  }

  async fetch(app: HostedApp, ref: LiveWorkerRef, req: LiveWorkerHostRequest): Promise<Response> {
    if (ref.host !== this.id) return jsonError(404, "bad-actor", "Not a live file on this host.");
    try {
      const res = await this.#withBundle(app, req.method, `/actor/${hostLiveWorkerId(ref)}${req.path}`, req);
      if (req.path.split("?")[0] !== "/_info" || !res.ok) return res;
      // _info names the LiveWorker by its whole id, as the app knows it.
      const info = (await res.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...info, id: liveWorkerId(ref), host: this.id }), { status: res.status, headers: { "content-type": "application/json" } });
    } catch (e) {
      if (req.signal?.aborted) throw e;
      return e instanceof HostError ? jsonError(e.status, e.code, e.message) : jsonError(503, "no-host", `${this.id} didn't answer: ${String(e)}`, { "retry-after": "1" });
    }
  }

  /** A request that runs the app's code: sends the bundle once if the host asks for it. */
  async #withBundle(app: HostedApp, method: string, path: string, req?: LiveWorkerHostRequest): Promise<Response> {
    const hash = app.bundle ? await hashOf(app.bundle) : undefined;
    const go = () => this.#send(app, method, path, req, hash);
    let res = await go();
    if (res.status === 409 && app.bundle && hash) {
      const body = (await res.clone().json().catch(() => null)) as { error?: string } | null;
      if (body?.error === "bundle-unknown") {
        await this.#upload(app, hash);
        res = await go();
      }
    }
    return res;
  }

  async #upload(app: HostedApp, hash: string) {
    const res = await this.#send(app, "PUT", `/bundles/${hash}`, { headers: new Headers({ "content-type": "application/octet-stream" }), body: app.bundle });
    if (!res.ok) throw await errorOf(res);
  }

  async #send(app: HostedApp | undefined, method: string, path: string, req?: Partial<LiveWorkerHostRequest>, hash?: string): Promise<Response> {
    const doFetch = this.#deps.fetch ?? fetch;
    const headers = new Headers(req?.headers);
    // Set last: nothing the app sent overrides who the shell says it is.
    for (const k of [...headers.keys()]) if (k === "authorization" || k === "dpop" || k.startsWith("x-appos-")) headers.delete(k);
    const url = `${this.#origin}${HOST_API}${path}`;
    headers.set("authorization", `DPoP ${this.#token}`);
    headers.set("dpop", await dpopProof(this.#key, method, url, this.#token));
    if (app) headers.set(APP_HEADER, app.did);
    if (hash) headers.set("x-appos-client-hash", hash);
    const body = method === "GET" || method === "HEAD" ? undefined : req?.body;
    const dial = dialLimit(req?.signal, path);
    try {
      return await doFetch(url, { method, headers, body, credentials: "omit", cache: "no-store", redirect: "error", signal: dial.signal });
    } finally {
      dial.answered();
    }
  }
}

/** An http(s) URL, resolved against `base`; undefined for anything else. */
export function webUrl(raw: unknown, base: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const u = new URL(raw, base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

async function errorOf(res: Response): Promise<HostError> {
  const body = (await res.json().catch(() => null)) as { error?: string; message?: string; error_description?: string } | null;
  return new HostError(body?.error ?? "host-error", body?.message ?? body?.error_description ?? `The host answered ${res.status}.`, res.status);
}
