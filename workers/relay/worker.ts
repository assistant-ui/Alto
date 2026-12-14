// appOS Relay: the DID-Bound Code Relay (DBCR, README.md). Every app has a relay of its own, named from its DID
// (`https://<relayLabel(did)>.relay.auiusercontent.com`), which takes a sign-in's result for that app and hands it only to
// that app's origin. No accounts and no storage of results: a sign-in in progress lives in the person's own first-party
// cookie here, and one codebase serves every name.
//
//   GET  /start      Go: the tab, from the shell. did, claim_state, authorize (the provider's whole sign-in URL), and the
//                    shell's part: shell (its CIMD URL), redirect_uri (one of its dbcr_redirect_uris), state. "<app> by
//                    <developer> wants to sign in with <provider's host>", named from the DID and its document (which
//                    must resolve), and the one real click, with a token in its form and in __Host-dbcr-go
//   POST /go         that click (the token must match): the flow in __Host-dbcr-flow, with a hash of the authorize URL,
//                    then the provider, with this relay's /callback and state
//   GET  /callback   Hold: the provider's return. The result in __Host-dbcr-result (5 minutes, once), and Return: the tab
//                    to redirect_uri with dbcr=ok or an OAuth error, and the shell's state. Never the code
//   GET  /claim      Claim: the frame the app embeds. dbcr:ready, dbcr:claim { did, chain }; only once this relay is
//                    the DID's and the frame's parent is the DID's origin on that chain (POST /claim/check, no cookie)
//                    does the person's tap ask for storage access, and the result goes to that parent only
//   POST /claim      that frame's own request: the same checks first, then the result if it is that DID's, and the
//                    cookie is gone
//
// Logs: no invocation logs and no query strings (wrangler.jsonc), since a /callback's address carries the code; each
// request logs only its route, method and status (the default export).
//
// A relay serves one app: a name under RELAY_SUFFIX is the label of exactly one DID, and /start refuses any other. A
// developer's own domain serves the app its signed record names (POST /_relay/name, `appos relay`).
//
// The spec keeps the cookies in the relay's own script so the relay can be a static page. Here a worker keeps them,
// HttpOnly: it fetches the shell's CIMD itself (no CORS asked of shells), checks the claim's origin server side, and no
// script on the relay ever reads a code.
import { DurableObject } from "cloudflare:workers";
import { fetchDidDocument } from "../dashboard/src/lib/swbn/did-fetch.ts";
import { allowedKeys, isChain, keysFromDidDocument, labelInChain, parseDid, relayLabel } from "../dashboard/src/lib/swbn/identity.ts";
import { verifyOne } from "../dashboard/src/lib/swbn/integrity.ts";
import { fromBase64, parseKey } from "../dashboard/src/lib/swbn/keys.ts";
import { cleanText, shownName } from "../dashboard/src/lib/shown-name.ts";

interface Env {
  NAMES: { idFromName(name: string): unknown; get(id: unknown): Names & { fetch?: never } };
  /** The web shims apps run on, `{key}` for the label, comma-separated: a result goes only to an origin here. */
  SANDBOXES: string;
  /** Apps' relays are `<relayLabel(did)>.<RELAY_SUFFIX>`. */
  RELAY_SUFFIX: string;
}

/** How long a sign-in may take between Continue and the provider's return, and a result waits to be claimed. */
const FLOW_MS = 10 * 60_000;
const RESULT_MS = 5 * 60_000;
const FLOW = "__Host-dbcr-flow";
/** The start page's form token: Continue only from that page, even where a browser sends no Sec-Fetch-Site. */
const GO = "__Host-dbcr-go";
const RESULT = "__Host-dbcr-result";
const SOURCE = "https://github.com/assistant-ui/appOS/tree/main/workers/relay";

class Refusal extends Error {
  constructor(
    message: string,
    readonly status = 400,
    /** Where the person can go back to, when the shell checked out: its redirect_uri with error=invalid_request. */
    readonly back?: string,
  ) {
    super(message);
  }
}

const PRINTABLE = /^[\x21-\x7e]*$/;
const loopback = (host: string) => host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";

/** https, or http on this machine (a local shell or provider); no credentials or fragment. */
function webUrl(raw: string | null, what: string, max = 4096): URL {
  let u: URL;
  try {
    u = new URL(raw ?? "");
  } catch {
    throw new Refusal(`${what} isn't an address.`);
  }
  if (u.username || u.password || u.hash || raw!.length > max || !(u.protocol === "https:" || (u.protocol === "http:" && loopback(u.hostname)))) {
    throw new Refusal(`${what} must be an https address.`);
  }
  return u;
}

/**
 * The provider's sign-in URL: https only (no http:, javascript:, data:), or http on this machine when the relay itself
 * runs here (a local test against a fake provider). When the app's DID document lists providers (AppOSRelay), one of them.
 */
function authorizeUrl(raw: string | null, relayHost: string, doc: AppDoc): URL {
  const u = webUrl(raw, "authorize");
  if (u.protocol !== "https:" && !loopback(relayHost)) throw new Refusal("authorize must be an https address.");
  if (doc.providers && !doc.providers.includes(u.origin)) throw new Refusal(`This app's DID document doesn't list ${u.origin} as a provider it signs in with.`);
  return u;
}

function text(q: URLSearchParams, name: string, back?: string): string {
  const v = q.get(name) ?? "";
  if (v.length > 512 || !PRINTABLE.test(v)) throw new Refusal(`${name} is up to 512 printable characters.`, 400, back);
  return v;
}

// ---- Which app this relay is for

/** The one DID this name serves, or undefined when no app has it. */
async function appOf(host: string, env: Env): Promise<{ did?: string; label?: string }> {
  const suffix = `.${env.RELAY_SUFFIX}`;
  if (host.endsWith(suffix)) {
    const label = host.slice(0, -suffix.length);
    return /^[a-z2-7]{52}$/.test(label) ? { label } : {};
  }
  const r = await names(env, host).record();
  return r ? { did: r.did } : {};
}

/** Whether this relay is `did`'s: its name the DID's relay label, or a domain whose record names the DID. */
async function serves(host: string, did: string, env: Env): Promise<{ ok: boolean; claimed: boolean }> {
  const own = await appOf(host, env);
  const ok = !!parseDid(did) && (own.label ? own.label === (await relayLabel(did)) : own.did === did);
  return { ok, claimed: !!(own.label || own.did) };
}

/** Refuses every app but this relay's own. */
async function mustServe(host: string, did: string, env: Env) {
  if (!parseDid(did)) throw new Refusal("This request doesn't name an app by its DID.");
  const { ok, claimed } = await serves(host, did, env);
  if (!ok) throw new Refusal(claimed ? "This relay belongs to another app: each app signs in through its own." : "No app has this relay.", 403);
}

// ---- The app's DID document

/**
 * What the relay takes from the app's DID document, besides that it resolves and lists a signing key: an optional
 * service entry `{ "type": "AppOSRelay", "name": "<the app's name>", "serviceEndpoint": ["https://<provider origin>", …] }`.
 * `name` is what the start page calls the app; `serviceEndpoint` the providers' origins `authorize` may be on.
 */
interface AppDoc {
  name?: string;
  providers?: string[];
}

const DOC_MS = 5 * 60_000;
const docs = new Map<string, { doc: AppDoc; at: number }>();

/** The person's words or the app's, as a name on the page: one line, no control or bidi characters, 40 at most. */
const shown = (v: unknown) => {
  const t = cleanText(v, 200);
  return t && shownName(t);
};

function relayService(raw: unknown): AppDoc {
  const services = (raw as { service?: unknown } | null)?.service;
  for (const e of Array.isArray(services) ? services : []) {
    const types = Array.isArray(e?.type) ? e.type : [e?.type];
    if (!types.includes("AppOSRelay")) continue;
    const ends = Array.isArray(e.serviceEndpoint) ? e.serviceEndpoint : [e.serviceEndpoint];
    const providers = ends.flatMap((u: unknown) => {
      const p = typeof u === "string" ? URL.parse(u) : null;
      return p?.protocol === "https:" && (u === p.origin || u === `${p.origin}/`) ? [p.origin] : [];
    });
    const name = shown(e.name);
    return { ...(name && { name }), ...(providers.length && { providers }) };
  }
  return {};
}

/**
 * The app's DID document, read from its publisher (did-fetch.ts, as appOS's cloud does) and kept five minutes. The relay
 * vouches for no app whose document is missing, isn't the DID's, or lists no key to sign its code. A did:key is its own
 * document, with no name.
 */
async function appDoc(did: string): Promise<AppDoc> {
  const id = parseDid(did);
  if (!id) throw new Refusal("This request doesn't name an app by its DID.");
  if (id.method === "key") return {};
  const hit = docs.get(did);
  if (hit && Date.now() - hit.at < DOC_MS) return hit.doc;
  const res = await fetchDidDocument(new URL(`/?id=${encodeURIComponent(did)}`, "https://relay.invalid"));
  if (res.status >= 500) throw new Refusal("The app's DID document couldn't be read. Try again in a moment.", 502);
  const raw = res.ok ? await res.json().catch(() => null) : null;
  if (!raw || !keysFromDidDocument(raw, did).length) throw new Refusal("This app's DID has no document listing its key, so the relay can't say which app it is.", 403);
  const doc = relayService(raw);
  if (docs.size > 200) docs.clear();
  docs.set(did, { doc, at: Date.now() });
  return doc;
}

/** Who the app is: its document's name, else its DID's last part, and the DID's host. Never words the request sends. */
function named(did: string, doc: AppDoc): { app: string; by: string } {
  const id = parseDid(did);
  if (id?.method === "web") {
    const last = id.path.at(-1);
    let app = doc.name;
    if (!app && last) {
      try {
        app = shown(decodeURIComponent(last));
      } catch {
        app = shown(last);
      }
    }
    return { app: app ?? id.host, by: id.host };
  }
  return { app: doc.name ?? "An app", by: did.length > 40 ? `${did.slice(0, 24)}…${did.slice(-8)}` : did };
}

// ---- The shell's CIMD

const CIMD_MS = 5 * 60_000;
const CIMD_MAX = 16_384;
const cimds = new Map<string, { uris: string[]; at: number }>();

/**
 * The shell's DBCR addresses: its client metadata document (the one it signs in to hosts with) at `shell`, which names
 * itself as client_id, and of its dbcr_redirect_uris the ones on its own origin. Cached five minutes.
 */
async function shellRedirects(shell: string): Promise<string[]> {
  const url = webUrl(shell, "shell", 2048);
  if (url.href !== shell) throw new Refusal("shell must be the URL of the shell's client metadata, as written there.");
  const hit = cimds.get(shell);
  if (hit && Date.now() - hit.at < CIMD_MS) return hit.uris;
  let doc: { client_id?: unknown; dbcr_redirect_uris?: unknown };
  try {
    const res = await fetch(shell, { redirect: "manual", signal: AbortSignal.timeout(5_000), headers: { accept: "application/json" } });
    if (res.status !== 200 || Number(res.headers.get("content-length") ?? 0) > CIMD_MAX) throw new Error();
    const body = await res.text();
    if (body.length > CIMD_MAX) throw new Error();
    doc = JSON.parse(body);
  } catch {
    throw new Refusal("The shell's client metadata didn't load.", 502);
  }
  if (doc?.client_id !== shell) throw new Refusal("The shell's client metadata names another client_id.");
  const uris = (Array.isArray(doc.dbcr_redirect_uris) ? doc.dbcr_redirect_uris : []).filter((u): u is string => {
    if (typeof u !== "string") return false;
    try {
      const p = new URL(u);
      return p.origin === url.origin && p.href === u && !p.hash && !p.username && !p.password;
    } catch {
      return false;
    }
  });
  if (cimds.size > 200) cimds.clear();
  cimds.set(shell, { uris, at: Date.now() });
  return uris;
}

// ---- What a request asks for

interface Ask {
  did: string;
  claimState: string;
  /** The provider's sign-in URL as the app gave it. */
  authorize: URL;
  /** What the app's DID document says (appDoc). */
  doc: AppDoc;
  shell: string;
  redirectUri: string;
  /** The shell's own state. */
  state: string;
}

async function askOf(q: URLSearchParams, host: string, env: Env): Promise<Ask> {
  // The shell's address first: until it checks out the relay can't send anyone anywhere.
  const shell = q.get("shell") ?? "";
  const redirectUri = q.get("redirect_uri") ?? "";
  const uris = await shellRedirects(shell);
  if (!uris.includes(redirectUri)) throw new Refusal("redirect_uri isn't one the shell lists for DBCR.");
  const state = text(q, "state");
  const back = returnTo(redirectUri, state, "invalid_request");
  try {
    const did = q.get("did") ?? "";
    await mustServe(host, did, env);
    const doc = await appDoc(did);
    const authorize = authorizeUrl(q.get("authorize"), host, doc);
    return { did, claimState: text(q, "claim_state"), authorize, doc, shell, redirectUri, state };
  } catch (e) {
    if (e instanceof Refusal) throw new Refusal(e.message, e.status, back);
    throw e;
  }
}

/** Return: the shell's address with only how it went and its own state. */
function returnTo(redirectUri: string, state: string, error?: string): string {
  const u = new URL(redirectUri);
  if (error) u.searchParams.set("error", error);
  else u.searchParams.set("dbcr", "ok");
  u.searchParams.set("state", state);
  return u.href;
}

/** OAuth's authorization errors (RFC 6749 4.1.2.1), passed on as they are; any other is invalid_request. */
const OAUTH_ERRORS = new Set(["invalid_request", "unauthorized_client", "access_denied", "unsupported_response_type", "invalid_scope", "server_error", "temporarily_unavailable"]);

// ---- Developers' names: a domain of their own, or Google's verification of the app's relay name

interface NameRecord {
  did: string;
  google?: string;
  iat: number;
}

const names = (env: Env, host: string) => env.NAMES.get(env.NAMES.idFromName(host));

const SET_TYPE = "appos-relay-name";
const SKEW_MS = 5 * 60_000;
const GOOGLE_TOKEN = /^(google[0-9a-f]{16}\.html|[A-Za-z0-9_-]{20,100})$/;

/**
 * One name's record (its Durable Object, by host name): the app it serves and its Google site verification, signed with
 * a key that app's DID document lists. On the app's relay name, only that app may sign one. A domain of the developer's
 * own must be the DID's own host or under it (did:web:example.com serves signin.example.com); the first signed record
 * claims it, and later ones must be the same DID's, newer each time.
 */
export class Names extends DurableObject<Env> {
  async record(): Promise<NameRecord | undefined> {
    return this.ctx.storage.kv.get<NameRecord>("record");
  }

  async set(host: string, label: string | undefined, body: unknown): Promise<{ status: number; body: unknown }> {
    const b = body as { payload?: unknown; sig?: unknown } | null;
    if (typeof b?.payload !== "string" || typeof b.sig !== "string" || b.payload.length > 16_384) return { status: 400, body: { error: "Send { payload, sig }." } };
    let data: string;
    let sig: Uint8Array;
    let p: { type?: unknown; name?: unknown; did?: unknown; iat?: unknown; google?: unknown };
    try {
      data = new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(b.payload));
      sig = fromBase64(b.sig);
      p = JSON.parse(data);
    } catch {
      return { status: 400, body: { error: "payload is base64url JSON, sig base64url." } };
    }
    if (p?.type !== SET_TYPE || p.name !== host) return { status: 400, body: { error: `This request isn't for ${host}.` } };
    const did = typeof p.did === "string" ? p.did : "";
    const id = parseDid(did);
    if (!id) return { status: 400, body: { error: "did must be an app's DID." } };
    if (label ? (await relayLabel(did)) !== label : id.method !== "web" || !(host === id.host || host.endsWith(`.${id.host}`))) {
      return { status: 403, body: { error: label ? `${host} is another app's relay.` : `${host} isn't ${did}'s domain: use its own host or a name under it.` } };
    }
    if (typeof p.iat !== "number" || Math.abs(Date.now() - p.iat) > SKEW_MS) return { status: 400, body: { error: "The request is too old or from the future; check the clock." } };
    const google = p.google === undefined || p.google === null || p.google === "" ? undefined : p.google;
    if (google !== undefined && (typeof google !== "string" || !GOOGLE_TOKEN.test(google))) return { status: 400, body: { error: "google is Google's HTML file name (google….html) or its meta tag's content." } };
    const kept = await this.record();
    if (kept && kept.did !== did) return { status: 403, body: { error: `${host} belongs to another app.` } };
    if (kept && p.iat <= kept.iat) return { status: 409, body: { error: "A newer request was kept already." } };
    const { keys, reached } = await allowedKeys(id, (u) => fetchDidDocument(new URL(u, "https://relay.invalid")));
    if (!reached) return { status: 502, body: { error: `${did}'s DID document couldn't be read.` } };
    const bytes = new TextEncoder().encode(data);
    let signed = false;
    for (const k of keys) {
      const key = parseKey(k);
      if (key && (await verifyOne(key, sig, bytes))) signed = true;
    }
    if (!signed) return { status: 403, body: { error: `Sign with a key ${did} lists now.` } };
    const record: NameRecord = { did, ...(google && { google }), iat: p.iat };
    this.ctx.storage.kv.put("record", record);
    return { status: 200, body: { name: host, did, google: record.google ?? null } };
  }
}

// ---- Cookies: this host only (__Host-), never read by script

function readCookie<T>(req: Request, name: string): T | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0 || part.slice(0, i).trim() !== name) continue;
    try {
      return JSON.parse(new TextDecoder().decode(fromBase64(part.slice(i + 1).trim()))) as T;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The result's is SameSite=None: it's read in a frame inside the app. */
const setCookie = (name: string, value: unknown, ms: number, sameSite: "Strict" | "Lax" | "None") =>
  `${name}=${value === undefined ? "" : b64(JSON.stringify(value))}; Path=/; Secure; HttpOnly; SameSite=${sameSite}; Max-Age=${Math.floor(ms / 1000)}`;

/** The flow, while the person is at the provider: the relay's state bound to the app and to where the shell gets them back. */
interface Flow {
  state: string;
  did: string;
  claim_state: string;
  redirect_uri: string;
  shell_state: string;
  /** authorizeHash of the provider's URL the app gave, handed back with the result so the app can check it's its own. */
  authorize_hash: string;
  at: number;
}
/** What the provider gave, for that app only. */
interface Held {
  did: string;
  claim_state: string;
  authorize_hash: string;
  result: { code: string };
  at: number;
}

/**
 * base64url SHA-256 of the authorize URL as /start took it (its href, before the relay adds redirect_uri and state). The
 * app compares it with the URL it made: a shell that swapped in another sign-in page (its own, or a real provider with
 * another client, to hand the app a code for someone else's account) is found out.
 */
async function authorizeHash(href: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(href)));
  return btoa(String.fromCharCode(...h)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const randomToken = () => b64(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));

// ---- Pages

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(title: string, body: string, { status = 200, script, frame = false, head = "", headers = {} }: { status?: number; script?: string; frame?: boolean; head?: string; headers?: Record<string, string> } = {}): Response {
  const nonce = b64(String(crypto.getRandomValues(new Uint32Array(4)).join(".")));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">${head}<title>${esc(title)}</title><style>
:root{color-scheme:light dark;--fg:#111;--muted:#666;--bg:#fff;--line:#ddd;--accent:#111;--on-accent:#fff}
@media (prefers-color-scheme:dark){:root{--fg:#eee;--muted:#999;--bg:#111;--line:#333;--accent:#eee;--on-accent:#111}}
body{margin:0;font:15px/1.5 system-ui,sans-serif;color:var(--fg);background:var(--bg)}
main{max-width:30rem;margin:12vh auto;padding:0 16px}
h1{font-size:1.25rem;line-height:1.35;margin:0 0 .75rem}
p{margin:.5rem 0}.muted{color:var(--muted);font-size:13px}code{font-size:12px;word-break:break-all}
button,.button{font:inherit;font-weight:600;padding:.55rem 1rem;border-radius:8px;border:1px solid var(--accent);background:var(--accent);color:var(--on-accent);cursor:pointer;text-decoration:none;display:inline-block}
.secondary{background:transparent;color:var(--fg);border-color:var(--line)}
button:disabled{opacity:.5;cursor:default}.row{display:flex;gap:.5rem;align-items:center;margin-top:1.25rem;flex-wrap:wrap}
body.frame main{margin:0;padding:6px 2px;max-width:none}body.frame .row{margin:0}
</style></head><body${frame ? ' class="frame"' : ""}><main>${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ""}</body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      // Only the claim page is framed: Continue is never clicked inside someone else's page.
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors ${frame ? "*" : "'none'"}`,
      ...headers,
    },
  });
}

const refusedPage = (e: Refusal) =>
  page(
    "Can't sign in",
    `<h1>Can't sign in</h1><p>${esc(e.message)}</p>${e.back ? `<div class="row"><a class="button secondary" id="back" href="${esc(e.back)}">Go back</a></div>` : ""}<p class="muted">appOS Relay · <a href="${SOURCE}">source</a></p>`,
    { status: e.status },
  );

const redirect = (to: string, setCookies: string[] = []) => {
  const h = new Headers({ location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  for (const c of setCookies) h.append("set-cookie", c);
  return new Response(null, { status: 303, headers: h });
};

const json = (body: unknown, status = 200, setCookies: string[] = []) => {
  const h = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const c of setCookies) h.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers: h });
};

function startPage(ask: Ask): Response {
  const { app, by } = named(ask.did, ask.doc);
  const to = ask.authorize.host;
  // Double-submit: the form's token must match this cookie, which a cross-site page (or a sandboxed frame, whose Origin
  // is "null" too) neither sends nor reads.
  const go = randomToken();
  const fields = Object.entries({ did: ask.did, claim_state: ask.claimState, authorize: ask.authorize.href, shell: ask.shell, redirect_uri: ask.redirectUri, state: ask.state, go })
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join("");
  const scope = cleanText(ask.authorize.searchParams.get("scope"), 512);
  return page(
    `Sign in with ${to}`,
    `<h1><span id="app">${esc(app)}</span> by <span id="by">${esc(by)}</span> wants to sign in with <span id="to">${esc(to)}</span></h1>
<p>Only this app gets the sign-in: the relay hands it only to the origin where <code id="did">${esc(ask.did)}</code>'s signed code runs, and to nobody else. The page you came from learns only whether it worked.</p>${scope ? `<p class="muted">It asks for: <code>${esc(scope)}</code></p>` : ""}
<form method="post" action="/go">${fields}<div class="row"><button id="continue" type="submit">Continue to ${esc(to)}</button><a class="button secondary" id="cancel" href="${esc(returnTo(ask.redirectUri, ask.state, "access_denied"))}">Cancel</a></div></form>
<p class="muted" style="margin-top:2rem">appOS Relay: this app's own, run by no host or shell. <a href="${SOURCE}">Source</a></p>`,
    { headers: { "set-cookie": setCookie(GO, go, FLOW_MS, "Strict") } },
  );
}

const CLAIM_SCRIPT = `
const button = document.getElementById("claim"), status = document.getElementById("status");
const say = (t) => (status.textContent = t);
let origin, claim;
// Clickjacking (the spec's Section 7): a click counts only once the claim checked out and the frame has been in full
// view, uncovered where the browser can tell (IntersectionObserver v2), for ARM_MS since it appeared, resized or moved.
// The row is watched, not the button: a dimmed (disabled) target never counts as visible.
const ARM_MS = 500;
let checked = false, since = 0, timer;
function arm() {
  clearTimeout(timer);
  const ok = checked && since && performance.now() - since >= ARM_MS;
  button.disabled = !ok;
  if (checked && since && !ok) timer = setTimeout(arm, ARM_MS - (performance.now() - since) + 10);
}
const seen = (entries) => {
  for (const en of entries) since = en.isIntersecting && en.intersectionRatio >= 0.99 && en.isVisible !== false ? performance.now() : 0;
  arm();
};
let io;
try { io = new IntersectionObserver(seen, { threshold: [0, 0.5, 0.99, 1], trackVisibility: true, delay: 100 }); } catch { io = new IntersectionObserver(seen, { threshold: [0, 0.5, 0.99, 1] }); }
io.observe(button.parentElement);
addEventListener("resize", () => { since = since ? performance.now() : 0; arm(); });
addEventListener("message", async (e) => {
  if (origin || e.source !== parent || parent === window || e.data?.type !== "dbcr:claim" || typeof e.data.did !== "string" || typeof e.data.chain !== "string") return;
  // The browser says which origin framed this: the checks are against it, never words the parent sends.
  origin = e.origin;
  claim = { origin, did: e.data.did, chain: e.data.chain };
  // This relay must be the DID's, and the parent the DID's origin on that chain, before anything touches storage.
  let r;
  try {
    r = await fetch("/claim/check", { method: "POST", credentials: "omit", headers: { "content-type": "application/json", "x-dbcr-claim": "1" }, body: JSON.stringify(claim) });
  } catch {}
  if (r?.ok) {
    checked = true;
    arm();
  } else {
    say(r ? "This sign-in is for another app." : "Couldn't reach the relay. Start again.");
    parent.postMessage({ type: "dbcr:error", error: r ? "wrong_origin" : "unreachable" }, origin);
  }
});
if (parent !== window) parent.postMessage({ type: "dbcr:ready" }, "*");
button.addEventListener("click", async (e) => {
  if (!origin || !e.isTrusted || button.disabled) return;
  button.disabled = true;
  try {
    if (document.hasStorageAccess && !(await document.hasStorageAccess())) await document.requestStorageAccess();
  } catch {
    say("Your browser didn't allow it. Tap again and allow it.");
    arm();
    return;
  }
  say("");
  // One claim per frame: the button stays off from here.
  checked = false;
  let r, body = {};
  try {
    r = await fetch("/claim", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-dbcr-claim": "1" }, body: JSON.stringify(claim) });
    body = await r.json().catch(() => ({}));
  } catch {}
  if (r?.ok && body.result) {
    say("Signed in.");
    parent.postMessage({ type: "dbcr:result", did: body.did, claim_state: body.claim_state, authorize_hash: body.authorize_hash, result: body.result }, origin);
  } else {
    const error = body.error || "unreachable";
    say(error === "none" ? "No sign-in is waiting here. Start again." : error === "wrong_origin" ? "This sign-in is for another app." : error === "expired" ? "That sign-in ran out. Start again." : "Couldn't finish. Start again.");
    parent.postMessage({ type: "dbcr:error", error }, origin);
  }
});`;

const claimPage = () =>
  page("Complete sign-in", `<div class="row"><button id="claim" disabled>Complete sign-in</button><span class="muted" id="status" role="status"></span></div>`, { frame: true, script: CLAIM_SCRIPT });

// ---- Routes

async function start(req: Request, env: Env, form?: URLSearchParams): Promise<Response> {
  const url = new URL(req.url);
  const ask = await askOf(form ?? url.searchParams, url.hostname, env);
  if (!form) return startPage(ask);
  // Continue, from the page above only: a real click here, so browsers don't take the relay for a bounce tracker.
  // (Its no-referrer policy makes the form's Origin "null": Sec-Fetch-Site says where it came from.)
  const site = req.headers.get("sec-fetch-site");
  const origin = req.headers.get("origin");
  // Where a browser sends no Sec-Fetch-Site (Safari before 16.4), a cross-site sandboxed frame's Origin is "null" too:
  // the page's token, in its form and in its SameSite=Strict cookie, says it was this page.
  const go = readCookie<string>(req, GO);
  if ((site ? site !== "same-origin" : origin && origin !== "null" && origin !== url.origin) || typeof go !== "string" || go !== form.get("go")) {
    throw new Refusal("Continue from the relay's own page.", 403);
  }
  const state = randomToken();
  const flow: Flow = { state, did: ask.did, claim_state: ask.claimState, redirect_uri: ask.redirectUri, shell_state: ask.state, authorize_hash: await authorizeHash(ask.authorize.href), at: Date.now() };
  // The provider's URL as the app made it, with this relay's own callback and state.
  const to = new URL(ask.authorize);
  to.searchParams.set("redirect_uri", `${url.origin}/callback`);
  to.searchParams.set("state", state);
  return redirect(to.href, [setCookie(FLOW, flow, FLOW_MS, "Lax"), setCookie(GO, undefined, 0, "Strict")]);
}

function callback(req: Request): Response {
  const q = new URL(req.url).searchParams;
  const flow = readCookie<Flow>(req, FLOW);
  const clear = setCookie(FLOW, undefined, 0, "Lax");
  // One use: the cookie goes on any return, so a replayed or late address finds nothing, and with no flow the relay
  // doesn't know where to send anyone.
  if (!flow || typeof flow.state !== "string" || flow.state !== q.get("state") || typeof flow.redirect_uri !== "string") {
    return page("Sign-in is over", `<h1>This sign-in is over</h1><p>It was used already, ran out, or was started in another browser. Go back to the app and start again.</p>`, { status: 400, headers: { "set-cookie": clear } });
  }
  if (!(Date.now() - flow.at <= FLOW_MS)) return redirect(returnTo(flow.redirect_uri, flow.shell_state, "expired"), [clear]);
  const error = q.get("error");
  if (error) return redirect(returnTo(flow.redirect_uri, flow.shell_state, OAUTH_ERRORS.has(error) ? error : "invalid_request"), [clear]);
  const code = q.get("code");
  if (!code || code.length > 2048) return redirect(returnTo(flow.redirect_uri, flow.shell_state, "invalid_request"), [clear]);
  const held: Held = { did: flow.did, claim_state: flow.claim_state, authorize_hash: String(flow.authorize_hash ?? ""), result: { code }, at: Date.now() };
  return redirect(returnTo(flow.redirect_uri, flow.shell_state), [clear, setCookie(RESULT, held, RESULT_MS, "None")]);
}

/**
 * The DID a claim is for, when it checks out without any storage: this relay is the DID's (relayLabel, or a domain's
 * record), and the frame's parent, as the browser named it, is that DID's origin on a web shim this relay trusts, its
 * label the DID's on the claim's chain, as a backend checks for CORS. Undefined otherwise.
 */
async function claimant(body: { origin?: unknown; did?: unknown; chain?: unknown } | null, host: string, env: Env): Promise<string | undefined> {
  const did = body?.did;
  if (typeof did !== "string" || !isChain(body?.chain) || typeof body.origin !== "string") return undefined;
  if (!(await serves(host, did, env)).ok) return undefined;
  const label = await labelInChain(did, body.chain).catch(() => undefined);
  if (!label) return undefined;
  const origin = body.origin;
  const ok = env.SANDBOXES.split(",").some((t) => {
    try {
      return t.includes("{key}") && new URL(t.trim().replace("{key}", label)).origin === origin;
    } catch {
      return false;
    }
  });
  return ok ? did : undefined;
}

async function claim(req: Request, env: Env, check: boolean): Promise<Response> {
  // The claim page's own request: a custom header (a preflight for anyone else's) and the browser's word it's ours.
  const site = req.headers.get("sec-fetch-site");
  if (req.headers.get("x-dbcr-claim") !== "1" || (site && site !== "same-origin")) return json({ error: "forbidden" }, 403);
  const body = (await req.json().catch(() => null)) as { origin?: unknown; did?: unknown; chain?: unknown } | null;
  // Before the cookie is read: anyone else gets nothing, and the result stays.
  const did = await claimant(body, new URL(req.url).hostname, env);
  if (!did) return json({ error: "wrong_origin" }, 403);
  if (check) return json({ ok: true });
  const held = readCookie<Held>(req, RESULT);
  if (!held) return json({ error: "none" }, 404);
  const clear = setCookie(RESULT, undefined, 0, "None");
  if (!(Date.now() - held.at <= RESULT_MS)) return json({ error: "expired" }, 410, [clear]);
  // The result is for the app that started the sign-in: another app's claim leaves it.
  if (held.did !== did) return json({ error: "wrong_origin" }, 403);
  return json({ did: held.did, claim_state: held.claim_state, authorize_hash: held.authorize_hash, result: held.result }, 200, [clear]);
}

async function home(host: string, env: Env): Promise<Response> {
  const own = await appOf(host, env);
  const r = await names(env, host).record();
  const meta = r?.google && !r.google.endsWith(".html") ? `<meta name="google-site-verification" content="${esc(r.google)}">` : "";
  const whose = own.did ?? r?.did;
  return page(
    "appOS Relay",
    `<h1>appOS Relay</h1><p>Sign-in for one appOS app. A provider sends its code here, and the relay hands it only to that app, on that app's own origin. No host or shell runs it.</p>${whose ? `<p>This is <code>${esc(whose)}</code>'s relay.</p>` : ""}<p class="muted"><a href="${SOURCE}">Source and how it works</a></p>`,
    { head: meta },
  );
}

const routes = {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const host = url.hostname;
    try {
      if (url.pathname === "/start" && req.method === "GET") return await start(req, env);
      if (url.pathname === "/go" && req.method === "POST") return await start(req, env, new URLSearchParams(await req.text()));
      if (url.pathname === "/callback" && req.method === "GET") return callback(req);
      if (url.pathname === "/claim" && req.method === "GET") return claimPage();
      if (url.pathname === "/claim" && req.method === "POST") return await claim(req, env, false);
      if (url.pathname === "/claim/check" && req.method === "POST") return await claim(req, env, true);
      if (url.pathname === "/" && req.method === "GET") return await home(host, env);
      if (url.pathname === "/_relay/name") {
        if (req.method === "GET") {
          const r = await names(env, host).record();
          return r ? json({ name: host, did: r.did, google: r.google ?? null }) : json({ error: "unclaimed" }, 404);
        }
        if (req.method === "POST") {
          const { label } = await appOf(host, env);
          const r = await names(env, host).set(host, label, await req.json().catch(() => null));
          return json(r.body, r.status);
        }
      }
      // Google Search Console's HTML file, on a name whose record set it.
      if (/^\/google[0-9a-f]{16}\.html$/.test(url.pathname)) {
        const r = await names(env, host).record();
        if (r?.google === url.pathname.slice(1)) return new Response(`google-site-verification: ${r.google}`, { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      return page("Not found", "<h1>Not found</h1>", { status: 404 });
    } catch (e) {
      if (e instanceof Refusal) return refusedPage(e);
      throw e;
    }
  },
};

const ROUTES = new Set(["/", "/start", "/go", "/callback", "/claim", "/claim/check", "/_relay/name"]);

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    // The relay's own log: the route, never an address's query (a /callback's holds the code), a cookie or a body.
    const route = new URL(req.url).pathname;
    const log = (status: number) => console.log(JSON.stringify({ route: ROUTES.has(route) ? route : "other", method: req.method, status }));
    try {
      const res = await routes.fetch(req, env);
      log(res.status);
      return res;
    } catch (e) {
      log(500);
      throw e;
    }
  },
};
