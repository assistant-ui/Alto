// The shell's client for one host: a backend the user signed this
// shell in to, like nomOS. The shell
// registers one per account the user adds on a host (Manage accounts → Add
// account → Custom), each with its own token and DPoP key.
//
// altod serves this wire from this repo, so a change to what a host must answer moves altod in the same
// change: pnpm typecheck checks altod's types against the kit, not what it answers.
//
// A host is its own OAuth authorization server, and any shell is a public
// client with no registration: its client_id is the URL of its client
// metadata document (OAuth Client ID Metadata Document, as ATProto does it),
// e.g. https://alto.example/oauth-client.json:
//
//   { client_id, client_name, client_uri, redirect_uris: [...],
//     dpop_bound_access_tokens: true, token_endpoint_auth_method: "none" }
//
// The user types the host's address (home.example.com, or you@home.example.com
// like an email address). The shell reads the host's authorization server
// metadata (RFC 8414), which says where to sign in and that it is an Alto host:
//
//   GET  <host>/.well-known/oauth-authorization-server   (CORS, no credentials)
//        → { issuer: <host origin>, authorization_endpoint: <on that origin>,
//            token_endpoint: <host>/alto-host/v1/token,
//            response_types_supported: ["code"],
//            code_challenge_methods_supported: ["S256"],
//            dpop_signing_alg_values_supported: ["ES256"],
//            authorization_response_iss_parameter_supported?: true,
//            alto_always_on?: true, alto_local_network?: true,
//            alto_agent_sessions?: true }
//
// alto_always_on: the host is a server that stays up (a home server, a VPS), not a computer that sleeps; the New
// dialog's server-or-device rule reads it (isServerHost).
// alto_local_network: the host is on the person's own network (a LAN, a tailnet), which browsers guard (Chrome's
// Local Network Access): once the person connected it here, an app opened on one of its files gets the local network
// delegated to its frame, so its own calls reach the host (onLocalNetwork).
// alto_agent_sessions: the host runs agent sessions (Agents), as Alto Cloud does: the shell's own calls
// /agents… and /connections/custom… below, with the bodies of the cloud's /api/cloud/agents and connections.
//
// Then an authorization code flow with PKCE (S256) and DPoP:
//
//   GET  <authorization_endpoint>?response_type=code&client_id=<doc URL>
//        &redirect_uri=<one of its redirect_uris>&code_challenge=…
//        &code_challenge_method=S256&state=…[&login_hint=<what was typed>]
//        [&alto_own_jar=1: the shell runs in an installed Safari app, which keeps cookies apart from Safari's, so a
//        sign-in here finds none of the browser's; a host may sign its user in through Safari instead, as nomOS does]
//        the host fetches the document, signs its user in however it likes,
//        asks them whether this site may run apps here, and
//        redirects back with ?code=…&state=… (or ?error=…&state=…). Only the
//        origin says who asks: any site may name itself Alto. The host shows it
//        on a line of its own, never in one sentence with the client_name, whose
//        letters could disguise it. The name is the site's own words: quoted,
//        one short line, with no characters that draw nothing
//        (cleanText)
//   POST <host>/alto-host/v1/token   (form: grant_type=authorization_code,
//        code, code_verifier, client_id, redirect_uri; a DPoP proof)
//        → { access_token, token_type: "DPoP", account?: { name?, email?,
//            picture? } }, bound to the proof's key; `account` is who signed
//            in, for the shell's account list
//   DELETE <host>/alto-host/v1/token  (with the token) revokes it
//
// The DPoP key is the shell's own (ES256, its private half not extractable,
// kept with the token), so a token that leaks is no use anywhere else.
//
// The LiveWorker API (base = <host>/alto-host/v1). Every request carries:
//   authorization: DPoP <host token>     this shell's, from the flow above
//   dpop: <proof>                        for this method and URL, with ath
//   x-alto-app: <app DID>               the app the shell is running (it
//                                        verified the bundle's signature)
//
// A token the host no longer takes (revoked there, its password changed), or none, is 401 { error: "invalid_token" }
// (SIGN_IN_ENDED): the shell says "You're signed out of <host>", with the way back in. Any other 401 has another
// code.
//
// and, on what the shell carries for a file shown inside another app (alto.embedFile, a widget on Home):
//   x-alto-role-cap: viewer             the call runs as a viewer at most. The host takes it from any caller, since it
//                                        only lowers; the app's own calls (/api/cloud/app/v1) carry it too. A host from
//                                        before it ignores it, and such a call runs as the user.
//
//   GET  /actors                  this app's LiveWorkers there → { actors }
//   POST /actors/<Class>[?name=…] a new LiveWorker → 201 { id, name, role }
//   POST /actors/<Class>?home     the app's home file: 201 when new, 200 after
//                                 (GET /actors marks it home: true)
//   GET  /files                   (no x-alto-app) the user's LiveWorkers of every
//                                 app → { files: [{ ...entry, app: { did,
//                                 name?, src } }] }: src is the app's .wbn or
//                                 update feed, so a shell without the app can
//                                 show the file and get the app.
//                                 Not GET /actors for every app at once: a host
//                                 may name an app that moved by its new DID here
//                                 while /actors still answers the old one, and
//                                 may leave out files whose app it can't give
//                                 (no src). So an app this names no file of may
//                                 still have some: only GET /actors says it has none.
//
// Ids on this wire have no host part ("Board-<key>"); this client adds the
// host's name for the app ("home.example.com-Board-<key>") and takes it off.
//   POST /error-reports           errors in the app's pages while a file of it
//                                 here was open: { reports } → 202 { kept }
//                                 (the protocol's error reports have the wire)
//   GET  /logins                  (no x-alto-app) the user's agents signed in to
//                                 this host by device login, each with what it
//                                 may do and what it did → { logins }
//   DELETE /logins/<id>           ends one at once
//   *    /agents…, /connections/custom…
//                                 (no x-alto-app) agent sessions, on a host whose metadata says
//                                 alto_agent_sessions: the cloud's Agents calls
//   PUT  /bundles/<hash>          the signed bundle (.wbn); the host checks it
//   POST /actor/<id>/_delete      the shell's Delete: gone with its data, or 403
//                                 for a user who doesn't own it
//   *    /actor/<id>/<rest>       one LiveWorker: _rpc, _info, or its fetch handler
//
// Requests for an app's LiveWorker code send x-alto-client-hash (the bundle's
// hash, as bytesHash writes it). The host answers 409 bundle-unknown once per new build; this
// sends the bundle and asks again. The host runs only code the bundle's own
// signature vouches for, under the DID the shell names, and keeps each app's
// LiveWorkers apart. Who the user is, is the host's own business: no Alto
// account is involved.
//
// The host token stays in the shell. App frames never see it.
//
// Pure: no DOM, no IndexedDB. The shell wires it up where it keeps its saved hosts.
import { CLOUD, HOST_RE, SIGN_IN_ENDED, liveWorkerId, hostLiveWorkerId, parseHostLiveWorkerId, type LiveWorkerRef } from "../../../../../packages/protocol/src/live-workers";
import { ownHome, type LiveWorkerEntry, type LiveWorkerHost, type LiveWorkerHostRequest, type HostFile, type HostedApp, type Sending } from "./hosts";
import { bundleHash } from "../../../../../packages/app-bundle/src/swbn/verify";
import type { ErrorReport } from "../../../../../packages/protocol/src/error-reports";
import { ROLE_CAP_HEADER, isPlatformHeader } from "../../../../../packages/protocol/src/cloud-headers";
import { withKeepalive } from "../../../../../packages/protocol/src/keepalive";
import { ShellError } from "../../platform/telemetry/shell-error";

export const HOST_API = "/alto-host/v1";
/**
 * Proofs signed ahead for error reports are signed again once they're this old, when a report is held: a report waits
 * at most a minute (REPEAT_MS), so the proof it goes with is at most two minutes old.
 */
const REPORT_PROOF_FRESH_MS = 60_000;
/**
 * One older than this isn't sent: a new one is signed. Hosts accept a proof up to 5 minutes old;
 * the 2 minutes left are for a shell whose clock runs behind the host's.
 */
const REPORT_PROOF_USE_MS = 180_000;
/** How long a host may take to say which files it has: past it, it doesn't answer. */
const LIST_ANSWER_MS = 10_000;
/** The longest a list is waited for from a host that is slow but answers other calls meanwhile. */
const LIST_LONGEST_MS = 30_000;
/** How long a host that ran over isn't asked for its files again, unless it answers something or the person asks (askAgain). */
const LIST_REST_MS = 30_000;
/** Where a host says how to sign in to it (RFC 8414). */
export const DISCOVERY_PATH = "/.well-known/oauth-authorization-server";
export const APP_HEADER = "x-alto-app";

/**
 * What a host token is bound to: a DPoP key of this browser's (ES256), or one kept outside the page, which only proves
 * a request (Alto Desktop's).
 */
export type HostKey = CryptoKeyPair | { prove(method: string, url: string, token?: string): Promise<string> };
const proofBy = (key: HostKey, method: string, url: string, token?: string) => ("prove" in key ? key.prove(method, url, token) : dpopProof(key, method, url, token));

interface HostConfig {
  /** The host's origin, https (http only for localhost or 127.0.0.1). */
  url: string;
  /** This shell's host token. */
  token: string;
  /** The key the token is bound to. */
  key: HostKey;
}

interface HostDeps {
  fetch?: typeof fetch;
}

export class HostError extends ShellError {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

/** Whether a host's refusal is of the sign-in itself (revoked there, or its password changed), not of one request: a clock that is off is a 401 too. */
export const refusedSignIn = (e: unknown): boolean => e instanceof HostError && e.code === SIGN_IN_ENDED;

/** A host URL the shell may add: https, or http on localhost or 127.0.0.1. Its origin, or undefined. */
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

/** A key's thumbprint (RFC 7638 `jkt`): what a token bound to it names. */
export async function dpopThumbprint(key: CryptoKeyPair): Promise<string> {
  const { x, y } = (await crypto.subtle.exportKey("jwk", key.publicKey)) as JsonWebKey;
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(JSON.stringify({ crv: "P-256", kty: "EC", x, y })))));
}

/** An access token as its proofs name it (`ath`). */
export const tokenHash = async (token: string) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(token))));

/**
 * A DPoP proof (RFC 9449) for one request: its method and URL (no query), and `ath` with an access token. `now`: the
 * time it is dated, for a caller that knows the server's clock better than this device's.
 */
export async function dpopProof(key: CryptoKeyPair, method: string, url: string, accessToken?: string, now = Date.now()): Promise<string> {
  const { kty, crv, x, y } = (await crypto.subtle.exportKey("jwk", key.publicKey)) as JsonWebKey;
  const u = new URL(url);
  const payload: Record<string, unknown> = {
    jti: b64url(crypto.getRandomValues(new Uint8Array(16))),
    htm: method.toUpperCase(),
    htu: u.origin + u.pathname,
    iat: Math.floor(now / 1000),
  };
  if (accessToken) payload.ath = await tokenHash(accessToken);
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

/**
 * What the user typed in Add account → Custom, as a host: an address
 * (home.example.com, https://home.example.com/anything) or an email-like
 * you@home.example.com, whose part after the @ is the host and which goes
 * along as login_hint. Undefined for anything that isn't a host the shell may
 * add (hostOrigin): never a script URL, never credentials in the URL.
 */
export function parseHostInput(raw: string): { origin: string; loginHint?: string } | undefined {
  const typed = raw.trim();
  if (!typed || typed.length > 320 || /\s/.test(typed)) return undefined;
  if (!typed.includes("://")) {
    const at = typed.lastIndexOf("@");
    if (at > 0) {
      if (typed.indexOf("@") !== at || /[/?#\\]/.test(typed)) return undefined;
      const origin = hostOrigin(`https://${typed.slice(at + 1)}`);
      return origin ? { origin, loginHint: typed } : undefined;
    }
    const origin = hostOrigin(`https://${typed}`);
    return origin ? { origin } : undefined;
  }
  const origin = hostOrigin(typed);
  return origin ? { origin } : undefined;
}

/** How to sign in to a host, from its metadata: where to send the user, and whether its answer names it (RFC 9207). */
export interface HostSignIn {
  origin: string;
  authorizationEndpoint: string;
  /** The host puts `iss` in its answer, so one without it is refused. */
  iss: boolean;
  /** It says it's always on (alto_always_on). */
  alwaysOn: boolean;
  /** It says it's on the person's own network (alto_local_network). */
  localNetwork: boolean;
  /** It runs agent sessions (alto_agent_sessions). */
  agentSessions: boolean;
}

const MAX_METADATA = 16 * 1024;

/**
 * Reads a host's authorization server metadata (RFC 8414) at
 * <origin>/.well-known/oauth-authorization-server: no credentials, no
 * redirects, 16 KB and 5 s at most. It is an Alto host when its issuer is
 * its own origin, it signs in on that origin, its token endpoint is the
 * Alto host's (<origin>/alto-host/v1/token), and it does codes, PKCE S256
 * and DPoP ES256. Anything else is refused with a message for the user.
 */
export async function discoverHost(origin: string, doFetch: typeof fetch = fetch): Promise<HostSignIn> {
  const host = new URL(origin).host;
  const notHost = (why: string) => new HostError("not-a-host", `${host} isn't an Alto host: ${why}`);
  let res: Response;
  try {
    res = await doFetch(`${origin}${DISCOVERY_PATH}`, {
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    // A network error, an answer without CORS (a site that isn't an Alto host), or the browser refusing a host on the
    // user's own network (Local Network Access): the page can't tell which.
    // An http address is this computer's own (hostOrigin), and Safari lets no https page reach it.
    const browser =
      origin.startsWith("http:") && globalThis.location?.protocol === "https:"
        ? "If your browser asks, allow Alto to reach this computer, then try again. Safari can't use an http address from here; there the host needs https."
        : "If the host is on your own network, allow Alto to access it when your browser asks.";
    throw new HostError("no-host", `Couldn't reach ${host}. Check that the host is running and the address is right. ${browser}`);
  }
  if (!res.ok) throw notHost(`it has no sign-in for Alto (${DISCOVERY_PATH} answered ${res.status}).`);
  const text = await res.text();
  if (text.length > MAX_METADATA) throw notHost("its sign-in metadata is too big.");
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw notHost("its sign-in metadata isn't JSON.");
  }
  if (!doc || typeof doc !== "object") throw notHost("its sign-in metadata isn't an object.");
  if (doc.issuer !== origin) throw notHost("its sign-in metadata names another issuer.");
  const authorize = typeof doc.authorization_endpoint === "string" ? sameOrigin(doc.authorization_endpoint, origin) : undefined;
  if (!authorize) throw notHost("it signs in on another site.");
  if (doc.token_endpoint !== `${origin}${HOST_API}/token`) throw notHost(`its token endpoint isn't ${HOST_API}/token.`);
  const has = (list: unknown, v: string) => Array.isArray(list) && list.includes(v);
  if (!has(doc.response_types_supported, "code")) throw notHost("it doesn't do the authorization code flow.");
  if (!has(doc.code_challenge_methods_supported, "S256")) throw notHost("it doesn't do PKCE (S256).");
  if (!has(doc.dpop_signing_alg_values_supported, "ES256")) throw notHost("it doesn't do DPoP (ES256).");
  return { origin, authorizationEndpoint: authorize, iss: doc.authorization_response_iss_parameter_supported === true, alwaysOn: doc.alto_always_on === true, localNetwork: doc.alto_local_network === true, agentSessions: doc.alto_agent_sessions === true };
}

/** `raw` when it is a URL on `origin` with no fragment or credentials, else undefined. */
function sameOrigin(raw: string, origin: string): string | undefined {
  try {
    const u = new URL(raw);
    return u.origin === origin && !u.hash && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** Where the shell sends the user to sign in on the host and approve it: the host's authorization endpoint. */
export function authorizeUrl(
  signIn: HostSignIn,
  p: { clientId: string; redirectUri: string; challenge: string; state: string; loginHint?: string; ownJar?: boolean },
): string {
  const url = sameOrigin(signIn.authorizationEndpoint, hostOrigin(signIn.origin) ?? "-");
  if (!url) throw new Error("A host signs in on its own https origin (or http on localhost or 127.0.0.1).");
  const u = new URL(url);
  const q = {
    response_type: "code",
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    code_challenge: p.challenge,
    code_challenge_method: "S256",
    state: p.state,
    ...(p.loginHint && { login_hint: p.loginHint }),
    ...(p.ownJar && { alto_own_jar: "1" }),
  };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return u.href;
}

/** Who signed in on a host, as its token answer says: for the shell's account list. */
export interface HostAccount {
  name?: string;
  email?: string;
  /** An https picture. */
  picture?: string;
}

/** The token answer's `account`, checked: short strings, an https picture; undefined when there's nothing usable. */
export function hostAccount(raw: unknown): HostAccount | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const e = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  const name = text(e.name, 100);
  const email = text(e.email, 254);
  let picture: string | undefined;
  try {
    const u = typeof e.picture === "string" && e.picture.length <= 2048 ? new URL(e.picture) : undefined;
    picture = u?.protocol === "https:" && !u.username && !u.password ? u.href : undefined;
  } catch {
    picture = undefined;
  }
  const out = { ...(name && { name }), ...(email && { email }), ...(picture && { picture }) };
  return Object.keys(out).length ? out : undefined;
}

/** Trades the code the host redirected back with for this shell's host token, bound to `key`, and who signed in. */
export async function redeemCode(
  host: string,
  p: { code: string; verifier: string; clientId: string; redirectUri: string; key: HostKey },
  doFetch: typeof fetch = fetch,
): Promise<{ token: string; account?: HostAccount }> {
  const origin = hostOrigin(host);
  if (!origin) throw new Error("A host is https (or http on localhost or 127.0.0.1).");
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
    headers: { dpop: await proofBy(p.key, "POST", url) },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
  });
  if (!res.ok) throw await errorOf(res);
  const out = (await res.json().catch(() => null)) as { access_token?: unknown; account?: unknown } | null;
  if (!isHostToken(out?.access_token)) throw new HostError("bad-token", "The host sent no usable token.");
  const account = hostAccount(out.account);
  return { token: out.access_token, ...(account && { account }) };
}

/** Revokes a host token (removing the host). */
export async function revokeHostToken(host: string, token: string, key: HostKey, doFetch: typeof fetch = fetch): Promise<void> {
  const origin = hostOrigin(host);
  if (!origin) return;
  const url = `${origin}${HOST_API}/token`;
  const res = await doFetch(url, {
    method: "DELETE",
    headers: { authorization: `DPoP ${token}`, dpop: await proofBy(key, "DELETE", url, token) },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
  });
  if (!res.ok && res.status !== 401) throw await errorOf(res);
}

/** One of the person's agents signed in to a host by device login. */
export interface HostLogin {
  id: string;
  agent: string;
  /** An app login's app (a DID). */
  app?: string;
  /** A host login's actions (AGENT_SCOPES). */
  scopes?: string[];
  device?: string;
  at: number;
  used?: number;
  /** What it did there, newest first. */
  actions: { at: number; action: string; app?: string; file?: string }[];
}

const shortText = (v: unknown, max = 200): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);
const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/** A host's answer to GET /logins, checked: only well-formed logins, at most 50, each with at most 20 actions. */
function cleanLogins(raw: unknown): HostLogin[] {
  const list = (raw as { logins?: unknown } | null)?.logins;
  if (!Array.isArray(list)) return [];
  const out: HostLogin[] = [];
  for (const l of list.slice(0, 50) as Record<string, unknown>[]) {
    const id = shortText(l?.id, 64);
    const agent = shortText(l?.agent, 32);
    const at = time(l?.at);
    if (!id || !agent || !at) continue;
    const app = shortText(l.app, 512);
    const scopes = Array.isArray(l.scopes) ? (l.scopes.filter((s) => shortText(s, 64)) as string[]).slice(0, 20) : undefined;
    const device = shortText(l.device, 64);
    const used = time(l.used);
    const actions = (Array.isArray(l.actions) ? (l.actions.slice(0, 20) as Record<string, unknown>[]) : []).flatMap((a) => {
      const when = time(a?.at);
      const action = shortText(a?.action, 64);
      if (!when || !action) return [];
      const app = shortText(a.app, 512);
      const file = shortText(a.file, 512);
      return [{ at: when, action, ...(app && { app }), ...(file && { file }) }];
    });
    out.push({ id, agent, at, actions, ...(app && { app }), ...(scopes && { scopes }), ...(device && { device }), ...(used && { used }) });
  }
  return out;
}

const jsonError = (status: number, error: string, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error, message }), { status, headers: { "content-type": "application/json", ...headers } });

export class LiveWorkerHostClient implements LiveWorkerHost {
  /** The host's name in LiveWorker ids: its URL's host. */
  readonly id: string;
  /** What its sign-in metadata says, once read: a device until then. */
  alwaysOn = false;
  /** Whether it's on the person's own network: its saved word, then its sign-in metadata's. */
  localNetwork = false;
  /** Whether it runs agent sessions, once its sign-in metadata was read. */
  agentSessions = false;
  /** Whether it refused this sign-in when last asked for its files: signing in to it again mends that, asking again doesn't. */
  signedOut = false;
  readonly #origin: string;
  readonly #token: string;
  readonly #key: HostKey;
  readonly #deps: HostDeps;
  /** A redial while the bundle is still going up waits on that upload instead of sending it again. */
  readonly #uploading = new Map<string, Promise<void>>();
  /** POST /error-reports's DPoP proofs signed ahead (prepareErrorReports), the newest last, each used once; and how many are being signed. */
  #reportProofs: { proof: string; at: number }[] = [];
  #reportSigning = 0;
  /** When it last answered anything, and when a list last ran over with nothing heard since it was asked. */
  #heardAt = 0;
  #silentAt = 0;

  constructor(config: HostConfig, deps: HostDeps = {}) {
    const origin = hostOrigin(config.url);
    if (!origin) throw new Error("A host is https (or http on localhost or 127.0.0.1).");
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

  async create(app: HostedApp, name: string, { home = false, title, sending }: { home?: boolean | "if-free"; title?: string; sending?: Sending } = {}): Promise<{ id: string }> {
    const path = (first: boolean) => {
      const query = [first && "home", title && `name=${encodeURIComponent(title)}`].filter(Boolean).join("&");
      return `/actors/${name}${query ? `?${query}` : ""}`;
    };
    let res = await this.#withBundle(app, "POST", path(!!home), undefined, sending);
    // "if-free" (New): a 200 is the home file there already, not a new one; a plain new file then.
    if (home === "if-free" && res.status === 200) res = await this.#withBundle(app, "POST", path(false), undefined, sending);
    if (!res.ok) throw await errorOf(res);
    const id = this.#whole(((await res.json()) as { id?: unknown }).id);
    if (!id) throw new HostError("bad-actor", "The host sent no usable live file id.");
    return { id };
  }

  /**
   * A list the host keeps, within LIST_ANSWER_MS (while it answers other calls, LIST_LONGEST_MS): a computer that is
   * asleep never answers. One that ran over fails at once for LIST_REST_MS, so not every page waits for it anew.
   */
  async #listing<T>(app: HostedApp | undefined, path: string, signal?: AbortSignal): Promise<T> {
    const late = () => new DOMException("The host didn't answer in time.", "TimeoutError");
    const asked = Date.now();
    if (asked - this.#silentAt < LIST_REST_MS) throw late();
    const stop = new AbortController();
    const end = () => stop.abort(signal?.reason);
    signal?.addEventListener("abort", end);
    if (signal?.aborted) end();
    let timer: ReturnType<typeof setTimeout>;
    const watch = () => {
      const left = Math.min(Math.max(asked, this.#heardAt) + LIST_ANSWER_MS, asked + LIST_LONGEST_MS) - Date.now();
      if (left > 0) return void (timer = setTimeout(watch, left));
      if (this.#heardAt < asked) this.#silentAt = Date.now();
      stop.abort(late());
    };
    watch();
    try {
      const res = await this.#send(app, "GET", path, { signal: stop.signal });
      if (!res.ok) throw await errorOf(res);
      return (await res.json()) as T;
    } catch (e) {
      // A list its caller gave up on says nothing of the sign-in.
      if (!signal?.aborted) this.signedOut = refusedSignIn(e);
      throw e;
    } finally {
      clearTimeout(timer!);
      signal?.removeEventListener("abort", end);
    }
  }

  askAgain(): void {
    this.#silentAt = 0;
  }

  async list(app: HostedApp, signal?: AbortSignal): Promise<LiveWorkerEntry[]> {
    const out: LiveWorkerEntry[] = [];
    for (const e of (await this.#listing<{ actors: LiveWorkerEntry[] }>(app, "/actors", signal)).actors) {
      const id = this.#whole(e.id);
      if (id) out.push(ownHome({ ...e, id }));
    }
    return out;
  }

  async files(signal?: AbortSignal): Promise<HostFile[]> {
    const out: HostFile[] = [];
    for (const e of (await this.#listing<{ files: HostFile[] }>(undefined, "/files", signal)).files) {
      const id = this.#whole(e.id);
      const src = webUrl(e.app?.src, this.#origin);
      const bundle = webUrl(e.app?.bundle, this.#origin);
      if (id && src && typeof e.app.did === "string") {
        out.push(ownHome({ ...e, id, app: { did: e.app.did, src, ...(bundle && { bundle }), ...(typeof e.app.name === "string" && { name: e.app.name }) } }));
      }
    }
    return out;
  }

  /**
   * Whether the app `did` has files here, for a shell about to move it to another DID: its files here stay under the DID
   * they have. GET /files says it has some; that it has none only GET /actors says (the wire, above), so an app GET /files
   * doesn't name is asked for by itself. `to`: the DID a committed move takes it to. A host that lists files under that
   * one took the move, and reaches them by both: it doesn't keep the app back. Throws when the host doesn't answer either
   * call, or lists a file without saying whose it is.
   */
  async keeps(did: string, to?: string, signal?: AbortSignal): Promise<boolean> {
    const res = await this.#send(undefined, "GET", "/files", { signal });
    if (!res.ok) throw await errorOf(res);
    const { files } = (await res.json()) as { files: { app?: { did?: unknown } }[] };
    const named = new Set(
      files.map((f) => {
        if (typeof f?.app?.did !== "string") throw new Error("The host lists a file without its app.");
        return f.app.did;
      }),
    );
    if (named.has(did)) return true;
    if (to && named.has(to)) return false;
    const own = await this.#send({ did }, "GET", "/actors", { signal });
    if (!own.ok) throw await errorOf(own);
    const { actors } = (await own.json()) as { actors?: unknown };
    if (!Array.isArray(actors)) throw new Error("The host didn't list the app's files.");
    return actors.length > 0;
  }

  /** The person's agents signed in here (none on a host from before sign-ins were listed to the shell). */
  async logins(signal?: AbortSignal): Promise<HostLogin[]> {
    const res = await this.#send(undefined, "GET", "/logins", { signal });
    if (res.status === 404) return [];
    if (!res.ok) throw await errorOf(res);
    return cleanLogins(await res.json());
  }

  /** Ends one of them at once. */
  async endLogin(id: string): Promise<void> {
    const res = await this.#send(undefined, "DELETE", `/logins/${encodeURIComponent(id)}`);
    if (!res.ok && res.status !== 404) throw await errorOf(res);
  }

  /** One of the shell's own calls for agent sessions (/agents…, /connections/custom…): JSON in, the host's answer out. */
  shellCall(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    // Only those paths, as fetch resolves them: never the host's tokens, files or logins.
    if (!(within(`${this.#origin}${HOST_API}${path}`, `${HOST_API}/agents`) || within(`${this.#origin}${HOST_API}${path}`, `${HOST_API}/connections/custom`))) {
      return Promise.resolve(jsonError(400, "bad-path", "Not an agent sessions call."));
    }
    const json = body === undefined ? {} : { headers: new Headers({ "content-type": "application/json" }), body: new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer };
    return this.#send(undefined, method, path, { ...json, signal });
  }

  /**
   * Signs proofs for the next `batches` POST /error-reports now, so that many are ready and fresh: the shell asks with
   * each batch it holds for this host, so errorReports can call fetch with no await before it, for every batch. A page
   * that's closing has no time for one: WebKit drops a fetch that starts after an await in pagehide.
   */
  prepareErrorReports(batches = 1): void {
    const now = Date.now();
    this.#reportProofs = this.#reportProofs.filter((p) => now - p.at < REPORT_PROOF_USE_MS);
    const fresh = this.#reportProofs.filter((p) => now - p.at < REPORT_PROOF_FRESH_MS).length;
    const url = `${this.#origin}${HOST_API}/error-reports`;
    for (let n = fresh + this.#reportSigning; n < batches; n++) {
      this.#reportSigning++;
      proofBy(this.#key, "POST", url, this.#token)
        .then((proof) => void this.#reportProofs.push({ proof, at: Date.now() }))
        .catch(() => {})
        .finally(() => this.#reportSigning--);
    }
  }

  /**
   * Files errors in the app's pages, as a keepalive request that outlives the page while
   * the page's keepalive budget has room, and as a plain one otherwise. With a proof prepareErrorReports signed, fetch is called
   * before anything is awaited; each proof goes once (hosts refuse a jti seen before). Throws for any answer but 2xx.
   */
  async errorReports(app: HostedApp, reports: ErrorReport[]): Promise<void> {
    const url = `${this.#origin}${HOST_API}/error-reports`;
    const ready = this.#reportProofs.pop();
    const body = JSON.stringify({ reports });
    const post = (proof: string) =>
      withKeepalive(body, (keepalive) =>
        (this.#deps.fetch ?? fetch)(url, {
          method: "POST",
          headers: this.#headers(app, proof, { "content-type": "application/json" }),
          body,
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          keepalive,
        }),
      );
    const sent = ready && Date.now() - ready.at < REPORT_PROOF_USE_MS ? post(ready.proof) : proofBy(this.#key, "POST", url, this.#token).then(post);
    this.prepareErrorReports();
    const res = await sent;
    if (!res.ok) throw await errorOf(res);
  }

  async fetch(app: HostedApp, ref: LiveWorkerRef, req: LiveWorkerHostRequest): Promise<Response> {
    if (ref.host !== this.id) return jsonError(404, "bad-actor", "Not a live file on this host.");
    const at = `/actor/${hostLiveWorkerId(ref)}`;
    // Only this LiveWorker's own paths: one that resolves anywhere else on the host (its files, sign-ins, token) is refused.
    if (!within(`${this.#origin}${HOST_API}${at}${req.path}`, `${HOST_API}${at}`)) return jsonError(400, "bad-path", "Not a path of this live file.");
    try {
      const res = await this.#withBundle(app, req.method, `${at}${req.path}`, req);
      if (req.path.split("?")[0] !== "/_info" || !res.ok) return res;
      // _info names the LiveWorker by its whole id, as the app knows it.
      const info = (await res.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...info, id: liveWorkerId(ref), host: this.id }), { status: res.status, headers: { "content-type": "application/json" } });
    } catch (e) {
      if (req.signal?.aborted) throw e;
      return e instanceof HostError ? jsonError(e.status, e.code, e.message) : jsonError(503, "no-answer", `${this.id} didn't answer: ${e instanceof Error ? e.message : String(e)}`, { "retry-after": "1" });
    }
  }

  /** A request that runs the app's code: sends the bundle once if the host asks for it. */
  async #withBundle(app: HostedApp, method: string, path: string, req?: LiveWorkerHostRequest, sending?: Sending): Promise<Response> {
    const hash = app.hosted ? app.hosted.hash : app.bundle ? await bundleHash(app.bundle) : undefined;
    const go = () => (sending?.(true), this.#send(app, method, path, req, hash));
    let res = await go();
    if (res.status === 409 && (app.bundle || app.hosted) && hash) {
      const body = (await res.clone().json().catch(() => null)) as { error?: string } | null;
      if (body?.error === "bundle-unknown") {
        sending?.(false);
        await this.#upload(app, hash);
        res = await go();
      }
    }
    return res;
  }

  async holdBuild(app: HostedApp, again: boolean): Promise<string> {
    const hash = app.hosted ? app.hosted.hash : app.bundle ? await bundleHash(app.bundle) : undefined;
    if (!hash) throw new HostError("bundle-unknown", "This app has no build to send.", 409);
    if (again) await this.#upload(app, hash);
    return hash;
  }

  #upload(app: HostedApp, hash: string): Promise<void> {
    const key = `${app.did} ${hash}`;
    let pending = this.#uploading.get(key);
    if (!pending) {
      pending = (async () => {
        const res = await this.#send(app, "PUT", `/bundles/${hash}`, { headers: new Headers({ "content-type": "application/octet-stream" }), body: app.hosted ? await app.hosted.load() : app.bundle });
        if (!res.ok) throw await errorOf(res);
      })().finally(() => this.#uploading.delete(key));
      this.#uploading.set(key, pending);
    }
    return pending;
  }

  /**
   * A request's headers to this host: `from`'s, then the shell's own (its token, `proof`, the app), which nothing the app
   * sent overrides. Of `from`'s x-alto-* only the cap goes on: the shell drops a frame's own and sets it for a frame
   * that is shown inside another app.
   */
  #headers(app: HostedApp | undefined, proof: string, from?: HeadersInit): Headers {
    const headers = new Headers(from);
    const cap = headers.get(ROLE_CAP_HEADER);
    for (const k of [...headers.keys()]) if (k === "authorization" || k === "dpop" || isPlatformHeader(k)) headers.delete(k);
    headers.set("authorization", `DPoP ${this.#token}`);
    headers.set("dpop", proof);
    if (app) headers.set(APP_HEADER, app.did);
    if (cap) headers.set(ROLE_CAP_HEADER, cap);
    return headers;
  }

  async #send(app: HostedApp | undefined, method: string, path: string, req?: Partial<LiveWorkerHostRequest>, hash?: string): Promise<Response> {
    const doFetch = this.#deps.fetch ?? fetch;
    const url = `${this.#origin}${HOST_API}${path}`;
    const headers = this.#headers(app, await proofBy(this.#key, method, url, this.#token), req?.headers);
    if (hash) headers.set("x-alto-client-hash", hash);
    const body = method === "GET" || method === "HEAD" ? undefined : req?.body;
    const res = await doFetch(url, { method, headers, body, credentials: "omit", cache: "no-store", redirect: "error", signal: req?.signal });
    this.#heardAt = Date.now();
    this.#silentAt = 0;
    return res;
  }
}

/** Whether `url`, as fetch resolves it, is `prefix` or under it, with no backslash a server might read as a slash. */
function within(url: string, prefix: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return false;
  }
  return !/\\|%5c/i.test(pathname) && (pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** An http(s) URL, resolved against `base`; undefined for anything else. */
function webUrl(raw: unknown, base: string): string | undefined {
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
  return new HostError(body?.error ?? "host-error", body?.message ?? body?.error_description ?? `Something went wrong (${res.status}). Try again.`, res.status);
}
