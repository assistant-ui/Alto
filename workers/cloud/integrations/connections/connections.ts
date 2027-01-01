// Connections: a person's accounts at other services, held by Alto
// and used by apps that never see a credential. There are two kinds:
//
// - a provider's (workers/cloud/integrations/connections/providers.ts): connected once in Settings, with scopes an app declares and the person allows.
//   GitHub (workers/cloud/integrations/connections/github.ts) is one OAuth client registered Alto-wide (githubSession); an Atmosphere account
//   (workers/cloud/integrations/connections/atproto.ts) is on a server of the person's own. The account sees one shape for both: ProviderSession.
// - a custom one: a server the person chose (an MCP server, an API), with a key they typed into Alto's own dialog or
//   a sign-in Alto ran there itself (MCP's OAuth: a public PKCE client, so there is no secret to register).
//
// Either way an app sends a request without credentials and gets the answer back. The credential is added in one
// place, `withCredential`, which refuses every host but the connection's own.
//
// This file is the rules both kinds share, with no Workers imports.

export type RefusalCode = keyof typeof CUSTOM_REFUSALS;

/** A call Alto won't make, with what the person or the app can do about it. */
export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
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

export type Refused = { refused: RefusalCode; message: string };
export type ConnectionResult = { ok: ConnectionAnswer } | Refused;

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
/** A request body an app may send, and the most of an answer Alto passes back. */
export const MAX_REQUEST_BODY = 1024 * 1024;
/** A blob an app may upload to an Atmosphere account (atproto.ts): an image, a short clip or song. */
export const MAX_BLOB = 20 * 1024 * 1024;
export const MAX_ANSWER = 8 * 1024 * 1024;
/** How long a sign-in started in Alto may take. */
export const CONNECT_TTL_MS = 10 * 60_000;
/** A token this close to its end is refreshed before a call. */
const REFRESH_EARLY_MS = 5 * 60_000;
/** How long Alto waits for the whole answer to one call through a connection. */
export const ANSWER_MS = 120_000;
/** The same for a tool call of an agent's, in a file or through a connection: agents wait longer, as its session tells them it still runs. */
export const AGENT_CALL_MS = 10 * 60_000;
/**
 * How long each request of a sign-in or its renewal may take, its answer's body too. A renewal's answer that is lost may
 * have used up the refresh token (many servers take one once), so a slow server gets a while.
 */
export const SIGN_IN_MS = 30_000;
/** The most custom connections one person keeps, and the most one file uses. */
export const MAX_CUSTOM = 200;
export const MAX_CUSTOM_PER_FILE = 50;
export const MAX_LABEL_CHARS = 60;
export const MAX_KEY_CHARS = 4096;

/** The words a custom connection's refusals go out with. A provider has its own (PROVIDER_REFUSALS). */
export const CUSTOM_REFUSALS = {
  "bad-request": "That isn't a request Alto sends for a connection.",
  "not-configured": "This Alto can't keep connections yet.",
  "not-connected": "Sign in to Alto first.",
  "not-declared": "This app doesn't declare alto.connections.custom in its manifest, so Alto keeps no connections for it.",
  ask: "The person hasn't added this connection for the app.",
  denied: "The person didn't add the connection.",
  scope: "This connection doesn't allow that.",
  reconnect: "The server no longer accepts this connection's sign-in. Add the connection again.",
  approve: "The server hasn't approved this for Alto yet.",
  "too-large": `The answer is over ${MAX_ANSWER >> 20} MB.`,
  unavailable: "The server didn't answer. Try again.",
  "no-caller": "env.alto.connections works for the person a request comes from, while it runs: there is none here (a schedule, a webhook, the open web).",
  "not-found": "No such connection for this app here: it was never added for it, or the person removed it.",
  host: "A connection's requests go only to its own server.",
} satisfies Record<string, string>;

/**
 * The words a provider's refusals go out with: what the person or the app can do about it. The cloud's provider calls
 * (workers/cloud/integrations/connections/github.ts, atproto.ts) and the shell's own refusals (workers/dashboard/src/runtime/sandbox/messages/capabilities.ts) send them.
 */
export const PROVIDER_REFUSALS: Record<"github" | "atproto", Record<RefusalCode, string>> = {
  github: {
    "bad-request": "That isn't a GitHub API request Alto sends.",
    "not-configured": "GitHub isn't set up on this Alto yet.",
    "not-connected": "Connect GitHub in Alto Settings first.",
    "not-declared": "This app doesn't declare alto.connections.github in its manifest, so Alto makes no GitHub calls for it.",
    ask: "The user hasn't allowed this app to use their GitHub yet. Ask with alto.permissions.request(\"github\").",
    denied: "GitHub is turned off for this app. The user can reset it in Alto Settings, and the app asks again.",
    scope: "This app may only read from GitHub: the user allowed it read access, or it declares only \"read\".",
    reconnect: "GitHub no longer accepts Alto's sign-in for this user. Connect GitHub again in Alto Settings.",
    approve: "GitHub hasn't approved this for Alto.",
    "too-large": `GitHub's answer is over ${MAX_ANSWER >> 20} MB.`,
    unavailable: "GitHub didn't answer. Try again.",
    "no-caller": "env.alto.github calls GitHub as the person a request comes from, while it runs: there is none here (a schedule, a webhook, the open web).",
    "not-found": "GitHub is the connection \"github\".",
    host: "GitHub's token goes only to api.github.com.",
  },
  atproto: {
    "bad-request": "That isn't a request Alto sends to an Atmosphere account.",
    "not-configured": "Atmosphere accounts connect on Alto's own https pages only.",
    "not-connected": "Connect your Atmosphere account in Alto Settings first.",
    "not-declared": "This app doesn't declare alto.connections.atproto in its manifest, so Alto makes no calls for it.",
    ask: 'The user hasn\'t allowed this app to use their Atmosphere account yet. Ask with alto.connections.connect("atproto").',
    denied: "The Atmosphere account is turned off for this app. The user can reset it in Alto Settings, and the app asks again.",
    scope: "Alto makes only the calls an app's scopes allow: createRecord, putRecord and deleteRecord (repo:), uploadBlob (blob:), and the methods it names at other services (rpc:, include:).",
    reconnect: "The Atmosphere account no longer accepts Alto's sign-in. Connect it again in Alto Settings.",
    approve: "The user's Atmosphere account hasn't approved what this app may do yet. Alto asks them to approve it; try again after.",
    "too-large": `The answer is over ${MAX_ANSWER >> 20} MB.`,
    unavailable: "The Atmosphere account's server didn't answer. Try again.",
    "no-caller": "env.alto.connections publishes as the person a request comes from, while it runs: there is none here (a schedule, a webhook, the open web).",
    "not-found": 'The Atmosphere account is the connection "atproto".',
    host: "The Atmosphere account's requests go only to its own server: connections.list() names it (url).",
  },
};

export const customRefusal = (code: RefusalCode, message = CUSTOM_REFUSALS[code]) => new Refusal(code, message);

/**
 * A `method` call that was sent, and whose answer never came, or came only in part: the time limit, a lost connection, a
 * deploy. Nobody here knows how far it got, so only a read says to try again. Every kind of connection says it this way;
 * the tables' own "unavailable" is for a sign-in, and for a call that was never sent.
 */
export const noAnswer = (method: string | undefined): Refusal =>
  new Refusal("unavailable", method === "GET" || method === "HEAD" ? "The full answer never arrived. Try again." : "The full answer never arrived. The call may have gone through: check before you try again.");

/** A refusal as a result; anything else is rethrown. */
export const asRefused = (e: unknown): Refused => {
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

/** Headers that carry who is asking: Alto's to set, never an app's. */
const CREDENTIAL_HEADERS = ["authorization", "proxy-authorization", "cookie"];
/** Headers of the connection between two machines, not of the request: Alto's own fetch sets them. */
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

/** The request as Alto sends it for a custom connection at `address`; else a refusal. */
export function checkCustomRequest(req: unknown, address: string): { method: string; url: URL; headers: Headers; body: string | null } {
  const r = req as ConnectionRequest | null;
  if (!r || typeof r !== "object" || typeof r.url !== "string") throw customRefusal("bad-request", "Send { method, url, headers?, body? }.");
  const method = (typeof r.method === "string" ? r.method : "GET").toUpperCase();
  if (!METHODS.has(method)) throw customRefusal("bad-request", `Alto doesn't send ${method} for a connection.`);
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
 * A service's answer on its way from the person's account to whoever asked it: its body still arriving. The account
 * serves all of the person's apps from one memory, so it passes bodies on and collects none; textAnswer reads one.
 */
export interface StreamedAnswer {
  /** The call's method, for noAnswer when the body is cut off. */
  method: string;
  status: number;
  headers: Record<string, string>;
  body: ReadableStream<Uint8Array> | null;
}

export type StreamedResult = { ok: StreamedAnswer } | Refused;

/**
 * A service's answer to a `method` call, to pass on: its status, the headers `keep` lets through (never Set-Cookie), and its body as it
 * arrives. One that says it is over MAX_ANSWER is refused here ("too-large"); textAnswer counts the rest.
 */
export async function answerOf(method: string, res: Response, keep: (name: string) => boolean, tooLarge: () => Refusal = () => customRefusal("too-large")): Promise<StreamedAnswer> {
  const headers: Record<string, string> = {};
  for (const [name, v] of res.headers) {
    if (name !== "set-cookie" && name !== "set-cookie2" && !HOP_HEADERS.has(name) && keep(name)) headers[name] = v;
  }
  if (Number(res.headers.get("content-length")) > MAX_ANSWER) {
    await res.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  return { method, status: res.status, headers, body: res.body };
}

/**
 * An answer's body as text, a piece at a time: next() is undefined at its end, and throws a Refusal past MAX_ANSWER
 * ("too-large", in a provider's words or a custom connection's) and when the body is cut off (noAnswer).
 */
function textOf(answer: StreamedAnswer | ConnectionAnswer, refusals: Record<RefusalCode, string>) {
  // A string: an account still on the version before bodies were passed on, for the minutes after a deploy.
  let whole = typeof answer.body === "string" ? answer.body : "";
  const reader = typeof answer.body === "string" ? undefined : answer.body?.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let ended = !reader;
  const cancel = async () => void (await reader?.cancel().catch(() => {}));
  return {
    cancel,
    async next(): Promise<string | undefined> {
      while (!ended) {
        const { done, value } = await reader!.read().catch(() => {
          throw noAnswer("method" in answer ? answer.method : undefined);
        });
        ended = done;
        size += value?.byteLength ?? 0;
        if (size > MAX_ANSWER) {
          await cancel();
          throw new Refusal("too-large", refusals["too-large"]);
        }
        const piece = decoder.decode(value, { stream: !done });
        if (piece) return piece;
      }
      const rest = whole;
      whole = "";
      return rest || undefined;
    },
  };
}

/** The answer as the app gets it, its body read whole (textOf). */
export async function textAnswer(r: StreamedResult | ConnectionResult, refusals: Record<RefusalCode, string> = CUSTOM_REFUSALS): Promise<ConnectionResult> {
  if ("refused" in r) return r;
  const pieces = textOf(r.ok, refusals);
  let body = "";
  try {
    for (let piece; (piece = await pieces.next()) !== undefined; ) body += piece;
  } catch (e) {
    return asRefused(e);
  }
  return { ok: { status: r.ok.status, headers: r.ok.headers, body } };
}

/**
 * A ConnectionAnswer as JSON, written as its body arrives, for a page: the entry it goes through serves many people from
 * one memory, so it collects none. A refusal that comes once the JSON has begun (too large, cut off) ends it there,
 * unfinished, and follows on a line of its own ({ refused, message }): no line end occurs inside JSON.stringify's
 * strings, and a page that doesn't look for it fails to parse, so half an answer never passes for a whole one.
 * readAnswer reads it. `late` hears of such a refusal.
 */
export function jsonAnswer(answer: StreamedAnswer | ConnectionAnswer, refusals: Record<RefusalCode, string> = CUSTOM_REFUSALS, late?: (code: RefusalCode) => void): ReadableStream<Uint8Array> {
  const pieces = textOf(answer, refusals);
  const utf8 = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start: (c) => c.enqueue(utf8.encode(`${JSON.stringify({ status: answer.status, headers: answer.headers }).slice(0, -1)},"body":"`)),
    async pull(c) {
      try {
        const piece = await pieces.next();
        c.enqueue(utf8.encode(piece === undefined ? '"}' : JSON.stringify(piece).slice(1, -1)));
        if (piece === undefined) c.close();
      } catch (e) {
        const r = asRefused(e);
        late?.(r.refused);
        c.enqueue(utf8.encode(`\n${JSON.stringify(r)}`));
        c.close();
      }
    },
    cancel: pieces.cancel,
  });
}

/**
 * What came back for a `method` call (as the app wrote it) that jsonAnswer answers: the answer, or the refusal it ended
 * in. It reads the response itself, which can break off after its 200: noAnswer.
 */
export async function readAnswer(res: Response, method: unknown): Promise<ConnectionResult> {
  try {
    const text = await res.text();
    const end = text.indexOf("\n");
    return end < 0 ? { ok: JSON.parse(text) as ConnectionAnswer } : (JSON.parse(text.slice(end)) as Refused);
  } catch {
    return asRefused(noAnswer(typeof method === "string" ? method.toUpperCase() : undefined));
  }
}

/** OAuth tokens as Alto keeps them (sealed in the person's account). */
export interface Tokens {
  access: string;
  /** When access ends (ms); none for tokens that don't expire. */
  expiresAt?: number;
  refresh?: string;
  refreshExpiresAt?: number;
}

/** Whether access should be refreshed before a call. */
export const needsRefresh = (t: Tokens) => t.expiresAt !== undefined && t.expiresAt - Date.now() < REFRESH_EARLY_MS;

/** Alto's own OAuth client at a provider: its id and secret are Worker secrets. */
export interface OAuthApp {
  clientId: string;
  clientSecret: string;
}

/** What the provider's Worker secrets are read from. */
export type ProviderEnv = Record<string, unknown>;

/** Who a sign-in is, as the account keeps it for Settings and for each call's check. */
export interface Who {
  login: string;
  id: number | string;
  avatar?: string;
  /** The server the person's account is on, when each person has their own (atproto: their PDS). */
  url?: string;
  /**
   * atproto: what the sign-in asked the person's server for, beyond "atproto" (the scopes of the apps they had allowed).
   * None for a sign-in from before Alto asked per app, which has "repo:*".
   */
  scopes?: string[];
}

/** A request as Alto sends it, once a provider's check allowed it. */
export interface CheckedRequest {
  method: string;
  url: URL;
  headers: Headers;
  /** Bytes for a blob (atproto's uploadBlob). */
  body: string | ArrayBuffer | null;
}

/** The two sealed rows the account keeps for a provider: the sign-in, and the sign-ins under way. */
export interface SessionStore {
  get(name: "token" | "states"): Promise<string | undefined>;
  /** What is kept now, by a mark of its own that each put() changes; undefined when nothing is. */
  row(name: "token" | "states"): string | undefined;
  /** Keeps it; with `over`, only in that row's place (row()). */
  put(name: "token" | "states", plain: string, over?: string): Promise<void>;
  delete(name: "token" | "states"): void;
}

/** One person's sign-in at a provider: all the account (workers/cloud/integrations/connections/account.ts) knows of how it signs in and sends. */
export interface ProviderSession {
  /**
   * The sign-in page, which sends the browser back to `redirectUri` with a state only finish() takes, once, for 10
   * minutes. `account` is who to sign in as, where the provider must be told (atproto: the person's handle). `scopes`:
   * what the apps the person allowed may use, for a provider whose sign-in asks for no more (atproto).
   */
  start(redirectUri: string, account: string, scopes: string[]): Promise<string>;
  /** Finishes with the query the provider sent the browser back with (code, state, iss): who signed in. */
  finish(query: URLSearchParams): Promise<Who>;
  /** One checked request, sent as the person. Throws "reconnect" when the provider no longer takes the sign-in. */
  send(request: CheckedRequest): Promise<Response>;
  /**
   * Asks the provider to end the sign-in `kept` was (the "token" row, already forgotten), until `signal` ends the wait.
   * Best effort: answers why the provider didn't confirm it, for the log and never with a token, or undefined when it
   * did (or nothing was kept).
   */
  end(kept: Promise<string | undefined>, signal: AbortSignal): Promise<string | undefined>;
}

/**
 * One row of the provider table (workers/cloud/integrations/connections/providers.ts): what an app may ask a service for, and how a person signs in
 * there. Adding a provider is adding a row; the account, the shell's routes and env.alto.connections are the same
 * for all of them.
 */
export interface Provider {
  id: string;
  /** Its name for people: "GitHub". */
  label: string;
  /** The scopes of a declaration or a decision as Alto keeps them (unknown ones dropped, implied ones added). */
  scopesOf(list: unknown): string[];
  /** The words its refusals go out with. */
  refusals: Record<RefusalCode, string>;
  /**
   * The request as Alto sends it for the person signed in as `who`, if `scopes` allow it; else a refusal. `f`: the
   * account's fetch, for a provider that reads what a scope means (atproto's permission sets).
   */
  check(request: unknown, scopes: readonly string[], who: Who, f: typeof fetch): CheckedRequest | Promise<CheckedRequest>;
  /** Which of the answer's headers an app gets back. */
  answerHeader(name: string): boolean;
  /**
   * One person's sign-in, over their account's rows, or undefined while this cloud can't sign people in there (its
   * OAuth client's secrets aren't set). `f` is the account's fetch (public https hosts only), for a provider whose
   * servers are the person's own choice.
   */
  session(store: SessionStore, env: ProviderEnv, f: typeof fetch): ProviderSession | undefined;
  /** More for Settings: a link the person may need (GitHub: where to install the App). */
  extras?(env: ProviderEnv): Record<string, string>;
}

/** The scopes a call runs with: what the app declares and the person allowed it, both. */
export function grantedScopes(declared: readonly string[] | undefined, allowed: readonly string[] | undefined): string[] {
  if (!declared?.length || !allowed?.length) return [];
  return declared.filter((s) => allowed.includes(s));
}

// --- What the account answers the shell (workers/cloud/integrations/connections/account.ts summary(); the shell reads it as is)

/** What a user decided for one app at one provider: allowed or not, and the scopes they allowed. */
export interface ConnectionPolicy {
  allowed: boolean;
  scopes: string[];
}

export interface ProviderSummary {
  /** Alto can sign people in there: it has its OAuth client, or the provider needs none. */
  configured: boolean;
  /** Who the user is connected as; null when not connected. */
  connected: (Who & { at: number }) | null;
  /** Per app DID: the user's decision. */
  apps: Record<string, ConnectionPolicy>;
  /** GitHub: where to install Alto's GitHub App on an account or organization, for its private repositories. */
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
   * The privacy policy names this record.
   */
  uses?: Record<string, ConnectionUse>;
  /** The calls through it from people who have since left its file, all together. */
  former?: number;
  /** Its server no longer took its sign-in at the last call: only its person signing in again mends that. */
  signedOut?: true;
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
