// Cloudflare Worker for appOS, for members only (APPOS_MEMBERS_ONLY; workers/dashboard/wrangler.jsonc).
// Serves the built dashboard (dist/) from Workers static assets, with SPA
// fallback, and adds security headers. The dev-only endpoints under
// /__appos/ (relay, MCP, push, token) don't exist here: they answer 404
// instead of falling back to index.html.
//
// Sign-in: /api/auth/* is aui-auth, as the origin client
// https://appos.assistant-ui.workers.dev (aui.json; assistant-internal
// docs/first-party-auth.md, section 9): no registration, the Worker proves
// its origin with AUI_ORIGIN_CLIENT_KEY, which the monthly worker-key workflow
// (.github/workflows/worker-key.yml) registers and writes. Tokens live in host-only cookies page scripts
// never see. /api/cloud/* goes to the cloud worker's ShellEntry with the
// person's access token as a bearer, so the cloud verifies who they are
// itself. On a laptop (`pnpm dev`, scripts/dev-backend.ts) it runs with
// AUI_ENV=dev: sign-in goes through staging accounts as http://localhost:10031,
// or through AUI_ISSUER, and the local cloud. /api/cloud/app/* goes to the cloud's
// AppEntry: app backend requests the shell relays from an app's handle, and
// an app's own with its DBAT token, from its origin (app-direct.ts).
import { DBCR_FLOW_HEADER, FLOW_COOKIE, cookieOf } from "../cloud/oauth-signin";
import { createAuth, resolveEnvironment, tokenCookieNames, type AuiJson } from "aui-auth";
import aui from "./aui.json";
import { csp } from "./csp";
import { WorkerEntrypoint } from "cloudflare:workers";
import { isStoreMember, isStorePath, normalize, STORE_PAGE } from "./store";
import { EXPLORE, isLandingFile, isProgramFile, refusal } from "./members-only";
import { parseMintPath } from "../cloud/mint-core";
import { appFileAt, feedPath, storeCatalog, uploadsFeed, type Upload } from "./store-uploads";
import { BUNDLE_BY_HASH, BUNDLE_FILES, bundleUrl } from "./src/lib/bundle-url";
import { CLIENT_IP_HEADER } from "./src/lib/cloud-headers";
import { FILE_KEY_HEADER } from "./src/livefile/protocol";
import { cachedResponse, type CachedAsset } from "./src/lib/cached-asset";
import { leaving } from "../cloud/bodies";
import { withoutCookies } from "../cloud/cookies";
import { cutAnswer, isDropped } from "../cloud/runner-reset";
import { batchFiles, HttpRangeSource, RangeBundle, readHead } from "./src/lib/swbn/range";
import { hex } from "./src/lib/swbn/digest";
import { renewOnce, withoutBody, type RenewalStore, type TokenNames } from "./renewal";
import { signInUnsure } from "./sign-in-state";
import { parseGitAddress } from "./src/lib/address";
import { parseResourcePath } from "../cloud/oauth";
import { sessionOfPath } from "../cloud/agent-sessions";
import { OAUTH_FRONT, ipKey } from "../cloud/oauth-routes";
import { MEMBERS_ONLY } from "../cloud/auth";
import { atprotoClientMetadata } from "../cloud/atproto-client";
import { clientMetadata } from "./client-metadata";
import { dbatRoute, endBrokerCookie, isDbatPath, syncBrokerCookie, type DbatCloud, type DbatDeps } from "./dbat";
import { appPreflight, directAppOrigin, withAppCors } from "./app-direct";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  CLOUD?: DbatCloud & {
    fetch(request: Request): Promise<Response>;
    /** The record of sign-in renewals (workers/cloud/renewals.ts, through ShellEntry): see workers/dashboard/renewal.ts. */
    renewalGet(id: string): Promise<string | null>;
    renewalPut(id: string, value: string): Promise<void>;
    /** An app's builds uploaded to the App Store, newest first (workers/dashboard/store-uploads.ts). */
    storeFeed(did: string): Promise<Upload[]>;
    storeHeads(dids: string[]): Promise<Record<string, Upload>>;
  };
  /** The cloud's AppEntry: app backend requests from this page's handle bridge. */
  CLOUD_APP?: { fetch(request: Request): Promise<Response> };
  AUI_ENV?: string;
  /** A local accounts for `pnpm dev` (http://localhost:3000); aui-auth refuses it in place of production's. */
  AUI_ISSUER?: string;
  /** The origin client's key (a secret the worker-key job writes). */
  AUI_ORIGIN_CLIENT_KEY?: string;
  /** More emails that see the App Store once verified, comma separated (a secret; workers/dashboard/store.ts). */
  STORE_EXTRA_MEMBERS?: string;
  /** Set: only App Store members load the shell or use the signed-in cloud routes (workers/dashboard/members-only.ts). */
  APPOS_MEMBERS_ONLY?: string;
  /** Dynamic client registrations and device authorizations (POST /oauth/register, /oauth/device_authorization), one count per client IP (an IPv6 /64) per minute, before the cloud. */
  REGISTER_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** The web shims apps run on, comma separated, `{key}` for the label: whose origins DBAT's broker serves (dbat.ts). */
  APPOS_SANDBOXES?: string;
}

const isFilesPath = (p: string) => p === "/api/cloud/files" || p.startsWith("/api/cloud/files/");
/** An app server's secrets (workers/cloud/secrets.ts): the publisher's signature is the credential, from the CLI. */
const isSecretsPath = (p: string) => p.startsWith("/api/cloud/secrets/");
/** A webhook delivery to a LiveWorker: the path's key is the credential, from the sending service. */
const isHookPath = (p: string) => p.startsWith("/api/cloud/hook/");
/** A build uploaded to the App Store (workers/dashboard/store-uploads.ts): its signature is the credential. */
const isStoreUploadPath = (p: string) => p.startsWith("/api/cloud/store/");

/** Production signs in only once the origin client's key is in place; a local dev worker (AUI_ENV=dev) needs none. */
function signInReady(env: Env) {
  return Boolean(env.AUI_ORIGIN_CLIENT_KEY) || env.AUI_ENV === "dev";
}

/** Whether the request may change something (it has a body to pass on). */
const isWrite = (request: Request) => request.method !== "GET" && request.method !== "HEAD";

/** A new Headers with only these of the request's, where set. */
function pickHeaders(request: Request, names: string[]): Headers {
  const headers = new Headers();
  for (const name of names) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }
  return headers;
}

/** A WebSocket handshake's headers, passed on as they came. */
const SOCKET_HEADERS = ["upgrade", "connection", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol", "sec-websocket-extensions"];

/** Sent by a browser: an Origin or fetch metadata, or (`cookie`) a cookie. Routes for programs refuse these. */
function fromBrowser(request: Request, cookie = true): boolean {
  const h = request.headers;
  return h.get("origin") !== null || h.get("sec-fetch-site") !== null || (cookie && h.get("cookie") !== null);
}

/** App origins. */
const APPS_SRC = "https://*.apps.auiusercontent.com";

let auth: ReturnType<typeof createAuth> | undefined;
let issuer: string | undefined;
/** The origin client's id: aui-auth names its cookies after it on http://localhost (tokenCookieNames). */
let clientId = "";
function authFor(env: Env) {
  if (!auth) {
    const where = resolveEnvironment(aui as AuiJson, {
      AUI_ENV: env.AUI_ENV,
      AUI_ORIGIN_CLIENT_KEY: env.AUI_ORIGIN_CLIENT_KEY,
      AUI_ISSUER: env.AUI_ISSUER,
    });
    issuer = where.issuer;
    clientId = where.clientId;
    auth = createAuth({ ...where, errorPath: "/", afterLogoutPath: "/explore" });
  }
  return auth;
}

/** Whether an access token verifies for this sign-in (renewal.ts trusts its expiry only then). */
const verifyFor = (env: Env) => async (token: string) => (await authFor(env).verifier.verify(token)) !== null;

/** The accounts issuer, once sign-in is set up (the CSP lets Sign out's form go there). */
function issuerOf(env: Env): string | undefined {
  if (!signInReady(env)) return undefined;
  try {
    authFor(env);
  } catch {
    return undefined;
  }
  return issuer;
}

/** The part of the Workers execution context this file uses. */
type Ctx = { waitUntil(promise: Promise<unknown>): void };

/**
 * The request's session. The auth library shares one in-flight load of the issuer's keys between requests, and
 * a request that ends (its client went away) while it loads leaves the others waiting on a promise that never
 * settles. waitUntil keeps this request alive until its part is done, so a load it started always finishes.
 */
function sessionOf(request: Request, env: Env, ctx: Ctx) {
  const resolving = renewOnce(withoutBody(request), renewals(env), names(request, env), verifyFor(env), (r) => authFor(env).resolve(r), (r) => r.setCookies).then(({ result, setCookies }) => ({
    ...result,
    // Only a browser's sign-in names a web session: a CLI's device login token, put in the cookie, signs nobody in.
    session: result.session?.principal.sessionId ? result.session : null,
    /** Resolved to someone with no web session: definitely no sign-in here, not one that couldn't be renewed. */
    resolvedWithoutWebSession: !!result.session && !result.session.principal.sessionId,
    setCookies,
  }));
  ctx.waitUntil(resolving.catch(() => {}));
  return resolving;
}

/** The sign-in's token cookies for this request: only these are renewed (workers/dashboard/renewal.ts). */
function names(request: Request, env: Env): TokenNames {
  authFor(env);
  return tokenCookieNames(request, clientId);
}

/** Where sign-in renewals are written down (workers/dashboard/renewal.ts): the cloud's record, else nowhere. */
function renewals(env: Env): RenewalStore {
  const cloud = env.CLOUD;
  return {
    get: async (id) => (cloud ? cloud.renewalGet(id) : null),
    put: async (id, value) => {
      if (cloud) await cloud.renewalPut(id, value);
    },
  };
}

/** aui-auth's own routes (/api/auth/*), with renewals handled as for every other request. */
async function authRoute(request: Request, env: Env, ctx: Ctx): Promise<Response | null> {
  const handling = renewOnce(request, renewals(env), names(request, env), verifyFor(env), (r) => authFor(env).handle(r), (res) => res?.headers.getSetCookie() ?? []);
  ctx.waitUntil(handling.catch(() => {}));
  const { result: res, setCookies } = await handling;
  if (!res) return null;
  // Signed out (aui-auth answered its redirect): the broker cookie's sign-in ends too, its refresh cookies with it.
  if (env.CLOUD && request.method === "POST" && new URL(request.url).pathname === "/api/auth/logout" && res.status === 303) {
    setCookies.push(...(await endBrokerCookie(request, env.CLOUD)));
  }
  const set = res.headers.getSetCookie();
  if (setCookies.length === set.length && setCookies.every((c, i) => c === set[i])) return res;
  const out = new Response(res.body, res);
  out.headers.delete("Set-Cookie");
  for (const c of setCookies) out.headers.append("Set-Cookie", c);
  return out;
}

// --- The App Store: assistant-ui accounts and a short list of others.
//
// The catalog (/apps/catalog.json) and the apps listed only in the store
// (/apps/<dir>/ for STORE_ONLY_DIRS) answer 401 signed out and 403 to anyone
// whose account email isn't a verified one, at @assistant-ui.com or listed in
// STORE_EXTRA_MEMBERS (accounts' staff flag also lets in;
// workers/dashboard/store.ts). Draw stays public: its install links and
// update feed predate the store, and anyone's installed copy updates from
// it. Install links (/?install=<url>) don't go through the store.

/**
 * Whether the path asks the cloud for the newest build (/api/cloud/bundles/<DID>/latest) of an app only the store lists.
 * Its hash opens the build, so it is for members, as its feed is; its number is for anyone (a publish script builds
 * above it).
 */
function storeOnlyLatest(pathname: string): boolean {
  const did = /^\/api\/cloud\/bundles\/([^/]+)\/latest$/.exec(pathname)?.[1];
  try {
    const feed = did && feedPath(decodeURIComponent(did));
    return !!feed && isStorePath(feed);
  } catch {
    return false;
  }
}
/**
 * Immutable build-number → hash map for /apps/<app>/<app>-<build>.swbn (capped at 256 entries). Feeds list builds by
 * hash now; only a copy installed from an old feed asks by build number. Remove the route on Jan 12, 2027.
 */
const buildHashes = new Map<string, string>();

/** Where a build is served (AUI-868): a permanent move for an address by hash, a temporary one for a name. */
function toBundle(did: string, hash: string, permanent: boolean): Response {
  return new Response(null, {
    status: permanent ? 301 : 302,
    headers: { Location: bundleUrl(did, hash), "Cache-Control": permanent ? "public, max-age=31536000, immutable" : "no-cache", "Access-Control-Allow-Origin": "*" },
  });
}

/**
 * Files of a build, in one compressed response (AUI-913, range.ts BatchRead): what a sandbox lacks of a new build. Read
 * by range from the build's public copy and checked against its signed list; text/plain, so the zone compresses it.
 * Immutable: a build's files never change. Kept in the edge cache by URL.
 */
async function buildFiles(request: Request, did: string, hash: string, ctx: Ctx): Promise<Response> {
  const cors = { "Access-Control-Allow-Origin": "*" };
  const at = new URL(request.url).searchParams.get("at") ?? "";
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(request.url);
  const hit = request.method === "GET" ? await cache?.match(key).catch(() => undefined) : undefined;
  if (hit) return hit;
  const source = new HttpRangeSource(bundleUrl(did, hash));
  let body: Uint8Array | undefined;
  try {
    const head = await readHead(source);
    if (hex(head.list.hash) !== hash) return Response.json({ error: "not-found" }, { status: 404, headers: cors });
    body = await batchFiles(source, head, at);
  } catch (e) {
    const gone = (e as { code?: string }).code === "gone";
    return Response.json({ error: gone ? "not-found" : "read-failed" }, { status: gone ? 404 : 502, headers: cors });
  } finally {
    source.stop();
  }
  if (!body) return Response.json({ error: "bad-files" }, { status: 400, headers: cors });
  const res = new Response(body as BodyInit, {
    headers: {
      ...cors,
      "Content-Type": "text/plain; charset=x-user-defined",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()).catch(() => {}));
  return request.method === "HEAD" ? new Response(null, res) : res;
}

/** A store path's answer: the file for a member, else 401 or 403. */
async function storeFile(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  const { session, setCookies } = await sessionOf(request, env, ctx);
  let res: Response;
  if (!session) {
    res = Response.json({ error: "sign-in-required", message: "Sign in to see the App Store." }, { status: 401 });
  } else if (!isStoreMember(session, env.STORE_EXTRA_MEMBERS)) {
    res = Response.json(
      { error: "not-a-member", message: "The App Store is for verified @assistant-ui.com emails and a few listed others." },
      { status: 403 },
    );
  } else if (request.method === "GET" && new URL(request.url).pathname === "/apps/catalog.json" && env.CLOUD) {
    // The index is an optimization. An unavailable or slow cloud still leaves the ordinary catalog and feeds.
    const cloud = env.CLOUD;
    const latest = storeCatalog((dids) => cloud.storeHeads(dids)).catch(() => undefined);
    ctx.waitUntil(latest);
    const snapshot = await Promise.race([latest, new Promise<undefined>((resolve) => setTimeout(resolve, 500))]);
    res = snapshot ? Response.json(snapshot, { headers: { "Cache-Control": "private, no-store" } }) : await env.ASSETS.fetch(request);
  } else {
    res = await appFile(request, env);
  }
  return withCookies(res, setCookies);
}

function withCookies(res: Response, cookies: string[]): Response {
  if (cookies.length === 0) return res;
  const out = new Response(res.body, res);
  for (const c of cookies) out.headers.append("Set-Cookie", c);
  return out;
}

interface CachedShellHtml extends CachedAsset {
  linkHeader?: string;
}

// Settled shell index.html per isolate, skipping env.ASSETS.fetch() on warm SPA navigations (each deploy starts fresh isolates).
let cachedShell: CachedShellHtml | undefined;

/** The page's own scripts and styles under `dir` (the shell's /assets/, the landing page's /explore/assets/) as a Link header. */
function extractShellLinks(html: string, dir = "/"): string | undefined {
  const links: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/\b(?:href|src)="(\/[^"]+\.(?:css|js))"/g)) {
    if (!m[1]!.startsWith(`${dir}assets/`)) continue;
    const asset = m[1]!;
    if (seen.has(asset)) continue;
    seen.add(asset);
    links.push(
      asset.endsWith(".css")
        ? `<${asset}>; rel=preload; as=style; crossorigin`
        : `<${asset}>; rel=modulepreload; crossorigin`,
    );
  }
  return links.length ? links.join(", ") : undefined;
}

async function loadShellHtml(env: Env, url: string): Promise<CachedShellHtml | undefined> {
  if (cachedShell) return cachedShell;
  try {
    const r = await env.ASSETS.fetch(new Request(new URL("/", url)));
    if (!r.ok || !(r.headers.get("Content-Type") ?? "").startsWith("text/html")) return undefined;
    const body = await r.arrayBuffer();
    const html = new TextDecoder().decode(body);
    const linkHeader = extractShellLinks(html);
    cachedShell = {
      body,
      contentType: r.headers.get("Content-Type") ?? "text/html; charset=utf-8",
      etag: r.headers.get("ETag") ?? undefined,
      linkHeader,
      headers: linkHeader ? { Link: linkHeader } : undefined,
    };
    return cachedShell;
  } catch {
    return undefined;
  }
}

const KNOWN_SPA_ROUTE = /^\/(?:a|f|dev|settings|accounts|oauth|agents)(?:\/|$)/;
const APP_TAB_SPA_ROUTE = /^\/apps\/(?:start-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i;

/**
 * An app's files under /apps/ from the App Store's uploads (workers/dashboard/store-uploads.ts): its feed, its stable bundle
 * (the newest build), each build's own file name, and its CLI from the newest build. Every other path is a static
 * file (DID documents, icons, the catalog).
 */
async function appFile(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  const clean = new URL(normalize(pathname), "https://appos.local").pathname;
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    (clean === "/" ||
      KNOWN_SPA_ROUTE.test(clean) ||
      STORE_PAGE.test(clean) ||
      APP_TAB_SPA_ROUTE.test(clean) ||
      (isPageLoad(request) && Boolean(parseResourcePath(clean, ""))))
  ) {
    const shell = await loadShellHtml(env, request.url);
    if (shell) return cachedResponse(shell, request);
  }
  const file = request.method === "GET" || request.method === "HEAD" ? appFileAt(pathname) : undefined;
  if (!file || (file.own && !(await isAsset(env, `/apps/${file.own}/did.json`, request.url)))) return env.ASSETS.fetch(request);
  if (!env.CLOUD) return NOT_FOUND();
  let hash: string | undefined;
  if (file.kind === "build") hash = buildHashes.get(`${file.did}#${file.build}`);
  if (!hash) {
    let uploads: Upload[];
    try {
      uploads = await env.CLOUD.storeFeed(file.did);
    } catch (e) {
      console.error("store feed", file.did, e instanceof Error ? e.message : String(e));
      return Response.json({ error: "cloud-error", message: "The App Store didn't answer. Try again." }, { status: 503, headers: { "Retry-After": "2" } });
    }
    if (file.kind === "feed") return uploads.length ? Response.json(uploadsFeed(uploads, file.did)) : NOT_FOUND();
    const upload = file.kind === "build" ? uploads.find((u) => u.build === file.build) : uploads[0];
    if (!upload) return NOT_FOUND();
    if (file.kind === "cli") return (await cliFile(file.did, upload.hash, file.file)) ?? NOT_FOUND();
    hash = upload.hash;
    if (file.kind === "build") {
      if (buildHashes.size >= 256) buildHashes.delete(buildHashes.keys().next().value!);
      buildHashes.set(`${file.did}#${file.build}`, hash);
    }
  }
  return toBundle(file.did, hash, false);
}

/** Whether public/ has this file: a missing one falls back to the SPA's index.html. */
async function isAsset(env: Env, path: string, base: string): Promise<boolean> {
  const res = await env.ASSETS.fetch(new Request(new URL(path, base)));
  return res.ok && !(res.headers.get("Content-Type") ?? "").startsWith("text/html");
}

const NOT_FOUND = () => new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });

/**
 * An app's CLI: the file at `path` in its newest uploaded build, if it has one. Read by range from the build's signed
 * file list, so a big build is never loaded for it (CLIs came into builds after file lists).
 */
async function cliFile(did: string, hash: string, path: string): Promise<Response | undefined> {
  const source = new HttpRangeSource(bundleUrl(did, hash));
  try {
    const bundle = new RangeBundle(source, await readHead(source));
    const entry = bundle.head.list.files.get(path);
    return entry?.status === 200 ? new Response((await bundle.file(entry)) as BodyInit, { headers: { "Content-Type": "text/plain; charset=utf-8" } }) : undefined;
  } catch {
    return undefined;
  } finally {
    source.stop();
  }
}

/**
 * The shell's page and files. With APPOS_MEMBERS_ONLY they are for members (workers/dashboard/members-only.ts): a file
 * programs fetch is served to anyone, unless the path named no file and fell back to the shell's page.
 */
async function shellFile(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const read = request.method === "GET" || request.method === "HEAD";
  // / is Home, the shell. /home was Home (Dec 14-15, 2026: /home?install=…, an installed app's start), then the landing
  // page until Dec 15, 2026: it goes to Home with its query, and from there to the landing page for someone signed out.
  const atHome = pathname === "/" && read && isPageLoad(request);
  if (pathname === "/home" && read && isPageLoad(request)) return new Response(null, { status: 302, headers: { Location: `/${search}`, "Cache-Control": "no-store" } });
  // /explore is the landing page, for everyone (Open appOS for someone Home lets in); /explore/ is where its files are.
  const atLanding = (pathname === "/explore" || pathname === EXPLORE) && read && isPageLoad(request);
  if (!env.APPOS_MEMBERS_ONLY && !atLanding) return appFile(request, env);
  if (isProgramFile(pathname) || isLandingFile(pathname)) {
    const res = await appFile(request, env);
    if (!(res.headers.get("Content-Type") ?? "").startsWith("text/html")) return res;
  }
  // Before the Worker has its key (a new Worker's first deploy), nobody is signed in.
  const { session, setCookies, refused = false, resolvedWithoutWebSession = false } = signInReady(env) ? await sessionOf(request, env, ctx) : { session: null, setCookies: [] };
  const no = refusal(request, session, env.STORE_EXTRA_MEMBERS, isPageLoad(request));
  if (atLanding) {
    const member = Boolean(session) && (!env.APPOS_MEMBERS_ONLY || !no);
    return withCookies(await landingPage(request, env, member), setCookies);
  }
  // Signed out at Home: the landing page, with Sign in, which comes back here with the query (/?install=…).
  if (atHome && !session) return withCookies(new Response(null, { status: 302, headers: { Location: `/explore${search}`, "Cache-Control": "no-store" } }), setCookies);
  if (no && session) noteRefusedSignIn(request, session, env, ctx);
  // DBAT's broker cookie (dbat.ts), next to the sign-in on this host's own pages.
  // A sign-in that couldn't be renewed now (accounts unreachable) isn't a sign-out: its broker is left as it is.
  const unsure = signInUnsure({ session, refused, resolvedWithoutWebSession, hasTokenCookie: hasTokenCookie(request, names(request, env)) });
  const broker = env.CLOUD && isPageLoad(request) && signInReady(env) && !unsure ? await syncBrokerCookie(request, no ? null : dbatSession(session), env.CLOUD, extraMembers(env)) : [];
  return withCookies(no ?? (await appFile(request, env)), [...setCookies, ...broker]);
}

/**
 * The landing page's own page, from its build at /explore/ (explore/vite.config.ts), with its own files to preload.
 * `member`: signed in and let into Home, so its button opens Home (<html data-signed-in>, explore/Explore.tsx).
 */
async function landingPage(request: Request, env: Env, member: boolean): Promise<Response> {
  const res = await env.ASSETS.fetch(new Request(new URL(EXPLORE, request.url)));
  if (!res.ok) return res;
  let html = await res.text();
  const headers = new Headers(res.headers);
  const link = extractShellLinks(html, EXPLORE);
  if (link) headers.set("Link", link);
  if (member) html = html.replace("<html", "<html data-signed-in");
  // One page signed in, another signed out: no cache keeps either for the other.
  headers.delete("ETag");
  headers.set("Cache-Control", "private, no-cache");
  return new Response(html, { status: 200, headers });
}

/**
 * A sign-in refused as no member's now still reaches the cloud once, in the background: the cloud keeps what each
 * sign-in says of membership (workers/cloud/worker.ts #person), and an agent's refresh is asked against that, so a
 * record from when they were one must not outlive this. The cloud's /me records it, then refuses it too.
 */
function noteRefusedSignIn(request: Request, session: { accessToken: string }, env: Env, ctx: Ctx): void {
  if (!env.CLOUD) return;
  const note = new Request(new URL("/api/cloud/me", request.url), { headers: { Authorization: `Bearer ${session.accessToken}`, ...membersOnly(env) } });
  ctx.waitUntil(env.CLOUD.fetch(note).then((r) => r.body?.cancel(), () => {}));
}

/**
 * POST /api/cloud/store/<DID>?at=&sig=: a build for a catalog app, or one over 32 MB in parts (<DID>/parts). No
 * session and no cookies go along: the cloud takes it only signed by a key the app's DID lists, with the upload signed
 * by one too (partsProof: a signed build is public), and only above the last upload. DELETE /api/cloud/store/<DID>?at=&sig= takes the app out of the
 * store, signed by its publisher (AppStore.remove).
 */
async function storeUpload(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  // A build over 32 MB comes in parts (workers/cloud/worker.ts, "A bundle over 32 MB"): <DID>/parts, each part a PUT.
  const [, rest, parts = ""] = /^(.*?)(\/parts)?$/.exec(url.pathname.slice("/api/cloud/store/".length))!;
  const remove = request.method === "DELETE" && !parts;
  if (request.method !== "POST" && !(parts && request.method === "PUT") && !remove) return Response.json({ error: "method" }, { status: 405 });
  let did = "";
  try {
    did = decodeURIComponent(rest!);
  } catch {
    /* not a DID */
  }
  // DELETE takes an app out (AppStore.remove), one the catalog no longer lists too.
  if (!remove && !feedPath(did)) return Response.json({ error: "not-in-store", message: "The App Store doesn't list this app." }, { status: 404 });
  const headers = new Headers();
  const length = request.headers.get("content-length");
  if (length) headers.set("content-length", length);
  return env.CLOUD.fetch(new Request(new URL(`/api/cloud/store/${encodeURIComponent(did)}${parts}${url.search}`, url.origin), { method: request.method, headers, body: request.body }));
}

/**
 * The headers an answer app code wrote keeps at appOS's origin: what describes the body and its caching, a redirect,
 * a WebSocket's handshake, MCP's own (a file's /mcp at its address: a session server's Mcp-Session-Id, the protocol
 * version), Statewire's attach lease (Statewire-Lease, which an app's page sends its commands on), and the app's own
 * x- headers. The rest go: a browser acts on some for the whole origin
 * (NEL and Report-To send the shell's errors to the app's publisher, Set-Login, Alt-Svc, Refresh, Link), and cookies
 * (withoutCookies) are the shell's.
 */
const APP_ANSWER_HEADERS = new Set([
  "content-type", "content-length", "content-encoding", "content-language", "content-disposition", "content-range",
  "accept-ranges", "cache-control", "expires", "etag", "last-modified", "vary", "location", "retry-after",
  "www-authenticate", "date", "age", "upgrade", "connection", "sec-websocket-accept", "sec-websocket-protocol",
  "sec-websocket-extensions", "mcp-session-id", "mcp-protocol-version", "statewire-lease",
]);

function appAnswer(answer: Response): Response {
  const res = withoutCookies(answer);
  const drop = [...res.headers.keys()].filter((k) => !APP_ANSWER_HEADERS.has(k) && !k.startsWith("x-"));
  if (!drop.length) return res;
  const headers = new Headers(res.headers);
  for (const k of drop) headers.delete(k);
  if (res.status === 101) return new Response(null, { status: 101, headers, webSocket: res.webSocket });
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/**
 * A request to the cloud's AppEntry. A call Cloudflare dropped on the way (workers/cloud/runner-reset.ts isDropped)
 * answers the retryable 503 the cloud answers for one; anything else throws as it came.
 */
async function toCloudApp(app: NonNullable<Env["CLOUD_APP"]>, request: Request): Promise<Response> {
  try {
    return await app.fetch(request);
  } catch (e) {
    if (!isDropped(e)) throw e;
    console.log(JSON.stringify({ src: "appos", event: "cloud-app-cut", method: request.method }));
    return cutAnswer();
  }
}

/** The web shims apps run on, `{key}` for the label (APPOS_SANDBOXES). */
const sandboxesOf = (env: Env) => (env.APPOS_SANDBOXES ?? "https://{key}.apps.auiusercontent.com").split(",").map((t) => t.trim()).filter(Boolean);

/**
 * /api/cloud/app/* to the cloud's AppEntry: what apps send through their
 * backend handle, relayed by this page with the app's token. Only this
 * origin's own page may send them, and cookies never go along: the app
 * token is the only credential. An app's own call with its DBAT token comes
 * from the app's origin instead (app-direct.ts), and the cloud checks the
 * token was handed to that origin.
 */
async function appBackend(request: Request, env: Env, direct: string | undefined): Promise<Response> {
  if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!direct && ((origin !== null && origin !== url.origin) || (site !== null && site !== "same-origin"))) {
    return Response.json(
      { error: "wrong-origin", message: "Only the appOS shell, or an app with its own token, reaches app backends." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  const target = new URL(url.pathname.slice("/api/cloud/app".length) + url.search, "https://appos-cloud.internal");
  return toCloudApp(env.CLOUD_APP, new Request(target, { method: request.method, headers, body: isWrite(request) ? request.body : undefined, redirect: "manual" }));
}

/** /api/cloud/* to the cloud, as the signed-in person (or anonymously). */
async function cloud(request: Request, env: Env, ctx: Ctx, extra: Record<string, string> = {}): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  // A build's files, as a sandbox asks for those it lacks: public, no session or cookies.
  const files = (request.method === "GET" || request.method === "HEAD") && BUNDLE_FILES.exec(url.pathname);
  if (files) {
    let did: string;
    try {
      did = decodeURIComponent(files[1]!);
    } catch {
      return Response.json({ error: "bad-did" }, { status: 400 });
    }
    return buildFiles(request, did, files[2]!, ctx);
  }
  // A build by hash: public, no session or cookies, served from the bucket.
  const byHash = (request.method === "GET" || request.method === "HEAD") && BUNDLE_BY_HASH.exec(url.pathname);
  if (byHash) {
    try {
      return toBundle(decodeURIComponent(byHash[1]!), byHash[2]!, true);
    } catch {
      return Response.json({ error: "bad-did" }, { status: 400 });
    }
  }
  const write = isWrite(request);
  // Writes from other origins never act as the person.
  if (write && request.headers.get("origin") !== url.origin) {
    return Response.json({ error: "cross-origin" }, { status: 403 });
  }
  const { session, setCookies } = await sessionOf(request, env, ctx);
  // Bundles stay public (share links, hosts and publish scripts read them), but for the hash of a store-only app's newest build.
  const no = env.APPOS_MEMBERS_ONLY && !url.pathname.startsWith("/api/cloud/bundles/") ? refusal(request, session, env.STORE_EXTRA_MEMBERS, false) : null;
  if (no) {
    if (session) noteRefusedSignIn(request, session, env, ctx);
    return withCookies(no, setCookies);
  }
  const headers = pickHeaders(request, ["content-type", "content-length"]);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  if (session) headers.set("Authorization", `Bearer ${session.accessToken}`);
  // Built before the call: a request this Worker can't make is its own fault, not a cloud that didn't answer.
  const forward = new Request(url, { method: request.method, headers, body: write ? request.body : undefined });
  let res: Response;
  try {
    res = await env.CLOUD.fetch(forward);
  } catch (e) {
    // The cloud worker threw: say so as JSON the shell can read and retry, never a bare 500.
    console.error("cloud", url.pathname, e instanceof Error ? e.message : String(e));
    res = Response.json({ error: "cloud-error", message: "The appOS cloud didn't answer. Try again." }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "2" } });
  }
  if (res.ok && storeOnlyLatest(url.pathname) && !(session && isStoreMember(session, env.STORE_EXTRA_MEMBERS))) {
    const { version, build, did } = (await res.json()) as { version: string; build?: number; did: string };
    res = Response.json({ version, build, did }, { headers: { "Cache-Control": "no-store" } });
  }
  return withCookies(res, setCookies);
}

/**
 * POST /api/cloud/hook/<DID>/<LiveWorker id>/<key>: a webhook delivery to a LiveWorker that asked for its URL
 * (env.appos.webhookUrl()). No session, no cookies, and never from a page: a
 * request with an Origin or fetch metadata is refused, so a site can't post to it through someone's browser.
 * The sender's own headers go along (its signature); the LiveWorker checks them.
 */
async function hook(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  if (fromBrowser(request, false)) return Response.json({ error: "browser" }, { status: 403 });
  const headers = new Headers();
  for (const [k, v] of request.headers) {
    const name = k.toLowerCase();
    if (name === "cookie" || name === "authorization" || name.startsWith("x-appos-") || name.startsWith("cf-") || name === "host") continue;
    headers.set(k, v);
  }
  return env.CLOUD.fetch(new Request(request.url, { method: "POST", headers, body: request.body }));
}

/** For the cloud, on a CLI's sign-in: with APPOS_MEMBERS_ONLY it lets only members through (workers/cloud/auth.ts MEMBERS_ONLY). */
const membersOnly = (env: Env): Record<string, string> => (env.APPOS_MEMBERS_ONLY ? { [MEMBERS_ONLY]: env.STORE_EXTRA_MEMBERS ?? "" } : {});

/**
 * Mint's public files (workers/cloud/mint.ts): its apps' DID documents and feeds, and its stores' catalogs, at
 * /mint/<store>[/<app>]/<file>. What programs fetch (the sandbox resolves the DIDs), so no sign-in and no members-only.
 */
async function mintFile(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not found\n", { status: 404 });
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  return env.CLOUD.fetch(new Request(new URL(`/api/cloud${url.pathname}`, url), { method: request.method }));
}

/**
 * /api/cloud/cli/*: for a CLI signed in by device login (aui.json
 * "deviceLogin": /api/auth/device/*). Never for a browser: any Origin, fetch
 * metadata or cookie on the request refuses it, so a page can't turn the
 * person's session into a CLI token or use one.
 *
 *   POST /api/cloud/cli/token { app | url }   the CLI's accounts access token
 *     (a bearer) for an app token marked via: "cli"; the cloud verifies it.
 *   /api/cloud/cli/relay[/<id>/pull|ack|later] a personal host's side of the webhook relay (workers/cloud/relay.ts)
 *   /api/cloud/cli/drive                       the person's file tree (workers/cloud/drive.ts), as /api/cloud/drive
 *   GET /api/cloud/cli/path?p=<address>        the file a short address names, as /api/cloud/path
 *   /api/cloud/cli/mint/*                       Mint (workers/cloud/mint.ts), as the person
 *   /api/cloud/cli/app/<DID>/<rest>            the app's backend, as
 *     /api/cloud/app/v1/<rest> with that app token as the bearer. So one URL
 *     names a LiveWorker for a CLI: …/cli/app/<DID>/actor/<id>, and its routes
 *     sit under it. The DID in the path only says which token to ask for;
 *     the token decides which app is reached. Without a bearer: 401. The open
 *     web reaches a file at its address instead (gitAddress).
 *
 * With APPOS_MEMBERS_ONLY the cloud answers a sign-in that isn't a member's with 403 not-a-member, so no new app
 * token is made for one (an app token lasts an hour).
 */
async function cli(request: Request, env: Env): Promise<Response> {
  const noStore = { "Cache-Control": "no-store" };
  const url = new URL(request.url);
  const h = request.headers;
  if (fromBrowser(request)) {
    return Response.json({ error: "browser", message: "This route is for CLIs signed in by device login." }, { status: 403, headers: noStore });
  }
  const auth = h.get("authorization");
  // A device login's token: `Bearer`, or `DPoP` with its proof (`dpop`) when the login is bound to a key, which the
  // cloud holds it to (workers/cloud/auth.ts verifyRequest): both go on as they came.
  const device = /^(Bearer|DPoP) /.test(auth ?? "");
  const dpop = h.get("dpop");
  const write = isWrite(request);
  const app = /^\/api\/cloud\/cli\/app\/([^/]+)\/(.+)$/.exec(url.pathname);
  if (app) {
    if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
    if (!auth?.startsWith("Bearer ")) return Response.json({ error: "signed-out", message: "Send the app token as a bearer." }, { status: 401, headers: noStore });
    const target = new URL(`/v1/${app[2]}${url.search}`, "https://appos-cloud.internal");
    return toCloudApp(env.CLOUD_APP, new Request(target, { method: request.method, headers: new Headers(h), body: write ? request.body : undefined, redirect: "manual" }));
  }
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  // The webhook relay's host side (workers/cloud/relay.ts), the person's file tree (workers/cloud/drive.ts), a file's address
  // ("File paths") and Mint: the owner's accounts token, as on the token route.
  if (/^\/api\/cloud\/cli\/(relay|drive|path|mint|agents)(\/|$)/.test(url.pathname)) {
    if (!device) return Response.json({ error: "signed-out", message: "Send the device login's access token as a bearer." }, { status: 401, headers: noStore });
    const headers = new Headers({ Authorization: auth!, ...membersOnly(env) });
    if (dpop) headers.set("dpop", dpop);
    const type = h.get("content-type");
    if (type) headers.set("content-type", type);
    return env.CLOUD.fetch(new Request(url, { method: request.method, headers, body: write ? request.body : undefined }));
  }
  if (url.pathname !== "/api/cloud/cli/token") return Response.json({ error: "not-found" }, { status: 404, headers: noStore });
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405, headers: noStore });
  if (!device) {
    return Response.json({ error: "signed-out", message: "Send the device login's access token as a bearer." }, { status: 401, headers: noStore });
  }
  const headers = pickHeaders(request, ["content-type", "content-length"]);
  headers.set("Authorization", auth!);
  if (dpop) headers.set("dpop", dpop);
  for (const [k, v] of Object.entries(membersOnly(env))) headers.set(k, v);
  return env.CLOUD.fetch(new Request(url, { method: "POST", headers, body: request.body }));
}

/**
 * A browser loading a page: a navigation (Sec-Fetch-Mode, which every current browser sends), or, from one that
 * sends no fetch metadata, a GET for HTML without credentials. A file's address is then the shell's page
 * (src/pages/PathOpen.tsx); anything else at it is for the file (address()).
 */
function isPageLoad(request: Request): boolean {
  const h = request.headers;
  const mode = h.get("sec-fetch-mode");
  const dest = h.get("sec-fetch-dest");
  if (mode === "navigate" || dest === "document") return true;
  if (mode !== null || dest !== null || h.get("sec-fetch-site") !== null) return false;
  return (request.method === "GET" || request.method === "HEAD") && !h.has("authorization") && (h.get("accept") ?? "").includes("text/html");
}

/**
 * A file's address and what is under it, for programs:
 * /<handle>/<folders>/<name>[/<path>], to the cloud's AppEntry as /v1/at/<that path>. An agent with an appOS token
 * for it reaches the file's fetch() as its person; git's routes reach a file its owner opened to the web; anything
 * else gets the 401 that names appOS's OAuth server. No session and no cookie go along, and never from a page: an
 * Origin, fetch metadata or a cookie refuses it before the address is looked at. WebSockets pass through.
 */
async function address(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (fromBrowser(request)) {
    return Response.json({ error: "browser", message: "Programs reach this address with a token; browsers open the file at it." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const url = new URL(request.url);
  const headers = new Headers();
  for (const [k, v] of request.headers) if (!k.toLowerCase().startsWith("x-appos-")) headers.set(k, v);
  const target = new URL(`/v1/at${url.pathname}${url.search}`, "https://appos-cloud.internal");
  return toCloudApp(env.CLOUD_APP, new Request(target, { method: request.method, headers, body: isWrite(request) ? request.body : undefined, redirect: "manual" }));
}

/**
 * /agents/<id>/mcp: an agent session's MCP server, to the cloud's AppEntry as /v1/agents/<id>/mcp. As a file's address:
 * no session and no cookie go along, and never from a page; the agent's token is checked there.
 */
async function sessionMcp(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (fromBrowser(request)) {
    return Response.json({ error: "browser", message: "Agents reach an agent session with a token; open it in Agents, in appOS's menu." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const url = new URL(request.url);
  const headers = new Headers();
  for (const [k, v] of request.headers) if (!k.toLowerCase().startsWith("x-appos-")) headers.set(k, v);
  const target = new URL(`/v1${url.pathname}${url.search}`, "https://appos-cloud.internal");
  return toCloudApp(env.CLOUD_APP, new Request(target, { method: request.method, headers, body: isWrite(request) ? request.body : undefined, redirect: "manual" }));
}

/**
 * /api/cloud/files/* (live files, workers/cloud/livefile.ts): no sign-in and no
 * cookies. The link's key is the credential, so the person's session never
 * goes along. Only this origin's page may write or connect (another site
 * can't use the cloud as its storage); the client IP goes along for the
 * creation limits.
 */
async function files(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const upgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
  const write = isWrite(request);
  if ((origin !== null && origin !== url.origin) || (site !== null && site !== "same-origin") || ((write || upgrade) && origin === null)) {
    return Response.json({ error: "cross-origin" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const headers = pickHeaders(request, ["content-type", "content-length", FILE_KEY_HEADER, ...SOCKET_HEADERS]);
  headers.set(CLIENT_IP_HEADER, request.headers.get("cf-connecting-ip") ?? "unknown");
  return env.CLOUD.fetch(new Request(url, { method: request.method, headers, body: write ? request.body : undefined }));
}

/**
 * /api/cloud/secrets/<did> (`appos secrets`): no session and no cookies go
 * along; the body is signed with the app's key, which the cloud checks.
 */
async function secrets(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  const headers = pickHeaders(request, ["content-type", "content-length"]);
  return env.CLOUD.fetch(new Request(request.url, { method: "POST", headers, body: request.body }));
}

/** appOS's OAuth endpoints for agents (workers/cloud/oauth-routes.ts), from their public paths. */
const OAUTH_PUBLIC: Record<string, string> = {
  "/.well-known/oauth-authorization-server": "/api/cloud/oauth/metadata",
  "/oauth/token": "/api/cloud/oauth/token",
  "/oauth/register": "/api/cloud/oauth/register",
  "/oauth/revoke": "/api/cloud/oauth/revoke",
  "/oauth/device_authorization": "/api/cloud/oauth/device_authorization",
};
const RESOURCE_METADATA = "/.well-known/oauth-protected-resource/";

/**
 * appOS as an OAuth server: its metadata, a resource's metadata (RFC 9728, the well-known path before an address),
 * and the token, registration, revocation and device authorization endpoints. No session and no cookie ever go along: an agent's
 * credentials are its own (PKCE, its refresh token). Any origin may call them (CORS), as a public client's page would.
 */
async function oauth(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "content-type, mcp-protocol-version", "Access-Control-Max-Age": "600" };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const target = url.pathname.startsWith(RESOURCE_METADATA)
    ? `/api/cloud/oauth/resource?path=${encodeURIComponent(url.pathname.slice(RESOURCE_METADATA.length - 1))}`
    : OAUTH_PUBLIC[url.pathname]!;
  const headers = pickHeaders(request, ["content-type", "content-length"]);
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  headers.set(CLIENT_IP_HEADER, ip);
  // The cloud serves registration, tokens and revocation only with this (workers/cloud/oauth-routes.ts OAUTH_FRONT).
  headers.set(OAUTH_FRONT, "1");
  // Members only: an agent's refresh is asked again against today's list (workers/cloud/oauth-routes.ts membershipNow).
  for (const [k, v] of Object.entries(membersOnly(env))) headers.set(k, v);
  // Registration takes no sign-in: counted here, per address (an IPv6 /64), before it reaches the cloud's one store.
  // So does a device authorization (RFC 8628), which keeps a code for its person to approve.
  if ((url.pathname === "/oauth/register" || url.pathname === "/oauth/device_authorization") && env.REGISTER_LIMIT && !(await env.REGISTER_LIMIT.limit({ key: ipKey(ip) })).success) {
    return Response.json({ error: "too_many_requests", error_description: "Too many requests from here; try again in a minute." }, { status: 429, headers: { ...cors, "Retry-After": "60", "Cache-Control": "no-store" } });
  }
  const res = await env.CLOUD.fetch(new Request(new URL(target, url.origin), { method: request.method, headers, body: isWrite(request) ? request.body : undefined }));
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}

/**
 * The cloud worker's way to read store-only app folders (update feeds and
 * bundles), which answer 401 to the public. Only a service binding reaches a
 * named entrypoint, so this is never a public route. GET of store paths only; a bundle there is its build's address
 * (a redirect), which the cloud reads from the bucket.
 */
export class StoreFiles extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET" || !isStorePath(url.pathname) || url.pathname.toLowerCase() === "/apps/catalog.json") {
      return new Response("Not found\n", { status: 404 });
    }
    const res = await appFile(new Request(url.href), this.env);
    if (res.status === 302) return res;
    // A missing file falls back to the SPA's index.html: that is not a feed or a bundle.
    if (!res.ok || (res.headers.get("Content-Type") ?? "").startsWith("text/html")) return new Response("Not found\n", { status: 404 });
    return res;
  }
}

/** Whether the request carries the sign-in's access or refresh token cookie. */
function hasTokenCookie(request: Request, n: TokenNames): boolean {
  const header = request.headers.get("cookie") ?? "";
  return header.split(";").some((p) => {
    const name = p.slice(0, p.indexOf("=")).trim();
    return name === n.accessToken || name === n.refreshToken;
  });
}

/** A sign-in as DBAT needs it: its access token and its session id at accounts. */
const dbatSession = (s: { accessToken: string; principal: { sessionId?: string | null } } | null) =>
  s?.principal.sessionId ? { accessToken: s.accessToken, sid: s.principal.sessionId } : null;

/** Members-only's extra members, for the cloud's own check of a sign-in; undefined when anyone may sign in. */
const extraMembers = (env: Env) => (env.APPOS_MEMBERS_ONLY ? (env.STORE_EXTRA_MEMBERS ?? "") : undefined);

/** DBAT's routes (dbat.ts), with this request's sign-in and the cloud's record. */
function dbatDeps(request: Request, env: Env, ctx: Ctx, cloud: DbatCloud): DbatDeps {
  return {
    cloud,
    sandboxes: sandboxesOf(env),
    members: extraMembers(env),
    session: async () => {
      if (!signInReady(env)) return { session: null, setCookies: [] };
      const { session, setCookies, refused, resolvedWithoutWebSession } = await sessionOf(request, env, ctx);
      // Signed out is no refusal here: the sign-in page sends them to sign in.
      const no = env.APPOS_MEMBERS_ONLY && session ? refusal(request, session, env.STORE_EXTRA_MEMBERS, isPageLoad(request)) : null;
      // No session, yet sign-in cookies that accounts didn't refuse: it couldn't be renewed now, not signed out.
      const unsure = signInUnsure({ session, refused, resolvedWithoutWebSession, hasTokenCookie: hasTokenCookie(request, names(request, env)) });
      return { session: no ? null : dbatSession(session), setCookies, refusal: no, ...(unsure ? { unsure: true } : {}) };
    },
  };
}

export default {
  /** Every answer leaves here: whatever of the request's body nothing read is read first (workers/cloud/bodies.ts). */
  fetch: (request: Request, env: Env, ctx: Ctx): Promise<Response> => leaving(request, () => answer(request, env, ctx)),
};

async function answer(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  const requestUrl = new URL(request.url);
  const { pathname } = requestUrl;
  // DBAT (dbat.ts): the broker sets its own headers (any shell frames it; every other page of it, none).
  if (isDbatPath(pathname)) {
    const res = env.CLOUD ? await dbatRoute(request, dbatDeps(request, env, ctx, env.CLOUD)) : Response.json({ error: "no-cloud" }, { status: 404 });
    const out = new Response(res!.body, res!);
    out.headers.set("X-Content-Type-Options", "nosniff");
    return out;
  }
  let res: Response;
  // An answer app code wrote (a file's address, an app backend, a file, a hook, a CLI call), or the cloud's refusal of
  // one: never the shell's page. A browser that sends no Sec-Fetch-Site passes the routes' browser checks.
  let addressed = false;
  let signInPage = false;
  const needsSignIn =
    pathname.startsWith("/api/auth/") ||
    // Bundles by hash are public (share links open apps for anyone).
    // So are live files: the link is the capability (workers/cloud/livefile.ts).
    (pathname.startsWith("/api/cloud/") && !pathname.startsWith("/api/cloud/bundles/") && !isFilesPath(pathname) && !isSecretsPath(pathname) && !isStoreUploadPath(pathname));
  if (needsSignIn && !signInReady(env)) {
    // The dashboard shows no sign-in (and apps no cloud) until then.
    res = Response.json({ error: "sign-in-not-configured" }, { status: 503 });
  } else if (pathname.startsWith("/api/cloud/app/")) {
    // App code's answer: never a cookie at this origin (the cloud drops them too), a WebSocket's 101 included. An app's
    // own call with its DBAT token (app-direct.ts): CORS for its origin, after the app's own headers were sorted.
    if (request.method === "OPTIONS") res = appPreflight(request, sandboxesOf(env));
    else {
      const direct = directAppOrigin(request, sandboxesOf(env));
      res = appAnswer(await appBackend(request, env, direct));
      if (res.status === 101) return res;
      if (direct) res = withAppCors(res, direct);
    }
    addressed = true;
  } else if (pathname.startsWith("/api/auth/")) {
    res = (await authRoute(request, env, ctx)) ?? new Response("Not found\n", { status: 404 });
  } else if (pathname === "/api/cloud/cli" || pathname.startsWith("/api/cloud/cli/")) {
    res = appAnswer(await cli(request, env));
    if (res.status === 101) return res;
    addressed = true;
  } else if (isHookPath(pathname)) {
    res = withoutCookies(await hook(request, env));
    addressed = true;
  } else if (isSecretsPath(pathname)) {
    res = await secrets(request, env);
  } else if (isStoreUploadPath(pathname)) {
    res = await storeUpload(request, env);
  } else if (isFilesPath(pathname)) {
    res = appAnswer(await files(request, env));
    if (res.status === 101) return res;
    addressed = true;
  } else if (pathname.startsWith("/api/cloud/")) {
    res = await cloud(request, env, ctx);
  } else if (pathname.startsWith("/api/")) {
    res = new Response("Not found\n", { status: 404 });
  } else if (Object.hasOwn(OAUTH_PUBLIC, pathname) || (pathname.startsWith(RESOURCE_METADATA) && pathname.length > RESOURCE_METADATA.length)) {
    res = signInReady(env) ? await oauth(request, env) : Response.json({ error: "sign-in-not-configured" }, { status: 503 });
  } else if (pathname === "/.well-known/oauth-protected-resource") {
    // Protected resource metadata (RFC 9728): who signs people in for this origin's APIs. A CLI given a URL here
    // (a LiveWorker's CLI URL) reads the issuer from it, as it takes a personal host, which names none, for its own.
    const iss = issuerOf(env);
    res = iss
      ? Response.json({ resource: new URL(request.url).origin, authorization_servers: [new URL(iss).origin] }, { headers: { "Cache-Control": "public, max-age=300" } })
      : Response.json({ error: "sign-in-not-configured" }, { status: 503 });
  } else if (request.method === "GET" && /^\/dbcr\/[^/]+\/(start|callback)$/.test(pathname)) {
    // Host-owned sign-in (workers/cloud/oauth-signin.ts): the way to a provider's page for an app's file, and the way
    // back with its code, which the cloud routes to the file's backend. With the session, as /api/cloud, and the flow
    // cookie; its answers keep the cloud's own headers (a redirect, the flow cookie, a page's CSP, no referrer).
    const flow = cookieOf(request.headers.get("cookie"), FLOW_COOKIE);
    res = await cloud(new Request(new URL(`/api/cloud${pathname}${requestUrl.search}`, requestUrl), request), env, ctx, flow ? { [DBCR_FLOW_HEADER]: flow } : {});
    signInPage = true;
  } else if (pathname === "/atproto-client.json") {
    // This shell as an atproto OAuth client: a person's server reads it when they connect their Atmosphere account.
    res = Response.json(atprotoClientMetadata(new URL(request.url).origin), { headers: { "Cache-Control": "public, max-age=300" } });
  } else if (pathname === "/oauth-client.json") {
    res = Response.json(clientMetadata(new URL(request.url).origin), { headers: { "Cache-Control": "public, max-age=300" } });
  } else if (isStorePath(pathname)) {
    res = signInReady(env)
      ? await storeFile(request, env, ctx)
      : Response.json({ error: "sign-in-not-configured" }, { status: 503 });
  } else if (parseMintPath(pathname)) {
    // Before files' addresses: "mint" is a reserved handle (src/lib/handles.ts), so no file is at these paths.
    res = await mintFile(request, env);
  } else if (sessionOfPath(pathname) && !isPageLoad(request)) {
    // An agent session's MCP server (workers/cloud/agent-session.ts): as a file's address, for programs with a token.
    res = appAnswer(await sessionMcp(request, env));
    addressed = true;
  } else if (parseGitAddress(pathname) || (parseResourcePath(pathname, "") && !isPageLoad(request))) {
    res = appAnswer(await address(request, env));
    if (res.status === 101) return res;
    addressed = true;
  } else if (pathname.startsWith("/__appos/")) {
    res = new Response("Not found: this is a hosted build without the dev server.\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  } else {
    res = await shellFile(request, env, ctx);
    // A chunk this deploy doesn't have, which the assets' page fallback answers with the page's HTML: a 404, never
    // kept, so no browser stores the page as the chunk (src/lib/stale-chunks.ts).
    if (pathname.startsWith("/assets/") && (res.headers.get("Content-Type") ?? "").startsWith("text/html")) {
      res = new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
  }
  const out = new Response(res.body, res);
  const h = out.headers;
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  if (signInPage) return out;
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (addressed) {
    // Served at appOS's own origin but written by an app: nothing in it runs, whatever its type says (the cloud sets
    // the same on an agent's answers; the shell's page CSP would let scripts from 'self' run).
    h.set("Content-Security-Policy", "sandbox; default-src 'none'");
  } else if ((h.get("Content-Type") ?? "").startsWith("text/html")) {
    h.set("Content-Security-Policy", csp(APPS_SRC, issuerOf(env), `${requestUrl.origin}/dbat/frame`));
    // No other site's window keeps a handle on the shell's; the popups it opens itself (a connection's sign-in) keep theirs.
    h.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    h.set("Cache-Control", "no-cache");
    if ((out.status === 200 || out.status === 304) && !h.has("Link")) {
      const linkHeader = (cachedShell ?? (await loadShellHtml(env, request.url)))?.linkHeader;
      if (linkHeader) h.set("Link", linkHeader);
    }
  } else if (pathname === "/sw.js" || pathname === "/manifest.webmanifest") {
    // The PWA's service worker and manifest: always checked for updates.
    h.set("Cache-Control", "no-cache");
  } else if (isStorePath(pathname)) {
    // Per person: never shared by a cache, never readable by other sites.
    h.set("Cache-Control", pathname === "/apps/catalog.json" ? "private, no-store" : "private, no-cache");
    h.set("Vary", "Cookie");
    // Members' files: no other site reads them (the cloud opens bundles to every origin).
    for (const name of ["Access-Control-Allow-Origin", "Access-Control-Expose-Headers"]) h.delete(name);
  } else if (pathname.startsWith("/apps/")) {
    // Published apps' feeds, builds and DID documents (appFile). Signed
    // files, so any dashboard may fetch them; always revalidated, so an
    // upload is the release.
    h.set("Cache-Control", "no-cache");
    h.set("Access-Control-Allow-Origin", "*");
  } else if (pathname.startsWith("/assets/") && res.ok) {
    h.set("Cache-Control", "public, max-age=31536000, immutable");
  }
  // A publisher's CLI (any script under /apps/) is a file to download and run on Node, never one this origin runs: its
  // script-src 'self' would take it. The shell's own page, for an open app whose page path ends in .js, stays HTML.
  if (/^\/apps\/.*\.[cm]?js$/.test(normalize(pathname)) && !(h.get("Content-Type") ?? "").startsWith("text/html")) h.set("Content-Type", "text/plain; charset=utf-8");
  return out;
}
