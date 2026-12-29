// The host's own sign-in (Alto spec 08-live-workers.md, "Other hosts"): altod is its own OAuth authorization server.
// A shell is a public client whose client_id is the URL of its metadata document; the owner approves it here with
// their password, and the shell trades the code (PKCE S256) for an opaque host token bound to its DPoP key.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { validateHeaderValue } from "node:http";
import { checkedGet, systemLookup, type Lookup } from "./egress.ts";
import { b64url, clocksDiffer, dpopKey, sha256, type ReplayStore } from "./dpop.ts";
import { HOST_API, SIGN_IN_ENDED, cookieOf } from "./kit.ts";
import { checkPassword, lockout } from "./password.ts";
import type { Sessions } from "./session.ts";
import type { Store, TokenRow } from "./store.ts";
import { cleanText } from "../../../workers/dashboard/src/lib/shown-name.ts";

const AUTHORIZE_PATH = "/authorize";
/** Marks a browser the owner signed in on before: its wrong passwords are counted apart from everyone else's. */
const KNOWN_COOKIE = "__Host-altod_known";
/** Set by each page that asks for the password, and gone at its answer where the browser keeps no cookie: a sign-in wouldn't last. */
const CHECK_COOKIE = "__Host-altod_check";
const KNOWN_S = 365 * 24 * 60 * 60;

const CODE_MS = 60_000;
const PASSWORD_CHANGED = "The password changed just now. Type the new one.";
const PENDING_MS = 10 * 60_000;
const CLIENT_CACHE_MS = 5 * 60_000;
export const CLIENT_DOC_BYTES = 16 * 1024;
const CLIENT_FETCH_MS = 5_000;
/** Client documents kept at once, and fetched at once: what anyone who can reach the page can make the host hold or ask. */
const MAX_CLIENTS = 100;
export const MAX_CLIENT_FETCHES = 4;

export interface SignInOptions {
  store: Store;
  /** The host's origin as shells reach it: the issuer, and every DPoP proof's htu. */
  origin: string;
  replay: ReplayStore;
  alwaysOn: boolean;
  localNetwork: boolean;
  now?: () => number;
  lookup?: Lookup;
  /** The owner's sign-ins on the host's own pages: approving a shell, or /login, makes one. */
  sessions: Sessions;
  /** Cookies to set next to a sign-in just made (the app tokens' broker cookie). */
  signedIn?: (request: Request, sid: string) => Promise<string[]>;
  /** Cookies to set at sign-out. */
  signedOut?: (request: Request) => Promise<string[]>;
  log: (line: string) => void;
}

interface Client {
  id: string;
  name: string;
  origin: string;
  redirectUris: string[];
}

/** A request the approve page answers: in its form, signed by this process, so the host holds none of them. */
interface Pending {
  client: { id: string; name: string; origin: string };
  redirectUri: string;
  challenge: string;
  state: string;
  expires: number;
}

interface Code {
  clientId: string;
  redirectUri: string;
  challenge: string;
  expires: number;
  /** The hash of the password it was approved with: no token once the owner has another. */
  password: string;
}

export type Authorized = { hash: string; row: TokenRow };
export type SignIn = ReturnType<typeof createSignIn>;

const isLoopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

export function createSignIn(options: SignInOptions) {
  const { store, origin, replay } = options;
  const now = options.now ?? Date.now;
  const lookup = options.lookup ?? systemLookup;
  // A shell served from this machine (Alto's dashboard in dev) is a client only while the host is too.
  const devHost = isLoopback(new URL(origin).hostname);
  const clients = new Map<string, { client: Client; at: number }>();
  let fetching = 0;
  const codes = new Map<string, Code>();
  const everyone = lockout();
  const known = new Map<string, ReturnType<typeof lockout>>();
  const lastUsed = new Map<string, number>();
  const requestKey = randomBytes(32);

  // Keyed by the owner's kept password: a new password makes every browser a stranger again.
  const knownMac = (id: string, password = store.owner()?.password) => createHmac("sha256", password ?? requestKey).update(`known ${id}`).digest();
  /**
   * The count of wrong passwords this request falls under: its own, from a browser the owner signed in on before, else
   * the one everyone shares, so a stranger's guesses never keep the owner out where they've signed in before.
   */
  const guardOf = (request: Request) => {
    const [id, sig] = (cookieOf(request.headers.get("cookie"), KNOWN_COOKIE) ?? "").split(".");
    const got = Buffer.from(sig ?? "", "base64url");
    const want = knownMac(id ?? "");
    if (!id || got.length !== want.length || !timingSafeEqual(got, want)) return everyone;
    let own = known.get(id);
    if (!own) known.set(id, (own = lockout()));
    return own;
  };

  /** Checks the password typed on one of the host's pages against `password`, the owner's hash. Undefined when it's right, else what the page answers. */
  async function wrongPassword(request: Request, typed: string | null, password: string): Promise<{ status: number; error: string } | undefined> {
    const guard = guardOf(request);
    const refused = await guard.take();
    if (refused) return { status: 429, error: refused };
    let right = false;
    try {
      right = await checkPassword(typed ?? "", password);
    } finally {
      if (right) guard.right();
      else guard.wrong();
    }
    return right ? undefined : { status: 401, error: "That isn't the password." };
  }

  const prune = () => {
    const t = now();
    for (const [k, c] of codes) if (c.expires <= t) codes.delete(k);
  };

  const { seal, open: unseal } = sealer<Pending>(now);

  async function clientOf(clientId: string): Promise<Client> {
    const cached = clients.get(clientId);
    if (cached && now() - cached.at < CLIENT_CACHE_MS) return cached.client;
    let url: URL;
    try {
      url = new URL(clientId);
    } catch {
      throw new Error("client_id isn't a URL.");
    }
    if (url.hash || url.username || url.password) throw new Error("client_id has a fragment or credentials.");
    const local = url.protocol === "http:" && isLoopback(url.hostname);
    if (url.protocol !== "https:" && !(local && devHost))
      throw new Error("client_id is an https URL (http only for a shell on this machine, while this host is on it too).");
    if (fetching >= MAX_CLIENT_FETCHES) throw new Error("too many sign-ins are starting at once. Try again in a moment.");
    fetching += 1;
    let text: string | undefined;
    try {
      const signal = AbortSignal.timeout(CLIENT_FETCH_MS);
      let res: Response;
      try {
        res = local
          ? await fetch(url, { redirect: "error", signal, headers: { accept: "application/json" } })
          : await checkedGet(url, lookup, { signal, headers: { accept: "application/json" } });
      } catch (e) {
        throw new Error(`couldn't read the shell's client document at ${url.href}: ${(e as Error).message}`);
      }
      if (res.status !== 200) {
        await res.body?.cancel();
        throw new Error(`the shell's client document at ${url.href} answered ${res.status}.`);
      }
      text = await readCapped(res, CLIENT_DOC_BYTES);
    } finally {
      fetching -= 1;
    }
    if (text === undefined) throw new Error("the shell's client document is too big.");
    let doc: Record<string, unknown>;
    try {
      doc = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error("the shell's client document isn't JSON.");
    }
    if (!doc || typeof doc !== "object" || doc.client_id !== clientId) throw new Error("the shell's client document names another client_id.");
    if ("token_endpoint_auth_method" in doc && doc.token_endpoint_auth_method !== "none")
      throw new Error("the shell isn't a public client (token_endpoint_auth_method none).");
    const uris = doc.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 20) throw new Error("the shell's client document lists no redirect_uris.");
    const redirectUris: string[] = [];
    for (const u of uris) {
      if (typeof u !== "string") throw new Error("a redirect_uri isn't a string.");
      let r: URL;
      try {
        r = new URL(u);
      } catch {
        throw new Error("a redirect_uri isn't a URL.");
      }
      if (r.origin !== url.origin || r.hash) throw new Error("a redirect_uri isn't on the client_id's origin.");
      redirectUris.push(u);
    }
    // The site's own words: one short line, nothing invisible in it.
    const name = cleanText(doc.client_name, 60) ?? url.host;
    const client = { id: clientId, name, origin: url.origin, redirectUris };
    clients.delete(clientId);
    if (clients.size >= MAX_CLIENTS) clients.delete(clients.keys().next().value!);
    clients.set(clientId, { client, at: now() });
    return client;
  }

  /** A page that asks for the password. */
  const asking = (status: number, body: string, formTarget?: string) => {
    const res = page(status, body, formTarget);
    res.headers.append("set-cookie", `${CHECK_COOKIE}=1; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${KNOWN_S}`);
    return res;
  };
  /** Refuses an answer from a browser that didn't keep that page's cookie: it would be asked for the password again and again. */
  const notKept = (request: Request) =>
    cookieOf(request.headers.get("cookie"), CHECK_COOKIE) === undefined
      ? page(400, errorPage(`This browser didn't keep the cookie from ${origin}, so it can't stay signed in there. Allow cookies for that address, or use another browser. Then start again from Alto.`))
      : undefined;

  const discovery = () =>
    Response.json(
      {
        issuer: origin,
        authorization_endpoint: `${origin}${AUTHORIZE_PATH}`,
        token_endpoint: `${origin}${HOST_API}/token`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code"],
        code_challenge_methods_supported: ["S256"],
        dpop_signing_alg_values_supported: ["ES256"],
        token_endpoint_auth_methods_supported: ["none"],
        authorization_response_iss_parameter_supported: true,
        client_id_metadata_document_supported: true,
        ...(options.alwaysOn ? { alto_always_on: true } : {}),
        // Chrome guards this computer's own addresses as it does the network's.
        ...(options.localNetwork || devHost ? { alto_local_network: true } : {}),
      },
      { headers: { ...cors(), "cache-control": "no-store" } },
    );

  /** GET /authorize: the owner's approve page, once the request is one this host may answer. */
  async function authorize(request: Request): Promise<Response> {
    prune();
    const q = new URL(request.url).searchParams;
    const clientId = q.get("client_id") ?? "";
    const redirectUri = q.get("redirect_uri") ?? "";
    let client: Client;
    try {
      client = await clientOf(clientId);
    } catch (e) {
      return page(400, errorPage(`This sign-in can't go on: ${(e as Error).message}`));
    }
    // Until the redirect_uri is the client's own, nothing goes back to it.
    if (!client.redirectUris.includes(redirectUri)) return page(400, errorPage("This sign-in can't go on: its redirect_uri isn't one the shell lists."));
    const challenge = q.get("code_challenge") ?? "";
    const state = q.get("state") ?? "";
    if (q.get("response_type") !== "code") return back(redirectUri, { error: "unsupported_response_type", state });
    if (q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
      return back(redirectUri, { error: "invalid_request", error_description: "PKCE S256 is required.", state });
    if (!state || state.length > 512) return back(redirectUri, { error: "invalid_request", error_description: "state is required.", state });
    const sealed = seal({ client: { id: client.id, name: client.name, origin: client.origin }, redirectUri, challenge, state, expires: now() + PENDING_MS });
    return asking(200, approvePage(sealed, client, store.owner()?.name ?? "the owner"), new URL(redirectUri).origin);
  }

  /** POST /authorize: the owner's answer. */
  async function approve(request: Request): Promise<Response> {
    prune();
    // Only this host's own page posts here: a form on another site can't approve anything.
    if (request.headers.get("origin") !== origin) return page(403, errorPage("This answer didn't come from this host's own sign-in page."));
    const body = await readCapped(request, 16 * 1024);
    if (body === undefined)
      return page(413, errorPage("This form is too large. Start again from Alto."));
    const form = new URLSearchParams(body);
    const id = form.get("request") ?? "";
    const p = unseal(id);
    if (!p) return page(400, errorPage("This sign-in expired. Start again from Alto."));
    if (form.get("decision") === "deny") return back(p.redirectUri, { error: "access_denied", state: p.state });
    const refused = notKept(request);
    if (refused) return refused;
    const owner = store.owner();
    if (!owner) return page(503, errorPage("This host has no owner yet. README.md says how to set it up."));
    const wrong = await wrongPassword(request, form.get("password"), owner.password);
    if (wrong) return asking(wrong.status, approvePage(id, p.client, owner.name, wrong.error), new URL(p.redirectUri).origin);
    // The owner typed the password on this host's own page: signed in here too, so the shell's apps get their tokens.
    const cookies = await signInHere(request, owner.password);
    if (!cookies) return asking(401, approvePage(id, p.client, owner.name, PASSWORD_CHANGED), new URL(p.redirectUri).origin);
    const code = b64url(randomBytes(32));
    codes.set(code, { clientId: p.client.id, redirectUri: p.redirectUri, challenge: p.challenge, expires: now() + CODE_MS, password: owner.password });
    return back(p.redirectUri, { code, state: p.state }, cookies);
  }

  /** The cookies of a sign-in on this host's own pages, or undefined once `password`, the hash the typed one matched, has changed. */
  async function signInHere(request: Request, password: string): Promise<string[] | undefined> {
    // A browser holds one sign-in here: the one it had ends, so signing out ends everything it can do.
    const had = await options.sessions.signedIn(request);
    if (had) options.sessions.end(had.sid);
    const opened = await options.sessions.open(password);
    if (!opened) return undefined;
    const { sid, cookie } = opened;
    const id = b64url(randomBytes(16));
    const mark = `${KNOWN_COOKIE}=${id}.${knownMac(id, password).toString("base64url")}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${KNOWN_S}`;
    return [cookie, mark, ...((await options.signedIn?.(request, sid)) ?? [])];
  }

  function back(redirectUri: string, params: Record<string, string>, cookies: string[] = []): Response {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    u.searchParams.set("iss", origin);
    return seeOther(u.href, cookies);
  }

  /** GET /login: the owner signs in on the host's own pages (where dbat_signin_endpoint sends someone who isn't). */
  function login(request: Request): Response {
    return asking(200, loginPage(returnPath(new URL(request.url).searchParams.get("return")), store.owner()?.name ?? "the owner"));
  }

  /** POST /login. */
  async function loginAnswer(request: Request): Promise<Response> {
    if (request.headers.get("origin") !== origin) return page(403, errorPage("This answer didn't come from this host's own sign-in page."));
    const body = await readCapped(request, 8 * 1024);
    if (body === undefined)
      return page(413, errorPage("This form is too large. Sign in at /login, then try again."));
    const refused = notKept(request);
    if (refused) return refused;
    const form = new URLSearchParams(body);
    const to = returnPath(form.get("return"));
    const owner = store.owner();
    if (!owner) return page(503, errorPage("This host has no owner yet. README.md says how to set it up."));
    const wrong = await wrongPassword(request, form.get("password"), owner.password);
    if (wrong) return asking(wrong.status, loginPage(to, owner.name, wrong.error));
    const cookies = await signInHere(request, owner.password);
    if (!cookies) return asking(401, loginPage(to, owner.name, PASSWORD_CHANGED));
    return seeOther(`${origin}${to}`, cookies);
  }

  /** POST /logout: the owner's sign-in here ends, and every app token's cookie made from it. */
  async function logout(request: Request): Promise<Response> {
    if (request.headers.get("origin") !== origin) return page(403, errorPage("Sign out from this host's own page."));
    const s = await options.sessions.signedIn(request);
    const cookies = s ? [options.sessions.end(s.sid)] : [];
    cookies.push(...((await options.signedOut?.(request)) ?? []));
    return seeOther(`${origin}/`, cookies);
  }

  /** POST /alto-host/v1/token: a code for a token bound to the proof's key. */
  async function token(request: Request): Promise<Response> {
    prune();
    const fail = (error: string, description: string, status = 400) =>
      Response.json({ error, error_description: description }, { status, headers: { ...cors(), "cache-control": "no-store" } });
    const form = new URLSearchParams(await readCapped(request, 8 * 1024));
    if (form.get("grant_type") !== "authorization_code") return fail("unsupported_grant_type", "Only authorization_code.");
    // The code before the proof: only someone the owner approved gets as far as the proofs this host remembers.
    const code = form.get("code") ?? "";
    const entry = codes.get(code);
    // A code is good once, whatever happens next.
    codes.delete(code);
    if (!entry || entry.expires <= now()) return fail("invalid_grant", "The code is unknown, used or expired.");
    const proof = await dpopKey({ proof: request.headers.get("dpop"), method: "POST", url: `${origin}${HOST_API}/token`, now: now() }, replay);
    if (!proof || "aheadS" in proof) return fail("invalid_dpop_proof", proof ? clocksDiffer(proof.aheadS) : "Send a DPoP proof (ES256) for this request.");
    if (form.get("client_id") !== entry.clientId || form.get("redirect_uri") !== entry.redirectUri)
      return fail("invalid_grant", "The code was issued to another client or redirect_uri.");
    const clientOrigin = new URL(entry.clientId).origin;
    if (request.headers.get("origin") !== clientOrigin) return fail("invalid_request", `Token requests come from ${clientOrigin}.`, 403);
    const verifier = form.get("code_verifier") ?? "";
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || (await sha256(verifier)) !== entry.challenge)
      return fail("invalid_grant", "The code_verifier doesn't match.");
    const accessToken = b64url(randomBytes(32));
    if (!store.addToken(entry.password, await sha256(accessToken), { jkt: proof.jkt, clientId: entry.clientId, clientOrigin, created: now() }))
      return fail("invalid_grant", "This host's password changed after the sign-in was approved. Sign in again.");
    const name = store.owner()?.name;
    return Response.json(
      { access_token: accessToken, token_type: "DPoP", ...(name ? { account: { name } } : {}) },
      { headers: { ...cors(), "cache-control": "no-store", pragma: "no-cache" } },
    );
  }

  const refuse = (status: number, error: string, message: string) =>
    Response.json({ error, message }, { status, headers: { ...cors(), ...(status === 401 ? { "www-authenticate": `DPoP error="${error}"` } : {}) } });
  /** What a shell gets once its sign-in is over. */
  const ended = () => refuse(401, SIGN_IN_ENDED, "This host no longer takes this sign-in. Sign in to it again from Alto.");

  /** Who a request to the host's API is: its token, held to its key and its client's origin; or the refusal. */
  async function verify(request: Request): Promise<Authorized | Response> {
    const m = /^DPoP ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.get("authorization") ?? "");
    if (!m) return refuse(401, SIGN_IN_ENDED, "Sign in to this host from Alto (Manage accounts).");
    const accessToken = m[1]!;
    const hash = await sha256(accessToken);
    const row = store.token(hash);
    if (!row) return ended();
    const path = new URL(request.url).pathname;
    const proof = await dpopKey(
      { proof: request.headers.get("dpop"), method: request.method, url: `${origin}${path}`, accessToken, jkt: row.jkt, now: now() },
      replay,
    );
    if (!proof || "aheadS" in proof)
      return refuse(401, "invalid_dpop_proof", proof ? clocksDiffer(proof.aheadS) : "Send a fresh DPoP proof for this request from the key this sign-in is bound to.");
    if (request.headers.get("origin") !== row.clientOrigin) return refuse(403, "wrong-origin", `This sign-in serves ${row.clientOrigin} only.`);
    const t = now();
    if (t - (lastUsed.get(hash) ?? 0) > 60_000) {
      lastUsed.set(hash, t);
      try {
        store.usedToken(hash, t);
      } catch (e) {
        // Only `altod devices` shows it, so a full disk doesn't fail the call. The next try, and log line, is a minute away.
        options.log(`could not record when a device was last used: ${(e as Error).message}`);
      }
    }
    return { hash, row };
  }

  return {
    discovery,
    authorize,
    approve,
    login,
    loginAnswer,
    logout,
    token,
    verify,
    ended,
    wrongPassword,
    revoke: (auth: Authorized) => {
      store.revokeToken(auth.hash);
      lastUsed.delete(auth.hash);
      return new Response(null, { status: 204, headers: cors() });
    },
  };
}

/**
 * Requests anyone may make, handed back to them signed by this process, so the host holds none of them however many are
 * made. `open` gives one back if this sealer signed it and it hasn't expired.
 */
export function sealer<T extends { expires: number }>(now: () => number) {
  const key = randomBytes(32);
  const mac = (body: string) => createHmac("sha256", key).update(body).digest();
  return {
    seal(v: T): string {
      const body = Buffer.from(JSON.stringify(v)).toString("base64url");
      return `${body}.${mac(body).toString("base64url")}`;
    },
    open(sealed: string): T | undefined {
      const [body, sig] = sealed.split(".");
      if (!body || !sig || sealed.length > 8 * 1024) return undefined;
      const got = Buffer.from(sig, "base64url");
      const want = mac(body);
      if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined;
      const v = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
      return v.expires > now() ? v : undefined;
    },
  };
}

/** Any origin, no credentials: a shell anywhere may call; only its token and key make a call stand. */
export function cors(): Record<string, string> {
  return { "access-control-allow-origin": "*", "access-control-expose-headers": "*" };
}

/** A body up to `max` bytes as text, or undefined past it. */
export async function readCapped(source: Request | Response, max: number): Promise<string | undefined> {
  const bytes = await readBytes(source, max);
  return bytes && new TextDecoder().decode(bytes);
}

export async function readBytes(source: Request | Response, max: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const declared = Number(source.headers.get("content-length") ?? "0");
  if (declared > max) {
    void source.body?.cancel().catch(() => {});
    return undefined;
  }
  if (!source.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let n = 0;
  // Returning from a for-await loop would let a failed cancellation override the size refusal.
  const reader = source.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > max) {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Where /login goes back to: a path on this host, never another site (`//x`, `/\\x`). */
function returnPath(raw: string | null): string {
  if (!raw || raw.length > 4096 || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  try {
    // The URL parser strips newlines, but Location carries the original path after the session changes.
    validateHeaderValue("location", raw);
    return new URL(raw, "http://h").host === "h" ? raw : "/";
  } catch {
    return "/";
  }
}

export function seeOther(location: string, cookies: string[]): Response {
  const headers = new Headers({ location, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 303, headers });
}

export function page(status: number, body: string, formTarget?: string): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${formTarget ? ` ${formTarget}` : ""}; frame-ancestors 'none'; base-uri 'none'`,
      "x-frame-options": "DENY",
      // Not no-referrer: under it a browser sends `Origin: null` with the page's own form, and approve refuses that.
      "referrer-policy": "same-origin",
    },
  });
}

const STYLE = `
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #000; color: #ededed; font: 300 15px/1.6 ui-sans-serif, system-ui, -apple-system, sans-serif; }
  main { box-sizing: border-box; width: min(400px, calc(100vw - 32px)); border: 1px solid rgb(255 255 255 / 0.12); border-radius: 4px; padding: 28px; }
  .label { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; text-transform: uppercase; letter-spacing: 0.06em; color: #929292; margin: 0 0 16px; }
  h1 { font-size: 20px; font-weight: 300; letter-spacing: -0.01em; margin: 0 0 8px; }
  p { color: #b7b7b7; margin: 0 0 20px; overflow: hidden; overflow-wrap: anywhere; }
  .site { color: #ededed; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin-bottom: 8px; }
  b { color: #ededed; font-weight: 400; }
  label { display: block; font-size: 13px; color: #929292; margin-bottom: 6px; }
  input { box-sizing: border-box; width: 100%; height: 44px; background: #0a0a0a; color: #ededed; border: 1px solid rgb(255 255 255 / 0.18); border-radius: 4px; padding: 0 12px; font: inherit; }
  input + label { margin-top: 16px; }
  input:focus-visible, button:focus-visible { outline: 2px solid #ededed; outline-offset: 2px; }
  .row { display: flex; gap: 8px; margin-top: 16px; }
  button { flex: 1; height: 44px; border-radius: 4px; font: inherit; cursor: pointer; transition: background-color 150ms cubic-bezier(0.22, 1, 0.36, 1); }
  .yes { background: #ededed; color: #000; border: 0; }
  .yes:hover { background: #fff; }
  .no { background: transparent; color: #ededed; border: 1px solid rgb(255 255 255 / 0.18); }
  .no:hover { background: rgb(255 255 255 / 0.06); }
  .error { color: #ff8a8a; margin: 12px 0 0; font-size: 13px; }
`;

export function shell(title: string, inner: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title><style>${STYLE}</style></head><body><main>${inner}</main></body></html>`;
}

/**
 * Only the address says who is asking, as any site may call itself Alto: it has a paragraph of its own, which the name
 * can't turn around (bdi) or draw over (stacked accents stay in theirs, as p hides overflow).
 * Deny's form is its own: Enter in the password box presses its form's first submit button, which has to be Approve.
 */
function approvePage(id: string, client: { name: string; origin: string }, owner: string, error?: string): string {
  return shell(
    "Approve a site · altod",
    `<p class="label">altod / Sign in</p>
    <h1>Run apps on this machine?</h1>
    <p class="site">${escape(client.origin)}</p>
    <p>This site calls itself “<b><bdi>${escape(client.name)}</bdi></b>” and wants to run apps on this machine as <b>${escape(owner)}</b>. Each app's files run walled off from this machine and from each other.</p>
    <form method="post" action="${AUTHORIZE_PATH}">
      <input type="hidden" name="request" value="${escape(id)}">
      <label for="password">The host's password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" autofocus>
      ${error ? `<p class="error" role="alert">${escape(error)}</p>` : ""}
      <div class="row">
        <button class="no" type="submit" form="deny" name="decision" value="deny">Deny</button>
        <button class="yes" type="submit" name="decision" value="approve">Approve</button>
      </div>
    </form>
    <form id="deny" method="post" action="${AUTHORIZE_PATH}"><input type="hidden" name="request" value="${escape(id)}"></form>`,
  );
}

function loginPage(to: string, owner: string, error?: string): string {
  return shell(
    "Sign in · altod",
    `<p class="label">altod / Sign in</p>
    <h1>Sign in to this host.</h1>
    <p>As <b>${escape(owner)}</b>, so the apps you open in Alto get their own short tokens from here.</p>
    <form method="post" action="/login">
      <input type="hidden" name="return" value="${escape(to)}">
      <label for="password">The host's password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" autofocus>
      ${error ? `<p class="error" role="alert">${escape(error)}</p>` : ""}
      <div class="row"><button class="yes" type="submit">Sign in</button></div>
    </form>`,
  );
}

export function errorPage(message: string): string {
  return shell("Sign-in stopped · altod", `<p class="label">altod / Sign in</p><h1>Sign-in stopped.</h1><p>${escape(message)}</p>`);
}
