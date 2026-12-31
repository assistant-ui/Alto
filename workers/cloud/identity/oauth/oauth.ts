// Alto as an OAuth 2.1 authorization server for agents: MCP clients, CLIs and git. Pure parts:
// the metadata, client checks (Client ID Metadata Documents and dynamic registration), redirect URIs, PKCE, the
// resource a token is for, and the shapes of codes and refresh tokens. workers/cloud/identity/oauth/routes.ts wires them up; the grants
// themselves live with each file (AppRunner), so revoking one is immediate.
//
// The issuer is the dashboard's origin (the first shell origin). A token is for one file: its `resource` is a URL at
// the file's address or under it (…/<name>/mcp), and the token stays bound to that file and to the grant the person
// consented to, so a rename, a revoke or losing access ends it. A file answers at every shell origin, and a client
// names it at the one it asked; in here it is always named at the issuer (atIssuer).
import { nameKey } from "../../../../packages/protocol/src/file-names.ts";
import { cleanText } from "../../../../packages/protocol/src/shown-name.ts";
import { randomId } from "../../b64.ts";
import { cleanHandle } from "../../../../packages/protocol/src/handles.ts";
import { isPublicHost } from "../../../../packages/app-bundle/src/swbn/identity.ts";
import { fromBase64, toBase64Url } from "../../../../packages/app-bundle/src/swbn/keys.ts";
import { isRole, type Role } from "../../../../packages/protocol/src/live-workers.ts";

export const OAUTH = {
  /** Access tokens: as long as an app token. */
  accessS: 60 * 60,
  /** Refresh tokens rotate on every use; one unused this long is dead. */
  refreshS: 30 * 86400,
  /** An authorization code, once. */
  codeS: 60,
  /** An authorization request the consent page holds while the person decides. */
  requestS: 10 * 60,
  /** A Client ID Metadata Document's size, and how long the cloud keeps one. */
  clientDocBytes: 16 * 1024,
  clientDocMinS: 5 * 60,
  clientDocMaxS: 24 * 3600,
  /** Dynamic registrations per client IP per hour. */
  registrationsPerHour: 20,
  /** Redirect URIs one client lists: MCPJam's metadata document lists 18 (each of its hosts and dev ports). */
  redirectUris: 64,
  /** Grants one person holds on one file (each consent is one). */
  grantsPerUser: 20,
  /** Refresh tokens a grant remembers having rotated out (workers/cloud/files/sharing/agent-grants.ts): an hourly refresh for 30 days fits. */
  spentRefresh: 1000,
  /** The longest resource a grant is for. */
  resourceChars: 512,
  /**
   * A device authorization (RFC 8628): how long its code waits for the person, and how often its client may ask. Long
   * enough for an agent's owner to approve from their phone when they next look; the client starts again after.
   */
  deviceS: 30 * 60,
  deviceIntervalS: 5,
  /** Device authorizations started per client IP per hour. */
  devicesPerHour: 30,
} as const;

/** The device grant's type at the token endpoint (RFC 8628 §3.4). */
export const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

/** How an agent reaches a file, as the app sees it in x-alto-via. */
export type Via = "mcp" | "cli" | "git";

/** RFC 8414 metadata for the issuer `origin`. */
export function serverMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    device_authorization_endpoint: `${origin}/oauth/device_authorization`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token", DEVICE_GRANT],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

/** RFC 9728 metadata for a resource at `resource` (a URL on askedOrigin); `origin` is the issuer. Says nothing about whether a file is there. */
export function resourceMetadata(origin: string, resource: string) {
  return { resource, authorization_servers: [origin], bearer_methods_supported: ["header"] };
}

/**
 * The origin a resource and its metadata are named at to a client: the one it asked at (`at`) when that is one of
 * Alto's `origins`, else the issuer (their first).
 */
export const askedOrigin = (at: string | null, origins: readonly string[]): string => origins.find((o) => o === at) ?? origins[0] ?? "";

/** The resource_metadata URL for a resource: the well-known path inserted between its origin and its path (RFC 9728 §3.1). */
export function resourceMetadataUrl(resource: string): string {
  const u = new URL(resource);
  return `${u.origin}/.well-known/oauth-protected-resource${u.pathname === "/" ? "" : u.pathname}`;
}

// --- The resource: a URL at or under a file's address

interface ResourcePath {
  /** The address's handle. */
  handle: string;
  /** Its decoded segments after the handle: the file's folders and name, then anything under the file. */
  segments: string[];
  /**
   * The origin and path, each segment percent-encoded.
   * Grants keep "-" as is, whether the client wrote "-" or "%2D".
   */
  url: string;
}

const MAX_SEGMENTS = 80;

/**
 * The resource a client names, at the issuer: the same path when it is on another of Alto's `origins` (the issuer is the
 * first), so what is looked up, compared and kept is the same whichever address the client asked at. Anything else
 * comes back as it came, for parseResource or sessionOfResource to refuse.
 */
export function atIssuer(raw: string | null, origins: readonly string[]): string | null {
  const href = raw !== null && URL.canParse(raw) ? new URL(raw).href : "";
  const other = origins.slice(1).find((o) => href.startsWith(`${o}/`));
  return other ? `${origins[0]}${href.slice(other.length)}` : raw;
}

/**
 * Parses a resource URL on `origin`: /<handle>/<at least one segment>, no query, no fragment, no dot segments, no
 * empty segments, at most one trailing slash (dropped: …/notes/ is …/notes). Segments are compared decoded, so one
 * file's resource has one spelling (`url`). Undefined for anything else. Which file it names is the Drive's to say
 * (Drive.locate), for someone who may know.
 */
export function parseResource(raw: unknown, origin: string): ResourcePath | undefined {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > OAUTH.resourceChars) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.origin !== origin || u.username || u.password || u.search || u.hash || raw.includes("#") || raw.includes("?")) return undefined;
  return parseResourcePath(u.pathname, origin);
}

/** As parseResource, from a request's path on `origin`. */
export function parseResourcePath(pathname: string, origin: string): ResourcePath | undefined {
  const parts = (pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname).split("/");
  if (parts[0] !== "" || parts.length < 3 || parts.length > MAX_SEGMENTS + 2) return undefined;
  let decoded: string[];
  try {
    decoded = parts.slice(1).map((p) => decodeURIComponent(p));
  } catch {
    return undefined;
  }
  if (decoded.some((p) => p === "" || p === "." || p === ".." || /[\u0000-\u001f/\\]/.test(p))) return undefined;
  let handle: string;
  try {
    handle = cleanHandle(decoded[0]);
  } catch {
    return undefined;
  }
  // The handle as written must be its clean form: one spelling per address.
  if (decoded[0] !== handle) return undefined;
  const segments = decoded.slice(1);
  return { handle, segments, url: `${origin}/${[handle, ...segments].map(encodeURIComponent).join("/")}` };
}

/**
 * Whether `request` (a ResourcePath's segments, decoded) is `granted`'s resource or under it: segment by segment, so
 * a token for …/notes works at …/notes/mcp and never at …/notes-2. Names are compared as the Drive's are (nameKey).
 */
export function underResource(granted: readonly string[], request: readonly string[]): boolean {
  if (request.length < granted.length) return false;
  return granted.every((s, i) => nameKey(s) === nameKey(request[i]!));
}

/**
 * How `client` says it reaches files: only Alto's own clients (ALTO_CLIENTS) say. Another client's alto_via counts
 * for nothing, a record stored before clientFrom dropped it too: a stranger's client can't pose as Alto's CLI or git.
 */
function clientVia(client: Pick<ClientInfo, "client_id">): Via | undefined {
  return Object.hasOwn(ALTO_CLIENTS, client.client_id) ? ALTO_CLIENTS[client.client_id]!.alto_via : undefined;
}

/**
 * How the client `clientId` reaches the resource with these path segments, as the app sees it: what one of Alto's own
 * clients says, else a git resource (…/<name>.git or under it) as git and anything else as mcp. The one rule, for the
 * consent routes (viaFor) and for a stored grant as it is read (sharing/agent-grants.ts).
 */
export function grantVia(clientId: string, segments: readonly string[]): Via {
  const own = clientVia({ client_id: clientId });
  if (own) return own;
  return segments.some((s) => s.toLowerCase().endsWith(".git")) ? "git" : "mcp";
}

/**
 * What an app hears of the program behind an agent's call (x-alto-client): the name its client gave, and whether Alto
 * can say where it comes from. As in the Share sheet, only one with a metadata document of its own is; any other
 * registered itself here, under a name nobody checked. Nothing for Alto's own clients: "A command-line tool" names no agent.
 */
export function clientHeader(client: string | undefined, name: string | undefined): string | undefined {
  if (!client || !name || Object.hasOwn(ALTO_CLIENTS, client)) return undefined;
  // encodeURIComponent throws at half an emoji: a client can send one in its name, and names kept before Dec 23, 2026 were
  // cut without looking (cleanText does since).
  return `${clientDocUrl(client) ? "published" : "unverified"} ${encodeURIComponent(name.replace(/[\ud800-\udfff]/gu, ""))}`;
}

/** How `client` reaches `resource`, as the app sees it (grantVia). */
export const viaFor = (resource: ResourcePath, client: ClientInfo): Via => grantVia(client.client_id, resource.segments);

// --- Roles

const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };
/** The lower of two roles: an agent's grant never does more than its person may now. A role Alto doesn't know is refused. */
export function capRole(cap: Role, now: Role): Role {
  if (!isRole(cap) || !isRole(now)) throw new TypeError("Unknown role.");
  return RANK[cap] <= RANK[now] ? cap : now;
}

// --- Clients

/**
 * Where Alto knows a client from: "cimd", a Client ID Metadata Document on the client_id URL's own host; "dcr", it
 * registered itself here; "appos", Alto's own (ALTO_CLIENTS): its name from before the Alto rename, which grants and the
 * host kit keep, so the value stays. The client id appos-cli stays with it: grants and installed CLIs name it.
 */
export type ClientKind = "cimd" | "dcr" | "appos";

export interface ClientInfo {
  client_id: string;
  client_name: string;
  client_uri?: string;
  logo_uri?: string;
  redirect_uris: string[];
  grant_types: string[];
  kind: ClientKind;
  /**
   * A native client (application_type "native", or none given and only loopback redirect URIs): it takes a free port
   * when it runs, so a loopback redirect URI matches at any port (RFC 8252 §7.3). A web client's match exactly.
   */
  native: boolean;
  /** How this client reaches files ("mcp" when absent): Alto's own clients only (viaFor). */
  alto_via?: Via;
}

/**
 * Alto's own clients, built in with fixed ids: the consent page shows them as Alto's, and Deny returns to them. Its
 * own hosts can't publish a metadata document (clientOf) or be another client's redirect URI (authorizeRequest), and
 * its own tools don't register themselves. The git credential helper is a native client on a loopback port.
 */
export const ALTO_CLIENTS: Readonly<Record<string, ClientInfo>> = {
  "alto-git": {
    client_id: "alto-git",
    client_name: "git",
    redirect_uris: ["http://127.0.0.1/callback"],
    grant_types: ["authorization_code", "refresh_token"],
    kind: "appos",
    native: true,
    alto_via: "git",
  },
  /**
   * The git helper's id before the Alto rename: helpers from before it sign in as it, and every helper refreshes the
   * grants it holds under the id they were made for (~/.config/alto/git/), so it stays while any such grant does.
   */
  "appos-git": {
    client_id: "appos-git",
    client_name: "git",
    redirect_uris: ["http://127.0.0.1/callback"],
    grant_types: ["authorization_code", "refresh_token"],
    kind: "appos",
    native: true,
    alto_via: "git",
  },
  /**
   * An app's own command-line tool (apps/tracelake/cli/file-grant.ts signInToFile): it signs in to one
   * file with the device grant, so the person approves on Alto's page from any device, and an agent with no browser
   * or terminal can ask. It names the program and the machine as `device_name`, which the page shows as the CLI's own
   * words.
   */
  "appos-cli": {
    client_id: "appos-cli",
    client_name: "A command-line tool",
    redirect_uris: [],
    grant_types: [DEVICE_GRANT, "refresh_token"],
    kind: "appos",
    native: true,
    alto_via: "cli",
  },
};

/** Whether a client may use the device grant (RFC 8628): it says so in its grant types. Only Alto's own CLI does now. */
export const takesDeviceGrant = (client: ClientInfo) => client.grant_types.includes(DEVICE_GRANT);

// --- Device authorization (RFC 8628)

/** User codes are 8 letters from a set with no vowels (no words) and none that look alike (RFC 8628 §6.1), shown XXXX-XXXX. */
const USER_CODE_CHARS = "BCDFGHJKLMNPQRSTVWXZ";
export function newUserCode(): string {
  const out: string[] = [];
  // 256 % 20 = 16: bytes from 240 up are skipped, so every letter is equally likely.
  while (out.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 240 && out.length < 8) out.push(USER_CODE_CHARS[b % 20]!);
  return `${out.slice(0, 4).join("")}-${out.slice(4).join("")}`;
}
/** A user code as a person may type it (any case, with or without the dash or spaces): its one spelling, or undefined. */
export function cleanUserCode(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > 32) return undefined;
  const t = raw.toUpperCase().replace(/[\s-]/g, "");
  return t.length === 8 && [...t].every((c) => USER_CODE_CHARS.includes(c)) ? `${t.slice(0, 4)}-${t.slice(4)}` : undefined;
}
/** What a CLI says it is and where it runs (`device_name`): shown, never trusted. Plain text, 80 characters at most. */
export const cleanDeviceName = (v: unknown) => cleanText(v, 80);

export class OAuthError extends Error {
  readonly error: string;
  constructor(error: string, message: string) {
    super(message);
    this.error = error;
  }
}

/**
 * Whether a client_id is a Client ID Metadata Document URL: https on 443 at a public host, with a path, and no
 * query, fragment, credentials or dot segments. Answers the URL, or undefined.
 */
export function clientDocUrl(raw: unknown): URL | undefined {
  if (typeof raw !== "string" || raw.length > 512 || !raw.startsWith("https://")) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.href !== raw) return undefined;
  if (u.protocol !== "https:" || u.port !== "" || u.username || u.password || u.search || u.hash) return undefined;
  if (u.pathname === "/" || /(^|\/)\.\.?(\/|$)/.test(u.pathname)) return undefined;
  if (!isPublicHost(u.hostname)) return undefined;
  return u;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const isLoopback = (u: URL) => u.protocol === "http:" && LOOPBACK.has(u.hostname);

/**
 * A redirect URI a client may register: https, or http on a loopback host; no fragment, no credentials. Only Alto's
 * own clients return to Alto's own hosts (oauth/routes.ts authorizeRequest).
 */
function checkRedirectUri(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > 2048) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.hash || raw.includes("#") || u.username || u.password) return undefined;
  if (u.protocol === "https:") return raw;
  if (isLoopback(u)) return raw;
  return undefined;
}

/**
 * Whether `given` matches a registered redirect URI: exactly, except that for a native client a loopback one may name
 * any port (RFC 8252 §7.3, OAuth 2.1 §8.4.2: native clients take a free port when they run).
 */
export function redirectMatches(registered: readonly string[], given: unknown, native: boolean): boolean {
  if (typeof given !== "string") return false;
  if (registered.includes(given)) return true;
  if (!native) return false;
  let g: URL;
  try {
    g = new URL(given);
  } catch {
    return false;
  }
  if (!isLoopback(g) || g.hash || g.username || g.password) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return isLoopback(u) && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search;
    } catch {
      return false;
    }
  });
}

const httpsUrl = (v: unknown) => {
  if (typeof v !== "string" || v.length > 512) return undefined;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Client metadata as Alto keeps it, from a Client ID Metadata Document (kind "cimd", `id` its URL) or a dynamic
 * registration (kind "dcr"). Throws OAuthError for metadata Alto can't use: no redirect URIs, one that is neither
 * https nor loopback, a document whose token endpoint auth method isn't "none" (Alto's clients are public: PKCE is
 * their proof), or a document whose client_id isn't its own URL.
 */
export function clientFrom(meta: unknown, kind: "cimd" | "dcr", id: string): ClientInfo {
  const m = meta as Record<string, unknown> | null;
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new OAuthError("invalid_client_metadata", "Client metadata is a JSON object.");
  if (kind === "cimd" && m.client_id !== id) throw new OAuthError("invalid_client", "The client metadata document's client_id is not its own URL.");
  // A registration that asks for a client secret is registered as public, which its answer says (RFC 7591 §3.2.1): PKCE is
  // the proof either way. A metadata document is the client's own word, so one that needs a secret is refused.
  const auth = m.token_endpoint_auth_method ?? "none";
  if (auth !== "none" && kind === "cimd") throw new OAuthError("invalid_client_metadata", 'Alto takes public clients only: token_endpoint_auth_method "none", with PKCE.');
  const uris = m.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > OAUTH.redirectUris) {
    throw new OAuthError("invalid_redirect_uri", `A client lists 1 to ${OAUTH.redirectUris} redirect_uris.`);
  }
  const redirect_uris: string[] = [];
  for (const u of uris) {
    const ok = checkRedirectUri(u);
    if (!ok) throw new OAuthError("invalid_redirect_uri", "Each redirect URI is https, or http on localhost, 127.0.0.1 or [::1].");
    redirect_uris.push(ok);
  }
  const grants = Array.isArray(m.grant_types) ? m.grant_types.filter((g): g is string => typeof g === "string") : ["authorization_code"];
  if (!grants.includes("authorization_code")) throw new OAuthError("invalid_client_metadata", "Alto issues tokens through the authorization_code grant.");
  const responses = Array.isArray(m.response_types) ? m.response_types : ["code"];
  if (!responses.includes("code")) throw new OAuthError("invalid_client_metadata", 'response_types must include "code".');
  const host = kind === "cimd" ? new URL(id).hostname : undefined;
  const app = m.application_type;
  if (app !== undefined && app !== "native" && app !== "web") throw new OAuthError("invalid_client_metadata", 'application_type is "native" or "web".');
  const native = app === "native" || (app === undefined && redirect_uris.every((u) => isLoopback(new URL(u))));
  return {
    client_id: id,
    // A client with no name: the consent page asks "Allow this agent?" for it, as for a device's (authorize.tsx).
    client_name: cleanText(m.client_name, 80) ?? host ?? "An agent",
    ...(httpsUrl(m.client_uri) ? { client_uri: httpsUrl(m.client_uri) } : {}),
    ...(httpsUrl(m.logo_uri) ? { logo_uri: httpsUrl(m.logo_uri) } : {}),
    redirect_uris,
    grant_types: grants.filter((g) => g === "authorization_code" || g === "refresh_token"),
    kind,
    native,
  };
}

/** How long to keep a fetched client document: its Cache-Control max-age, within the cloud's bounds. */
export function clientDocTtl(cacheControl: string | null): number {
  const m = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl ?? "");
  const s = m ? Number(m[1]) : OAUTH.clientDocMinS;
  return Math.min(OAUTH.clientDocMaxS, Math.max(OAUTH.clientDocMinS, s)) * 1000;
}

// --- PKCE

const enc = new TextEncoder();
export const sha256B64 = async (s: string) => toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));

/** A code_challenge as RFC 7636 makes them: 43 to 128 characters of [A-Za-z0-9-._~]. S256's is always 43. */
export const isChallenge = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);


// --- Codes and refresh tokens: <kind>.<file>.<grant>.<secret>
//
// <file> names the LiveWorker (its app's DID and id), so the token endpoint knows whose runner holds the grant; the
// runner keeps only the secret's hash. Opaque to clients.

interface Secret {
  kind: "ac" | "rt";
  app: string;
  id: string;
  grant: string;
  secret: string;
}

export const newGrantId = () => randomId(12);
export const newSecret = () => randomId(32);

export function formatSecret(s: Secret): string {
  return `${s.kind}.${toBase64Url(enc.encode(`${s.app}\n${s.id}`))}.${s.grant}.${s.secret}`;
}

export function parseSecret(raw: unknown, kind: Secret["kind"]): Secret | undefined {
  if (typeof raw !== "string" || raw.length > 4096) return undefined;
  const parts = raw.split(".");
  if (parts.length !== 4 || parts[0] !== kind || !/^[A-Za-z0-9_-]{16}$/.test(parts[2]!) || !/^[A-Za-z0-9_-]{43}$/.test(parts[3]!)) return undefined;
  let file: string;
  try {
    file = new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(parts[1]!));
  } catch {
    return undefined;
  }
  const [app, id, ...extra] = file.split("\n");
  if (!app || !id || extra.length) return undefined;
  return { kind, app, id, grant: parts[2]!, secret: parts[3]! };
}

/** Where the consent page sends the person back: the client's redirect URI with the answer and this issuer (RFC 9207). */
export function redirectWith(redirectUri: string, params: Record<string, string | undefined>, issuer: string): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  u.searchParams.set("iss", issuer);
  return u.href;
}
