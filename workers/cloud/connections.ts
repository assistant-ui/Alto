// Connections (apps/examples/gallery/docs/01-spec/10-connections.md): a person's accounts at other services, held by appOS
// and used by apps that never see a credential. There are two kinds:
//
// - a provider's (workers/cloud/providers.ts): connected once in Settings, with scopes an app declares and the person allows.
//   GitHub (workers/cloud/github.ts) is one OAuth client registered appOS-wide (githubSession); an Atmosphere account
//   (workers/cloud/atproto.ts) is on a server of the person's own. The account sees one shape for both: ProviderSession.
// - a custom one: a server the person chose (an MCP server, an API), with a key they typed into appOS's own dialog or
//   a sign-in appOS ran there itself (MCP's OAuth: a public PKCE client, so there is no secret to register).
//
// Either way an app sends a request without credentials and gets the answer back. The credential is added in one
// place, `withCredential`, which refuses every host but the connection's own.
//
// This file is the rules both kinds share, with no Workers imports.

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
interface ConnectionRequest {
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
  /** "github", "atproto", or "custom". */
  provider: string;
  /** Who it is connected as (a provider), or the name the person gave it. */
  label: string;
  /** The scopes this app may use (a provider's); none for a custom connection. */
  scopes: string[];
  /** A custom connection's address, or the server a provider's account is on (atproto: the person's PDS). */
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
const REFRESH_EARLY_MS = 5 * 60_000;
/** How long appOS waits for a custom connection's whole answer. */
export const CUSTOM_ANSWER_MS = 120_000;
/** The most custom connections one person keeps, and the most one file uses. */
export const MAX_CUSTOM = 200;
export const MAX_CUSTOM_PER_FILE = 50;
export const MAX_LABEL_CHARS = 60;
export const MAX_KEY_CHARS = 4096;

/** The words a custom connection's refusals go out with. A provider has its own (PROVIDER_REFUSALS). */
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

/**
 * The words a provider's refusals go out with: what the person or the app can do about it. The cloud's provider calls
 * (workers/cloud/github.ts, atproto.ts) and the shell's own refusals (workers/dashboard/src/lib/sandbox.ts) send them.
 */
export const PROVIDER_REFUSALS: Record<"google" | "github" | "atproto", Record<RefusalCode, string>> = {
  google: {
    "bad-request": "That isn't a supported Google read.",
    "not-configured": "Set up Google in Settings → Connections.",
    "not-connected": "Connect Google in Settings → Connections.",
    "not-declared": "This app doesn't declare Google access.",
    ask: "Allow this app to read from Google first.",
    denied: "Google access is off for this app. Reset it in App permissions.",
    scope: "Reconnect Google with the required read access in Settings → Connections.",
    reconnect: "Google no longer accepts this sign-in. Reconnect in Settings → Connections.",
    "too-large": "Google's answer exceeds 8 MB.",
    unavailable: "Google didn't answer. Try again.",
    "no-caller": "Only the file owner's Mail or Calendar backend can read Google.",
    "not-found": "No such Google connection.",
    host: "This connection only reads Gmail and Google Calendar.",
  },
  github: {
    "bad-request": "That isn't a GitHub API request appOS sends.",
    "not-configured": "GitHub isn't set up on this appOS yet.",
    "not-connected": "Connect GitHub in appOS Settings first.",
    "not-declared": "This app doesn't declare appos.connections.github in its manifest, so appOS makes no GitHub calls for it.",
    ask: "The user hasn't allowed this app to use their GitHub yet. Ask with appos.permissions.request(\"github\").",
    denied: "GitHub is turned off for this app. The user can reset it in appOS Settings, and the app asks again.",
    scope: "This app may only read from GitHub: the user allowed it read access, or it declares only \"read\".",
    reconnect: "GitHub no longer accepts appOS's sign-in for this user. Connect GitHub again in appOS Settings.",
    "too-large": `GitHub's answer is over ${MAX_ANSWER >> 20} MB.`,
    unavailable: "GitHub didn't answer. Try again.",
    "no-caller": "env.appos.github calls GitHub as the person a request comes from, while it runs: there is none here (a schedule, a webhook, the open web).",
    "not-found": "GitHub is the connection \"github\".",
    host: "GitHub's token goes only to api.github.com.",
  },
  atproto: {
    "bad-request": "That isn't a request appOS sends to an Atmosphere account.",
    "not-configured": "Atmosphere accounts connect on appOS's own https pages only.",
    "not-connected": "Connect your Atmosphere account in appOS Settings first.",
    "not-declared": "This app doesn't declare appos.connections.atproto in its manifest, so appOS publishes nothing for it.",
    ask: 'The user hasn\'t allowed this app to publish to their Atmosphere account yet. Ask with appos.permissions.request("atproto").',
    denied: "The Atmosphere account is turned off for this app. The user can reset it in appOS Settings, and the app asks again.",
    scope: "appOS only publishes for apps: createRecord, putRecord and deleteRecord, in a collection the app declares and the user allowed.",
    reconnect: "The Atmosphere account no longer accepts appOS's sign-in. Connect it again in appOS Settings.",
    "too-large": `The answer is over ${MAX_ANSWER >> 20} MB.`,
    unavailable: "The Atmosphere account's server didn't answer. Try again.",
    "no-caller": "env.appos.connections publishes as the person a request comes from, while it runs: there is none here (a schedule, a webhook, the open web).",
    "not-found": 'The Atmosphere account is the connection "atproto".',
    host: "The Atmosphere account's requests go only to its own server: connections.list() names it (url).",
  },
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

/**
 * Where a custom connection's key may go: its address's host, under the folder of its address's path (address
 * https://h/team/mcp: https://h/team/…). A key for one tenant's path on a shared host never reaches another's.
 */
function underAddress(url: URL, address: string): boolean {
  const base = parseCustomUrl(address);
  if (!base || url.hostname !== base.hostname) return false;
  // Encoded dots and slashes a server might decode into another folder.
  if (/%2e|%2f|%5c/i.test(url.pathname)) return false;
  return url.pathname.startsWith(base.pathname.slice(0, base.pathname.lastIndexOf("/") + 1));
}

/** The request as appOS sends it for a custom connection at `address`; else a refusal. */
export function checkCustomRequest(req: unknown, address: string): { method: string; url: URL; headers: Headers; body: string | null } {
  const r = req as ConnectionRequest | null;
  if (!r || typeof r !== "object" || typeof r.url !== "string") throw customRefusal("bad-request", "Send { method, url, headers?, body? }.");
  const method = (typeof r.method === "string" ? r.method : "GET").toUpperCase();
  if (!METHODS.has(method)) throw customRefusal("bad-request", `appOS doesn't send ${method} for a connection.`);
  const url = parseCustomUrl(r.url);
  if (!url) throw customRefusal("bad-request", "url is a full https URL on the connection's server.");
  if (!underAddress(url, address)) {
    const base = new URL(address);
    throw customRefusal("host", `This connection's requests go only under ${base.origin}${base.pathname.slice(0, base.pathname.lastIndexOf("/") + 1)}.`);
  }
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
export const needsRefresh = (t: Tokens) => t.expiresAt !== undefined && t.expiresAt - Date.now() < REFRESH_EARLY_MS;

/** appOS's own OAuth client at a provider: its id and secret are Worker secrets. */
export interface OAuthApp {
  clientId: string;
  clientSecret: string;
}

/** What the provider's Worker secrets are read from. */
export type ProviderEnv = Record<string, unknown>;

/** The services selected in Settings and an optional personal Google OAuth client. */
export interface GoogleOptions {
  scopes: string[];
  client?: { id: string; secret: string };
}

/** Who a sign-in is, as the account keeps it for Settings and for each call's check. */
export interface Who {
  scopes?: string[];
  ownClient?: boolean;
  login: string;
  id: number | string;
  avatar?: string;
  /** The server the person's account is on, when each person has their own (atproto: their PDS). */
  url?: string;
}

/** A request as appOS sends it, once a provider's check allowed it. */
export interface CheckedRequest {
  method: string;
  url: URL;
  headers: Headers;
  body: string | null;
}

/** The two sealed rows the account keeps for a provider: the sign-in, and the sign-ins under way. */
export interface SessionStore {
  get(name: "token" | "states"): Promise<string | undefined>;
  put(name: "token" | "states", plain: string, current?: () => boolean): Promise<void>;
  delete(name: "token" | "states"): void;
}

/** One person's sign-in at a provider: all the account (workers/cloud/connections-account.ts) knows of how it signs in and sends. */
export interface ProviderSession {
  /**
   * The sign-in page, which sends the browser back to `redirectUri` with a state only finish() takes, once, for 10
   * minutes. `account` is who to sign in as, where the provider must be told (atproto: the person's handle).
   */
  start(redirectUri: string, account: string, options?: GoogleOptions): Promise<string>;
  /** Finishes with the query the provider sent the browser back with (code, state, iss): who signed in. */
  finish(query: URLSearchParams): Promise<Who>;
  /** One checked request, sent as the person. Throws "reconnect" when the provider no longer takes the sign-in. */
  send(request: CheckedRequest): Promise<Response>;
  /** Ends the sign-in at the provider. Best effort. */
  end(): Promise<boolean>;
}

/**
 * One row of the provider table (workers/cloud/providers.ts): what an app may ask a service for, and how a person signs in
 * there. Adding a provider is adding a row; the account, the shell's routes and env.appos.connections are the same
 * for all of them.
 */
export interface Provider {
  id: string;
  /** Its name for people: "GitHub". */
  label: string;
  /** The scopes of a declaration or a decision as appOS keeps them (unknown ones dropped, implied ones added). */
  scopesOf(list: unknown): string[];
  /** The words its refusals go out with. */
  refusals: Record<RefusalCode, string>;
  /** The request as appOS sends it for the person signed in as `who`, if `scopes` allow it; else a refusal. */
  check(request: unknown, scopes: readonly string[], who: Who): CheckedRequest;
  /** Which of the answer's headers an app gets back. */
  answerHeader(name: string): boolean;
  /**
   * One person's sign-in, over their account's rows, or undefined while this cloud can't sign people in there (its
   * OAuth client's secrets aren't set). `f` is the account's fetch (public https hosts only), for a provider whose
   * servers are the person's own choice.
   */
  session(store: SessionStore, env: ProviderEnv, f: typeof fetch): ProviderSession | undefined;
  /** More for Settings: a link the person may need (GitHub: where to install the App). */
  extras?(env: ProviderEnv): { install?: string; managed?: boolean };
}

/** The scopes a call runs with: what the app declares and the person allowed it, both. */
export function grantedScopes(declared: readonly string[] | undefined, allowed: readonly string[] | undefined): string[] {
  if (!declared?.length || !allowed?.length) return [];
  return declared.filter((s) => allowed.includes(s));
}

// --- What the account answers the shell (workers/cloud/connections-account.ts summary(); the shell reads it as is)

/** What a user decided for one app at one provider: allowed or not, and the scopes they allowed. */
export interface ConnectionPolicy {
  /** Google decisions are valid only for the connection shown when the prompt opened. */
  connectedAt?: number;
  allowed: boolean;
  scopes: string[];
}

export interface ProviderSummary {
  /** appOS can sign people in there: it has its OAuth client, or the provider needs none. */
  configured: boolean;
  managed?: boolean;
  /** Who the user is connected as; null when not connected. */
  connected: (Who & { at: number }) | null;
  /** Per app DID: the user's decision. */
  apps: Record<string, ConnectionPolicy>;
  /** GitHub: where to install appOS's GitHub App on an account or organization, for its private repositories. */
  install?: string;
}

/** A custom connection as Settings shows it: never its key or tokens. */
export interface CustomSummary {
  id: string;
  label: string;
  url: string;
  /** How it signs in: a key the person typed, a sign-in at the server (MCP's OAuth), or nothing. */
  auth: "none" | "key" | "oauth";
  /** The app it was added for, and the file whose LiveWorker may use it, if one. */
  app: string;
  liveWorker?: string;
  at: number;
  /**
   * One added for a file: who of its members now has called through it from there, by user id (#noteUse). Only its
   * adder sees this. Someone who left the file is in it no more: their calls count in `former`, and nothing else of them.
   */
  uses?: Record<string, ConnectionUse>;
  /** The calls through it from people who have since left its file, all together. */
  former?: number;
}

/** One person's calls through a connection someone added for a file they write to. */
export interface ConnectionUse {
  /** Their name in the file when they last called, if they have one. */
  name?: string;
  calls: number;
  /** Their last call (epoch ms). */
  last: number;
}

/**
 * A custom connection someone else added for a file of this person's: the file's owner sees it in Settings and can
 * take it off the file. The credential is the other person's, in their account.
 */
export interface SharedSummary {
  id: string;
  label: string;
  url: string;
  app: string;
  liveWorker: string;
  /** Who added it (a user id). */
  by: string;
  at: number;
}

export interface ConnectionsSummary {
  providers: Record<string, ProviderSummary>;
  custom: CustomSummary[];
  /** Connections other people added for files this person owns. */
  shared: SharedSummary[];
}
