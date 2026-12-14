// Relay: OAuth sign-in for appOS apps (README.md). A neutral site, neither the app's publisher's nor the host's, that
// takes the provider's code for an app and hands it to that app's origin only. No accounts and no storage of codes:
// a sign-in in progress lives in the person's own first-party cookie here.
//
//   GET  /start      the app's request (the tab, by appos.signInRedirect): "<app> by <developer> wants to sign in with
//                    Google", named from the app's DID, and the one real click, Continue
//   POST /go         that click: a state bound to the app's exact origin in __Host-relay-flow, then the provider
//   GET  /callback   the provider's return: the code into __Host-relay-code (5 minutes, once), and the tab back to
//                    `return` with signin=ok or signin=failed, never the code
//   GET  /claim      the frame the app embeds: on the person's tap, storage access, then the code to the frame's parent
//                    only when its origin is the bound one
//   POST /claim      that frame's own request: the code for that origin, and the cookie is gone
//
// On a developer's own name, <dev>.relay.auiusercontent.com, the same relay, for that developer's apps only, and it
// serves their Google site verification (`appos relay`, POST /_relay/name signed with an app's key).
import { DurableObject } from "cloudflare:workers";
import { fetchDidDocument } from "../dashboard/src/lib/swbn/did-fetch.ts";
import { allowedKeys, isChain, labelInChain, parseDid } from "../dashboard/src/lib/swbn/identity.ts";
import { verifyOne } from "../dashboard/src/lib/swbn/integrity.ts";
import { fromBase64, parseKey } from "../dashboard/src/lib/swbn/keys.ts";

interface Env {
  NAMES: { idFromName(name: string): unknown; get(id: unknown): Names & { fetch?: never } };
  /** The origins apps run on, `{key}` for the label, comma-separated: appOS's sandbox. */
  SANDBOXES: string;
  /** Developers' names are `<dev>.<DEV_SUFFIX>`. */
  DEV_SUFFIX: string;
  /** Google's authorize endpoint, set only for a local test against a fake Google. */
  GOOGLE_AUTHORIZE?: string;
}

/** How long a sign-in may take between Continue and the provider's return, and a code waits to be claimed. */
const FLOW_MS = 10 * 60_000;
const CODE_MS = 5 * 60_000;
const FLOW = "__Host-relay-flow";
const CODE = "__Host-relay-code";
const SOURCE = "https://github.com/assistant-ui/appOS/tree/main/workers/relay";

/** Providers, and the authorize parameters an app may set. response_type, redirect_uri and state are the relay's. */
const PROVIDERS: Record<string, { name: string; authorize: string; params: string[] }> = {
  google: {
    name: "Google",
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    params: ["client_id", "scope", "code_challenge", "code_challenge_method", "access_type", "prompt", "login_hint", "include_granted_scopes", "hd"],
  },
};

// ---- What a request asks for

interface Ask {
  provider: string;
  did: string;
  chain: string;
  /** The app's exact origin: the only one its code goes to. */
  origin: string;
  /** The app's own state, handed back with the code. */
  appState: string;
  return: string;
  params: Record<string, string>;
}

class Refusal extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const PRINTABLE = /^[\x21-\x7e]*$/;
const TEXT = /^[^\x00-\x1f\x7f]*$/;

function returnUrl(raw: string | null): string {
  let u: URL;
  try {
    u = new URL(raw ?? "");
  } catch {
    throw new Refusal("The sign-in has no address to come back to.");
  }
  const loopback = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.username || u.password || !(u.protocol === "https:" || (u.protocol === "http:" && loopback)) || u.href.length > 2048) throw new Refusal("The address to come back to must be https.");
  return u.href;
}

/** The app's origin on one of the sandboxes, from its proof (identity.ts labelInChain). */
async function originOf(did: string, chain: string, env: Env): Promise<string> {
  if (!parseDid(did) || !isChain(chain)) throw new Refusal("This request doesn't name an app appOS can vouch for.");
  const label = await labelInChain(did, chain);
  const template = env.SANDBOXES.split(",")[0].trim();
  return new URL(template.replace("{key}", label)).origin;
}

async function askOf(q: URLSearchParams, env: Env): Promise<Ask> {
  const provider = q.get("provider") ?? "google";
  const p = PROVIDERS[provider];
  if (!p) throw new Refusal("The relay doesn't know that provider.");
  const did = q.get("did") ?? "";
  const chain = q.get("chain") ?? "";
  const origin = await originOf(did, chain, env);
  const params: Record<string, string> = {};
  for (const name of p.params) {
    const v = q.get(name);
    if (v === null || v === "") continue;
    if (v.length > 2048 || !TEXT.test(v)) throw new Refusal(`${name} isn't one line of text.`);
    params[name] = v;
  }
  if (!params.client_id || !/^[\w.~-]{1,256}$/.test(params.client_id)) throw new Refusal("The sign-in names no OAuth client.");
  // PKCE S256 always: the code is worth nothing without the app's secret.
  if (params.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(params.code_challenge ?? "")) throw new Refusal("The sign-in needs PKCE (S256).");
  const appState = q.get("state") ?? "";
  if (appState.length > 512 || !PRINTABLE.test(appState)) throw new Refusal("state is up to 512 printable characters.");
  return { provider, did, chain, origin, appState, return: returnUrl(q.get("return")), params };
}

/** Who the app is, from its DID alone: never words the app sends. */
function named(did: string): { app: string; by: string } {
  const id = parseDid(did);
  if (id?.method === "web") {
    const last = id.path.at(-1);
    let app = id.host;
    if (last) {
      try {
        app = decodeURIComponent(last);
      } catch {
        app = last;
      }
    }
    return { app, by: id.host };
  }
  return { app: "An app", by: did.length > 40 ? `${did.slice(0, 24)}…${did.slice(-8)}` : did };
}

// ---- Developers' names

interface NameRecord {
  owner: string;
  apps: string[];
  google?: string;
  iat: number;
}

const DEV_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** Names nobody claims: they'd read as appOS's own. */
const RESERVED = new Set(["appos", "www", "api", "relay", "admin", "auth", "login", "signin", "google", "assistant-ui", "aui"]);

/** The developer's name this request is for, "" for the shared relay. */
function devOf(host: string, env: Env): string | undefined {
  const suffix = `.${env.DEV_SUFFIX}`;
  if (!host.endsWith(suffix)) return "";
  const label = host.slice(0, -suffix.length);
  return DEV_LABEL.test(label) && !RESERVED.has(label) ? label : undefined;
}

const names = (env: Env, dev: string) => env.NAMES.get(env.NAMES.idFromName(dev));

/** On a developer's name, only their apps: the owner and the apps it lists. */
async function mayUse(env: Env, dev: string, did: string) {
  if (!dev) return;
  const r = await names(env, dev).record();
  if (!r) throw new Refusal(`${dev}.${env.DEV_SUFFIX} belongs to no developer yet.`, 404);
  if (r.owner !== did && !r.apps.includes(did)) throw new Refusal(`This app isn't one of ${dev}'s: it signs in through its own developer's relay.`, 403);
}

const SET_TYPE = "appos-relay-name";
const SKEW_MS = 5 * 60_000;
const GOOGLE_TOKEN = /^(google[0-9a-f]{16}\.html|[A-Za-z0-9_-]{20,100})$/;

/**
 * One developer's name (its Durable Object, by name): who owns it, the apps that may sign in through it, and its Google
 * site verification. The first signed request claims it; later ones must be signed for the owner's DID.
 */
export class Names extends DurableObject<Env> {
  async record(): Promise<NameRecord | undefined> {
    return this.ctx.storage.kv.get<NameRecord>("record");
  }

  async set(dev: string, body: unknown): Promise<{ status: number; body: unknown }> {
    const b = body as { payload?: unknown; sig?: unknown } | null;
    if (typeof b?.payload !== "string" || typeof b.sig !== "string" || b.payload.length > 16_384) return { status: 400, body: { error: "Send { payload, sig }." } };
    let text: string;
    let sig: Uint8Array;
    let p: { type?: unknown; name?: unknown; did?: unknown; iat?: unknown; google?: unknown; apps?: unknown };
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(b.payload));
      sig = fromBase64(b.sig);
      p = JSON.parse(text);
    } catch {
      return { status: 400, body: { error: "payload is base64url JSON, sig base64url." } };
    }
    if (p?.type !== SET_TYPE || p.name !== dev) return { status: 400, body: { error: `This request isn't for ${dev}.` } };
    const did = typeof p.did === "string" ? p.did : "";
    const id = parseDid(did);
    if (!id) return { status: 400, body: { error: "did must be an app's DID." } };
    if (typeof p.iat !== "number" || Math.abs(Date.now() - p.iat) > SKEW_MS) return { status: 400, body: { error: "The request is too old or from the future; check the clock." } };
    const apps = p.apps === undefined ? [] : p.apps;
    if (!Array.isArray(apps) || apps.length > 50 || !apps.every((a) => typeof a === "string" && parseDid(a))) return { status: 400, body: { error: "apps is a list of up to 50 DIDs." } };
    const google = p.google === undefined || p.google === null || p.google === "" ? undefined : p.google;
    if (google !== undefined && (typeof google !== "string" || !GOOGLE_TOKEN.test(google))) return { status: 400, body: { error: "google is Google's HTML file name (google….html) or its meta tag's content." } };
    const kept = await this.record();
    if (kept && kept.owner !== did) return { status: 403, body: { error: `${dev} belongs to another app's key.` } };
    if (kept && p.iat <= kept.iat) return { status: 409, body: { error: "A newer request was kept already." } };
    const { keys, reached } = await allowedKeys(id, (u) => fetchDidDocument(new URL(u, "https://relay.invalid")));
    if (!reached) return { status: 502, body: { error: `${did}'s DID document couldn't be read.` } };
    const data = new TextEncoder().encode(text);
    let signed = false;
    for (const k of keys) {
      const key = parseKey(k);
      if (key && (await verifyOne(key, sig, data))) signed = true;
    }
    if (!signed) return { status: 403, body: { error: `Sign with a key ${did} lists now.` } };
    const record: NameRecord = { owner: did, apps: [...new Set(apps as string[])], ...(google && { google }), iat: p.iat };
    this.ctx.storage.kv.put("record", record);
    return { status: 200, body: { name: dev, owner: record.owner, apps: record.apps, google: record.google ?? null } };
  }
}

// ---- Cookies

function cookies(req: Request): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return out;
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function readCookie<T>(req: Request, name: string): T | undefined {
  const v = cookies(req).get(name);
  if (!v) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64(v))) as T;
  } catch {
    return undefined;
  }
}

/** First party, this host only (__Host-), never read by script. The code's is SameSite=None: it's read in a frame. */
const setCookie = (name: string, value: unknown, ms: number, sameSite: "Lax" | "None") =>
  `${name}=${value === undefined ? "" : b64(JSON.stringify(value))}; Path=/; Secure; HttpOnly; SameSite=${sameSite}; Max-Age=${Math.floor(ms / 1000)}`;

interface Flow {
  state: string;
  origin: string;
  did: string;
  appState: string;
  return: string;
  at: number;
}
interface Code {
  origin: string;
  code: string;
  state: string;
  at: number;
}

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

const refusedPage = (e: Refusal) => page("Can't sign in", `<h1>Can't sign in</h1><p>${esc(e.message)}</p><p class="muted">appOS Relay · <a href="${SOURCE}">source</a></p>`, { status: e.status });

/** The address to come back to, saying only how it went. */
function back(to: string, result: "ok" | "failed"): string {
  const u = new URL(to);
  u.searchParams.set("signin", result);
  return u.href;
}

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
  const p = PROVIDERS[ask.provider];
  const { app, by } = named(ask.did);
  const fields = Object.entries({ provider: ask.provider, did: ask.did, chain: ask.chain, state: ask.appState, return: ask.return, ...ask.params })
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join("");
  const scope = ask.params.scope ? `<p class="muted">It asks for: <code>${esc(ask.params.scope)}</code></p>` : "";
  return page(
    `Sign in with ${p.name}`,
    `<h1><span id="app">${esc(app)}</span> by <span id="by">${esc(by)}</span> wants to sign in with ${esc(p.name)}</h1>
<p>Only this app gets the sign-in: the relay hands it to <code>${esc(ask.origin)}</code>, the origin only <code id="did">${esc(ask.did)}</code>'s signed code runs on, and to nobody else.</p>${scope}
<form method="post" action="/go">${fields}<div class="row"><button id="continue" type="submit">Continue to ${esc(p.name)}</button><a class="button secondary" id="cancel" href="${esc(back(ask.return, "failed"))}">Cancel</a></div></form>
<p class="muted" style="margin-top:2rem">appOS Relay: it belongs to no app and no host. <a href="${SOURCE}">Source</a></p>`,
  );
}

const CLAIM_SCRIPT = `
const button = document.getElementById("claim"), status = document.getElementById("status");
const say = (t) => (status.textContent = t);
let origin;
addEventListener("message", (e) => {
  if (origin || e.source !== parent || parent === window || e.data?.type !== "relay:claim") return;
  origin = e.origin;
  button.disabled = false;
});
if (parent !== window) parent.postMessage({ type: "relay:ready" }, "*");
button.addEventListener("click", async () => {
  if (!origin) return;
  button.disabled = true;
  try {
    if (document.hasStorageAccess && !(await document.hasStorageAccess())) await document.requestStorageAccess();
  } catch {
    say("Your browser didn't allow it. Tap again and allow it.");
    button.disabled = false;
    return;
  }
  say("");
  let r, body = {};
  try {
    r = await fetch("/claim", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-relay-claim": "1" }, body: JSON.stringify({ origin }) });
    body = await r.json().catch(() => ({}));
  } catch {}
  if (r?.ok && body.code) {
    say("Signed in.");
    parent.postMessage({ type: "relay:code", code: body.code, state: body.state }, origin);
  } else {
    const reason = body.error || "unreachable";
    say(reason === "none" ? "No sign-in is waiting here. Start again." : reason === "origin" ? "This sign-in is for another app." : reason === "expired" ? "That sign-in ran out. Start again." : "Couldn't finish. Start again.");
    parent.postMessage({ type: "relay:failed", reason }, origin);
  }
});`;

const claimPage = () =>
  page("Complete sign-in", `<div class="row"><button id="claim" disabled>Complete sign-in</button><span class="muted" id="status" role="status"></span></div>`, { frame: true, script: CLAIM_SCRIPT });

// ---- Routes

async function start(req: Request, env: Env, dev: string, form?: URLSearchParams): Promise<Response> {
  const q = form ?? new URL(req.url).searchParams;
  const ask = await askOf(q, env);
  await mayUse(env, dev, ask.did);
  if (!form) return startPage(ask);
  // Continue, from the page above only: a real click here, so browsers don't take the relay for a bounce tracker.
  // (Its no-referrer policy makes the form's Origin "null": Sec-Fetch-Site says where it came from.)
  const site = req.headers.get("sec-fetch-site");
  const origin = req.headers.get("origin");
  if (site ? site !== "same-origin" : origin && origin !== "null" && origin !== new URL(req.url).origin) throw new Refusal("Continue from the relay's own page.", 403);
  const state = b64(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));
  const flow: Flow = { state, origin: ask.origin, did: ask.did, appState: ask.appState, return: ask.return, at: Date.now() };
  const p = PROVIDERS[ask.provider];
  const to = new URL(ask.provider === "google" && env.GOOGLE_AUTHORIZE ? env.GOOGLE_AUTHORIZE : p.authorize);
  for (const [k, v] of Object.entries(ask.params)) to.searchParams.set(k, v);
  to.searchParams.set("response_type", "code");
  to.searchParams.set("redirect_uri", `${new URL(req.url).origin}/callback`);
  to.searchParams.set("state", state);
  return redirect(to.href, [setCookie(FLOW, flow, FLOW_MS, "Lax")]);
}

function callback(req: Request): Response {
  const q = new URL(req.url).searchParams;
  const flow = readCookie<Flow>(req, FLOW);
  const clear = setCookie(FLOW, undefined, 0, "Lax");
  // One use: the cookie goes on any return, so a replayed address finds nothing.
  if (!flow || typeof flow.state !== "string" || flow.state !== q.get("state") || !(Date.now() - flow.at <= FLOW_MS)) {
    return page("Sign-in is over", `<h1>This sign-in is over</h1><p>It was used already, ran out, or was started in another browser. Go back to the app and start again.</p>`, { status: 400, headers: { "set-cookie": clear } });
  }
  const code = q.get("code");
  if (q.get("error") || !code || code.length > 2048) return redirect(back(flow.return, "failed"), [clear]);
  const kept: Code = { origin: flow.origin, code, state: flow.appState, at: Date.now() };
  return redirect(back(flow.return, "ok"), [clear, setCookie(CODE, kept, CODE_MS, "None")]);
}

async function claim(req: Request): Promise<Response> {
  // The claim page's own request: a custom header (a preflight for anyone else's) and the browser's word it's ours.
  const site = req.headers.get("sec-fetch-site");
  if (req.headers.get("x-relay-claim") !== "1" || (site && site !== "same-origin")) return json({ error: "forbidden" }, 403);
  const body = (await req.json().catch(() => null)) as { origin?: unknown } | null;
  const kept = readCookie<Code>(req, CODE);
  if (!kept) return json({ error: "none" }, 404);
  const clear = setCookie(CODE, undefined, 0, "None");
  if (!(Date.now() - kept.at <= CODE_MS)) return json({ error: "expired" }, 410, [clear]);
  // Exactly the origin it was bound to: a different app (or a host) gets nothing, and the code stays for the right one.
  if (typeof body?.origin !== "string" || body.origin !== kept.origin) return json({ error: "origin" }, 403);
  return json({ code: kept.code, state: kept.state }, 200, [clear]);
}

async function home(env: Env, dev: string): Promise<Response> {
  const r = dev ? await names(env, dev).record() : undefined;
  const meta = r?.google && !r.google.endsWith(".html") ? `<meta name="google-site-verification" content="${esc(r.google)}">` : "";
  return page(
    "appOS Relay",
    `<h1>appOS Relay</h1><p>Sign-in for appOS apps. A provider sends its code here, and the relay hands it only to the app that asked, on that app's own origin. It belongs to no app and no host.</p>${dev ? `<p>This is <b>${esc(dev)}</b>'s relay${r ? ` (${esc(r.owner)})` : ", not claimed yet"}.</p>` : ""}<p class="muted"><a href="${SOURCE}">Source and how it works</a></p>`,
    { head: meta },
  );
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const dev = devOf(url.hostname, env);
    if (dev === undefined) return refusedPage(new Refusal("No relay has this name.", 404));
    try {
      if (url.pathname === "/start" && req.method === "GET") return await start(req, env, dev);
      if (url.pathname === "/go" && req.method === "POST") return await start(req, env, dev, new URLSearchParams(await req.text()));
      if (url.pathname === "/callback" && req.method === "GET") return callback(req);
      if (url.pathname === "/claim" && req.method === "GET") return claimPage();
      if (url.pathname === "/claim" && req.method === "POST") return await claim(req);
      if (url.pathname === "/" && req.method === "GET") return await home(env, dev);
      if (url.pathname === "/_relay/name" && dev) {
        if (req.method === "GET") {
          const r = await names(env, dev).record();
          return r ? json({ name: dev, owner: r.owner, apps: r.apps, google: r.google ?? null }) : json({ error: "unclaimed" }, 404);
        }
        if (req.method === "POST") {
          const r = await names(env, dev).set(dev, await req.json().catch(() => null));
          return json(r.body, r.status);
        }
      }
      // Google Search Console's HTML file, on a developer's name that set it.
      if (dev && /^\/google[0-9a-f]{16}\.html$/.test(url.pathname)) {
        const r = await names(env, dev).record();
        if (r?.google === url.pathname.slice(1)) return new Response(`google-site-verification: ${r.google}`, { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      return page("Not found", "<h1>Not found</h1>", { status: 404 });
    } catch (e) {
      if (e instanceof Refusal) return refusedPage(e);
      throw e;
    }
  },
};
