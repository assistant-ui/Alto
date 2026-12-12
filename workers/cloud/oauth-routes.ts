// appOS's OAuth endpoints, as ShellEntry serves them under /api/cloud/oauth/*. The dashboard maps
// the public ones from their RFC paths, with no session and no cookie:
//   GET  /.well-known/oauth-authorization-server      → /oauth/metadata       RFC 8414
//   GET  /.well-known/oauth-protected-resource/<path> → /oauth/resource?path=  RFC 9728, for any address
//   POST /oauth/register                              → /oauth/register       RFC 7591 (Client ID Metadata Documents first)
//   POST /oauth/token                                 → /oauth/token          authorization_code (PKCE S256), refresh_token,
//                                                                             the device grant (RFC 8628)
//   POST /oauth/device_authorization                  → /oauth/device_authorization  RFC 8628: a CLI asks for one file
//   POST /oauth/revoke                                → /oauth/revoke         RFC 7009
// and the consent page (/oauth/authorize and /oauth/device, the SPA's workers/dashboard/src/pages/Authorize.tsx) calls, as the
// signed-in person:
//   POST /api/cloud/oauth/request { query }            checks the authorization request; what the page shows
//   POST /api/cloud/oauth/device { user_code }         the same for a device authorization's code
//   POST /api/cloud/oauth/decide { request, allow }     where the page sends the person back (a device: nowhere)
// and Settings, Accounts, as the signed-in person: their agents in files, and ending one.
//   GET    /api/cloud/oauth/agents                     { agents: [{ …AgentView, app, lw, file }] }
//   DELETE /api/cloud/oauth/agents { app, lw, id }      ends one of their own
//
// A resource is a file's address (or a URL under it), or a person's workspace, <handle> or <handle>/mcp
// (workers/cloud/workspace.ts): its grants live in that person's Workspace rather than on a file's runner, and its tokens are
// workspace tokens (WORKSPACE_TOKEN_TYPE). Only the workspace's own person may allow an agent there.
import { liveWorkerId, parseLiveWorkerId, type Role } from "../dashboard/src/lib/live-workers/model";
import {
  APPOS_CLIENTS,
  DEVICE_GRANT,
  OAUTH,
  OAuthError,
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
import { instanceName } from "./routing";
import { WORKSPACE_SECRET_APP, parseWorkspaceResource } from "./workspace";
import {
  AUTHZ_REQUEST_TYPE,
  FILE_TOKEN_TYPE,
  TokenError,
  WORKSPACE_TOKEN_TYPE,
  peekTokenType,
  signPlatformJwt,
  verifyFileToken,
  verifyPlatformJwt,
  verifyWorkspaceToken,
  type SigningKey,
  type VerifyingKey,
} from "./token";

export interface OAuthDeps {
  /** The issuer: the dashboard's origin (the first shell origin). */
  origin: string;
  exports: any;
  keys(): Promise<{ signing: SigningKey; verifying: VerifyingKey }>;
  /** GETs a public https URL (no redirects, capped at `max` bytes), as anyone on the internet would: never an internal path. */
  fetchDoc(url: string, max: number): Promise<{ bytes: Uint8Array; cacheControl: string | null }>;
  /** Whether a host is appOS's own (the shell's, the store's, apps'): never a client's metadata document. */
  ownHost(host: string): boolean;
  /** The signed-in person, from the request's accounts token. */
  person(): Promise<{ sub: string; name?: string; handle?: string } | undefined>;
  log(event: string, fields: Record<string, unknown>): void;
}

/**
 * The header the dashboard's public OAuth route (workers/dashboard/worker.ts oauth()) sets on what it forwards, after its rate
 * limit. Its /api/cloud proxy builds every request's headers itself and never sets it, so registration, tokens and
 * revocation are served only through that route.
 */
export const OAUTH_FRONT = "x-appos-oauth-front";

const HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store", Pragma: "no-cache", "X-Content-Type-Options": "nosniff" };
const ok = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });
const oauthError = (error: string, description: string, status = 400) => ok({ error, error_description: description }, status);
/** The consent page's API answers in the cloud's own { error, message } shape. */
const pageError = (error: string, message: string, status = 400, extra: Record<string, unknown> = {}) => ok({ error, message, ...extra }, status);

/** The file a request names, as a token's claims or a grant's: its app and LiveWorker id. */
function runnerOf(exports: any, app: string, id: string) {
  const ref = parseLiveWorkerId(id);
  if (!ref || ref.host !== "cloud") return undefined;
  return { stub: exports.AppRunner.getByName(instanceName(app, { kind: "actor", className: ref.name, name: ref.key, path: "/" })), className: ref.name };
}

async function readText(request: Request, max: number): Promise<string | undefined> {
  if (Number(request.headers.get("content-length")) > max) return undefined;
  const text = await request.text();
  return text.length > max ? undefined : text;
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
  const { origin, exports } = deps;
  const url = new URL(request.url);
  const cors = { "Access-Control-Allow-Origin": "*" };

  if (path === "/oauth/metadata" && request.method === "GET") {
    return ok(serverMetadata(origin), 200, { ...cors, "Cache-Control": "public, max-age=300" });
  }
  if (path === "/oauth/resource" && request.method === "GET") {
    // Any address gets its metadata: whether a file is there is for someone who may know, after sign-in.
    const p = url.searchParams.get("path") ?? "";
    if (!parseResourcePath(p, origin) && !parseWorkspaceResource(`${origin}${p}`, origin)) return oauthError("invalid_target", "Not a file's address.", 404);
    return ok(resourceMetadata(origin, `${origin}${p}`), 200, { ...cors, "Cache-Control": "public, max-age=300" });
  }
  // Registration, tokens and revocation come only through the public route, past its rate limit: never through
  // /api/cloud/oauth/* with a session (or an Origin a script set), which would skip it.
  const front = request.headers.get(OAUTH_FRONT) === "1" && request.headers.get("x-appos-client-ip") !== null;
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
    const ip = ipKey(request.headers.get("x-appos-client-ip") ?? "unknown");
    if (!(await exports.OAuthClients.getByName("dcr").register(info, ip))) return oauthError("too_many_requests", "Too many registrations from here; try again in an hour.", 429);
    deps.log("oauth-register", { via: info.appos_via ?? null });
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
        ...(info.appos_via ? { appos_via: info.appos_via } : {}),
      },
      201,
      cors,
    );
  }
  if (path === "/oauth/token") {
    if (request.method !== "POST") return oauthError("invalid_request", "POST a form.", 405);
    return withCors(await token(request, deps), cors);
  }
  if (path === "/oauth/revoke") {
    if (request.method !== "POST") return oauthError("invalid_request", "POST a form.", 405);
    return withCors(await revoke(request, deps), cors);
  }
  if (path === "/oauth/device_authorization") {
    if (request.method !== "POST") return oauthError("invalid_request", "POST a form.", 405);
    return withCors(await deviceAuthorization(request, deps), cors);
  }
  if (path === "/oauth/request" || path === "/oauth/decide" || path === "/oauth/device") {
    if (request.method !== "POST") return pageError("method", "POST.", 405);
    const person = await deps.person();
    if (!person) return pageError("signed-out", "Sign in to appOS first.", 401);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (path === "/oauth/device") return deviceRequest(body, person, deps);
    return path === "/oauth/request" ? authorizeRequest(body, person, deps) : decide(body, person.sub, deps);
  }
  if (path === "/oauth/agents") {
    const person = await deps.person();
    if (!person) return pageError("signed-out", "Sign in to appOS first.", 401);
    if (request.method === "GET") return fileAgents(person.sub, deps);
    if (request.method === "DELETE") return endFileAgent((await request.json().catch(() => null)) as Record<string, unknown> | null, person.sub, deps);
    return pageError("method", "GET or DELETE.", 405);
  }
  return null;
}

/** Whom a rate limit counts: an IPv4 address, or an IPv6 address's /64 (one host's whole range). */
export function ipKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${full.slice(0, 4).map((g) => (g || "0").toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

function withCors(res: Response, cors: Record<string, string>) {
  for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
  return res;
}

/**
 * The client a client_id names: appOS's own, its metadata document (fetched, or remembered), or a registration here.
 * `person`: a signed-in person's page asks, which keeps a registration (OAuthClients.registered).
 */
async function clientOf(id: unknown, deps: OAuthDeps, person = false): Promise<ClientInfo> {
  if (typeof id !== "string" || !id) throw new OAuthError("invalid_client", "client_id is missing.");
  if (Object.hasOwn(APPOS_CLIENTS, id)) return APPOS_CLIENTS[id]!;
  const doc = clientDocUrl(id);
  if (doc) {
    // appOS's own origins never publish a client: anyone who can put a file there would borrow appOS's name.
    if (deps.ownHost(doc.hostname)) throw new OAuthError("invalid_client", "A client's metadata document can't be on appOS's own hosts.");
    const store = deps.exports.OAuthClients.getByName("cimd");
    const known: ClientInfo | null = await store.document(id);
    if (known) return known;
    let fetched: { bytes: Uint8Array; cacheControl: string | null };
    try {
      fetched = await deps.fetchDoc(id, OAUTH.clientDocBytes);
    } catch (e) {
      throw new OAuthError("invalid_client", `appOS couldn't read this client's metadata document (${e instanceof Error ? e.message : String(e)}).`);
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
    const info: ClientInfo | null = await deps.exports.OAuthClients.getByName("dcr").registered(id, person);
    if (info) return info;
  }
  throw new OAuthError("invalid_client", "appOS doesn't know this client: its client_id is neither appOS's own, an https URL of its metadata document, nor one appOS registered.");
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
    return pageError("invalid_request", `${client.client_name} asked to send you back to an address it didn't register. appOS won't send you there.`);
  }
  const state = q.get("state") ?? undefined;
  // A client that registered itself is nobody appOS can vouch for: its redirect URI gets a code once the person allows
  // it, never an error the page would send them to without asking (RFC 9700 §4.11.2).
  const back = (error: string, message: string) =>
    pageError(error, message, 400, client.kind !== "dcr" ? { redirect: redirectWith(redirect, { error, error_description: message, state }, origin), client: { name: client.client_name } } : {});
  if (q.get("response_type") !== "code") return back("unsupported_response_type", 'appOS answers response_type "code" only.');
  if (q.get("code_challenge_method") !== "S256" || !isChallenge(q.get("code_challenge"))) {
    return back("invalid_request", "appOS needs PKCE: a code_challenge with code_challenge_method S256.");
  }
  const workspace = parseWorkspaceResource(q.get("resource"), origin);
  if (workspace) return authorizeWorkspace(workspace, { client, redirect, state, challenge: q.get("code_challenge")!, person, back }, deps);
  const resource = parseResource(q.get("resource"), origin);
  if (!resource) return back("invalid_target", "Name the file as resource: its address on appOS (https://…/<handle>/<folders>/<name>), or a URL under it.");
  const found = await fileFor(resource, person.sub, exports);
  if (!found) return back("invalid_target", `Nothing at ${resource.url} is shared with you.`);
  const { hit, role } = found;
  const via = viaFor(resource, client.appos_via);
  const { signing } = await deps.keys();
  const { token: request } = await signPlatformJwt(
    signing,
    AUTHZ_REQUEST_TYPE,
    {
      sub: person.sub,
      cid: client.client_id,
      cname: client.client_name,
      ckind: client.kind,
      ru: redirect,
      cc: q.get("code_challenge")!,
      ...(state !== undefined ? { st: state } : {}),
      res: resource.url,
      app: hit.app,
      lw: hit.id,
      via,
    },
    OAUTH.requestS,
  );
  const ru = new URL(redirect);
  return ok({
    request,
    client: {
      id: client.client_id,
      name: client.client_name,
      kind: client.kind,
      ...(client.kind === "cimd" ? { host: new URL(client.client_id).host, url: client.client_id } : {}),
      ...(client.client_uri ? { uri: client.client_uri } : {}),
      redirectHost: ru.host,
      localhost: isLoopback(ru),
    },
    file: fileView(hit, resource),
    role,
    via,
    user: { ...(person.handle ? { handle: person.handle } : {}), ...(person.name ? { name: person.name } : {}) },
  });
}

type Hit = { app: string; id: string; name: string; rest: string[] };

/**
 * The file a resource names, for a person who holds a role in it, and that role; undefined otherwise, the same for a
 * file that isn't there and one that isn't shared with them. Never under the platform's own names (`_…`).
 */
async function fileFor(resource: { handle: string; segments: string[] }, user: string, exports: any): Promise<{ hit: Hit; role: Role } | undefined> {
  const owner: string | null = await exports.Directory.getByName("all").userOf(resource.handle);
  const hit: Hit | null = owner ? await exports.Drive.getByName(owner).locate(resource.segments) : null;
  const ref = hit ? parseLiveWorkerId(hit.id) : undefined;
  if (!hit || !ref || ref.host !== "cloud" || hit.rest[0]?.startsWith("_")) return undefined;
  const role: Role | null = await exports.AppStore.getByName(hit.app).roleOf(ref.name, ref.key, user);
  return role ? { hit, role } : undefined;
}

/** The file as the consent page shows it; `under`, the path inside it the resource is limited to ("api"), when it is. */
const fileView = (hit: Hit, resource: { handle: string; url: string }) => ({
  name: hit.name,
  app: hit.app,
  owner: resource.handle,
  path: resource.url,
  ...(hit.rest.length ? { under: hit.rest.join("/") } : {}),
});

const DEVICE_CODE = /^dc\.[A-Za-z0-9_-]{43}$/;

/**
 * POST /oauth/device_authorization (RFC 8628 §3.1): a CLI that can't take a redirect (an agent, a machine with no
 * browser) asks for one file, and gets a code for the person to approve on appOS's page from any device. Only a client
 * that takes the device grant (appOS's own CLI client), and only a file's address or a URL under it: never a workspace.
 */
async function deviceAuthorization(request: Request, deps: OAuthDeps): Promise<Response> {
  const { origin, exports } = deps;
  const f = await form(request);
  if (!f) return oauthError("invalid_request", "Send a form (application/x-www-form-urlencoded), each parameter once.");
  let client: ClientInfo;
  try {
    client = await clientOf(f.get("client_id"), deps);
  } catch (e) {
    if (e instanceof OAuthError) return oauthError(e.error, e.message, e.error === "invalid_client" ? 401 : 400);
    throw e;
  }
  if (!takesDeviceGrant(client)) return oauthError("unauthorized_client", "This client doesn't use the device grant.");
  const resource = parseResource(f.get("resource"), origin);
  if (!resource) return oauthError("invalid_target", "Name the file as resource: its address on appOS (https://…/<handle>/<folders>/<name>), or a URL under it.");
  const deviceCode = `dc.${newSecret()}`;
  const deviceName = cleanDeviceName(f.get("device_name"));
  const started: { userCode: string } | null = await exports.OAuthClients.getByName("device").startDevice(
    await sha256B64(deviceCode),
    { client: client.client_id, resource: resource.url, ...(deviceName ? { deviceName } : {}) },
    ipKey(request.headers.get("x-appos-client-ip") ?? "unknown"),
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
  const waiting: { id: string; ask: { client: string; resource: string; deviceName?: string }; until: number } | null = userCode ? await exports.OAuthClients.getByName("device").pendingDevice(userCode) : null;
  if (!waiting) return pageError("invalid_code", "This code isn't waiting for anyone: it is mistyped, expired, or used. Start again where you got it.");
  let client: ClientInfo;
  try {
    client = await clientOf(waiting.ask.client, deps, true);
  } catch (e) {
    if (e instanceof OAuthError) return pageError(e.error, e.message);
    throw e;
  }
  const resource = parseResource(waiting.ask.resource, origin);
  const found = resource && (await fileFor(resource, person.sub, exports));
  if (!resource || !found) return pageError("invalid_target", `Nothing at ${waiting.ask.resource} is shared with you.`);
  const { hit, role } = found;
  const via = viaFor(resource, client.appos_via);
  const { signing } = await deps.keys();
  const { token: request } = await signPlatformJwt(
    signing,
    AUTHZ_REQUEST_TYPE,
    {
      sub: person.sub,
      cid: client.client_id,
      cname: client.client_name,
      ckind: client.kind,
      dev: waiting.id,
      du: waiting.until,
      ...(waiting.ask.deviceName ? { dn: waiting.ask.deviceName } : {}),
      res: resource.url,
      app: hit.app,
      lw: hit.id,
      via,
    },
    Math.max(1, Math.min(OAUTH.requestS, Math.floor((waiting.until - Date.now()) / 1000))),
  );
  return ok({
    request,
    client: { id: client.client_id, name: client.client_name, kind: client.kind },
    ...(waiting.ask.deviceName ? { device: waiting.ask.deviceName } : {}),
    file: fileView(hit, resource),
    role,
    via,
    user: { ...(person.handle ? { handle: person.handle } : {}), ...(person.name ? { name: person.name } : {}) },
  });
}

/**
 * Settings, Accounts: the person's agents in files, from the files their Workspace noted when they allowed one (decide),
 * each asked of its file now. One the file no longer holds (revoked in its Share sheet, expired, the file gone) is
 * left out and forgotten.
 */
async function fileAgents(user: string, deps: OAuthDeps): Promise<Response> {
  const ws = deps.exports.Workspace.getByName(user);
  const noted: { app: string; lw: string; grant: string }[] = await ws.fileAgents();
  const agents = await Promise.all(
    noted.map(async (n) => {
      const runner = runnerOf(deps.exports, n.app, n.lw);
      const got: (Record<string, unknown> & { file: string; at: number }) | null = runner ? await runner.stub.platformAgentOf({ app: n.app, className: runner.className, user, grant: n.grant }).catch(() => undefined) : null;
      if (got === null) await ws.forgetFileAgent(n);
      return got ? { ...got, app: n.app, lw: n.lw } : undefined;
    }),
  );
  return ok({ agents: agents.filter((a) => a !== undefined).sort((a, b) => (b.at as number) - (a.at as number)) });
}

/** Settings, Accounts' Sign out on an agent: ends the person's own grant on that file, as the Share sheet's Revoke does. */
async function endFileAgent(body: Record<string, unknown> | null, user: string, deps: OAuthDeps): Promise<Response> {
  const str = (k: string) => (typeof body?.[k] === "string" ? (body[k] as string) : "");
  const runner = runnerOf(deps.exports, str("app"), str("lw"));
  const ended: boolean = runner ? await runner.stub.platformAgentEnd({ app: str("app"), className: runner.className, user, grant: str("id") }) : false;
  await deps.exports.Workspace.getByName(user).forgetFileAgent({ app: str("app"), lw: str("lw"), grant: str("id") });
  return ended ? ok({ ended: str("id") }) : pageError("no-agent", "No such agent.", 404);
}

/**
 * The authorization request for a person's workspace (workers/cloud/workspace.ts): theirs alone, so anyone else gets the same
 * refusal as for an address that isn't shared with them. An agent there reaches what they attach to it, each file with
 * its own grant; git reaches one repository, never a workspace.
 */
async function authorizeWorkspace(
  resource: { handle: string; url: string },
  r: { client: ClientInfo; redirect: string; state: string | undefined; challenge: string; person: { sub: string; name?: string; handle?: string }; back: (error: string, message: string) => Response },
  deps: OAuthDeps,
): Promise<Response> {
  const { client, person } = r;
  const owner: string | null = await deps.exports.Directory.getByName("all").userOf(resource.handle);
  if (owner !== person.sub) return r.back("invalid_target", `Nothing at ${resource.url} is shared with you.`);
  if (client.appos_via === "git") return r.back("invalid_target", "git reaches one repository, not a workspace.");
  const via: Via = client.appos_via ?? "mcp";
  const { signing } = await deps.keys();
  const { token: request } = await signPlatformJwt(
    signing,
    AUTHZ_REQUEST_TYPE,
    { sub: person.sub, cid: client.client_id, cname: client.client_name, ckind: client.kind, ru: r.redirect, cc: r.challenge, ...(r.state !== undefined ? { st: r.state } : {}), res: resource.url, ws: 1, via },
    OAUTH.requestS,
  );
  const ru = new URL(r.redirect);
  return ok({
    request,
    client: {
      id: client.client_id,
      name: client.client_name,
      kind: client.kind,
      ...(client.kind === "cimd" ? { host: new URL(client.client_id).host, url: client.client_id } : {}),
      ...(client.client_uri ? { uri: client.client_uri } : {}),
      redirectHost: ru.host,
      localhost: isLoopback(ru),
    },
    workspace: { owner: resource.handle, path: resource.url },
    role: "owner",
    via,
    user: { ...(person.handle ? { handle: person.handle } : {}), ...(person.name ? { name: person.name } : {}) },
  });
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
  const state = typeof r.st === "string" ? r.st : undefined;
  if (typeof r.dev === "string") {
    // A device sign-in (deviceRequest): nobody is sent anywhere, Allow or Deny.
    const runner = runnerOf(exports, str("app"), str("lw"));
    if (!runner) return pageError("invalid_request", "This request names no file.");
    return decideDevice(r, runner, user, body.allow, deps);
  }
  if (!body.allow) {
    deps.log("oauth-denied", { kind: str("ckind") });
    // A self-registered client's redirect URI is unverified: Deny ends here (RFC 9700 §4.11.2).
    if (str("ckind") === "dcr") return ok({ denied: true });
    return ok({ redirect: redirectWith(str("ru"), { error: "access_denied", error_description: "The person declined.", state }, origin) });
  }
  if (r.ws === 1) {
    // Their workspace (authorizeWorkspace): its grant lives in their Workspace.
    const made: { grant: string; secret: string } = await exports.Workspace.getByName(user).consent({
      user,
      client: str("cid"),
      name: str("cname"),
      kind: kindOf(str("ckind")),
      via: str("via") === "cli" ? "cli" : "mcp",
      resource: str("res"),
      redirect: str("ru"),
      challenge: str("cc"),
    });
    const code = formatSecret({ kind: "ac", app: WORKSPACE_SECRET_APP, id: user, grant: made.grant, secret: made.secret });
    return ok({ redirect: redirectWith(str("ru"), { code, state }, origin) });
  }
  const runner = runnerOf(exports, str("app"), str("lw"));
  if (!runner) return pageError("invalid_request", "This authorization request names no file.");
  const made: { grant: string; secret: string } | { error: string; description: string } = await runner.stub.platformAgentConsent({
    app: str("app"),
    className: runner.className,
    user,
    client: str("cid"),
    name: str("cname"),
    kind: kindOf(str("ckind")),
    via: str("via") as Via,
    resource: str("res"),
    redirect: str("ru"),
    challenge: str("cc"),
  });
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
async function decideDevice(r: Record<string, unknown>, runner: { stub: any; className: string }, user: string, allow: boolean, deps: OAuthDeps): Promise<Response> {
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  const devices = deps.exports.OAuthClients.getByName("device");
  const gone = () => pageError("expired", "This sign-in is no longer waiting: it expired, or was answered already. Start again where you got the code.");
  if (!allow) {
    deps.log("oauth-denied", { kind: str("ckind"), device: true });
    return (await devices.decideDevice(str("dev"), null)) ? ok({ denied: true }) : gone();
  }
  const made: { grant: string } | { error: string; description: string } = await runner.stub.platformAgentConsent({
    app: str("app"),
    className: runner.className,
    user,
    client: str("cid"),
    name: str("cname"),
    kind: kindOf(str("ckind")),
    via: str("via") as Via,
    resource: str("res"),
    ...(str("dn") ? { device: str("dn") } : {}),
    deviceCode: { hash: str("dev"), expiresAt: typeof r.du === "number" ? r.du : Date.now() + OAUTH.codeS * 1000 },
  });
  if ("error" in made) return pageError(made.error, made.description, 403);
  if (!(await devices.decideDevice(str("dev"), { app: str("app"), lw: str("lw"), grant: made.grant }))) {
    await runner.stub.platformAgentEnd({ app: str("app"), className: runner.className, user, grant: made.grant });
    return gone();
  }
  await deps.exports.Workspace.getByName(user).noteFileAgent({ app: str("app"), lw: str("lw"), grant: made.grant });
  return ok({ allowed: true });
}

/** POST /oauth/token: authorization_code (PKCE S256) and refresh_token, for public clients. */
async function token(request: Request, deps: OAuthDeps): Promise<Response> {
  const { origin, exports } = deps;
  const f = await form(request);
  if (!f) return oauthError("invalid_request", "Send a form (application/x-www-form-urlencoded), each parameter once.");
  const client = f.get("client_id");
  if (!client) return oauthError("invalid_client", "client_id is missing.");
  let resource: string | undefined;
  if (f.has("resource")) {
    const r = parseWorkspaceResource(f.get("resource"), origin) ?? parseResource(f.get("resource"), origin);
    if (!r) return oauthError("invalid_target", "resource is not a file's address on this appOS.");
    resource = r.url;
  }
  const grantType = f.get("grant_type");
  const kind = grantType === "authorization_code" ? "ac" : "rt";
  const named = parseSecret(f.get(kind === "ac" ? "code" : "refresh_token"), kind);
  if (named?.app === WORKSPACE_SECRET_APP && (grantType === "authorization_code" || grantType === "refresh_token")) {
    return workspaceToken(f, named, client, resource, deps);
  }
  let secret: { app: string; id: string; grant: string } | undefined;
  let answer: { user: string; role: Role; via: Via; resource: string; refresh?: string } | { error: string; description: string };
  if (grantType === DEVICE_GRANT) {
    // RFC 8628 §3.4-3.5: the device code is the proof, and it waits for the person until they decide.
    const deviceCode = f.get("device_code") ?? "";
    if (!DEVICE_CODE.test(deviceCode)) return oauthError("invalid_grant", "This device code is not valid.");
    const polled: import("./oauth-clients").DevicePoll = await exports.OAuthClients.getByName("device").pollDevice(await sha256B64(deviceCode), client);
    if (polled.state !== "approved") {
      if (polled.state === "pending") return oauthError("authorization_pending", "Waiting for the person to approve.");
      if (polled.state === "slow_down") return oauthError("slow_down", `Ask at most every ${OAUTH.deviceIntervalS} seconds.`);
      if (polled.state === "denied") return oauthError("access_denied", "The person declined.");
      return oauthError("expired_token", "This device code expired, or was used. Start again.");
    }
    const { made } = polled;
    const runner = runnerOf(exports, made.app, made.lw);
    if (!runner) return oauthError("invalid_grant", "This device code is not valid.");
    secret = { app: made.app, id: made.lw, grant: made.grant };
    answer = await runner.stub.platformAgentRedeem({ app: made.app, className: runner.className, grant: made.grant, secret: deviceCode, client, device: true, ...(resource ? { resource } : {}) });
  } else if (grantType === "authorization_code") {
    const code = parseSecret(f.get("code"), "ac");
    const runner = code && runnerOf(exports, code.app, code.id);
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
    const rt = parseSecret(f.get("refresh_token"), "rt");
    const runner = rt && runnerOf(exports, rt.app, rt.id);
    if (!rt || !runner) return oauthError("invalid_grant", "This refresh token is not valid.");
    secret = rt;
    answer = await runner.stub.platformAgentRefresh({ app: rt.app, className: runner.className, grant: rt.grant, secret: rt.secret, client, ...(resource ? { resource } : {}) });
  } else {
    return oauthError("unsupported_grant_type", "appOS takes authorization_code, refresh_token and the device grant.");
  }
  if ("error" in answer) return oauthError(answer.error, answer.description);
  const { signing } = await deps.keys();
  const { token: access } = await signPlatformJwt(
    signing,
    FILE_TOKEN_TYPE,
    { iss: origin, sub: answer.user, aud: answer.resource, client_id: client, via: answer.via, role: answer.role, app: secret.app, lw: secret.id, gid: secret.grant },
    OAUTH.accessS,
  );
  deps.log("oauth-token", { grant: grantType, via: answer.via });
  return ok({
    access_token: access,
    token_type: "Bearer",
    expires_in: OAUTH.accessS,
    ...(answer.refresh ? { refresh_token: formatSecret({ kind: "rt", app: secret.app, id: secret.id, grant: secret.grant, secret: answer.refresh }) } : {}),
  });
}

/**
 * The token endpoint for a workspace's code or refresh token (workers/cloud/workspace.ts): its grant is in the person's
 * Workspace, and the access token is a workspace token, for that person, that client and the resource they allowed.
 */
async function workspaceToken(f: URLSearchParams, secret: { kind: "ac" | "rt"; id: string; grant: string; secret: string }, client: string, resource: string | undefined, deps: OAuthDeps): Promise<Response> {
  const ws = deps.exports.Workspace.getByName(secret.id);
  const answer: { user: string; via: "mcp" | "cli"; resource: string; refresh: string } | { error: string; description: string } =
    secret.kind === "ac"
      ? await ws.redeem({ grant: secret.grant, secret: secret.secret, client, redirect: f.get("redirect_uri") ?? undefined, verifier: f.get("code_verifier") ?? undefined, ...(resource ? { resource } : {}) })
      : await ws.refresh({ grant: secret.grant, secret: secret.secret, client, ...(resource ? { resource } : {}) });
  if ("error" in answer) return oauthError(answer.error, answer.description);
  // The person the grant is for owns the Workspace it was found in: one person's code never names another's.
  if (answer.user !== secret.id) return oauthError("invalid_grant", "This grant is not valid.");
  const { signing } = await deps.keys();
  const { token: access } = await signPlatformJwt(
    signing,
    WORKSPACE_TOKEN_TYPE,
    { iss: deps.origin, sub: answer.user, aud: answer.resource, client_id: client, via: answer.via, gid: secret.grant },
    OAUTH.accessS,
  );
  deps.log("oauth-token", { grant: secret.kind === "ac" ? "authorization_code" : "refresh_token", via: answer.via, workspace: true });
  return ok({
    access_token: access,
    token_type: "Bearer",
    expires_in: OAUTH.accessS,
    refresh_token: formatSecret({ kind: "rt", app: WORKSPACE_SECRET_APP, id: secret.id, grant: secret.grant, secret: answer.refresh }),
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
  else if (peekTokenType(raw) === WORKSPACE_TOKEN_TYPE) {
    try {
      const c = await verifyWorkspaceToken(raw, [(await deps.keys()).verifying], OAUTH.accessS);
      if (c.iss === deps.origin) target = { app: WORKSPACE_SECRET_APP, id: c.sub, grant: c.gid, proof: { verified: true } };
    } catch (e) {
      if (!(e instanceof TokenError)) throw e;
    }
  } else if (peekTokenType(raw) === FILE_TOKEN_TYPE) {
    try {
      const c = await verifyFileToken(raw, [(await deps.keys()).verifying], OAUTH.accessS);
      // Only this deployment's own.
      if (c.iss === deps.origin) target = { app: c.app, id: c.lw, grant: c.gid, proof: { verified: true } };
    } catch (e) {
      if (!(e instanceof TokenError)) throw e;
    }
  }
  if (target?.app === WORKSPACE_SECRET_APP) {
    if (await deps.exports.Workspace.getByName(target.id).revokeWith(target.grant, client, target.proof)) deps.log("oauth-revoke", { workspace: true });
    return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
  }
  const runner = target && runnerOf(deps.exports, target.app, target.id);
  if (target && runner && (await runner.stub.platformAgentRevoke(target.grant, client, target.proof))) deps.log("oauth-revoke", {});
  return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}

export { liveWorkerId };
