// Alto's OAuth endpoints, as ShellEntry serves them under /api/cloud/oauth/*. The dashboard maps
// the public ones from their RFC paths, with no session and no cookie:
//   GET  /.well-known/oauth-authorization-server      → /oauth/metadata       RFC 8414
//   GET  /.well-known/oauth-protected-resource/<path> → /oauth/resource?path=  RFC 9728, for any address
//   POST /oauth/register                              → /oauth/register       RFC 7591 (Client ID Metadata Documents first)
//   POST /oauth/token                                 → /oauth/token          authorization_code (PKCE S256), refresh_token,
//                                                                             the device grant (RFC 8628)
//   POST /oauth/device_authorization                  → /oauth/device_authorization  RFC 8628: a CLI asks for one file
//   POST /oauth/revoke                                → /oauth/revoke         RFC 7009
// and the consent page (/oauth/authorize and /oauth/device, the SPA's workers/dashboard/src/pages/authorize.tsx) calls, as the
// signed-in person:
//   POST /api/cloud/oauth/request { query }            checks the authorization request; what the page shows
//   POST /api/cloud/oauth/device { user_code }         the same for a device authorization's code
//   POST /api/cloud/oauth/decide { request, allow }     where the page sends the person back (a device: nowhere)
// and the Accounts page (the avatar's menu, Manage accounts), as the signed-in person: their agents in files, and ending one.
//   GET    /api/cloud/oauth/agents                     { agents: [{ …AgentView, app, lw, file }] }
//   DELETE /api/cloud/oauth/agents { app, lw, id }      ends one of their own
//
// A resource is a file's address, or a URL under it: its grants live on the file's runner. Or an agent session's MCP
// server (/agents/<id>/mcp, sessions/protocol.ts): its grants live on the session (AgentSession), which answers the same calls.
import type { CloudExports } from "../../platform/rpc";
import { ipKey } from "../../ip-key";
import { appRunner, appStore, keptDid, storageDid } from "../did/did-alias";
import { parseLiveWorkerId, type Role } from "../../../../packages/protocol/src/live-workers";
import {
  ALTO_CLIENTS,
  DEVICE_GRANT,
  OAUTH,
  OAuthError,
  askedOrigin,
  atIssuer,
  cleanDeviceName,
  cleanUserCode,
  sha256B64,
  takesDeviceGrant,
  clientDocTtl,
  clientDocUrl,
  clientFrom,
  formatSecret,
  isChallenge,
  isLoopback,
  newSecret,
  parseResource,
  parseResourcePath,
  parseSecret,
  redirectMatches,
  redirectWith,
  resourceMetadata,
  serverMetadata,
  viaFor,
  type ClientInfo,
  type ClientKind,
  type Via,
} from "./oauth";
import { readJson, readRequestCapped } from "../../platform/bodies";
import { fileAt } from "../../files/drive/tree";
import { CLIENT_IP_HEADER } from "../../../../packages/protocol/src/cloud-headers";
import {
  AUTHZ_REQUEST_TYPE,
  FILE_TOKEN_TYPE,
  TokenError,
  peekTokenType,
  signPlatformJwt,
  verifyFileToken,
  verifyPlatformJwt,
  type SigningKey,
  type VerifyingKey,
} from "../auth/token";
import { json } from "../../answers";
import { MEMBERS_ONLY, UNCONFIRMED_OWNER } from "../auth/auth";
import type { Standing } from "../accounts/handles";
import { DISCORD_GATE, DISCORD_REQUIRED, type DiscordAccess } from "../../integrations/discord";
import { SESSION_APP, SESSION_ID, sessionOfPath, sessionOfResource, sessionPath } from "../../agents/sessions/protocol";
import { membershipFrom, type AccountsAnswer } from "../auth/accounts-membership";

interface OAuthDeps {
  /** The issuer: the dashboard's origin (the first shell origin). */
  origin: string;
  /** Every shell origin, the issuer first: a client names a resource at the one it asked at. */
  origins: readonly string[];
  exports: CloudExports;
  keys(): Promise<{ signing: SigningKey; verifying: VerifyingKey }>;
  /** GETs a public https URL (no redirects, capped at `max` bytes), as anyone on the internet would: never an internal path. */
  fetchDoc(url: string, max: number): Promise<{ bytes: Uint8Array; cacheControl: string | null }>;
  /** Whether a host is Alto's own (the shell's, the store's, apps'): never a client's metadata document or redirect URI. */
  ownHost(host: string): boolean;
  /** The signed-in person, from the request's accounts token. */
  person(): Promise<{ sub: string; name?: string; handle?: string } | undefined>;
  log(event: string, fields: Record<string, unknown>): void;
  /** Asks accounts about a person (accounts-membership.ts); unset without the cloud's OIDC binding (wrangler dev). */
  accounts?: (user: string) => Promise<AccountsAnswer | undefined>;
  /** Whether a person is in Alto's Discord, for the Discord gate (discord.ts). */
  discord?: (user: string) => Promise<DiscordAccess>;
}

/**
 * The header the dashboard's public OAuth route (the dashboard Worker's oauth) sets on what it forwards, after its rate
 * limit. Its /api/cloud proxy builds every request's headers itself and never sets it, so registration, tokens and
 * revocation are served only through that route.
 */
export const OAUTH_FRONT = "x-alto-oauth-front";

/** OAuth's answers (RFC 6749 §5.1 asks for Pragma too). */
const ok = (body: unknown, status = 200, extra: Record<string, string> = {}) => json(body, status, { Pragma: "no-cache", ...extra });
const oauthError = (error: string, description: string, status = 400) => ok({ error, error_description: description }, status);
/** The consent page's API answers in the cloud's own { error, message } shape. */
const pageError = (error: string, message: string, status = 400, extra: Record<string, unknown> = {}) => ok({ error, message, ...extra }, status);

/** The file a request names, as a token's claims or a grant's: its app and LiveWorker id. */
async function runnerOf(exports: CloudExports, app: string, id: string) {
  // An agent session's grants: on its own object, which answers as a runner does.
  if (app === SESSION_APP) return SESSION_ID.test(id) ? { stub: exports.AgentSession.getByName(id), className: "session" } : undefined;
  const ref = parseLiveWorkerId(id);
  if (!ref || ref.host !== "cloud") return undefined;
  // Named by the DID the file's data is kept under (did-alias.ts); the runner maps the app it is asked about the same way.
  return { stub: appRunner(exports, await storageDid(exports, app), { className: ref.name, name: ref.key }), className: ref.name };
}

/** A body as text, at most `max` bytes of it, capped as it arrives (a chunked body declares no length). */
async function readText(request: Request, max: number): Promise<string | undefined> {
  const bytes = await readRequestCapped(request, max).catch(() => undefined);
  return bytes && new TextDecoder().decode(bytes);
}

/** A form body (application/x-www-form-urlencoded) with no parameter twice; undefined otherwise. */
async function form(request: Request): Promise<URLSearchParams | undefined> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) return undefined;
  const text = await readText(request, 16 * 1024);
  if (text === undefined) return undefined;
  const params = new URLSearchParams(text);
  const keys = [...params.keys()];
  return new Set(keys).size === keys.length ? params : undefined;
}

export async function oauthRoute(request: Request, path: string, deps: OAuthDeps): Promise<Response | null> {
  if (!path.startsWith("/oauth/")) return null;
  const { origin, origins, exports } = deps;
  const url = new URL(request.url);

  if (path === "/oauth/metadata" && request.method === "GET") {
    return ok(serverMetadata(origin), 200, { "Cache-Control": "public, max-age=300" });
  }
  if (path === "/oauth/resource" && request.method === "GET") {
    // Any address gets its metadata: whether a file is there is for someone who may know, after sign-in.
    const p = url.searchParams.get("path") ?? "";
    const session = sessionOfPath(p);
    if (!parseResourcePath(p, origin) && !session) return oauthError("invalid_target", "Not a file's address.", 404);
    // A session's /static is the same resource as its MCP server: one token serves both.
    // Named where it was asked for: a client checks that the resource is the URL it asked at (RFC 9728 §3.3).
    const at = askedOrigin(url.origin, origins);
    return ok(resourceMetadata(origin, `${at}${session ? sessionPath(session) : p}`), 200, { "Cache-Control": "public, max-age=300" });
  }
  // Registration, tokens and revocation come only through the public route, past its rate limit: never through
  // /api/cloud/oauth/* with a session (or an Origin a script set), which would skip it.
  const front = request.headers.get(OAUTH_FRONT) === "1" && request.headers.get(CLIENT_IP_HEADER) !== null;
  if ((path === "/oauth/register" || path === "/oauth/token" || path === "/oauth/revoke" || path === "/oauth/device_authorization") && !front) {
    return oauthError("invalid_request", "Use the OAuth endpoints in /.well-known/oauth-authorization-server.", 404);
  }
  if (path === "/oauth/register") {
    if (request.method !== "POST") return oauthError("invalid_request", "POST client metadata as JSON.", 405);
    const text = await readText(request, 16 * 1024);
    let meta: unknown;
    try {
      meta = text === undefined ? undefined : JSON.parse(text);
    } catch {
      meta = undefined;
    }
    if (meta === undefined) return oauthError("invalid_client_metadata", "Send client metadata as JSON, under 16 KB.");
    let info: ClientInfo;
    try {
      info = clientFrom(meta, "dcr", `dcr_${newSecret().slice(0, 22)}`);
    } catch (e) {
      if (e instanceof OAuthError) return oauthError(e.error, e.message);
      throw e;
    }
    const ip = ipKey(request.headers.get(CLIENT_IP_HEADER) ?? "unknown");
    if (!(await exports.OAuthClients.getByName("dcr").register(info, ip))) return oauthError("too_many_requests", "Too many registrations from here; try again in an hour.", 429);
    deps.log("oauth-register", {});
    return ok(
      {
        client_id: info.client_id,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: info.client_name,
        redirect_uris: info.redirect_uris,
        grant_types: info.grant_types,
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        ...(info.client_uri ? { client_uri: info.client_uri } : {}),
        ...(info.logo_uri ? { logo_uri: info.logo_uri } : {}),
      },
      201,
    );
  }
  if (path === "/oauth/token") {
    if (request.method !== "POST") return oauthError("invalid_request", "POST a form.", 405);
    return token(request, deps);
  }
  if (path === "/oauth/revoke") {
    if (request.method !== "POST") return oauthError("invalid_request", "POST a form.", 405);
    return revoke(request, deps);
  }
  if (path === "/oauth/device_authorization") {
    if (request.method !== "POST") return oauthError("invalid_request", "POST a form.", 405);
    return deviceAuthorization(request, deps);
  }
  if (path === "/oauth/request" || path === "/oauth/decide" || path === "/oauth/device") {
    if (request.method !== "POST") return pageError("method", "POST.", 405);
    const person = await deps.person();
    if (!person) return pageError("signed-out", "Sign in to Alto first.", 401);
    const body = ((await readJson(request, 64 * 1024)) ?? null) as Record<string, unknown> | null;
    if (path === "/oauth/device") return deviceRequest(body, person, deps);
    return path === "/oauth/request" ? authorizeRequest(body, person, deps) : decide(body, person.sub, deps);
  }
  if (path === "/oauth/agents") {
    const person = await deps.person();
    if (!person) return pageError("signed-out", "Sign in to Alto first.", 401);
    if (request.method === "GET") return fileAgents(person.sub, deps);
    if (request.method === "DELETE") return endFileAgent(((await readJson(request, 64 * 1024)) ?? null) as Record<string, unknown> | null, person.sub, deps);
    return pageError("method", "GET or DELETE.", 405);
  }
  return null;
}

/**
 * The client a client_id names: Alto's own, its metadata document (fetched, or remembered), or a registration here.
 * `person`: a signed-in person's page asks, which keeps a registration (OAuthClients.registered).
 */
async function clientOf(id: unknown, deps: OAuthDeps, person = false): Promise<ClientInfo> {
  if (typeof id !== "string" || !id) throw new OAuthError("invalid_client", "client_id is missing.");
  if (Object.hasOwn(ALTO_CLIENTS, id)) return ALTO_CLIENTS[id]!;
  const doc = clientDocUrl(id);
  if (doc) {
    // Alto's own origins never publish a client: anyone who can put a file there would borrow Alto's name.
    if (deps.ownHost(doc.hostname)) throw new OAuthError("invalid_client", "A client's metadata document can't be on Alto's own hosts.");
    const store = deps.exports.OAuthClients.getByName("cimd");
    const known = await store.document(id);
    if (known) return known;
    let fetched: { bytes: Uint8Array; cacheControl: string | null };
    try {
      fetched = await deps.fetchDoc(id, OAUTH.clientDocBytes);
    } catch (e) {
      throw new OAuthError("invalid_client", `Alto couldn't read this client's metadata document (${e instanceof Error ? e.message : String(e)}).`);
    }
    let meta: unknown;
    try {
      meta = JSON.parse(new TextDecoder().decode(fetched.bytes));
    } catch {
      throw new OAuthError("invalid_client", "This client's metadata document is not JSON.");
    }
    const info = clientFrom(meta, "cimd", id);
    await store.remember(id, info, clientDocTtl(fetched.cacheControl));
    return info;
  }
  if (id.startsWith("dcr_")) {
    const info = await deps.exports.OAuthClients.getByName("dcr").registered(id, person);
    if (info) return info;
  }
  throw new OAuthError("invalid_client", "Alto doesn't recognize the program that sent you here. Try connecting from it again.");
}

/**
 * The authorization request, checked for the consent page. Errors about the client or its redirect URI are shown on
 * the page and never sent anywhere (RFC 6749 §4.1.2.1); any other carries `redirect`, the client's redirect URI with
 * the error, for the page's "Back" button.
 */
async function authorizeRequest(body: Record<string, unknown> | null, person: { sub: string; name?: string; handle?: string }, deps: OAuthDeps): Promise<Response> {
  const { origin, exports } = deps;
  const query = typeof body?.query === "string" ? body.query.replace(/^\?/, "") : "";
  if (query.length > 8192) return pageError("invalid_request", "This authorization request is too long.");
  const q = new URLSearchParams(query);
  const keys = [...q.keys()];
  if (new Set(keys).size !== keys.length) return pageError("invalid_request", "This authorization request names a parameter twice.");
  let client: ClientInfo;
  try {
    client = await clientOf(q.get("client_id"), deps, true);
  } catch (e) {
    if (e instanceof OAuthError) return pageError(e.error, e.message);
    throw e;
  }
  const given = q.get("redirect_uri");
  const redirect = given ?? (client.redirect_uris.length === 1 ? client.redirect_uris[0] : undefined);
  if (!redirect || !redirectMatches(client.redirect_uris, redirect, client.native)) {
    return pageError("invalid_request", `${client.client_name} asked to send you back to an address it didn't register. Alto won't send you there.`);
  }
  // Only Alto's own clients return to Alto's own origins: another's "Returns to" would read as Alto itself, and its
  // code would land where anyone who can put a file there could read it.
  if (client.kind !== "appos" && deps.ownHost(new URL(redirect).hostname)) return pageError("invalid_request", "A client's redirect URI can't be on Alto's own hosts.");
  const state = q.get("state") ?? undefined;
  // A client that registered itself is nobody Alto can vouch for: its redirect URI gets a code once the person allows
  // it, never an error the page would send them to without asking (RFC 9700 §4.11.2).
  const back = (error: string, message: string) =>
    pageError(error, message, 400, client.kind !== "dcr" ? { redirect: redirectWith(redirect, { error, error_description: message, state }, origin), client: { name: client.client_name } } : {});
  if (q.get("response_type") !== "code") return back("unsupported_response_type", 'Alto answers response_type "code" only.');
  if (q.get("code_challenge_method") !== "S256" || !isChallenge(q.get("code_challenge"))) {
    return back("invalid_request", "Alto needs PKCE: a code_challenge with code_challenge_method S256.");
  }
  const named = atIssuer(q.get("resource"), deps.origins);
  const session = await sessionFor(named, person.sub, deps);
  if (session === null) return back("invalid_target", "This agent session isn't yours, or it ended.");
  if (session?.blocked) return pageError("has-agent", session.blocked, 409);
  const resource = session ? undefined : parseResource(named, origin);
  if (!session && !resource) return back("invalid_target", "Name the file as resource: its address on Alto (https://…/<handle>/<folders>/<name>), or a URL under it.");
  const found = session ?? (await fileFor(resource!, person.sub, exports));
  if (!found) return back("invalid_target", `Nothing at ${resource!.url} is shared with you.`);
  const { hit, role } = found;
  const via = session ? "mcp" : viaFor(resource!, client);
  const resUrl = session ? session.url : resource!.url;
  const request = await signRequest(deps, person, client, {
    ru: redirect,
    cc: q.get("code_challenge")!,
    ...(state !== undefined ? { st: state } : {}),
    res: resUrl,
    ...(session?.replaces && { replaces: session.replaces }),
    app: hit.app,
    lw: hit.id,
    via,
  });
  return ok({ request, client: consentClient(client, redirect), file: session ? session.view : fileView(hit, resource!), ...(session ? { session: true } : {}), role, via, user: consentUser(person) });
}

/**
 * The authorization request the consent page holds while its person decides, signed for decide: the person, the client
 * and what this kind of request adds (where the answer goes, a device, the file).
 */
async function signRequest(deps: OAuthDeps, person: { sub: string }, client: ClientInfo, claims: Record<string, unknown>, lifetimeS = OAUTH.requestS): Promise<string> {
  const { signing } = await deps.keys();
  const { token } = await signPlatformJwt(signing, AUTHZ_REQUEST_TYPE, { sub: person.sub, cid: client.client_id, cname: client.client_name, ckind: client.kind, ...claims }, lifetimeS);
  return token;
}

/** The client as the consent page shows it: who asks, and where the answer goes. */
const consentClient = (client: ClientInfo, redirect: string) => {
  const ru = new URL(redirect);
  return {
    name: client.client_name,
    kind: client.kind,
    ...(client.kind === "cimd" ? { url: client.client_id } : {}),
    redirectHost: ru.host,
    localhost: isLoopback(ru),
  };
};

/** The person as the consent page greets them. */
const consentUser = (person: { name?: string; handle?: string }) => ({ ...(person.handle ? { handle: person.handle } : {}), ...(person.name ? { name: person.name } : {}) });

type Hit = { app: string; id: string; name: string; rest: string[] };

/**
 * The agent session a resource names, when it does and it is the person's, live: as fileFor answers a file. Undefined
 * when the resource names no session; null when it names one that isn't theirs (or ended), the same for one that isn't there.
 */
async function sessionFor(raw: unknown, user: string, deps: OAuthDeps) {
  const id = sessionOfResource(raw, deps.origin);
  if (!id) return undefined;
  const v = await deps.exports.AgentSession.getByName(id).view(user).catch(() => null);
  if (!v || v.ended !== undefined) return null;
  const agent = v.agents[0];
  // Read by the person, on the consent page.
  const blocked = v.hosted ? "Alto runs this session's agent, so no other can connect. Start a new session for this one in Alto's Settings, under Agents."
    : v.agents.length > 1 ? "This session has several agents. Disconnect them on its page in Alto before you connect another." : undefined;
  if (blocked) deps.log("session-has-agent", { why: v.hosted ? "hosted" : "several" });
  return {
    hit: { app: SESSION_APP, id, name: v.name, rest: [] }, role: "owner" as const, url: v.url,
    blocked, replaces: agent?.id,
    view: {
      name: v.name, app: SESSION_APP, path: v.url, agentsOpen: v.agentsOpen === true,
      ...(agent && { agent: { name: agent.name, device: agent.device, connected: agent.connected, seen: agent.used ?? agent.at } }),
    },
  };
}

/**
 * The file a resource names, for a person who holds a role in it, and that role; undefined otherwise, the same for a
 * file that isn't there and one that isn't shared with them. Never under the platform's own names (`_…`).
 */
async function fileFor(resource: { handle: string; segments: string[] }, user: string, exports: CloudExports): Promise<{ hit: Hit; role: Role } | undefined> {
  const at = await fileAt(exports, resource.handle, resource.segments);
  if (!at || at.ref.host !== "cloud" || at.hit.rest[0]?.startsWith("_")) return undefined;
  const { hit, ref } = at;
  const role = await appStore(exports, keptDid(hit.app)).roleOf(ref.name, ref.key, user);
  return role ? { hit, role } : undefined;
}

/** The file as the consent page shows it; `under`, the path inside it the resource is limited to ("api"), when it is. */
const fileView = (hit: Hit, resource: { handle: string; url: string }) => ({
  name: hit.name,
  app: hit.app,
  path: resource.url,
  ...(hit.rest.length ? { under: hit.rest.join("/") } : {}),
});

const DEVICE_CODE = /^dc\.[A-Za-z0-9_-]{43}$/;

/**
 * POST /oauth/device_authorization (RFC 8628 §3.1): a CLI that can't take a redirect (an agent, a machine with no
 * browser) asks for one file, and gets a code for the person to approve on Alto's page from any device. Only a client
 * that takes the device grant (Alto's own CLI client), and only a file's address or a URL under it.
 */
async function deviceAuthorization(request: Request, deps: OAuthDeps): Promise<Response> {
  const { origin, exports } = deps;
  const f = await form(request);
  if (!f) return oauthError("invalid_request", "Send a form (application/x-www-form-urlencoded), each parameter once.");
  // Only Alto's own clients can take the device grant (a registered or URL client never does), so the lookup goes no
  // further: no fetch of a client's document, no row, for a request that would be refused anyway.
  const id = f.get("client_id") ?? "";
  const client: ClientInfo | undefined = Object.hasOwn(ALTO_CLIENTS, id) ? ALTO_CLIENTS[id] : undefined;
  if (!client || !takesDeviceGrant(client)) return oauthError("unauthorized_client", "This client doesn't use the device grant.");
  const named = atIssuer(f.get("resource"), deps.origins);
  const sessionId = sessionOfResource(named, origin);
  const resource = sessionId ? { url: named! } : parseResource(named, origin);
  if (!resource) return oauthError("invalid_target", "Name the file as resource: its address on Alto (https://…/<handle>/<folders>/<name>), or a URL under it.");
  const deviceCode = `dc.${newSecret()}`;
  const deviceName = cleanDeviceName(f.get("device_name"));
  const started = await exports.OAuthClients.getByName("device").startDevice(
    await sha256B64(deviceCode),
    { client: client.client_id, resource: resource.url, ...(deviceName ? { deviceName } : {}) },
    ipKey(request.headers.get(CLIENT_IP_HEADER) ?? "unknown"),
  );
  if (!started) return oauthError("too_many_requests", "Too many sign-ins started from here; try again in an hour.", 429);
  deps.log("oauth-device-start", { client: client.client_id });
  const page = `${origin}/oauth/device`;
  return ok({
    device_code: deviceCode,
    user_code: started.userCode,
    verification_uri: page,
    verification_uri_complete: `${page}?user_code=${started.userCode}`,
    expires_in: OAUTH.deviceS,
    interval: OAUTH.deviceIntervalS,
  });
}

/**
 * The device page's first call (/oauth/device?user_code=…): what the CLI asked for, as the consent page shows an
 * authorization request, signed for decide. A code that waits for no one (unknown, decided, expired) and a file not
 * shared with the person are refused alike, on the page.
 */
async function deviceRequest(body: Record<string, unknown> | null, person: { sub: string; name?: string; handle?: string }, deps: OAuthDeps): Promise<Response> {
  const { origin, exports } = deps;
  const userCode = cleanUserCode(body?.user_code);
  const waiting = userCode ? await exports.OAuthClients.getByName("device").pendingDevice(userCode) : null;
  if (!waiting) return pageError("invalid_code", "This code isn't waiting for anyone: it is mistyped, expired, or used. Start again where you got it.");
  let client: ClientInfo;
  try {
    client = await clientOf(waiting.ask.client, deps, true);
  } catch (e) {
    if (e instanceof OAuthError) return pageError(e.error, e.message);
    throw e;
  }
  const session = await sessionFor(waiting.ask.resource, person.sub, deps);
  if (session === null) return pageError("invalid_target", "This agent session isn't yours, or it ended.");
  if (session?.blocked) return pageError("has-agent", session.blocked, 409);
  const resource = session ? undefined : parseResource(waiting.ask.resource, origin);
  const found = session ?? (resource && (await fileFor(resource, person.sub, exports)));
  if (!found || (!session && !resource)) return pageError("invalid_target", `Nothing at ${waiting.ask.resource} is shared with you.`);
  const { hit, role } = found;
  const via = session ? "mcp" : viaFor(resource!, client);
  const request = await signRequest(
    deps,
    person,
    client,
    {
      dev: waiting.id,
      ...(session?.replaces && { replaces: session.replaces }),
      du: waiting.until,
      ...(waiting.ask.deviceName ? { dn: waiting.ask.deviceName } : {}),
      res: session ? session.url : resource!.url,
      app: hit.app,
      lw: hit.id,
      via,
    },
    Math.max(1, Math.min(OAUTH.requestS, Math.floor((waiting.until - Date.now()) / 1000))),
  );
  return ok({
    request,
    client: { name: client.client_name, kind: client.kind },
    ...(waiting.ask.deviceName ? { device: waiting.ask.deviceName } : {}),
    file: session ? session.view : fileView(hit, resource!),
    ...(session ? { session: true } : {}),
    role,
    via,
    user: consentUser(person),
  });
}

/**
 * The Accounts page: the person's agents in files, from the files their Workspace noted when they allowed one (decide),
 * each asked of its file now. One the file no longer holds (revoked in its Share sheet, expired, the file gone) is
 * left out and forgotten.
 */
async function fileAgents(user: string, deps: OAuthDeps): Promise<Response> {
  const ws = deps.exports.Workspace.getByName(user);
  const noted = await ws.fileAgents();
  const agents = await Promise.all(
    noted.map(async (n) => {
      const runner = await runnerOf(deps.exports, n.app, n.lw);
      const got = runner ? await runner.stub.platformAgentOf({ app: n.app, className: runner.className, user, grant: n.grant }).catch(() => undefined) : null;
      if (got === null) await ws.forgetFileAgent(n);
      return got ? { ...got, app: n.app, lw: n.lw } : undefined;
    }),
  );
  return ok({ agents: agents.filter((a) => a !== undefined).sort((a, b) => b.at - a.at) });
}

/** The Accounts page's Sign out on an agent: ends the person's own grant on that file, as the Share sheet's Revoke does. */
async function endFileAgent(body: Record<string, unknown> | null, user: string, deps: OAuthDeps): Promise<Response> {
  const str = (k: string) => (typeof body?.[k] === "string" ? (body[k] as string) : "");
  const runner = await runnerOf(deps.exports, str("app"), str("lw"));
  const ended = runner ? await runner.stub.platformAgentEnd({ app: str("app"), className: runner.className, user, grant: str("id") }) : false;
  await deps.exports.Workspace.getByName(user).forgetFileAgent({ app: str("app"), lw: str("lw"), grant: str("id") });
  return ended ? ok({ ended: str("id") }) : pageError("no-agent", "No such agent.", 404);
}

/** A client kind as an authorization request carries it (`ckind`). */
const kindOf = (v: string): ClientKind => (v === "dcr" || v === "appos" ? v : "cimd");

/** The person's answer on the consent page: where to send them back, with a code or access_denied (and iss). */
async function decide(body: Record<string, unknown> | null, user: string, deps: OAuthDeps): Promise<Response> {
  const { origin, exports } = deps;
  if (typeof body?.request !== "string" || typeof body.allow !== "boolean") return pageError("invalid_request", "Send { request, allow }.");
  const { verifying } = await deps.keys();
  let r: Record<string, unknown>;
  try {
    r = await verifyPlatformJwt(body.request, [verifying], AUTHZ_REQUEST_TYPE, OAUTH.requestS);
  } catch {
    return pageError("expired", "This authorization request has expired. Start again from the app that asked.");
  }
  if (r.sub !== user) return pageError("forbidden", "This authorization request is someone else's.", 403);
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  if (body.allow && r.replaces && body.takeOver !== true) return pageError("has-agent", "To replace this agent, choose Take over.", 409);
  const state = typeof r.st === "string" ? r.st : undefined;
  if (typeof r.dev === "string") {
    // A device sign-in (deviceRequest): nobody is sent anywhere, Allow or Deny.
    const runner = await runnerOf(exports, str("app"), str("lw"));
    if (!runner) return pageError("invalid_request", "This request names no file.");
    return decideDevice(r, runner, user, body.allow, deps);
  }
  if (!body.allow) {
    deps.log("oauth-denied", { kind: str("ckind") });
    // A self-registered client's redirect URI is unverified: Deny ends here (RFC 9700 §4.11.2).
    if (str("ckind") === "dcr") return ok({ denied: true });
    return ok({ redirect: redirectWith(str("ru"), { error: "access_denied", error_description: "The person declined.", state }, origin) });
  }
  const runner = await runnerOf(exports, str("app"), str("lw"));
  if (!runner) return pageError("invalid_request", "This authorization request names no file.");
  const made = await runner.stub.platformAgentConsent({
    app: str("app"),
    className: runner.className,
    user,
    client: str("cid"),
    name: str("cname"),
    kind: kindOf(str("ckind")),
    via: str("via") as Via,
    resource: str("res"),
    ...(str("replaces") && { replaces: str("replaces") }),
    redirect: str("ru"),
    challenge: str("cc"),
  });
  if ("error" in made && made.error === "has-agent") return pageError(made.error, made.description, 409);
  if ("error" in made) return ok({ redirect: redirectWith(str("ru"), { error: made.error, error_description: made.description, state }, origin) });
  await exports.Workspace.getByName(user).noteFileAgent({ app: str("app"), lw: str("lw"), grant: made.grant });
  const code = formatSecret({ kind: "ac", app: str("app"), id: str("lw"), grant: made.grant, secret: made.secret });
  return ok({ redirect: redirectWith(str("ru"), { code, state }, origin) });
}

/**
 * The person's answer to a device authorization (deviceRequest): Allow makes the file's grant, whose code is the
 * device code itself, then hands it to the waiting CLI; Deny tells the CLI so. Nobody is sent anywhere. A code decided
 * or expired meanwhile is refused, and the grant just made goes again.
 */
async function decideDevice(r: Record<string, unknown>, runner: NonNullable<Awaited<ReturnType<typeof runnerOf>>>, user: string, allow: boolean, deps: OAuthDeps): Promise<Response> {
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  const devices = deps.exports.OAuthClients.getByName("device");
  const gone = () => pageError("expired", "This sign-in is no longer waiting: it expired, or was answered already. Start again where you got the code.");
  if (!allow) {
    deps.log("oauth-denied", { kind: str("ckind"), device: true });
    return (await devices.decideDevice(str("dev"), null)) ? ok({ denied: true }) : gone();
  }
  const made = await runner.stub.platformAgentConsent({
    app: str("app"),
    className: runner.className,
    user,
    client: str("cid"),
    name: str("cname"),
    kind: kindOf(str("ckind")),
    via: str("via") as Via,
    resource: str("res"),
    ...(str("replaces") && { replaces: str("replaces") }),
    ...(str("dn") ? { device: str("dn") } : {}),
    // deviceRequest signed du, the code's expiry, beside dev.
    deviceCode: { hash: str("dev"), expiresAt: r.du as number },
  });
  if ("error" in made) return pageError(made.error, made.description, made.error === "has-agent" ? 409 : 403);
  if (!(await devices.decideDevice(str("dev"), { app: str("app"), lw: str("lw"), grant: made.grant }))) {
    await runner.stub.platformAgentEnd({ app: str("app"), className: runner.className, user, grant: made.grant });
    return gone();
  }
  await deps.exports.Workspace.getByName(user).noteFileAgent({ app: str("app"), lw: str("lw"), grant: made.grant });
  return ok({ allowed: true });
}

const NOT_A_MEMBER = "You are no longer an Alto member, so this agent's access ended.";
const CLOSED = "This person's Alto account is closed, so this agent's access ended.";

/** A kept membership older than this is asked about again at accounts, when the cloud can ask. */
const MEMBERSHIP_FRESH_MS = 60 * 60 * 1000;

/**
 * What membershipNow answers. "closed": accounts says the account is deleted or disabled, which ends the grant, as
 * "not-member" does (no longer a member while Alto is for members only). The others refuse for now and keep it.
 */
export type MembershipNow = Standing | "unknown" | "not-in-discord";

/**
 * Whether `user` may still use Alto. A refresh has no sign-in of its own, so this is what stops the agent of someone who
 * left. By their latest sign-in, kept in the Directory: accounts is asked again, and its answer kept, when that is over an
 * hour old (or nothing is). An account that is gone is "closed"; one whose address isn't confirmed now (it may have just
 * been changed) "unconfirmed"; and while Alto is for members only (the dashboard names the extra members, auth.ts
 * MEMBERS_ONLY), one that isn't a member by today's list "not-member". Accounts out of reach (no key yet, a failed call, an
 * answer of the wrong shape): what's kept decides, and with nothing kept it is "unknown" (an outage at accounts never ends
 * anyone's agents). While the Discord gate is on (DISCORD_GATE), someone who isn't in Alto's Discord now is "not-in-discord".
 */
export async function membershipNow(request: Request, user: string, deps: Pick<OAuthDeps, "exports" | "accounts" | "discord" | "log">): Promise<MembershipNow> {
  const now = await keptMembership(user, request.headers.get(MEMBERS_ONLY), deps);
  // The Discord gate (discord.ts), for whoever passes that: by their link, never "unknown" (a Discord outage keeps
  // what was kept).
  if (now !== "member" || request.headers.get(DISCORD_GATE) !== "1" || !deps.discord) return now;
  return (await deps.discord(user)) === "member" ? "member" : "not-in-discord";
}

async function keptMembership(user: string, members: string | null, deps: Pick<OAuthDeps, "exports" | "accounts" | "log">): Promise<Exclude<MembershipNow, "not-in-discord">> {
  const dir = deps.exports.Directory.getByName("all");
  if (deps.accounts) {
    const at = await dir.membershipAt(user);
    if (at === null || Date.now() - at > MEMBERSHIP_FRESH_MS) {
      const answer = await deps.accounts(user);
      if (answer) {
        await dir.noteMembership(user, membershipFrom(answer));
        deps.log("oauth-refresh-membership-asked", { status: answer.status });
      }
    }
  }
  // A Directory a deploy behind has no standing() for some minutes: the members' rule as it was, else unknown.
  const standing = await dir.standing(user, members).catch(async () => {
    const now = members === null ? undefined : await dir.memberNow(user, members);
    return now === undefined ? undefined : now ? "member" : "not-member";
  });
  return standing ?? "unknown";
}

const MEMBERSHIP_UNKNOWN = "Alto couldn't check your membership just now: try again in a minute.";

/** POST /oauth/token: authorization_code (PKCE S256), refresh_token and the device grant (RFC 8628), for public clients. */
async function token(request: Request, deps: OAuthDeps): Promise<Response> {
  const { origin, exports } = deps;
  const f = await form(request);
  if (!f) return oauthError("invalid_request", "Send a form (application/x-www-form-urlencoded), each parameter once.");
  const client = f.get("client_id");
  if (!client) return oauthError("invalid_client", "client_id is missing.");
  let resource: string | undefined;
  if (f.has("resource")) {
    const given = atIssuer(f.get("resource"), deps.origins);
    const r = sessionOfResource(given, origin) ? { url: given! } : parseResource(given, origin);
    if (!r) return oauthError("invalid_target", "resource is not a file's address on this Alto.");
    resource = r.url;
  }
  const grantType = f.get("grant_type");
  const kind = grantType === "authorization_code" ? "ac" : "rt";
  const named = parseSecret(f.get(kind === "ac" ? "code" : "refresh_token"), kind);
  let secret: { app: string; id: string; grant: string } | undefined;
  let answer: { user: string; role: Role; via: Via; resource: string; refresh: string } | { error: string; description: string };
  if (grantType === DEVICE_GRANT) {
    // RFC 8628 §3.4-3.5: the device code is the proof, and it waits for the person until they decide.
    const deviceCode = f.get("device_code") ?? "";
    if (!DEVICE_CODE.test(deviceCode)) return oauthError("invalid_grant", "This device code is not valid.");
    const devices = exports.OAuthClients.getByName("device");
    const deviceId = await sha256B64(deviceCode);
    const polled = await devices.pollDevice(deviceId, client);
    if (polled.state !== "approved") {
      if (polled.state === "pending") return oauthError("authorization_pending", "Waiting for the person to approve.");
      if (polled.state === "slow_down") return oauthError("slow_down", `Ask at most every ${OAUTH.deviceIntervalS} seconds.`);
      if (polled.state === "denied") return oauthError("access_denied", "The person declined.");
      return oauthError("expired_token", "This device code expired, or was used. Start again.");
    }
    const { made } = polled;
    const runner = await runnerOf(exports, made.app, made.lw);
    if (!runner) return oauthError("invalid_grant", "This device code is not valid.");
    secret = { app: made.app, id: made.lw, grant: made.grant };
    answer = await runner.stub.platformAgentRedeem({ app: made.app, className: runner.className, grant: made.grant, secret: deviceCode, client, device: true, ...(resource ? { resource } : {}) });
    // Its file is being restored: the client polls on, as while it waits for the person, and any other answer would end it.
    if ("error" in answer && answer.error === "temporarily_unavailable") {
      await devices.againDevice(deviceId);
      return oauthError("authorization_pending", answer.description);
    }
  } else if (grantType === "authorization_code") {
    const code = named;
    const runner = code && await runnerOf(exports, code.app, code.id);
    if (!code || !runner) return oauthError("invalid_grant", "This authorization code is not valid.");
    secret = code;
    answer = await runner.stub.platformAgentRedeem({
      app: code.app,
      className: runner.className,
      grant: code.grant,
      secret: code.secret,
      client,
      redirect: f.get("redirect_uri") ?? undefined,
      verifier: f.get("code_verifier") ?? undefined,
      ...(resource ? { resource } : {}),
    });
  } else if (grantType === "refresh_token") {
    const rt = named;
    const runner = rt && await runnerOf(exports, rt.app, rt.id);
    if (!rt || !runner) return oauthError("invalid_grant", "This refresh token is not valid.");
    secret = rt;
    // Membership first, before the refresh token rotates: a refusal for not knowing leaves the client's token good.
    const user = await runner.stub.platformAgentUser({ app: rt.app, className: runner.className, grant: rt.grant, secret: rt.secret, client });
    const membership = user === undefined ? "member" : await membershipNow(request, user, deps);
    if (membership === "not-member" || membership === "closed") {
      await runner.stub.platformAgentRevoke(rt.grant, client, { verified: true });
      deps.log("oauth-refresh-not-member", { closed: membership === "closed" });
      return oauthError("invalid_grant", membership === "closed" ? CLOSED : NOT_A_MEMBER);
    }
    // The Discord gate: refused while they aren't in Alto's Discord, and the grant kept, so it works again once they
    // are. As "try later": on invalid_grant a client drops its refresh token.
    if (membership === "not-in-discord") {
      deps.log("oauth-refresh-not-in-discord", {});
      return oauthError("temporarily_unavailable", DISCORD_REQUIRED, 503);
    }
    // The same for an address not confirmed now: they may have just changed it.
    if (membership === "unconfirmed") {
      deps.log("oauth-refresh-unconfirmed", {});
      return oauthError("temporarily_unavailable", UNCONFIRMED_OWNER, 503);
    }
    if (membership === "unknown") {
      deps.log("oauth-refresh-membership-unknown", {});
      return oauthError("temporarily_unavailable", MEMBERSHIP_UNKNOWN, 503);
    }
    answer = await runner.stub.platformAgentRefresh({ app: rt.app, className: runner.className, grant: rt.grant, secret: rt.secret, client, ...(resource ? { resource } : {}) });
  } else {
    return oauthError("unsupported_grant_type", "Alto takes authorization_code, refresh_token and the device grant.");
  }
  if ("error" in answer) return oauthError(answer.error, answer.description, answer.error === "has-agent" ? 409 : answer.error === "temporarily_unavailable" ? 503 : 400);
  const { signing } = await deps.keys();
  const { token: access } = await signPlatformJwt(
    signing,
    FILE_TOKEN_TYPE,
    { iss: origin, sub: answer.user, aud: answer.resource, client_id: client, role: answer.role, app: secret.app, lw: secret.id, gid: secret.grant },
    OAUTH.accessS,
  );
  deps.log("oauth-token", { grant: grantType, via: answer.via });
  return ok({
    access_token: access,
    token_type: "Bearer",
    expires_in: OAUTH.accessS,
    refresh_token: formatSecret({ kind: "rt", app: secret.app, id: secret.id, grant: secret.grant, secret: answer.refresh }),
  });
}

/** POST /oauth/revoke (RFC 7009): a refresh token or a file token ends its grant. 200 whatever it was. */
async function revoke(request: Request, deps: OAuthDeps): Promise<Response> {
  const f = await form(request);
  if (!f) return oauthError("invalid_request", "Send a form (application/x-www-form-urlencoded), each parameter once.");
  const raw = f.get("token") ?? "";
  const client = f.get("client_id") ?? "";
  if (!client) return oauthError("invalid_client", "client_id is missing.");
  // The token itself is the proof: a refresh token's secret, checked against the grant's hashes, or an access token
  // whose signature checks out. A grant id alone revokes nothing.
  let target: { app: string; id: string; grant: string; proof: { secret: string } | { verified: true } } | undefined;
  const rt = parseSecret(raw, "rt");
  if (rt) target = { app: rt.app, id: rt.id, grant: rt.grant, proof: { secret: rt.secret } };
  else if (peekTokenType(raw) === FILE_TOKEN_TYPE) {
    try {
      const c = await verifyFileToken(raw, (await deps.keys()).verifying);
      // Only this deployment's own.
      if (c.iss === deps.origin) target = { app: c.app, id: c.lw, grant: c.gid, proof: { verified: true } };
    } catch (e) {
      if (!(e instanceof TokenError)) throw e;
    }
  }
  const runner = target && await runnerOf(deps.exports, target.app, target.id);
  if (target && runner && (await runner.stub.platformAgentRevoke(target.grant, client, target.proof))) deps.log("oauth-revoke", {});
  return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}

