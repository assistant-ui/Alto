// Connections (apps/docs/content/01-spec/10-connections.md): a person's accounts at other services, held by appOS
// and used by apps that never see a credential. There are two kinds:
//
// - a provider's (cloud/providers.ts): one OAuth client registered appOS-wide, connected once in Settings, with
//   scopes an app declares and the person allows. GitHub is the first (cloud/github.ts).
// - a custom one: a server the person chose (an MCP server, an API), with a key they typed into appOS's own dialog or
//   a sign-in appOS ran there itself (MCP's OAuth: a public PKCE client, so there is no secret to register).
//
// Either way an app sends a request without credentials and gets the answer back. The credential is added in one
// place, `withCredential`, which refuses every host but the connection's own.
//
// This file is the rules both kinds share, with no Workers imports (unit tests run it).

export type RefusalCode =
  | "bad-request"
  | "not-configured"
  | "not-connected"
  | "not-declared"
  | "ask"
  | "denied"
  | "scope"
  | "reconnect"
  | "too-large"
  | "unavailable"
  | "no-caller"
  | "not-found"
  | "host";

/** A call appOS won't make, with what the person or the app can do about it. */
export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
  ) {
    super(message);
  }
}

/** An app's call as it sends it: a full https URL on the connection's host. */
export interface ConnectionRequest {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  body?: string | null;
}

/** The service's answer, as the app gets it. */
export interface ConnectionAnswer {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export type ConnectionResult = { ok: ConnectionAnswer } | { refused: RefusalCode; message: string };

/** A connection as an app may know it: never a credential. */
export interface ConnectionInfo {
  /** What fetch takes: a provider's own name ("github"), or a custom connection's id. */
  id: string;
  /** "github", or "custom". */
  provider: string;
  /** Who it is connected as (a provider), or the name the person gave it. */
  label: string;
  /** The scopes this app may use (a provider's); none for a custom connection. */
  scopes: string[];
  /** A custom connection's address. */
  url?: string;
}

export const CUSTOM = "custom";
/** A custom connection's id: "c_" and 24 random bytes. A provider's id is its name, which never starts with "c_". */
export const CUSTOM_ID = /^c_[A-Za-z0-9_-]{32}$/;
/** A request body an app may send, and the most of an answer appOS passes back. */
export const MAX_REQUEST_BODY = 1024 * 1024;
export const MAX_ANSWER = 8 * 1024 * 1024;
/** How long a sign-in started in appOS may take. */
export const CONNECT_TTL_MS = 10 * 60_000;
/** A token this close to its end is refreshed before a call. */
export const REFRESH_EARLY_MS = 5 * 60_000;
/** How long appOS waits for a custom connection's whole answer. */
export const CUSTOM_ANSWER_MS = 120_000;
/** The most custom connections one person keeps, and the most one file uses. */
export const MAX_CUSTOM = 200;
export const MAX_CUSTOM_PER_FILE = 50;
export const MAX_LABEL_CHARS = 60;
export const MAX_KEY_CHARS = 4096;

/** The words a custom connection's refusals go out with. A provider has its own (cloud/github.ts). */
export const CUSTOM_REFUSALS: Record<RefusalCode, string> = {
  "bad-request": "That isn't a request appOS sends for a connection.",
  "not-configured": "This appOS can't keep connections yet.",
  "not-connected": "Sign in to appOS first.",
  "not-declared": "This app doesn't declare appos.connections.custom in its manifest, so appOS keeps no connections for it.",
  ask: "The person hasn't added this connection for the app.",
  denied: "The person didn't add the connection.",
  scope: "This connection doesn't allow that.",
  reconnect: "The server no longer accepts this connection's sign-in. Add the connection again.",
  "too-large": `The answer is over ${MAX_ANSWER >> 20} MB.`,
  unavailable: "The server didn't answer. Try again.",
  "no-caller": "env.appos.connections works for the person a request comes from, while it runs: there is none here (a schedule, a webhook, the open web).",
  "not-found": "No such connection for this app here: it was never added for it, or the person removed it.",
  host: "A connection's requests go only to its own server.",
};

export const customRefusal = (code: RefusalCode, message = CUSTOM_REFUSALS[code]) => new Refusal(code, message);

/** A refusal as a result; anything else is rethrown. */
export const asRefused = (e: unknown): { refused: RefusalCode; message: string } => {
  if (e instanceof Refusal) return { refused: e.code, message: e.message };
  throw e;
};

/**
 * The one place a credential joins a request: `headers` with `token` as its Authorization, for `url` only when it is
 * https on port 443 at one of `hosts`. Whatever the caller put in Authorization, Cookie or Proxy-Authorization is
 * dropped first. Throws "host" otherwise, so a token has no way to a host that isn't its connection's.
 */
export function withCredential(url: URL, hosts: readonly string[], headers: Headers, token: string | undefined): Headers {
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password || !hosts.includes(url.hostname)) {
    throw customRefusal("host", `A connection's requests go only to its own server (${hosts.join(", ")}), over https.`);
  }
  const out = new Headers(headers);
  for (const name of CREDENTIAL_HEADERS) out.delete(name);
  if (token) out.set("authorization", `Bearer ${token}`);
  return out;
}

/** Headers that carry who is asking: appOS's to set, never an app's. */
const CREDENTIAL_HEADERS = ["authorization", "proxy-authorization", "cookie"];
/** Headers of the connection between two machines, not of the request: appOS's own fetch sets them. */
const HOP_HEADERS = new Set(["connection", "content-length", "host", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade", "expect", "forwarded", "via"]);
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const MAX_HEADERS = 32;

/** A custom connection's address: https on port 443, with no credentials or fragment. Its host is where its key goes. */
export function parseCustomUrl(value: unknown): URL | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password || url.hash) return undefined;
  return url;
}

/** The request as appOS sends it for a custom connection at `host`; else a refusal. */
export function checkCustomRequest(req: unknown, host: string): { method: string; url: URL; headers: Headers; body: string | null } {
  const r = req as ConnectionRequest | null;
  if (!r || typeof r !== "object" || typeof r.url !== "string") throw customRefusal("bad-request", "Send { method, url, headers?, body? }.");
  const method = (typeof r.method === "string" ? r.method : "GET").toUpperCase();
  if (!METHODS.has(method)) throw customRefusal("bad-request", `appOS doesn't send ${method} for a connection.`);
  const url = parseCustomUrl(r.url);
  if (!url) throw customRefusal("bad-request", "url is a full https URL on the connection's server.");
  if (url.hostname !== host) throw customRefusal("host", `This connection's requests go only to ${host}.`);
  const body = r.body === undefined || r.body === null ? null : r.body;
  if (body !== null && typeof body !== "string") throw customRefusal("bad-request", "body is a string.");
  if (body !== null && new TextEncoder().encode(body).length > MAX_REQUEST_BODY) throw customRefusal("bad-request", "The request body is over 1 MB.");
  if ((method === "GET" || method === "HEAD") && body !== null) throw customRefusal("bad-request", `${method} has no body.`);
  const headers = new Headers();
  const given = Object.entries(r.headers && typeof r.headers === "object" ? r.headers : {});
  if (given.length > MAX_HEADERS) throw customRefusal("bad-request", `A request carries at most ${MAX_HEADERS} headers.`);
  for (const [k, v] of given) {
    const name = k.toLowerCase();
    if (CREDENTIAL_HEADERS.includes(name) || HOP_HEADERS.has(name) || !/^[a-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(name)) continue;
    if (typeof v !== "string" || v.length > 4096 || /[\r\n\0]/.test(v)) continue;
    headers.set(name, v);
  }
  return { method, url, headers, body };
}

/**
 * A service's answer for the app: its status, the headers `keep` lets through (never Set-Cookie), and the body as
 * text, refused past MAX_ANSWER ("too-large").
 */
export async function answerOf(res: Response, keep: (name: string) => boolean, tooLarge: () => Refusal = () => customRefusal("too-large")): Promise<ConnectionAnswer> {
  const headers: Record<string, string> = {};
  for (const [name, v] of res.headers) {
    if (name !== "set-cookie" && name !== "set-cookie2" && !HOP_HEADERS.has(name) && keep(name)) headers[name] = v;
  }
  if (Number(res.headers.get("content-length")) > MAX_ANSWER) {
    await res.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  const reader = res.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_ANSWER) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      parts.push(value);
    }
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return { status: res.status, headers, body: new TextDecoder().decode(all) };
}

/** OAuth tokens as appOS keeps them (sealed in the person's account). */
export interface Tokens {
  access: string;
  /** When access ends (ms); none for tokens that don't expire. */
  expiresAt?: number;
  refresh?: string;
  refreshExpiresAt?: number;
}

/** Whether access should be refreshed before a call. */
export const needsRefresh = (t: Tokens, now = Date.now()) => t.expiresAt !== undefined && t.expiresAt - now < REFRESH_EARLY_MS;

/** Where a provider's web and API are: the real ones, or a test's mock. */
export interface Bases {
  api: string;
  web: string;
}

/** appOS's own OAuth client at a provider: its id and secret are Worker secrets. */
export interface OAuthApp {
  clientId: string;
  clientSecret: string;
  bases: Bases;
  fetch?: typeof fetch;
}

/** What the provider's Worker secrets and test switches are read from. */
export type ProviderEnv = Record<string, unknown>;

/**
 * One row of the provider table (cloud/providers.ts): everything appOS needs to connect a person to a service with
 * appOS's own OAuth client and make an app's calls there. Adding a provider is adding a row; the account, the shell's
 * routes and env.appos.connections are the same for all of them.
 */
export interface Provider {
  id: string;
  /** Its name for people: "GitHub". */
  label: string;
  /** Where its token may go: the hosts of its API. Nothing else ever gets it (withCredential). */
  hosts: readonly string[];
  /** The scopes an app may declare. */
  scopes: readonly string[];
  /** The scopes of a declaration or a decision as appOS keeps them (unknown ones dropped, implied ones added). */
  scopesOf(list: unknown): string[];
  /** The words its refusals go out with. */
  refusals: Record<RefusalCode, string>;
  /** appOS's OAuth client there, or undefined while this cloud has none. */
  app(env: ProviderEnv, f?: typeof fetch): OAuthApp | undefined;
  /** The request as appOS sends it, if `scopes` allow it; else a refusal. */
  check(request: unknown, scopes: readonly string[]): { method: string; url: URL; headers: Headers; body: string | null };
  /** Which of the answer's headers an app gets back. */
  answerHeader(name: string): boolean;
  authorizeUrl(app: OAuthApp, redirectUri: string, state: string): string;
  exchangeCode(app: OAuthApp, code: string, redirectUri: string): Promise<Tokens>;
  refreshTokens(app: OAuthApp, refresh: string): Promise<Tokens>;
  /** Ends the person's authorization of appOS's client there. Best effort. */
  revoke(app: OAuthApp, access: string): Promise<boolean>;
  /** Who the token signs in as. */
  whoIs(app: OAuthApp, access: string): Promise<{ login: string; id: number | string; avatar?: string }>;
  /** More for Settings: a link the person may need (GitHub: where to install the App). */
  extras?(env: ProviderEnv): Record<string, string>;
}

/** The scopes a call runs with: what the app declares and the person allowed it, both. */
export function grantedScopes(declared: readonly string[] | undefined, allowed: readonly string[] | undefined): string[] {
  if (!declared?.length || !allowed?.length) return [];
  return declared.filter((s) => allowed.includes(s));
}
