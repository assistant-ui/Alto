// Host-owned sign-in: an app's file signs its person in to an OAuth provider, and the provider sends the code back to the
// host that holds the file, at the host's own address for that app:
//
//   https://<host>/dbcr/<app DID>/callback
//
// Registering that URL on an OAuth client allows exactly that app on that host: the provider's redirect list is the
// trust list, so the host keeps no allowlist of its own. The host makes the PKCE verifier, redeems the code at the
// app's token endpoint and keeps the tokens (kept-sign-ins.ts), all outside the app's backend, which gets an access
// token and nothing else. The code never passes through a page or a shell, and the shell never sees the provider's
// page address (its state and challenge): the page gets only the host's /dbcr/<DID>/start?flow=…, which redirects there,
// and the shell the provider's host, to name it in its question (flowHost).
//
// The app describes the provider in one object, page and backend alike (OAuthClient in @alto-os/sdk): its
// endpoints, scopes, and the NAMES of the config values that hold its client id and secret. The values are the
// publisher's secrets under those names (alto secrets), else the client the file's owner gave this host for the app
// (AppStore oauthConfig). No client id is ever in an app's code, and no provider name in the platform's.
//
// The file's calls (AppRunner `_oauth`, from the app's own origin with its DBAT token): POST { op, client, input? }
//   op "state"          anyone who may call the file: { status: "needs-client", redirectUri } | { status: "signed-out", error?, own, kept? } | { status: "signed-in" }
//   op "set-client"     the owner in person: input { id, secret? }, kept by the host, never handed back
//   op "forget-client"  the owner in person: forgets their client across the app and requests revocation for this file’s accounts
//   op "sign-out"       the owner in person: revokes (when the client names a revoke URL) and forgets the tokens
//   op "start"          the owner in person: { startUrl }, a flow for 10 minutes, once
// A client may name an `account`, one of several sign-ins with it, each kept apart. "state" says the name back: a host from
// before that takes it for the one without a name, and the page then asks no further (packages/sdk/src/page/oauth.ts).
// The host's routes, from the person's browser, signed in to the host:
//   GET /dbcr/<DID>/start?flow=…[&redirect_uri&state: the shell's way back]   sets the flow cookie, 302 to the provider
//   GET /dbcr/<DID>/callback?code&state (or ?error&state)                     the code to the file's sign-ins, 302 back to the shell
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity.ts";
import { parseLiveWorkerId } from "../../../../packages/protocol/src/live-workers.ts";
import { isPlatformHost, isPublicHost } from "../../../../packages/app-bundle/src/swbn/identity.ts";
import { loopback } from "../../../../packages/protocol/src/web-origin.ts";

/** How long a sign-in waits for its code, from its start. */
export const OAUTH_FLOW_MS = 10 * 60_000;
/** The flow cookie: which flow this browser started (set at /start, read at /callback). */
export const FLOW_COOKIE = "__Host-dbcr_flow";
/** How the dashboard hands the cloud the flow cookie's value (it forwards no cookies). */
export const DBCR_FLOW_HEADER = "x-alto-dbcr-flow";
/**
 * The config names a definition may give: the id goes in the provider's authorize URL, which no network list binds, so
 * only a value named as a client id (public) may land there, and only one named as a client secret goes to the token URL.
 */
export const CLIENT_ID_NAME = /^[A-Z_][A-Z0-9_]{0,53}_CLIENT_ID$/;
export const CLIENT_SECRET_NAME = /^[A-Z_][A-Z0-9_]{0,49}_CLIENT_SECRET$/;
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_SCOPES = 50;
const MAX_PARAMS = 20;
/** Parameters the runtime sets itself on the provider's page: an app's own never replace them. */
const RESERVED_PARAMS = new Set(["client_id", "redirect_uri", "response_type", "scope", "state", "code_challenge", "code_challenge_method"]);

/** An app's description of a provider (OAuthClient in @alto-os/sdk), checked. */
export interface OAuthDefinition {
  authorize: string;
  token: string;
  revoke?: string;
  scopes: string[];
  params: Record<string, string>;
  clientId: string;
  clientSecret?: string;
  /** Which of the file's sign-ins with this client: each name is one of its own, and none is one too. */
  account?: string;
}

/** The longest token URL: a sign-in is kept under it (kept-sign-ins.ts), and a host's keys have a limit. */
const TOKEN_URL_CHARS = 400;

/**
 * Whether `revoke` may end a sign-in made at `token`: only on the token URL's own origin. It is sent the refresh
 * token, and the app names it; a provider that ends sign-ins on another host gets no such call from here.
 */
export function revokesFor(revoke: string, token: string): boolean {
  const [r, t] = [URL.parse(revoke), URL.parse(token)];
  return !!r && !!t && r.protocol === "https:" && t.protocol === "https:" && r.origin === t.origin;
}

/** An endpoint: https (http on this machine, for a test), no credentials or fragment. */
function endpoint(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > 2048) return undefined;
  const u = URL.parse(raw);
  if (!u || u.username || u.password || u.hash) return undefined;
  return u.protocol === "https:" || (u.protocol === "http:" && loopback(u.hostname)) ? u.href : undefined;
}

/** The definition a call carries, checked; a string says what's wrong (for the app's developer). */
export function oauthDefinition(raw: unknown): OAuthDefinition | string {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const authorize = endpoint(d.authorize);
  const token = endpoint(d.token);
  const revoke = d.revoke === undefined ? undefined : endpoint(d.revoke);
  if (!authorize) return "authorize is the provider's authorization URL, https.";
  if (!token) return "token is the provider's token URL, https.";
  if (d.revoke !== undefined && !revoke) return "revoke is the provider's revocation URL, https.";
  if (token.length > TOKEN_URL_CHARS) return `token is at most ${TOKEN_URL_CHARS} characters.`;
  if (typeof d.clientId !== "string" || !CLIENT_ID_NAME.test(d.clientId)) return "clientId names a config value ending in _CLIENT_ID (like GOOGLE_CLIENT_ID), not the id.";
  if (d.clientSecret !== undefined && (typeof d.clientSecret !== "string" || !CLIENT_SECRET_NAME.test(d.clientSecret))) return "clientSecret names a config value ending in _CLIENT_SECRET (like GOOGLE_CLIENT_SECRET), not the secret.";
  if (d.account !== undefined && (typeof d.account !== "string" || !/^[a-z0-9-]{1,64}$/.test(d.account))) return "account is a short name of the app's own: small letters, digits and dashes.";
  const scopes = d.scopes;
  if (!Array.isArray(scopes) || scopes.length > MAX_SCOPES || !scopes.every((s) => typeof s === "string" && /^[\x21\x23-\x5b\x5d-\x7e]{1,512}$/.test(s))) return "scopes is a list of the provider's scopes.";
  const params: Record<string, string> = {};
  if (d.params !== undefined) {
    if (!d.params || typeof d.params !== "object" || Array.isArray(d.params)) return "params is { name: value }.";
    const entries = Object.entries(d.params as Record<string, unknown>);
    if (entries.length > MAX_PARAMS) return `At most ${MAX_PARAMS} params.`;
    for (const [k, v] of entries) {
      if (RESERVED_PARAMS.has(k)) return `${k} is the platform's to set.`;
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(k) || typeof v !== "string" || v.length > 512) return "params is { name: value }, short strings.";
      params[k] = v;
    }
  }
  return { authorize, token, ...(revoke && revokesFor(revoke, token) ? { revoke } : {}), scopes: scopes as string[], params, clientId: d.clientId, ...(typeof d.clientSecret === "string" ? { clientSecret: d.clientSecret } : {}), ...(typeof d.account === "string" ? { account: d.account } : {}) };
}

/** Providers whose sign-in page is on another host than their token URL: an app that lists the second may send its person to the first. */
const SIGN_IN_PAGES: Record<string, string> = { "accounts.google.com": "oauth2.googleapis.com" };

/**
 * Why the app may not use this definition here, or undefined: its token and revoke URLs (which get the code, the
 * client's secret and the tokens), and the provider's page the person's tab goes to, must be https on the default port,
 * on a host the running build lists in alto.network ("public": any), never one of Alto's own.
 */
export function networkRefusal(def: OAuthDefinition, network: "public" | readonly string[] | undefined): string | undefined {
  for (const raw of [def.token, ...(def.revoke ? [def.revoke] : [])]) {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.port !== "") return `${u.host}: a client's token and revoke URLs must be https on the default port.`;
    if (network !== "public" && !(network ?? []).includes(u.hostname)) return `${u.hostname} is not in this app's alto.network: list it to sign in there.`;
  }
  const page = new URL(def.authorize);
  if (page.protocol !== "https:" || page.port !== "") return `${page.host}: a client's authorize URL must be https on the default port.`;
  if (isPlatformHost(page.hostname) || !isPublicHost(page.hostname)) return `${page.hostname} is not a provider's sign-in page.`;
  if (network !== "public" && !(network ?? []).some((h) => h === page.hostname || h === SIGN_IN_PAGES[page.hostname])) return `${page.hostname} is not in this app's alto.network: list it to send people there to sign in.`;
  return undefined;
}

/** A client the owner gave, as the host keeps it: bound to the token URL and the authorize origin it was given for. */
export interface KeptClient {
  /** Kit 102: new each time a client is given where none was. Kept with the client; a sign-in counts only with the one it was made with. */
  generation?: string;
  id: string;
  secret?: string;
  token: string;
  authorize: string;
}

/** The client the owner gives for `def`, bound to its token URL and authorize origin. In the place of `was`, the same client with another secret, its sign-ins stay. */
export const keptClient = (def: OAuthDefinition, client: { id: string; secret?: string }, was?: KeptClient): KeptClient => ({ ...client, generation: was?.id === client.id ? was.generation : newNonce(), token: def.token, authorize: new URL(def.authorize).origin });

/** A client the owner gives: shape only (no provider's format), and a secret exactly when the definition names one. */
export function clientInput(def: OAuthDefinition, raw: unknown): { id: string; secret?: string } | string {
  const c = (raw && typeof raw === "object" ? raw : {}) as { id?: unknown; secret?: unknown };
  const ok = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 512 && !/\s/.test(v);
  if (!ok(c.id)) return "The client ID is the one the provider shows: no spaces, 512 characters at most.";
  if (!def.clientSecret) return { id: c.id };
  if (!ok(c.secret)) return "The client secret is the one the provider shows: no spaces, 512 characters at most.";
  return { id: c.id, secret: c.secret };
}

/** The host's redirect URI for an app: its own origin, the app's DID as it is. */
export const redirectUriFor = (host: string, did: string) => `${host}/dbcr/${did}/callback`;

/** The app and route a /dbcr path names (/dbcr/<DID>/start, /dbcr/<DID>/callback), or undefined. */
export function dbcrRoute(pathname: string): { app: string; route: "start" | "callback" } | undefined {
  const m = /^\/dbcr\/([^/]+)\/(start|callback)$/.exec(pathname);
  if (!m) return undefined;
  let did: string;
  try {
    did = decodeURIComponent(m[1]!);
  } catch {
    return undefined;
  }
  return parseDid(did) ? { app: did, route: m[2] as "start" | "callback" } : undefined;
}

/** "<LiveWorker id>.<random>": a flow's or a state's, naming the file so the host can find it. */
export const fileRef = (file: string, nonce: string) => `${file}.${nonce}`;

export function parseFileRef(raw: unknown): { file: string; nonce: string } | undefined {
  if (typeof raw !== "string" || raw.length > 512) return undefined;
  const i = raw.lastIndexOf(".");
  const file = raw.slice(0, i);
  const nonce = raw.slice(i + 1);
  return i > 0 && parseLiveWorkerId(file) && NONCE.test(nonce) ? { file, nonce } : undefined;
}

export const newNonce = () => {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** An OAuth error code as the provider sent it, or invalid_request. */
export const errorCode = (raw: unknown) => (typeof raw === "string" && /^[a-z_]{1,64}$/.test(raw) ? raw : "invalid_request");

/** The shell's way back (its /dbcr/callback and state, DBCR in workers/dashboard/src/runtime/dbat/dbcr.ts), when it is one of `shells`'. */
export function shellReturn(q: URLSearchParams, shells: readonly string[]): { to: string; state: string } | undefined {
  const to = URL.parse(q.get("redirect_uri") ?? "");
  const state = q.get("state") ?? "";
  if (!to || to.search || to.hash || to.pathname !== "/dbcr/callback" || !shells.includes(to.origin) || !/^[A-Za-z0-9-]{1,64}$/.test(state)) return undefined;
  return { to: to.href, state };
}

/** Back to the shell's window, saying only how it went. */
export function backToShell(back: { to: string; state: string }, outcome: string): Response {
  const u = new URL(back.to);
  u.searchParams.set("state", back.state);
  if (outcome === "done") u.searchParams.set("dbcr", "ok");
  else u.searchParams.set("error", errorCode(outcome.replace(/-/g, "_")));
  return new Response(null, { status: 302, headers: { location: u.href, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}

/** A flow as the host keeps it: whose, where it goes, and the shell's way back once /start is reached. */
export interface Flow {
  owner: string;
  state: string;
  url: string;
  at: number;
  started?: true;
  back?: { to: string; state: string };
}

/** Where the host keeps flows (the file's own storage): flow:<nonce> and state:<nonce> → flow nonce. */
export interface FlowStore {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): void;
}

/** A new flow for the file's owner, going to the provider page `url` whose state's random part is `stateNonce`. */
export function keepFlow(kv: FlowStore, flowNonce: string, flow: Flow, stateNonce: string) {
  kv.put(`oauth-flow:${flowNonce}`, flow);
  kv.put(`oauth-state:${stateNonce}`, { flow: flowNonce, at: flow.at });
}

/**
 * /start: the flow, for the person signed in here, once: where to send them, and the cookie that says this browser
 * started it. Else why not.
 */
export function startFlow(kv: FlowStore, flowNonce: string, user: string | undefined, back: Flow["back"]): { url: string } | { refused: string } {
  const flow = kv.get<Flow>(`oauth-flow:${flowNonce}`);
  if (!flow || flow.started || Date.now() - flow.at > OAUTH_FLOW_MS) return { refused: "expired" };
  if (!user) return { refused: "signed-out" };
  if (user !== flow.owner) return { refused: "not-yours" };
  kv.put(`oauth-flow:${flowNonce}`, { ...flow, started: true, ...(back ? { back } : {}) } satisfies Flow);
  return { url: flow.url };
}

/** The provider's host a flow goes to, for its owner, while it waits to start: the shell's question names it. */
export function flowHost(kv: FlowStore, flowNonce: string, user: string): string | undefined {
  const flow = kv.get<Flow>(`oauth-flow:${flowNonce}`);
  return flow && !flow.started && flow.owner === user && Date.now() - flow.at <= OAUTH_FLOW_MS ? new URL(flow.url).hostname : undefined;
}

/** Whether `url` is the page `def` names, at whatever query: the app's own code runs beside what made it. */
export function isSignInPage(url: string, def: OAuthDefinition): boolean {
  const [got, want] = [URL.parse(url), new URL(def.authorize)];
  return !!got && got.origin === want.origin && got.pathname === want.pathname && !got.username && !got.password;
}

/**
 * /callback: the flow the state names, when this browser started it (its cookie), for the person signed in here, once.
 * The flow is gone after: a code comes once. Answers the flow, or why not (with the shell's way back when known).
 */
export function takeFlow(kv: FlowStore, stateNonce: string, cookie: string | undefined, user: string | undefined): { flow: Flow; flowNonce: string } | { refused: string; back?: Flow["back"] } {
  const s = kv.get<{ flow: string }>(`oauth-state:${stateNonce}`);
  const flow = s && kv.get<Flow>(`oauth-flow:${s.flow}`);
  if (!s || !flow || !flow.started || Date.now() - flow.at > OAUTH_FLOW_MS) return { refused: "expired" };
  kv.delete(`oauth-state:${stateNonce}`);
  kv.delete(`oauth-flow:${s.flow}`);
  if (!cookie || cookie !== s.flow) return { refused: "other-browser", back: flow.back };
  if (!user) return { refused: "signed-out", back: flow.back };
  if (user !== flow.owner) return { refused: "not-yours", back: flow.back };
  return { flow, flowNonce: s.flow };
}

/** The flow cookie for /start (set) and /callback (cleared): this host only, sent on the provider's top-level redirect back. */
export const flowCookie = (value: string | null) =>
  `${FLOW_COOKIE}=${value ?? ""}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${value ? OAUTH_FLOW_MS / 1000 : 0}`;

const WORDS: Record<string, string> = {
  done: "You're signed in. Go back to the app.",
  expired: "That sign-in ran out or was already used. Start it again in the app.",
  "signed-out": "Sign in to this Alto first, then start the sign-in again in the app.",
  "not-yours": "That sign-in was started by someone else. Start your own in the app.",
  "other-browser": "That sign-in was started in another browser. Start it again here, in the app.",
  "not-found": "There's no sign-in waiting here. Start it again in the app.",
};

/** A page for the person when there is no shell to send them back to. */
export function callbackPage(outcome: string): Response {
  const text = (Object.hasOwn(WORDS, outcome) && WORDS[outcome]) || "The sign-in didn't finish. Try again in the app.";
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign-in</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}p{max-width:28em;text-align:center}</style><p id="outcome" data-outcome="${outcome.replace(/[^a-z_-]/g, "")}">${text}</p>`;
  return new Response(html, {
    status: outcome === "done" ? 200 : 400,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "referrer-policy": "no-referrer",
    },
  });
}
