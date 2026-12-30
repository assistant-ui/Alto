import type { CloudExports } from "./platform/rpc";
import { appRunner, keptDid } from "./identity/did/did-alias";
import { parseDid } from "../../packages/app-bundle/src/swbn/identity";
import { API_PREFIX, BEARER_PROTOCOL, DPOP_PROTOCOL, type InstanceTarget } from "./routing";
import { askedOrigin, parseResource, parseResourcePath, resourceMetadataUrl, underResource } from "./identity/oauth/oauth";
import { toRunner } from "./runtime/runner/runner-reset";
import { readRequestCapped } from "./platform/bodies";
import { fileAt } from "./files/drive/tree";
import { parseGitAddress } from "../../packages/protocol/src/address";
import { ASKED_ORIGIN_HEADER } from "../../packages/protocol/src/cloud-headers";
import { SIG_PARAM, canonicalPath, checkSig, sealAnswer, signedAnswer } from "./identity/auth/signed-url";
import { FILE_TOKEN_TYPE, TOKEN_ISSUER, TokenError, carriesPlatformToken, peekTokenType, verifyFileToken } from "./identity/auth/token";
import { NO_STORE, fail } from "./answers";
import { AGENT_REFUSED } from "./names";
import { type Call, appHeaders, safeDecode, withoutPlatformHeaders } from "./runtime/requests";
import { type Env, LIMITS, shellOrigins } from "./platform/config";
import { platformKeys, urlKey } from "./identity/keys";

type Entry = { ctx: { exports: CloudExports } };

/**
 * A file's address, refused (atAddress): the one answer for an address that names nothing and for every
 * refusal of one that does, so nobody learns a file is there. Its challenge names the resource's metadata (RFC 9728),
 * from the path alone, at `origin` (askedOrigin): Alto's OAuth server for an agent. At git's routes the resource is the
 * repository (…/<name>.git), and a Basic challenge follows, so git asks for a password: an Alto token, or one from
 * the file's app for a file its owner opened to the web. `invalid` says a token came and wasn't good here.
 */
function nothingAtAddress(origin: string, pathname: string, invalid = false): Response {
  const git = parseGitAddress(pathname);
  const resource = git ? pathname.slice(0, -git.route.length) : pathname;
  const headers = new Headers({ "Content-Type": git ? "text/plain; charset=utf-8" : "application/json", ...NO_STORE });
  headers.append("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadataUrl(`${origin}${resource}`)}"${invalid ? ', error="invalid_token"' : ""}`);
  if (git) headers.append("WWW-Authenticate", 'Basic realm="Alto", charset="UTF-8"');
  const body = git
    ? "Nothing here, or not for you. Git asks for a password: give it an Alto token for this repository, or an access token from the file's app.\n"
    : JSON.stringify({ error: invalid ? "invalid_token" : "signed-out", message: "Nothing here, or not for you. Sign in through Alto (the resource metadata in WWW-Authenticate) for a token for this address." });
  return new Response(body, { status: 401, headers });
}

/** Requests at an address whose bodies the runner reads. leaving skips them. */
const streamedOn = new WeakSet<Request>();

export function wasStreamed(request: Request): boolean {
  return streamedOn.has(request);
}

/**
 * What an Authorization header carries at a file's address. Only one well-formed credential counts as a sign-in: an
 * Alto file token as `Bearer <token>` or as git's Basic password or user (`alto git-credential`). Any other bearer is
 * "refused", and so is anything that carries one of Alto's tokens or an accounts one, however it is written
 * (another scheme, a tab, two headers joined, `Bearer <token>` as a Basic password, base64url: jwtsIn),
 * since the rest (undefined: an app's own Basic login, Forge's git tokens) reaches an app its owner opened to
 * the web as it came. `issuers`: whose JWTs are the platform's (isPlatformJwt).
 */
function credentialOf(auth: string | null, issuers: ReadonlySet<string>): { kind: "alto"; token: string } | { kind: "refused" } | undefined {
  if (auth === null) return undefined;
  const one = /^([A-Za-z]+) ([^\s,]+)$/.exec(auth);
  const scheme = one?.[1]!.toLowerCase();
  const signIn = (token: string) => (peekTokenType(token) === FILE_TOKEN_TYPE ? ({ kind: "alto", token } as const) : undefined);
  if (one && scheme === "bearer") {
    const value = one[2]!;
    const known = signIn(value);
    if (known) return known;
  } else if (one && scheme === "basic") {
    let decoded: string | undefined;
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(one[2]!), (c) => c.charCodeAt(0)));
    } catch {
      decoded = undefined;
    }
    const colon = decoded?.indexOf(":") ?? -1;
    if (decoded !== undefined && colon >= 0) {
      const [user, password] = [decoded.slice(0, colon), decoded.slice(colon + 1)];
      // The token is one of the two, whole; the other carries none of Alto's.
      for (const [token, rest] of [
        [password, user],
        [user, password],
      ]) {
        const known = signIn(token!);
        if (known && !carriesPlatformToken(rest!, issuers)) return known;
      }
    }
  }
  // A platform token here, or any other bearer, is never an app's: the open web's sign-in is git's Basic.
  if (carriesPlatformToken(auth, issuers) || /^\s*bearer\b/i.test(auth)) return { kind: "refused" };
  return undefined;
}

/**
 * Whether anything else a request at an address carries, which app code would see (its query, its headers but
 * Authorization, which credentialOf reads), holds one of Alto's tokens or an accounts one.
 */
function carriesPlatformElsewhere(request: Request, url: URL, issuers: ReadonlySet<string>): boolean {
  if (url.search && carriesPlatformToken(safeDecode(url.search), issuers)) return true;
  for (const [k, v] of url.searchParams) if (carriesPlatformToken(`${k} ${v}`, issuers)) return true;
  for (const [k, v] of request.headers) if (k.toLowerCase() !== "authorization" && carriesPlatformToken(v, issuers)) return true;
  return false;
}

/** Whose JWTs are the platform's (isPlatformJwt): app tokens' issuer, this deployment's origins, and accounts. */
function platformIssuers(env: Env): ReadonlySet<string> {
  return new Set([TOKEN_ISSUER, ...shellOrigins(env), ...(env.AUI_ISSUER ? [env.AUI_ISSUER] : [])].map((i) => i.replace(/\/+$/, "")));
}

/** Headers from the frame that reach app code: appHeaders, without the token's proof or the subprotocols that carry either. */
export function forwardedHeaders(request: Request): Headers {
  const headers = appHeaders(request.headers);
  headers.delete("dpop");
  const protocol = headers.get("sec-websocket-protocol");
  if (protocol !== null) {
    const kept = protocol.split(",").map((s) => s.trim()).filter((p) => !p.startsWith(BEARER_PROTOCOL) && !p.startsWith(DPOP_PROTOCOL));
    if (kept.length) headers.set("sec-websocket-protocol", kept.join(", "));
    else headers.delete("sec-websocket-protocol");
  }
  return headers;
}

/**
 * A file's address and what is under it: the dashboard sends
 * /<handle>/<folders>/<name>[/<path>] here as /v1/at/<that path>, for any request that isn't a page load. These
 * ways in, never from a page (an Origin, fetch metadata or a cookie is refused before anything is looked up):
 *   - a URL the file signed (signedAtAddress);
 *   - an agent's Alto file token (Bearer, or the password of git's Basic): checked here (asAgent), then the
 *     file's runner checks its grant and stamps the request as it stamps the shell's;
 *   - git's routes at a file its owner opened to the web, with no Alto token: anonymous, Authorization untouched
 *     for the app to check (AppRunner #openWebRequest). Any other bearer never goes there;
 *   - anything else: the 401 with Alto's OAuth challenge (nothingAtAddress), the same whether a file is there or
 *     not, and whatever refused it.
 * Nothing a client sent as x-alto-* goes on.
 */
export async function atAddress(request: Request, url: URL, entry: Entry & { env: Env }): Promise<Response> {
  const h = request.headers;
  const origins = shellOrigins(entry.env);
  const origin = origins[0] ?? "";
  const pathname = url.pathname.slice(`${API_PREFIX}at`.length);
  const nothing = (invalid = false) => nothingAtAddress(askedOrigin(h.get(ASKED_ORIGIN_HEADER), origins), pathname, invalid);
  if (h.get("origin") !== null || h.get("sec-fetch-site") !== null || h.get("cookie") !== null) return nothing();
  // None of Alto's tokens (nor an accounts one) reaches app code in what it sees: the query, or a header.
  const issuers = platformIssuers(entry.env);
  if (carriesPlatformElsewhere(request, url, issuers)) return nothing(true);
  // A signed URL: GET or HEAD of the one path it names, nothing else with it.
  if (url.searchParams.has(SIG_PARAM)) return signedAtAddress(request, url, pathname, origin, nothing, entry);
  const credential = credentialOf(h.get("authorization"), issuers);
  if (credential?.kind === "alto") return asAgent(request, url, pathname, credential.token, origin, () => nothing(true), entry);
  if (credential?.kind === "refused" || h.get("upgrade") !== null) return nothing(credential?.kind === "refused");
  const address = parseGitAddress(pathname);
  if (!address || address.segments.length === 0) return nothing();
  const at = await fileAt(entry.ctx.exports, address.handle, address.segments);
  if (!at || at.hit.rest.length > 0 || at.ref.host !== "cloud" || !parseDid(at.hit.app)) return nothing();
  const { hit, ref } = at;
  const target: InstanceTarget = { kind: "actor", className: ref.name, name: ref.key, path: address.route };
  const call: Call = { app: hit.app, user: "", target, client: {}, open: true };
  const headers = appHeaders(h, { authorization: true });
  headers.set("x-alto-call", JSON.stringify(call));
  const write = request.method !== "GET" && request.method !== "HEAD";
  if (write) streamedOn.add(request);
  const res: Response = await toRunner(
    () => appRunner(entry.ctx.exports, keptDid(hit.app), target),
    () => new Request(url, { method: request.method, headers, body: write ? request.body : null, redirect: "manual" }),
    { whole: !write || request.body === null },
  );
  // Not open, the rate limit, the body limit, no token, a wrong one, someone without a role: one answer.
  if (res.status >= 400 && res.status < 500) {
    await res.body?.cancel().catch(() => {});
    return nothing();
  }
  const out = new Response(res.body, res);
  return sealAnswer(out);
}

/**
 * A signed URL at an address. It passes only when every one of these holds; any
 * that doesn't is the address's one answer for nothing, so a probe learns nothing of the file:
 *   - GET or HEAD, no Authorization, no WebSocket, and `alto-sig` the query's one parameter, once;
 *   - the address reaches a file now, and the path under it is one (canonicalPath: no empty or dot segments, none
 *     the platform's);
 *   - the signature, made with this deployment's key for its origin, that file's app and LiveWorker id, this path
 *     in its one spelling, the open-web grant it names and its expiry, verifies;
 *   - it hasn't expired, and expires within the longest lifetime.
 * It reaches the file's runner with no user (Call.signed), which lets it in only under that same grant and forwards
 * it to the app's fetch() at the canonical path, without the signature.
 */
async function signedAtAddress(request: Request, url: URL, pathname: string, origin: string, nothing: () => Response, entry: Entry): Promise<Response> {
  const h = request.headers;
  const params = [...url.searchParams.keys()];
  if ((request.method !== "GET" && request.method !== "HEAD") || h.get("authorization") !== null || h.get("upgrade") !== null || params.length !== 1) return nothing();
  const here = parseResourcePath(pathname, origin);
  if (!here) return nothing();
  const at = await fileAt(entry.ctx.exports, here.handle, here.segments);
  if (!at || at.ref.host !== "cloud" || !parseDid(at.hit.app) || at.hit.rest.length === 0 || at.hit.rest[0]!.startsWith("_")) return nothing();
  const { hit, ref } = at;
  // The path in its one spelling: what was signed, and what the app gets.
  const path = canonicalPath(`/${pathname.split("/").slice(2 + hit.at + 1).join("/")}`);
  const sig = url.searchParams.get(SIG_PARAM)!;
  if (!origin || !path) return nothing();
  const signed = await checkSig(await urlKey(entry.ctx.exports), sig, { origin, app: hit.app, liveWorker: hit.id, path });
  if (!signed) return nothing();
  const target: InstanceTarget = { kind: "actor", className: ref.name, name: ref.key, path };
  const { exp, grant } = signed;
  const call: Call = { app: hit.app, user: "", target, client: {}, signed: { exp, grant } };
  const headers = forwardedHeaders(request);
  headers.set("x-alto-call", JSON.stringify(call));
  const res: Response = await toRunner(
    () => appRunner(entry.ctx.exports, keptDid(hit.app), target),
    () => new Request(url, { method: request.method, headers, redirect: "manual" }),
    { whole: true },
  );
  // A LiveWorker gone or not running the app any more: the same answer as for nothing.
  if (res.status === 401 || res.status === 404) {
    await res.body?.cancel().catch(() => {});
    return nothing();
  }
  return signedAnswer(res);
}

/**
 * An agent's file token at an address. It passes only when every one of these holds; any that
 * doesn't is the same 401 (invalid_token), so a token for one file says nothing about another:
 *   - it is a platform file token (signature, type, an hour at most), issued by this deployment (iss);
 *   - its resource (aud) is on this deployment's origin, and the request is that resource or under it, segment by
 *     segment;
 *   - the address reaches, now, the very file it was issued for (its app and LiveWorker id): a file renamed away,
 *     deleted, or made again at the same path is not it;
 *   - the file's runner still holds its grant, for its person, who still holds a role there (AppRunner #handle).
 * The token goes no further than here: the app gets the platform's stamp, never Authorization.
 */
async function asAgent(request: Request, url: URL, pathname: string, token: string, origin: string, refused: () => Response, entry: Entry): Promise<Response> {
  const { verifying } = await platformKeys(entry.ctx.exports);
  let claims;
  try {
    claims = await verifyFileToken(token, verifying);
  } catch (e) {
    if (e instanceof TokenError) return refused();
    throw e;
  }
  const aud = parseResource(claims.aud, origin);
  const here = parseResourcePath(pathname, origin);
  if (!origin || claims.iss !== origin || !aud || !here || aud.handle !== here.handle || !underResource(aud.segments, here.segments)) return refused();
  const at = await fileAt(entry.ctx.exports, here.handle, here.segments);
  if (!at || at.ref.host !== "cloud" || at.hit.app !== claims.app || at.hit.id !== claims.lw) return refused();
  const { hit, ref } = at;
  // What is under the file goes to its fetch() as the client wrote it; names starting with "_" are the platform's.
  if (hit.rest[0]?.startsWith("_")) return refused();
  const raw = pathname.split("/").slice(2 + hit.at + 1);
  // A token for the file's MCP server (…/<name>/mcp, in any spelling) reaches that server alone: the path /mcp as the
  // platform routes it, never fetch() under or beside it.
  const sub = aud.segments.slice(hit.at + 1);
  if (sub.length === 1 && sub[0]!.toLowerCase() === "mcp" && !(raw.length === 1 && raw[0] === "mcp")) return refused();
  const target: InstanceTarget = { kind: "actor", className: ref.name, name: ref.key, path: `/${raw.join("/")}` };
  // git's push at the repository itself (…/<name>.git/git-receive-pack): its pack may be far over 1 MB. The runner
  // takes it, streamed, up to the limit the build declares for git (alto.openWeb.maxBody) once it knows the role.
  // Every other request's body is read here, up to 1 MB, and goes on whole.
  const gitPush = request.method === "POST" && parseGitAddress(pathname)?.route === "/git-receive-pack" && hit.rest.length === 1;
  const write = request.method !== "GET" && request.method !== "HEAD";
  let body: BodyInit | null = null;
  if (write && gitPush) {
    body = request.body;
    streamedOn.add(request);
  } else if (write && request.body) {
    const bytes = await readRequestCapped(request, LIMITS.requestBytes);
    if (!bytes) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
    body = bytes;
  }
  // How it came (via) is the grant's to say (AppRunner #handle), not the token's.
  const call: Call = {
    app: hit.app,
    user: claims.sub,
    target,
    client: {},
    agent: { grant: claims.gid, client: claims.client_id, role: claims.role, resource: aud.url, exp: claims.exp, ...(gitPush ? { gitPush: true as const } : {}) },
  };
  // As the shell's: no credentials, nothing the platform sets.
  const headers = forwardedHeaders(request);
  headers.set("x-alto-call", JSON.stringify(call));
  // A body read here goes on with its own length.
  if (body instanceof Uint8Array) for (const k of ["content-length", "transfer-encoding"]) headers.delete(k);
  const res: Response = await toRunner(
    () => appRunner(entry.ctx.exports, keptDid(hit.app), target),
    () => new Request(url, { method: request.method, headers, body, redirect: "manual" }),
    { whole: !(write && gitPush) },
  );
  if (res.headers.get(AGENT_REFUSED) !== null) {
    await res.body?.cancel().catch(() => {});
    return refused();
  }
  if (res.status === 101 && res.webSocket) return new Response(null, { status: 101, webSocket: res.webSocket, headers: res.headers });
  // The app answers at Alto's own origin: no cookies for it, nothing of the platform's, and nothing a browser runs.
  const out = withoutPlatformHeaders(res);
  return sealAnswer(out, true);
}
