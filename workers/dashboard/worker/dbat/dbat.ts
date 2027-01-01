// DBAT's broker and its routes on this host (the spec's Section 4; workers/cloud/identity/auth/dbat.ts keeps the record and signs).
// Apps and shells get short tokens from the host here without the shell ever holding one of an app's:
//
//   GET  /.well-known/openid-configuration   issuer, jwks_uri, dbat_frame_endpoint, dbat_signin_endpoint
//   GET  /.well-known/jwks.json              the key DBAT tokens are signed with
//   GET  /dbat/frame                         the broker: the one frame of this host a shell embeds (name "dbat-shell" in Alto's own shell). It
//                                            sends dbat:ready to its parent and the frames beside it; a requester
//                                            sends { type: "dbat:token", did, chain } (an app) or { type: "dbat:token", client_id } (the shell, its
//                                            parent, first) to this origin exactly, and the broker answers that window
//                                            only, on the origin the browser named: { type: "dbat:token", token,
//                                            expires_in } or { type: "dbat:error", error }
//                                            Its own host's shell only names itself, and hears nothing back. With
//                                            `shows` a shell says which of its frames only show a file, and such a
//                                            frame's token carries that cap (DbatClaims.cap). shows: true, this host's own shell: it is
//                                            asked directly (its window.dbatCapOf, with the window that asks).
//                                            shows: "secret", any shell: it gives each app frame a secret, the
//                                            frame sends it here ({ type: "dbat:frame", secret }), and the shell is
//                                            asked { type: "dbat:kind", id, secret, origin: the frame's }, answered
//                                            { type: "dbat:kind", id, cap: "viewer" | null }, or without a cap
//                                            for a secret it doesn't stand for: no token then (kindOf). A view or
//                                            locked screen's has `screen` too (ScreenFrame), which its token carries
//   POST /dbat/token                         the broker's own request: a token from the refresh cookie, which it replaces
//   POST /dbat/refresh                       the same from the broker cookie, which needs storage access: starts a
//                                            refresh cookie
//   GET  /dbat/signin?client_id&redirect_uri sign in here, and let a shell use the account (top-level only), then back
//                                            to one of the shell's CIMD redirect_uris
//
// Errors a requester sees: wrong_origin (its origin isn't what it says), interaction_required (a tap on the broker's
// own button, then dbat:ready, then ask again), login_required (sign in at dbat_signin_endpoint), consent_required
// (the same page asks), temporarily_unavailable.
import { cookieOf } from "../../../cloud/identity/auth/cookies";
import { fetchCimd } from "./cimd";
import { cleanText, shownName } from "../../../../packages/protocol/src/shown-name";
import { CLICK_ARMING_SCRIPT } from "../../src/platform/browser/click-arming";
import { isChain, parseDid, provesOrigin } from "../../../../packages/app-bundle/src/swbn/identity";
import { isGuestApp } from "../../src/lib/guest";
import { loopback, webOrigin } from "../../../../packages/protocol/src/web-origin";
import { guestCookie, type GuestCloud } from "../../guest";
import type { ScreenFrame } from "../../../../packages/protocol/src/screen-calls";
import { BROKER_RENEW_MS, parseBrokerCookie, parseRefreshCookie, sidTag, type MintResult, type Requester } from "../../../cloud/identity/auth/dbat-record";

export const BROKER_COOKIE = "__Host-dbat_session";
export const REFRESH_COOKIE = "__Host-dbat_refresh";
const CONSENT_COOKIE = "__Host-dbat_consent";
const BROKER_COOKIE_S = 14 * 24 * 3600;
const REFRESH_COOKIE_S = 24 * 3600;

/** The cloud's DBAT calls (workers/cloud/shell-entry.ts). */
export interface DbatCloud {
  dbatJwks(): Promise<{ keys: JsonWebKey[] }>;
  dbatOpen(accessToken: string, sid: string, members?: string): Promise<string | undefined>;
  dbatClose(value: string): Promise<void>;
  /** Somebody signed out with this access token: it opens no broker any more. */
  dbatSignOut?(accessToken: string): Promise<void>;
  dbatApprove(accessToken: string, origin: string, members?: string): Promise<boolean>;
  dbatApproved(accessToken: string, origin: string, members?: string): Promise<boolean>;
  /** The sign-in `sid` whose access token this is proved live now (a top-level visit): the cloud's DBAT_SEEN_MS. */
  dbatSeen?(accessToken: string, sid: string, members?: string): Promise<void>;
  /** `current`: the sign-in this request carried in this host's own shell (null: none); undefined in another site's. */
  dbatMint(input: { via: "refresh" | "broker"; cookie: string; requester: Requester; issuer: string; ownShell: boolean; current?: string | null }): Promise<MintResult>;
}

export interface DbatSession {
  accessToken: string;
  /** The sign-in's session id at accounts. */
  sid: string;
}

export interface DbatDeps {
  cloud: DbatCloud;
  /**
   * The sign-in on this request (asked only for top-level and same-origin requests: a frame in another site's page gets
   * no SameSite=Lax cookie), the cookies its renewal sets, and members-only's refusal of it. `unsure`: no session, but
   * not for certain (the request has a sign-in that couldn't be renewed: accounts unreachable, say), so nothing ends.
   */
  session(): Promise<{ session: DbatSession | null; setCookies: string[]; refusal?: Response | null; unsure?: boolean }>;
  /** Someone without an account whose browser has drafts (guest.ts), in this host's own shell alone. A host without them has none. */
  guest?: {
    value: string | undefined;
    mint(guest: string, requester: Requester, issuer: string): ReturnType<NonNullable<GuestCloud["guestMint"]>>;
  };
  /** The web shims apps run on, `{key}` for the label. */
  sandboxes: string[];
  /** Members-only's extra members, for the cloud's own check of a sign-in (workers/cloud/identity/auth/auth.ts MEMBERS_ONLY). */
  members?: string;
  /** What fetches a shell's CIMD (a test's stub). */
  fetch?: typeof fetch;
  /** This host's name as its pages show it to the person (the broker's button, the sign-in's question): "Alto" by default. */
  hostName?: string;
  /** Where this host signs a person in, back to `back` (a path here) after: Alto's /api/auth/login by default. */
  loginUrl?: (back: string) => string;
}

export const isDbatPath = (p: string) =>
  p === "/dbat/frame" || p === "/dbat/token" || p === "/dbat/refresh" || p === "/dbat/signin" || p === "/.well-known/openid-configuration" || p === "/.well-known/jwks.json";

// ---- Cookies

const brokerCookie = (v: string, maxAge = BROKER_COOKIE_S) => `${BROKER_COOKIE}=${v}; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=${maxAge}`;
const refreshCookie = (v: string, maxAge = REFRESH_COOKIE_S) => `${REFRESH_COOKIE}=${v}; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=${maxAge}`;

/**
 * The broker cookie next to the sign-in, on a same-origin request or a top-level page load (a GET navigation, from
 * any site: it carries the SameSite=Lax sign-in, so its answer is definite): set when the sign-in has none, or one of
 * another sign-in or due for renewal; ended (here and in the record) when the sign-in is gone. A request from a frame
 * in another site's page, or another site's POST, carries no SameSite=Lax sign-in, so it changes nothing. The shell's
 * Connect sends the whole tab to dbat_signin_endpoint from its own site: that visit is what sets it. Returns the
 * cookies to set.
 */
export async function syncBrokerCookie(request: Request, session: DbatSession | null, cloud: DbatCloud, members?: string): Promise<string[]> {
  const site = request.headers.get("sec-fetch-site");
  const pageLoad = request.method === "GET" && request.headers.get("sec-fetch-dest") === "document" && request.headers.get("sec-fetch-mode") === "navigate";
  if (site !== null && site !== "same-origin" && site !== "none" && !pageLoad) return [];
  const value = cookieOf(request.headers.get("cookie"), BROKER_COOKIE);
  const held = parseBrokerCookie(value);
  if (!session) {
    if (!value) return [];
    if (held) await cloud.dbatClose(value!).catch(() => {});
    return [brokerCookie("", 0)];
  }
  if (held && held.tag === (await sidTag(session.sid)) && Date.now() - held.iat * 1000 < BROKER_RENEW_MS) {
    // The sign-in proved live by this visit: brokers in other sites' shells go on (workers/cloud/identity/auth/dbat-sessions.ts).
    await cloud.dbatSeen?.(session.accessToken, session.sid, members).catch(() => {});
    return [];
  }
  const next = await cloud.dbatOpen(session.accessToken, session.sid, members).catch(() => undefined);
  return next ? [brokerCookie(next)] : [];
}

/** Sign-out (aui-auth's /api/auth/logout answered): the broker cookie's sign-in ends, its refresh cookies with it. */
export async function endBrokerCookie(request: Request, cloud: DbatCloud): Promise<string[]> {
  const value = cookieOf(request.headers.get("cookie"), BROKER_COOKIE);
  if (!value) return [];
  await cloud.dbatClose(value).catch(() => {});
  return [brokerCookie("", 0)];
}

// ---- Who asks

/** The shell's client_id: an https URL (http on this machine) without credentials or fragment. */
function clientIdUrl(v: unknown): URL | undefined {
  if (typeof v !== "string" || v.length > 2048) return undefined;
  try {
    const u = new URL(v);
    if (u.href !== v || u.username || u.password || u.hash || !webOrigin(u.origin)) return undefined;
    return u;
  } catch {
    return undefined;
  }
}

interface Cimd {
  client_id: string;
  client_name?: unknown;
  redirect_uris?: unknown;
}

/** A shell's CIMD (cimd.ts): fetched from this machine only when this host runs on it. */
const cimdOf = async (url: URL, host: URL, fetchFn: typeof fetch) =>
  (await fetchCimd(url, { local: loopback(host.hostname), fetchFn })) as Cimd | undefined;

/** This host's own shell's CIMD (client-metadata.ts) URL. */
const ownClientId = (host: URL) => `${host.origin}/oauth-client.json`;

/**
 * The requester the broker names, checked again here: an app's origin must be its DID's on its chain (on a web shim
 * this host trusts), a shell's the origin of its client_id, whose CIMD names it. The origin is the one the browser
 * gave the broker's page (MessageEvent.origin); only that page, on this origin, reaches these routes.
 */
async function requesterOf(body: unknown, host: URL, deps: DbatDeps): Promise<{ requester: Requester; ownShell: boolean } | "wrong_origin" | "invalid_request"> {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return "invalid_request";
  const origin = webOrigin(b.origin);
  if (!origin) return "invalid_request";
  if (typeof b.client_id === "string") {
    const id = clientIdUrl(b.client_id);
    if (!id || id.origin !== origin) return "wrong_origin";
    if (origin === host.origin) return id.href === ownClientId(host) ? { requester: { client_id: id.href, origin }, ownShell: true } : "wrong_origin";
    const doc = await cimdOf(id, host, deps.fetch ?? fetch);
    return doc ? { requester: { client_id: id.href, origin }, ownShell: false } : "wrong_origin";
  }
  const shell = webOrigin(b.shell);
  if (typeof b.did !== "string" || !parseDid(b.did) || !isChain(b.chain) || !shell) return "invalid_request";
  if (!(await provesOrigin(origin, { did: b.did, chain: b.chain }, deps.sandboxes))) return "wrong_origin";
  // The broker's word, from the shell's: the frame that asks only shows a file.
  if (b.cap !== undefined && b.cap !== "viewer") return "invalid_request";
  const screen = b.screen as ScreenFrame | undefined;
  if (screen !== undefined) {
    if (!b.cap || !screen || typeof screen.hash !== "string" || typeof screen.type !== "string" || typeof screen.action !== "string") return "invalid_request";
    if (screen.file !== undefined && typeof screen.file !== "string") return "invalid_request";
  }
  return { requester: { did: b.did, chain: b.chain, origin, shell, ...(b.cap ? { cap: b.cap, screen } : {}) }, ownShell: shell === host.origin };
}

// ---- Routes

const NO_STORE = { "cache-control": "no-store" };

function json(body: unknown, status = 200, setCookies: string[] = [], extra: Record<string, string> = {}): Response {
  const h = new Headers({ "content-type": "application/json", ...NO_STORE, ...extra });
  for (const c of setCookies) h.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers: h });
}

const STATUS: Record<string, number> = { no_refresh: 401, login_required: 401, consent_required: 403, wrong_origin: 403, invalid_request: 400 };

/** POST /dbat/token and /dbat/refresh: the broker page's own requests (a custom header, and same-origin by fetch metadata). */
async function mint(request: Request, deps: DbatDeps, via: "refresh" | "broker"): Promise<Response> {
  const site = request.headers.get("sec-fetch-site");
  if (request.method !== "POST" || request.headers.get("x-dbat") !== "1" || (site !== null && site !== "same-origin")) return json({ error: "forbidden" }, 403);
  const host = new URL(request.url);
  const body = await request.json().catch(() => null);
  const who = await requesterOf(body, host, deps);
  if (typeof who === "string") return json({ error: who }, STATUS[who]);
  const cookie = cookieOf(request.headers.get("cookie"), via === "refresh" ? REFRESH_COOKIE : BROKER_COOKIE);
  const parsed = via === "refresh" ? parseRefreshCookie(cookie) : parseBrokerCookie(cookie);
  const set: string[] = [];
  // In this host's own shell (the only page whose broker requests carry the SameSite=Lax sign-in), each token checks
  // the sign-in itself: one revoked at accounts can't renew, so the broker ends now, not when the cookie runs out.
  // Only a definite answer ends a sign-in: one that couldn't be resolved (accounts unreachable) fails this token alone,
  // retryably.
  const signedIn = who.ownShell ? await deps.session().catch(() => undefined) : undefined;
  if (who.ownShell && (!signedIn || signedIn.unsure)) return json({ error: "temporarily_unavailable" }, 503, signedIn?.setCookies ?? []);
  if (signedIn) set.push(...signedIn.setCookies);
  // A guest's drafts: by their own cookie, with no broker or refresh cookie, while nobody is signed in.
  const guest = who.ownShell && !signedIn?.session ? deps.guest?.value : undefined;
  if (guest) {
    const g = await deps.guest!.mint(guest, who.requester, host.origin).catch(() => undefined);
    if (!g) return json({ error: "temporarily_unavailable" }, 503, set);
    // One whose drafts are gone, in a page that was on one: that page isn't asked to sign in for it, as the shell says what happened.
    if (!g.ok && "did" in who.requester && isGuestApp(who.requester.did)) return json({ error: "temporarily_unavailable" }, 503, set);
    return g.ok ? json({ token: g.token, expires_in: g.expires_in }, 200, [...set, ...(g.set ? [guestCookie(g.set)] : [])]) : json({ error: g.error }, STATUS[g.error] ?? 401, set);
  }
  const current = signedIn ? (signedIn.session?.sid ?? null) : undefined;
  const once = async (c: string): Promise<MintResult | undefined> =>
    deps.cloud.dbatMint({ via, cookie: c, requester: who.requester, issuer: host.origin, ownShell: who.ownShell, ...(current !== undefined ? { current } : {}) }).catch(() => undefined);
  let r: MintResult | undefined = cookie && parsed ? await once(cookie) : { ok: false, error: via === "refresh" ? "no_refresh" : "login_required" };
  if (!r) return json({ error: "temporarily_unavailable" }, 503, set);
  // The broker cookie missing or ended while the person is signed in here: in this host's own shell, a new one, once.
  // It heals a cookie a race, an older record or a sign-in since replaced ended.
  if (!r.ok && r.error === "login_required" && via === "broker" && signedIn?.session) {
    const next = await deps.cloud.dbatOpen(signedIn.session.accessToken, signedIn.session.sid, deps.members).catch(() => undefined);
    if (next) {
      set.push(brokerCookie(next));
      r = (await once(next)) ?? r;
    }
  }
  // The same for a refresh cookie of a sign-in that ended, with somebody signed in here since: the broker goes on to its
  // broker cookie in the same ask, where that sign-in is checked, rather than tell the app that nobody is.
  if (!r.ok && r.error === "login_required" && via === "refresh" && signedIn?.session) r = { ok: false, error: "no_refresh" };
  if (!r.ok) {
    // A refresh cookie that will never work again goes; a refusal of the shell keeps it (consent may come).
    const drop = via === "refresh" && (r.error === "no_refresh" || r.error === "login_required") ? [refreshCookie("", 0)] : [];
    return json({ error: r.error }, STATUS[r.error] ?? 400, [...set, ...drop]);
  }
  return json({ token: r.token, expires_in: r.expires_in }, 200, [...set, refreshCookie(r.refresh)]);
}

// ---- Pages

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(
  title: string,
  body: string,
  { status = 200, script, frame = false, setCookies = [], formTo = "" }: { status?: number; script?: string; frame?: boolean; setCookies?: string[]; formTo?: string } = {},
): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="same-origin"><title>${esc(title)}</title><style>
:root{color-scheme:light dark;--fg:#111;--muted:#666;--bg:#fff;--line:#ddd;--accent:#111;--on-accent:#fff}
@media (prefers-color-scheme:dark){:root{--fg:#eee;--muted:#999;--bg:#111;--line:#333;--accent:#eee;--on-accent:#111}}
body{margin:0;font:15px/1.5 system-ui,sans-serif;color:var(--fg);background:var(--bg)}
main{max-width:30rem;margin:12vh auto;padding:0 16px}h1{font-size:1.25rem;line-height:1.35;margin:0 0 .75rem}
p{margin:.5rem 0;overflow:hidden;overflow-wrap:anywhere}.site{font-size:1.25rem;line-height:1.35;font-weight:600;margin:0 0 .75rem}.muted{color:var(--muted);font-size:13px}
button,.button{font:inherit;font-weight:600;padding:.55rem 1rem;border-radius:8px;border:1px solid var(--accent);background:var(--accent);color:var(--on-accent);cursor:pointer;text-decoration:none;display:inline-block}
.secondary{background:transparent;color:var(--fg);border-color:var(--line)}button:disabled{opacity:.5;cursor:default}
.row{display:flex;gap:.5rem;align-items:center;margin-top:1.25rem;flex-wrap:wrap}
body.frame main{margin:0;padding:6px 8px;max-width:none}body.frame .row{margin:0;justify-content:center}[hidden]{display:none!important}
@media (max-width:480px){body.frame .wide{display:none}}
</style></head><body${frame ? ' class="frame"' : ""}><main>${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ""}</body></html>`;
  const h = new Headers({
    "content-type": "text/html; charset=utf-8",
    ...NO_STORE,
    // No other site hears of this page. Not "no-referrer": Allow's own form would then come from origin "null", and count as signed out.
    "referrer-policy": "same-origin",
    "x-content-type-options": "nosniff",
    // The broker is framed by any shell; every other page is top-level only (Section 7: consent never in a frame).
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'${formTo ? ` ${formTo}` : ""}; base-uri 'none'; frame-ancestors ${frame ? "*" : "'none'"}`,
  });
  if (!frame) h.set("x-frame-options", "DENY");
  for (const c of setCookies) h.append("set-cookie", c);
  return new Response(html, { status, headers: h });
}

/**
 * The broker's script. Requests go one at a time (across this shell's tabs too, with a Web Lock): each use of the
 * refresh cookie replaces it, and the old one used again would end it. The refresh cookie first, without a tap; only
 * when there is none, storage access and the broker cookie. A token is an app's, not a file's: the frames of one app that
 * wait for their turn get it from one request. Where storage access needs a tap, the button: clicks count
 * only once the frame has been fully in view a while (click-arming.ts).
 */
const BROKER_SCRIPT = `${CLICK_ARMING_SCRIPT}
const button = document.getElementById("go"), status = document.getElementById("status"), ui = document.getElementById("ui");
const say = (t) => (status.textContent = t);
let shell, shellError, shellAsk, shellWaiters = [], access = false, busy = Promise.resolve(), shows = false, kindAsks = 0;
const kinds = new Map();
// Each app frame's secret from its shell, by the window that gave it.
const frames = new WeakMap();
const pending = new Map();
// The asks that haven't gone out yet, by who asks: an ask is never answered from one that went out before it.
const waiting = new Map();
const post = (w, m, o) => { try { w.postMessage(m, o); } catch {} };
function call(path, requester, goes) {
  const run = async () => {
    let r;
    if (goes) goes();
    try { r = await fetch(path, { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-dbat": "1" }, body: JSON.stringify(requester) }); } catch {}
    const body = r ? await r.json().catch(() => ({})) : {};
    return r && r.ok && body.token ? body : { error: body.error || "temporarily_unavailable" };
  };
  // Where the browser keeps storage from a frame of another site (third-party cookies off), Web Locks refuse
  // (SecurityError): then only this document's own queue orders them.
  const locked = () => {
    let started = false;
    const go = () => ((started = true), run());
    if (!navigator.locks) return run();
    try {
      return navigator.locks.request("dbat", go).catch((e) => (started ? Promise.reject(e) : run()));
    } catch {
      return run();
    }
  };
  return (busy = busy.then(locked, locked));
}
// Every ask goes through shared (below), so that those that wait together make one request.
async function mint(requester, goes) {
  const r = await call("/dbat/token", requester, goes);
  if (r.token || r.error !== "no_refresh") return r;
  if (!access) {
    try { access = document.hasStorageAccess ? await document.hasStorageAccess() : true; } catch { access = false; }
    // Granted before for this shell: Chrome and Firefox let a new document have it without a tap.
    if (!access && document.requestStorageAccess) { try { await document.requestStorageAccess(); access = true; } catch {} }
  }
  if (!access) return { error: "interaction_required" };
  return call("/dbat/refresh", requester);
}
function shared(requester) {
  const who = JSON.stringify(requester);
  if (!waiting.has(who)) waiting.set(who, mint(requester, () => waiting.delete(who)));
  return waiting.get(who);
}
const shellKnown = () => (shell || shellError ? Promise.resolve(shell) : new Promise((done) => { shellWaiters.push(done); setTimeout(() => done(undefined), 15000); }));
// Apps are served only in a shell that named itself and that the host let use the account. A refusal is this answer's
// alone: the next app's ask asks again, so a sign-in that came back (or a broker cookie the host renewed) serves it.
async function askForShell() {
  const r = await shared(shellAsk);
  if (r.token || r.error === "interaction_required") { shell = shellAsk.origin; shellError = undefined; }
  else if (r.error === "login_required" || r.error === "consent_required") shellError = r.error;
  return r;
}
// The host needs a tap on the button first: this window hears that now, and READY after the tap.
function needsTap(w, o) {
  pending.set(w, o);
  show();
  post(w, { type: "dbat:error", error: "interaction_required" }, o);
}
// What an app's ask says of the sign-in, for the page that offers to sign in or to allow: each refusal, and with the first
// token after one the page's own, so it hears that all is well again. Never the app's token.
let refused = false;
async function tellShell(error) {
  if (!shell) return;
  if (error === "interaction_required") return needsTap(parent, shell);
  // This host's own shell (no shellAsk) looks after its sign-in itself.
  if (!shellAsk) return;
  if (error === "login_required" || error === "consent_required") return (refused = true), post(parent, { type: "dbat:error", error }, shell);
  if (error || !refused) return;
  const r = await askForShell();
  if (!r.token) return tellShell(r.error);
  refused = false;
  post(parent, { type: "dbat:token", token: r.token, expires_in: r.expires_in }, shell);
}
async function serve(source, origin, requester) {
  const r = await shared(requester);
  tellShell(r.error);
  if (r.token) return post(source, { type: "dbat:token", token: r.token, expires_in: r.expires_in }, origin);
  if (r.error === "interaction_required") return needsTap(source, origin);
  post(source, { type: "dbat:error", error: r.error }, origin);
}
// Whether the frame that asks only shows a file ("viewer"; null: it is an app's own): its token carries that cap (DbatClaims.cap). A
// shell that names itself with shows says so of each of its frames; one that doesn't has frames of one kind, as ever.
// shows: true, a shell on this origin: it is asked directly (window.dbatCapOf), about the very window that asked.
// shows: "secret", a shell on any origin: this page can't hand it a window, so the shell gives each app frame a secret
// of its own, the frame gives it to this page ({ type: "dbat:frame", secret }: kept by the window it came from, with
// that window's origin), and this page asks the shell what a token for that secret may do. Only the shell decides. A
// window that gave no secret, a secret the shell doesn't know or whose frame is gone, an answer that is neither cap,
// or none, or any other word for shows: no token (temporarily_unavailable, which a page may ask again), never a full
// one. With the cap comes the view or locked screen the frame is, if it is one (ScreenFrame): its token says that too.
// READY, said at the start and after a tap, says that this page takes secrets and screens, so a shell can tell a host from before.
const READY = { type: "dbat:ready", secrets: true, screens: true };
async function kindOf(source, origin) {
  if (!shows) return {};
  const known = (cap, screen) => (cap === null ? {} : cap === "viewer" ? { cap, screen } : undefined);
  if (shows === true) {
    try { const cap = parent.dbatCapOf(source); return known(cap, cap ? await parent.dbatScreenOf?.(source) : undefined); } catch { return undefined; }
  }
  if (shows !== "secret") return undefined;
  const held = frames.get(source);
  if (!held || held.origin !== origin) return undefined;
  return new Promise((done) => {
    const id = ++kindAsks;
    const end = (cap, screen) => { clearTimeout(late); kinds.delete(id); done(known(cap, screen)); };
    const late = setTimeout(() => end(), 5000);
    kinds.set(id, end);
    post(parent, { type: "dbat:kind", id, secret: held.secret, origin }, shell);
  });
}
addEventListener("message", async (e) => {
  const d = e.data;
  if (d && d.type === "dbat:kind" && e.source === parent && e.origin === shell && kinds.has(d.id)) return kinds.get(d.id)(d.cap, d.screen);
  // An app frame's secret from its shell: the browser names the window and the origin it came from.
  if (d && d.type === "dbat:frame" && typeof d.secret === "string" && d.secret.length <= 128 && e.source && e.source !== parent && parent !== window) return void frames.set(e.source, { secret: d.secret, origin: e.origin });
  if (!d || typeof d !== "object" || d.type !== "dbat:token" || !e.source || parent === window) return;
  // The browser names the sender's origin: that, never words in the message, is whom the answer goes to.
  const origin = e.origin;
  if (e.source === parent && typeof d.client_id === "string") {
    // A word for shows this page doesn't know is no "nothing said": no app gets a token in such a shell (kindOf).
    shows = d.shows === undefined ? false : d.shows === true || d.shows === "secret" ? d.shows : "unknown";
    // This host's own shell needs no yes, and each app's token checks the sign-in itself: no request of its own.
    if (origin === location.origin) return (shell = origin), shellWaiters.splice(0).forEach((f) => f(shell));
    shellAsk = { client_id: d.client_id, origin };
    const r = await askForShell();
    refused = !r.token;
    shellWaiters.splice(0).forEach((f) => f(shell));
    if (r.token) return post(parent, { type: "dbat:token", token: r.token, expires_in: r.expires_in }, origin);
    if (r.error === "interaction_required") return needsTap(parent, origin);
    return post(parent, { type: "dbat:error", error: r.error }, origin);
  }
  if (typeof d.did !== "string" || typeof d.chain !== "string") return;
  // A shell refused before (signed out, or a sign-in since replaced) is asked about again: the host may say yes now.
  let s = await shellKnown();
  if (!s && shellError && shellAsk) s = (await askForShell(), shell);
  if (!s) return post(e.source, { type: "dbat:error", error: shellError || "temporarily_unavailable" }, origin);
  const kind = await kindOf(e.source, origin);
  if (!kind) return post(e.source, { type: "dbat:error", error: "temporarily_unavailable" }, origin);
  serve(e.source, origin, { did: d.did, chain: d.chain, origin, shell: s, ...kind });
});
// Clickjacking (click-arming.ts): the button counts a click only once the row has been in full view, uncovered, a while.
const armed = armClicks(button, ui, () => true);
const arm = armed.arm;
function show() { if (ui.hidden) { ui.hidden = false; armed.watch(); } }
button.addEventListener("click", async (e) => {
  if (!e.isTrusted || button.disabled) return;
  button.disabled = true;
  try { await document.requestStorageAccess(); access = true; } catch {
    say("Your browser blocked it. Tap Allow, then allow it in the browser's prompt.");
    arm();
    return;
  }
  say("");
  ui.hidden = true;
  armed.unwatch();
  // Everyone waiting asks again now.
  for (const [w, o] of pending) post(w, READY, o);
  pending.clear();
});
// The shell names itself now, and an app that asked before this page listened asks again.
if (parent !== window) for (const w of [parent, ...Array.from({ length: parent.length }, (_, i) => parent[i])]) if (w !== window) w.postMessage(READY, "*");
`;

/** The name a host's pages show: its own (DbatDeps.hostName), cut to a line, or "Alto". */
const hostNameOf = (deps: DbatDeps) => (deps.hostName?.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 40) || "Alto");

function brokerPage(host: URL, setCookies: string[], name: string): Response {
  return page(
    name,
    `<div id="ui" class="row" hidden><button id="go" disabled>Allow</button><span class="muted wide">Use your ${esc(name)} sign-in here (${esc(host.host)})</span><span class="muted" id="status" role="status"></span></div>`,
    { frame: true, script: BROKER_SCRIPT, setCookies },
  );
}

/** A redirect_uri the shell may be sent back to: one of its CIMD's redirect_uris exactly, on the client_id's origin. */
function backTo(raw: string | null, id: URL, doc: Cimd | undefined, host: URL): URL | undefined {
  if (!raw) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.origin !== id.origin) return undefined;
  if (id.origin === host.origin) return u;
  return Array.isArray(doc?.redirect_uris) && doc.redirect_uris.includes(raw) ? u : undefined;
}

/** Where Alto's own shell runs, now and before it moved (app-moves.ts): only there is a site that names itself Alto Alto. */
const ALTO_SITES = ["https://alto-os.com", "https://appos.assistant-ui.workers.dev"];

const refused = (message: string, status = 400) => page("Can't continue", `<h1>Can't continue</h1><p>${esc(message)}</p>`, { status });

/**
 * dbat_signin_endpoint: sign in on this host (top-level), and let the shell use the account if it isn't this host's
 * own and the person hasn't yet; then back to the shell. GET shows; POST is the Allow button.
 */
async function signin(request: Request, deps: DbatDeps): Promise<Response> {
  const hn = hostNameOf(deps);
  const host = new URL(request.url);
  const form = request.method === "POST" ? new URLSearchParams(await request.text().catch(() => "")) : undefined;
  const q = form ?? host.searchParams;
  const id = clientIdUrl(q.get("client_id"));
  if (!id) return refused("This sign-in doesn't name the page that asked (client_id).");
  const own = id.origin === host.origin;
  if (own && id.href !== ownClientId(host)) return refused("This sign-in names an unknown page.");
  const doc = own ? undefined : await cimdOf(id, host, deps.fetch ?? fetch);
  if (!own && !doc) return refused(`${id.origin} doesn't describe itself (its client metadata), so ${hn} won't send you there.`);
  const back = backTo(q.get("redirect_uri"), id, doc, host);
  if (!back) return refused(`That return address isn't one the page lists, so ${hn} won't send you there.`);
  const { session, setCookies, refusal } = await deps.session();
  if (refusal) return refusal;
  if (!session) {
    const here = `/dbat/signin?${new URLSearchParams({ client_id: id.href, redirect_uri: back.href })}`;
    const login = deps.loginUrl ? deps.loginUrl(here) : `/api/auth/login?return=${encodeURIComponent(here)}`;
    return new Response(null, { status: 302, headers: { location: login, ...NO_STORE } });
  }
  const cookies = [...setCookies, ...(await syncBrokerCookie(request, session, deps.cloud, deps.members))];
  const go = (to: URL) => {
    const h = new Headers({ location: to.href, ...NO_STORE, "referrer-policy": "no-referrer" });
    for (const c of cookies) h.append("set-cookie", c);
    return new Response(null, { status: 303, headers: h });
  };
  if (own || (await deps.cloud.dbatApproved(session.accessToken, id.origin, deps.members).catch(() => false))) return go(back);
  if (form) {
    // Allow, from the page below only: same-origin by fetch metadata, and its form token, which a cross-site page
    // neither sends (SameSite=Strict) nor reads.
    const site = request.headers.get("sec-fetch-site");
    const token = cookieOf(request.headers.get("cookie"), CONSENT_COOKIE);
    if ((site !== null && site !== "same-origin") || !token || token !== form.get("go")) return refused(`This page expired. Start again from ${id.host}.`, 403);
    if (!(await deps.cloud.dbatApprove(session.accessToken, id.origin, deps.members).catch(() => false))) return refused(`${hn} couldn't save that. Try again.`, 503);
    cookies.push(`${CONSENT_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);
    return go(back);
  }
  const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/[+/=]/g, "");
  cookies.push(`${CONSENT_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600`);
  const cancel = new URL(back);
  cancel.searchParams.set("error", "access_denied");
  const fields = Object.entries({ client_id: id.href, redirect_uri: back.href, go: token })
    .map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`)
    .join("");
  // Only the address says who asks, so it stands alone and large. The name is the site's own words: quoted, and isolated
  // (bdi, and p hides overflow), so its letters can't turn around, draw over or read on into Alto's.
  const said = cleanText(doc?.client_name, 60);
  const shown = said && (ALTO_SITES.includes(id.origin) ? said : shownName(said, id.href));
  // "(not by Alto)" is Alto's to say: after the quote, not in it.
  const [, name, note = ""] = /^(.*?)( \(not by Alto\))?$/.exec(shown ?? "")!;
  return page(
    `Allow ${id.host}?`,
    `<h1>Let this site open your apps?</h1>
<p class="site" id="origin">${esc(id.origin)}</p>
<p>${name ? `It calls itself “<b id="name"><bdi>${esc(name)}</bdi></b>”${note} and wants` : "It wants"} to open your apps with your ${esc(hn)} account. Each app you open there gets a short token for itself only: the site never sees an app's token or your sign-in.</p>
<form method="post" action="/dbat/signin">${fields}<div class="row"><button id="allow" type="submit">Allow</button><a class="button secondary" id="cancel" href="${esc(cancel.href)}">Cancel</a></div></form>`,
    // Allow's answer is a redirect to the shell: browsers check form-action against it too.
    { setCookies: cookies, formTo: back.origin },
  );
}

/** The DBAT routes, or null for any other path. */
export async function dbatRoute(request: Request, deps: DbatDeps): Promise<Response | null> {
  const url = new URL(request.url);
  const p = url.pathname;
  if (!isDbatPath(p)) return null;
  const cors = { "access-control-allow-origin": "*", "cache-control": "public, max-age=300" };
  if (p === "/.well-known/openid-configuration" && request.method === "GET") {
    return Response.json(
      { issuer: url.origin, jwks_uri: `${url.origin}/.well-known/jwks.json`, dbat_frame_endpoint: `${url.origin}/dbat/frame`, dbat_signin_endpoint: `${url.origin}/dbat/signin` },
      { headers: cors },
    );
  }
  if (p === "/.well-known/jwks.json" && request.method === "GET") {
    try {
      return Response.json(await deps.cloud.dbatJwks(), { headers: cors });
    } catch {
      return json({ error: "temporarily_unavailable" }, 503, [], { "access-control-allow-origin": "*", "retry-after": "2" });
    }
  }
  if (p === "/dbat/frame" && request.method === "GET") {
    // Framed by this host's own shell, the request carries the sign-in: the broker cookie is put next to it.
    const site = request.headers.get("sec-fetch-site");
    let cookies: string[] = [];
    if (site === "same-origin") {
      const { session, setCookies, refusal } = await deps.session();
      cookies = [...setCookies, ...(refusal ? [] : await syncBrokerCookie(request, session, deps.cloud, deps.members))];
    }
    return brokerPage(url, cookies, hostNameOf(deps));
  }
  if (p === "/dbat/token") return mint(request, deps, "refresh");
  if (p === "/dbat/refresh") return mint(request, deps, "broker");
  if (p === "/dbat/signin" && (request.method === "GET" || request.method === "POST")) return signin(request, deps);
  return json({ error: "method" }, 405);
}
