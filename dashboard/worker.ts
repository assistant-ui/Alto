// Cloudflare Worker for the public appOS demo (wrangler.dashboard.jsonc).
// Serves the built dashboard (dist/) from Workers static assets, with SPA
// fallback, and adds security headers. The dev-only endpoints under
// /__appos/ (relay, MCP, push, pack, token) don't exist here: they answer 404
// instead of falling back to index.html.
//
// Sign-in: /api/auth/* is aui-auth, as the origin client
// https://appos.assistant-ui.workers.dev (aui.json; assistant-internal
// docs/first-party-auth.md, section 9): no registration, the Worker proves
// its origin with AUI_ORIGIN_CLIENT_KEY, which the deploy job's worker-key
// step registers and writes. Tokens live in host-only cookies page scripts
// never see. /api/cloud/* goes to the cloud worker's ShellEntry with the
// person's access token as a bearer, so the cloud verifies who they are
// itself (docs/backend.md, "Sign-in"). /api/cloud/app/* goes to the cloud's
// AppEntry: app backend requests the shell relays from an app's handle.
import { createAuth, resolveEnvironment, type AuiJson } from "aui-auth";
import aui from "../aui.json";
import { csp } from "./csp";
import { WorkerEntrypoint } from "cloudflare:workers";
import { isStoreMember, isStorePath } from "./store";
import { isProgramFile, refusal } from "./members-only";
import { COMMITTED_BUILD, bundleSrc, catalogFile, committedSrc, feedPath, servedFeed, topBuild, withUploads, type Feed, type Upload } from "./store-uploads";
import { renewOnce, type RenewalStore } from "./renewal";
import { sliceAnswer } from "./byte-range";
import { parseGitAddress } from "../src/lib/address";
import { parseResourcePath } from "../cloud/oauth";
import { OAUTH_FRONT, ipKey } from "../cloud/oauth-routes";
import { MEMBERS_ONLY } from "../cloud/auth";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  CLOUD?: {
    fetch(request: Request): Promise<Response>;
    /** The record of sign-in renewals (cloud/renewals.ts, through ShellEntry): see dashboard/renewal.ts. */
    renewalGet?(id: string): Promise<string | null>;
    renewalPut?(id: string, value: string): Promise<void>;
    /** An app's builds uploaded to the App Store, newest first (dashboard/store-uploads.ts). */
    storeFeed?(did: string): Promise<Upload[]>;
  };
  /** The cloud's AppEntry: app backend requests from this page's handle bridge. */
  CLOUD_APP?: { fetch(request: Request): Promise<Response> };
  AUI_ENV?: string;
  AUI_ISSUER?: string;
  /** The origin client's key (a secret the worker-key job writes). */
  AUI_ORIGIN_CLIENT_KEY?: string;
  /** Tests: the local sandbox's app origins for the CSP (http://*.localhost:10072). */
  APPOS_APPS_SRC?: string;
  /** More emails that see the App Store once verified, comma separated (a secret; dashboard/store.ts). */
  STORE_EXTRA_MEMBERS?: string;
  /** Set: only App Store members load the shell or use the signed-in cloud routes (dashboard/members-only.ts). */
  APPOS_MEMBERS_ONLY?: string;
  /** This Worker's own origin, when it isn't aui.json's: the origin client it signs in as (the app-os Worker). */
  APPOS_ORIGIN?: string;
  /** Set: this address has no page and no signed-in cloud routes, for anyone; only what programs fetch (the old address). */
  APPOS_PROGRAMS_ONLY?: string;
  /**
   * Where appOS's page is, for an address with none (APPOS_PROGRAMS_ONLY): the OAuth issuer's consent pages
   * (/oauth/authorize, /oauth/device) are sent there, where the person is signed in.
   */
  APPOS_PAGE_ORIGIN?: string;
  /** Dynamic client registrations (POST /oauth/register) per client IP (an IPv6 /64) per minute, before the cloud. */
  REGISTER_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const isFilesPath = (p: string) => p === "/api/cloud/files" || p.startsWith("/api/cloud/files/");
/** An app server's secrets (cloud/secrets.ts): the publisher's signature is the credential, from the CLI. */
const isSecretsPath = (p: string) => p.startsWith("/api/cloud/secrets/");
/** A webhook delivery to a LiveWorker: the path's key is the credential, from the sending service. */
const isHookPath = (p: string) => p.startsWith("/api/cloud/hook/");
/** A build uploaded to the App Store (dashboard/store-uploads.ts): its signature is the credential. */
const isStoreUploadPath = (p: string) => p.startsWith("/api/cloud/store/");
/** appOS's atproto client metadata, one document per scope (cloud/atproto.ts): public, for PDSes' authorization servers. */
const isAtprotoClientPath = (p: string) => /^\/atproto-client\/[A-Za-z0-9_-]{1,2048}\.json$/.test(p);

/** Production signs in only once the origin client's key is in place. */
function signInReady(env: Env) {
  return env.AUI_ENV !== "production" || Boolean(env.AUI_ORIGIN_CLIENT_KEY);
}

/** App origins (production; the test env names its local sandbox in APPOS_APPS_SRC). */
const APPS_SRC = "https://*.apps.auiusercontent.com";

let auth: ReturnType<typeof createAuth> | undefined;
let issuer: string | undefined;
function authFor(env: Env) {
  if (!auth) {
    const where = resolveEnvironment({ ...(aui as AuiJson), ...(env.APPOS_ORIGIN ? { origin: env.APPOS_ORIGIN } : {}) }, {
      AUI_ENV: env.AUI_ENV,
      AUI_ISSUER: env.AUI_ISSUER,
      AUI_ORIGIN_CLIENT_KEY: env.AUI_ORIGIN_CLIENT_KEY,
    });
    issuer = where.issuer;
    auth = createAuth({ ...where, errorPath: "/", afterLogoutPath: "/" });
  }
  return auth;
}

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
  const resolving = renewOnce(request, renewals(env), (r) => authFor(env).resolve(r), (r) => r.setCookies).then(({ result, setCookies }) => ({ ...result, setCookies }));
  ctx.waitUntil(resolving.catch(() => {}));
  return resolving;
}

/** Where sign-in renewals are written down (dashboard/renewal.ts): the cloud's record, else nowhere. */
function renewals(env: Env): RenewalStore {
  const cloud = env.CLOUD;
  return {
    get: async (id) => (cloud?.renewalGet ? cloud.renewalGet(id) : null),
    put: async (id, value) => {
      if (cloud?.renewalPut) await cloud.renewalPut(id, value);
    },
  };
}

/** aui-auth's own routes (/api/auth/*), with renewals handled as for every other request. */
async function authRoute(request: Request, env: Env, ctx: Ctx): Promise<Response | null> {
  const handling = renewOnce(request, renewals(env), (r) => authFor(env).handle(r), (res) => res?.headers.getSetCookie() ?? []);
  ctx.waitUntil(handling.catch(() => {}));
  const { result: res, setCookies } = await handling;
  if (!res) return null;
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
// dashboard/store.ts). Docs and Draw stay public: their install links and
// update feeds predate the store, and anyone's installed copy updates from
// them. Install links (/?install=<url>) don't go through the store.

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
  } else {
    res = await appFile(request, env);
  }
  return withCookies(new Response(res.body, res), setCookies);
}

function withCookies(res: Response, cookies: string[]): Response {
  if (cookies.length === 0) return res;
  const out = new Response(res.body, res);
  for (const c of cookies) out.headers.append("Set-Cookie", c);
  return out;
}

/** A catalog app's committed feed (public/apps/), or none. */
async function committedFeed(env: Env, did: string, origin: string): Promise<Feed> {
  const res = await env.ASSETS.fetch(new Request(new URL(feedPath(did)!, origin)));
  // A missing file falls back to the SPA's index.html: no feed.
  return res.ok && (res.headers.get("Content-Type") ?? "").includes("json") ? ((await res.json()) as Feed) : { versions: [] };
}

/**
 * A static file, with the App Store's uploaded builds (dashboard/store-uploads.ts): a catalog app's feed lists them
 * beside its committed builds, and its bundle path serves the newest build of either. When the cloud doesn't answer,
 * the committed files alone. A members-only app's feed lists every build by hash (servedFeed).
 */
async function appFile(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  const file = request.method === "GET" ? catalogFile(pathname) : undefined;
  if (!file) return staticFile(request, env);
  const uploads = env.CLOUD?.storeFeed
    ? await env.CLOUD.storeFeed(file.did).catch((e: unknown) => {
        console.error("store feed", file.did, e instanceof Error ? e.message : String(e));
        return [];
      })
    : [];
  if (file.kind === "feed") {
    if (uploads.length === 0 && !isStorePath(pathname)) return staticFile(request, env);
    return Response.json(servedFeed(withUploads(await committedFeed(env, file.did, request.url), uploads, file.did), file.did, pathname));
  }
  if (uploads.length === 0 || !env.CLOUD) return staticFile(request, env);
  if (uploads[0]!.build <= topBuild(await committedFeed(env, file.did, request.url))) return staticFile(request, env);
  const range = request.headers.get("range");
  const res = await env.CLOUD.fetch(new Request(new URL(bundleSrc(file.did, uploads[0]!.hash), request.url), range ? { headers: { range } } : {}));
  if (!res.ok) return staticFile(request, env);
  const h = new Headers({ "Content-Type": "application/webbundle" });
  for (const name of ["content-length", "content-range", "accept-ranges", "access-control-allow-origin", "access-control-expose-headers"]) {
    const v = res.headers.get(name);
    if (v) h.set(name, v);
  }
  return new Response(res.body, { status: res.status, headers: h });
}

/**
 * A file from public/: a bundle (.swbn under /apps/) answers a Range request with the range, sliced here when the
 * assets don't, and any origin may read it (dashboard/byte-range.ts).
 */
async function staticFile(request: Request, env: Env): Promise<Response> {
  const res = await env.ASSETS.fetch(request);
  const { pathname } = new URL(request.url);
  if (request.method !== "GET" || !pathname.startsWith("/apps/") || !pathname.toLowerCase().endsWith(".swbn")) return res;
  // A missing file falls back to the SPA's index.html: not a bundle, so no range of it either.
  if ((res.headers.get("Content-Type") ?? "").startsWith("text/html")) return res;
  return sliceAnswer(res, request.headers.get("range"));
}

/**
 * GET /api/cloud/bundles/<did>/<hash> for a build committed to a catalog app's folder (public/apps/): its file, by
 * ranges, to any origin and with no sign-in, as the cloud answers the builds it keeps (docs/host-contract.md,
 * "Bundles by hash"). Undefined for any other build: the cloud answers it.
 *
 * This is how members-only apps' builds open by range (AUI-745; Simon: "yes apps should be public by hash"): their
 * feeds list them here (store-uploads.ts servedFeed), since their own folder answers only members and an app's
 * sandbox can't send the sign-in. Membership stays where it is: the catalog, the feeds, the apps' folders and any
 * sign-in an app needs as it runs are members-only. Only the signed bytes are public, to whoever has the hash.
 */
async function committedBuild(request: Request, env: Env): Promise<Response | undefined> {
  const url = new URL(request.url);
  const m = request.method === "GET" ? /^\/api\/cloud\/bundles\/([^/]+)\/([0-9a-f]{128})$/.exec(url.pathname) : null;
  if (!m) return undefined;
  let did = "";
  try {
    did = decodeURIComponent(m[1]!);
  } catch {
    return undefined;
  }
  const feed = feedPath(did);
  const src = feed && committedSrc(await committedFeed(env, did, url.origin), m[2]!);
  if (!feed || !src) return undefined;
  const res = await env.ASSETS.fetch(new Request(new URL(src, new URL(feed, url.origin))));
  // A missing file falls back to the SPA's index.html: not this build.
  if (!res.ok || (res.headers.get("Content-Type") ?? "").startsWith("text/html")) return undefined;
  const out = await sliceAnswer(res, request.headers.get("range"));
  out.headers.set("Content-Type", "application/webbundle");
  // Not immutable: a committed build can be signed again (pnpm store:resign) with the same hash.
  out.headers.set("Cache-Control", "no-cache");
  return out;
}

/** The old address's answer where the page was (APPOS_PROGRAMS_ONLY): nothing, and no word on where it went. */
const NO_PAGE = () => new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * The OAuth issuer's two consent pages at an address with no page (the old one, which is still the issuer): sent on to
 * appOS's page (APPOS_PAGE_ORIGIN) with their query, since an agent's client was sent here by the issuer's metadata.
 * Everything else that was the page stays NO_PAGE.
 */
function consentPage(request: Request, env: Env): Response | undefined {
  const url = new URL(request.url);
  if (!env.APPOS_PAGE_ORIGIN || request.method !== "GET" || (url.pathname !== "/oauth/authorize" && url.pathname !== "/oauth/device")) return undefined;
  return new Response(null, { status: 302, headers: { Location: `${env.APPOS_PAGE_ORIGIN}${url.pathname}${url.search}`, "Cache-Control": "no-store" } });
}

/**
 * The shell's page and files. With APPOS_MEMBERS_ONLY they are for members (dashboard/members-only.ts): a file
 * programs fetch is served to anyone, unless the path named no file and fell back to the shell's page.
 */
async function shellFile(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  if (!env.APPOS_MEMBERS_ONLY && !env.APPOS_PROGRAMS_ONLY) return appFile(request, env);
  if (isProgramFile(new URL(request.url).pathname)) {
    const res = await appFile(request, env);
    if (!(res.headers.get("Content-Type") ?? "").startsWith("text/html")) return res;
  }
  if (env.APPOS_PROGRAMS_ONLY) return consentPage(request, env) ?? NO_PAGE();
  // Before the Worker has its key (a new Worker's first deploy), nobody is signed in.
  const { session, setCookies } = signInReady(env) ? await sessionOf(request, env, ctx) : { session: null, setCookies: [] };
  const no = refusal(request, session, env.STORE_EXTRA_MEMBERS, isPageLoad(request));
  return withCookies(no ?? (await appFile(request, env)), setCookies);
}

/**
 * POST /api/cloud/store/<DID>: a build for a catalog app (`curl --data-binary @<app>.swbn`). No session and no
 * cookies go along: the cloud checks the bundle's signature against the app's DID, and takes it only above the
 * newest build its committed feed lists, which goes along, and above the last upload.
 */
async function storeUpload(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  const url = new URL(request.url);
  let did = "";
  try {
    did = decodeURIComponent(url.pathname.slice("/api/cloud/store/".length));
  } catch {
    /* not a DID */
  }
  if (!feedPath(did)) return Response.json({ error: "not-in-store", message: "The App Store doesn't list this app." }, { status: 404 });
  const headers = new Headers({ [COMMITTED_BUILD]: String(topBuild(await committedFeed(env, did, url.origin))) });
  const length = request.headers.get("content-length");
  if (length) headers.set("content-length", length);
  return env.CLOUD.fetch(new Request(new URL(`/api/cloud/store/${encodeURIComponent(did)}`, url.origin), { method: "POST", headers, body: request.body }));
}

/**
 * /api/cloud/app/* to the cloud's AppEntry: what apps send through their
 * backend handle, relayed by this page with the app's token. Only this
 * origin's own page may send them (an app frame is another site), and
 * cookies never go along: the app token is the only credential.
 */
async function appBackend(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== url.origin) || (site !== null && site !== "same-origin")) {
    return Response.json(
      { error: "wrong-origin", message: "Only the appOS shell reaches app backends." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  const target = new URL(url.pathname.slice("/api/cloud/app".length) + url.search, "https://appos-cloud.internal");
  const write = !["GET", "HEAD"].includes(request.method);
  return env.CLOUD_APP.fetch(
    new Request(target, { method: request.method, headers, body: write ? request.body : undefined, redirect: "manual" }),
  );
}

/** /api/cloud/* to the cloud, as the signed-in person (or anonymously). */
async function cloud(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  const write = !["GET", "HEAD"].includes(request.method);
  // Writes from other origins never act as the person.
  if (write && request.headers.get("origin") !== url.origin) {
    return Response.json({ error: "cross-origin" }, { status: 403 });
  }
  const { session, setCookies } = await sessionOf(request, env, ctx);
  // Bundles stay public (share links, hosts and publish scripts read them).
  const no = env.APPOS_MEMBERS_ONLY && !url.pathname.startsWith("/api/cloud/bundles/") ? refusal(request, session, env.STORE_EXTRA_MEMBERS, false) : null;
  if (no) return withCookies(no, setCookies);
  const headers = new Headers();
  // A bundle by hash is read by ranges too (dashboard/byte-range.ts).
  for (const name of ["content-type", "content-length", ...(url.pathname.startsWith("/api/cloud/bundles/") ? ["range"] : [])]) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }
  if (session) headers.set("Authorization", `Bearer ${session.accessToken}`);
  let res: Response;
  try {
    res = await env.CLOUD.fetch(new Request(url, { method: request.method, headers, body: write ? request.body : undefined }));
  } catch (e) {
    // The cloud worker threw: say so as JSON the shell can read and retry, never a bare 500.
    console.error("cloud", url.pathname, e instanceof Error ? e.message : String(e));
    res = Response.json({ error: "cloud-error", message: "The appOS cloud didn't answer. Try again." }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "2" } });
  }
  return withCookies(new Response(res.body, res), setCookies);
}

/**
 * POST /api/cloud/hook/<DID>/<LiveWorker id>/<key>: a webhook delivery to a LiveWorker that asked for its URL
 * (env.appos.webhookUrl(); docs/backend.md, "Webhooks"). No session, no cookies, and never from a page: a
 * request with an Origin or fetch metadata is refused, so a site can't post to it through someone's browser.
 * The sender's own headers go along (its signature); the LiveWorker checks them.
 */
async function hook(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  const h = request.headers;
  if (h.get("origin") !== null || h.get("sec-fetch-site") !== null) return Response.json({ error: "browser" }, { status: 403 });
  const headers = new Headers();
  for (const [k, v] of h) {
    const name = k.toLowerCase();
    if (name === "cookie" || name === "authorization" || name.startsWith("x-appos-") || name.startsWith("cf-") || name === "host") continue;
    headers.set(k, v);
  }
  return env.CLOUD.fetch(new Request(request.url, { method: "POST", headers, body: request.body }));
}

/**
 * /api/cloud/cli/*: for a CLI signed in by device login (aui.json
 * "deviceLogin": /api/auth/device/*). Never for a browser: any Origin, fetch
 * metadata or cookie on the request refuses it, so a page can't turn the
 * person's session into a CLI token or use one.
 *
 *   POST /api/cloud/cli/token { app | url }   the CLI's accounts access token
 *     (a bearer) for an app token marked via: "cli"; the cloud verifies it.
 *   /api/cloud/cli/relay[/<id>/pull|ack]       a personal host's side of the webhook relay (cloud/relay.ts)
 *   /api/cloud/cli/drive[/migrate]             the person's file tree (cloud/drive.ts), as /api/cloud/drive
 *   /api/cloud/cli/workspace[/files|/agents]   the person's workspace (cloud/workspace.ts), as /api/cloud/workspace
 *   GET /api/cloud/cli/path?p=<address>        the file a short address names, as /api/cloud/path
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
/** For the cloud, on a CLI's sign-in: with APPOS_MEMBERS_ONLY it lets only members through (cloud/auth.ts MEMBERS_ONLY). */
const membersOnly = (env: Env): Record<string, string> => (env.APPOS_MEMBERS_ONLY ? { [MEMBERS_ONLY]: env.STORE_EXTRA_MEMBERS ?? "" } : {});

async function cli(request: Request, env: Env): Promise<Response> {
  const noStore = { "Cache-Control": "no-store" };
  const url = new URL(request.url);
  const h = request.headers;
  if (h.get("origin") !== null || h.get("sec-fetch-site") !== null || h.get("cookie") !== null) {
    return Response.json({ error: "browser", message: "This route is for CLIs signed in by device login." }, { status: 403, headers: noStore });
  }
  const auth = h.get("authorization");
  const write = !["GET", "HEAD"].includes(request.method);
  const app = /^\/api\/cloud\/cli\/app\/([^/]+)\/(.+)$/.exec(url.pathname);
  if (app) {
    if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
    if (!auth?.startsWith("Bearer ")) return Response.json({ error: "signed-out", message: "Send the app token as a bearer." }, { status: 401, headers: noStore });
    const target = new URL(`/v1/${app[2]}${url.search}`, "https://appos-cloud.internal");
    return env.CLOUD_APP.fetch(new Request(target, { method: request.method, headers: new Headers(h), body: write ? request.body : undefined, redirect: "manual" }));
  }
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  // The webhook relay's host side (cloud/relay.ts), the person's file tree (cloud/drive.ts), a file's address
  // ("File paths") and their workspace (cloud/workspace.ts): the owner's accounts token, as on the token route.
  if (/^\/api\/cloud\/cli\/(relay|drive|path|workspace)(\/|$)/.test(url.pathname)) {
    if (!auth?.startsWith("Bearer ")) return Response.json({ error: "signed-out", message: "Send the device login's access token as a bearer." }, { status: 401, headers: noStore });
    const headers = new Headers({ Authorization: auth, ...membersOnly(env) });
    const type = h.get("content-type");
    if (type) headers.set("content-type", type);
    return env.CLOUD.fetch(new Request(url, { method: request.method, headers, body: write ? request.body : undefined }));
  }
  if (url.pathname !== "/api/cloud/cli/token") return Response.json({ error: "not-found" }, { status: 404, headers: noStore });
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405, headers: noStore });
  if (!auth?.startsWith("Bearer ")) {
    return Response.json({ error: "signed-out", message: "Send the device login's access token as a bearer." }, { status: 401, headers: noStore });
  }
  const headers = new Headers({ Authorization: auth, ...membersOnly(env) });
  for (const name of ["content-type", "content-length"]) {
    const v = h.get(name);
    if (v) headers.set(name, v);
  }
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
 * A file's address and what is under it, for programs (docs/oauth.md; docs/backend.md, "Open to the web"):
 * /<handle>/<folders>/<name>[/<path>], to the cloud's AppEntry as /v1/at/<that path>. An agent with an appOS token
 * for it reaches the file's fetch() as its person; git's routes reach a file its owner opened to the web; anything
 * else gets the 401 that names appOS's OAuth server. No session and no cookie go along, and never from a page: an
 * Origin, fetch metadata or a cookie refuses it before the address is looked at. WebSockets pass through.
 */
async function address(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
  const h = request.headers;
  if (h.get("origin") !== null || h.get("sec-fetch-site") !== null || h.get("cookie") !== null) {
    return Response.json({ error: "browser", message: "Programs reach this address with a token; browsers open the file at it." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const url = new URL(request.url);
  const headers = new Headers();
  for (const [k, v] of h) if (!k.toLowerCase().startsWith("x-appos-")) headers.set(k, v);
  const write = !["GET", "HEAD"].includes(request.method);
  const target = new URL(`/v1/at${url.pathname}${url.search}`, "https://appos-cloud.internal");
  return env.CLOUD_APP.fetch(new Request(target, { method: request.method, headers, body: write ? request.body : undefined, redirect: "manual" }));
}

/**
 * /api/cloud/share/* (shared canvas frames, cloud/share.ts): like cloud(),
 * plus WebSocket upgrades. Only this origin's page may connect, so another
 * site can't open the owner's socket with their cookies.
 */
async function share(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  if (request.headers.get("origin") !== url.origin) return Response.json({ error: "cross-origin" }, { status: 403 });
  const { session, setCookies } = await sessionOf(request, env, ctx);
  const no = env.APPOS_MEMBERS_ONLY ? refusal(request, session, env.STORE_EXTRA_MEMBERS, false) : null;
  if (no) return withCookies(no, setCookies);
  const headers = new Headers();
  for (const name of ["content-type", "content-length", "upgrade", "connection", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol", "sec-websocket-extensions"]) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }
  if (session) headers.set("Authorization", `Bearer ${session.accessToken}`);
  const write = !["GET", "HEAD"].includes(request.method);
  const res = await env.CLOUD.fetch(new Request(url, { method: request.method, headers, body: write ? request.body : undefined }));
  // A socket's handshake may have renewed the sign-in: its answer carries the new cookies too. Dropped, the browser
  // would keep a refresh token accounts has already spent, and its next use (after accounts' 60-second grace) ends
  // every appOS sign-in the person has, the CLI's and nomOS's included.
  if (res.status === 101) return setCookies.length === 0 ? res : withSocketCookies(res, setCookies);
  return withCookies(new Response(res.body, res), setCookies);
}

/** A WebSocket handshake's answer (101) with cookies added: the socket goes along, which `new Response(body, res)` would lose. */
function withSocketCookies(res: Response, cookies: string[]): Response {
  const headers = new Headers(res.headers);
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 101, headers, webSocket: res.webSocket });
}

/**
 * /api/cloud/files/* (live files, cloud/livefile.ts): no sign-in and no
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
  const write = !["GET", "HEAD"].includes(request.method);
  if ((origin !== null && origin !== url.origin) || (site !== null && site !== "same-origin") || ((write || upgrade) && origin === null)) {
    return Response.json({ error: "cross-origin" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const headers = new Headers();
  for (const name of ["content-type", "content-length", "x-appos-file-key", "upgrade", "connection", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol", "sec-websocket-extensions"]) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }
  // Local test runs name a client IP per test, so the creation limits can be tested.
  const testIp = env.AUI_ENV === "test" ? request.headers.get("x-test-client-ip") : null;
  headers.set("x-appos-client-ip", testIp ?? request.headers.get("cf-connecting-ip") ?? "unknown");
  return env.CLOUD.fetch(new Request(url, { method: request.method, headers, body: write ? request.body : undefined }));
}

/**
 * /api/cloud/secrets/<did> (`appos secrets`): no session and no cookies go
 * along; the body is signed with the app's key, which the cloud checks.
 */
async function secrets(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  const headers = new Headers();
  for (const name of ["content-type", "content-length"]) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }
  return env.CLOUD.fetch(new Request(request.url, { method: "POST", headers, body: request.body }));
}

/** appOS's OAuth endpoints for agents (cloud/oauth-routes.ts, docs/oauth.md), from their public paths. */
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
 * and the token, registration and revocation endpoints. No session and no cookie ever go along: an agent's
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
  const headers = new Headers();
  for (const name of ["content-type", "content-length"]) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }
  const testIp = env.AUI_ENV === "test" ? request.headers.get("x-test-client-ip") : null;
  const ip = testIp ?? request.headers.get("cf-connecting-ip") ?? "unknown";
  headers.set("x-appos-client-ip", ip);
  // The cloud serves registration, tokens and revocation only with this (cloud/oauth-routes.ts OAUTH_FRONT).
  headers.set(OAUTH_FRONT, "1");
  // Registration takes no sign-in: counted here, per address (an IPv6 /64), before it reaches the cloud's one store.
  // So does a device authorization (RFC 8628), which keeps a code for its person to approve.
  if ((url.pathname === "/oauth/register" || url.pathname === "/oauth/device_authorization") && env.REGISTER_LIMIT && !(await env.REGISTER_LIMIT.limit({ key: ipKey(ip) })).success) {
    return Response.json({ error: "too_many_requests", error_description: "Too many requests from here; try again in a minute." }, { status: 429, headers: { ...cors, "Retry-After": "60", "Cache-Control": "no-store" } });
  }
  const write = !["GET", "HEAD"].includes(request.method);
  const res = await env.CLOUD.fetch(new Request(new URL(target, url.origin), { method: request.method, headers, body: write ? request.body : undefined }));
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}

/**
 * This shell as an OAuth client of hosts (src/lib/live-workers/host-client.ts): its client metadata document,
 * whose URL is its client_id. Hosts fetch it to learn its name and where they may send the user back.
 */
function clientMetadata(origin: string) {
  return {
    client_id: `${origin}/oauth-client.json`,
    client_name: "appOS",
    client_uri: origin,
    logo_uri: `${origin}/icons/icon-192.png`,
    redirect_uris: [`${origin}/accounts`],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "web",
    dpop_bound_access_tokens: true,
  };
}

/**
 * The cloud worker's way to read store-only app folders (update feeds and
 * bundles), which answer 401 to the public. Only a service binding reaches a
 * named entrypoint, so this is never a public route. GET of store paths, and of the committed builds their feeds
 * list by hash, only.
 */
export class StoreFiles extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // A committed build by hash: what a store-only app's feed lists (committedBuild).
    if (request.method === "GET" && url.pathname.startsWith("/api/cloud/bundles/")) {
      return (await committedBuild(new Request(url.href), this.env)) ?? new Response("Not found\n", { status: 404 });
    }
    if (request.method !== "GET" || !isStorePath(url.pathname) || url.pathname.toLowerCase() === "/apps/catalog.json") {
      return new Response("Not found\n", { status: 404 });
    }
    const res = await appFile(new Request(url.href), this.env);
    // A missing file falls back to the SPA's index.html: that is not a feed or a bundle.
    if (!res.ok || (res.headers.get("Content-Type") ?? "").startsWith("text/html")) return new Response("Not found\n", { status: 404 });
    return res;
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    let res: Response;
    // An answer from a file's address: the app's (or the cloud's 401), never the shell's page.
    let addressed = false;
    const needsSignIn =
      pathname.startsWith("/api/auth/") ||
      // Bundles by hash are public (share links open apps for anyone).
      // So are live files: the link is the capability (cloud/livefile.ts).
      (pathname.startsWith("/api/cloud/") && !pathname.startsWith("/api/cloud/bundles/") && !isFilesPath(pathname) && !isSecretsPath(pathname) && !isStoreUploadPath(pathname));
    if (needsSignIn && !signInReady(env)) {
      // The dashboard shows no sign-in (and apps no cloud) until then.
      res = Response.json({ error: "sign-in-not-configured" }, { status: 503 });
    } else if (pathname.startsWith("/api/cloud/app/")) {
      res = await appBackend(request, env);
      // WebSocket upgrades pass through untouched.
      if (res.status === 101) return res;
    } else if (pathname.startsWith("/api/auth/")) {
      res = (await authRoute(request, env, ctx)) ?? new Response("Not found\n", { status: 404 });
    } else if (pathname === "/api/cloud/share" || pathname.startsWith("/api/cloud/share/")) {
      res = env.APPOS_PROGRAMS_ONLY ? NO_PAGE() : await share(request, env, ctx);
      if (res.status === 101) return res;
    } else if (pathname === "/api/cloud/cli" || pathname.startsWith("/api/cloud/cli/")) {
      res = await cli(request, env);
      if (res.status === 101) return res;
    } else if (isHookPath(pathname)) {
      res = await hook(request, env);
    } else if (isSecretsPath(pathname)) {
      res = await secrets(request, env);
    } else if (isStoreUploadPath(pathname)) {
      res = await storeUpload(request, env);
    } else if (isFilesPath(pathname)) {
      res = await files(request, env);
      if (res.status === 101) return res;
    } else if (pathname.startsWith("/api/cloud/")) {
      // Bundles stay (hosts and publish scripts read them); the rest is the page's own.
      res =
        (await committedBuild(request, env)) ??
        (env.APPOS_PROGRAMS_ONLY && !pathname.startsWith("/api/cloud/bundles/") ? NO_PAGE() : await cloud(request, env, ctx));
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
    } else if (isAtprotoClientPath(pathname)) {
      // No session and no cookies go along: the document is the same for everyone, made from its URL.
      res = env.CLOUD ? await env.CLOUD.fetch(new Request(new URL(`/api/cloud${pathname}`, request.url))) : Response.json({ error: "no-cloud" }, { status: 404 });
    } else if (pathname === "/oauth-client.json") {
      res = Response.json(clientMetadata(new URL(request.url).origin), { headers: { "Cache-Control": "public, max-age=300" } });
    } else if (isStorePath(pathname)) {
      res = signInReady(env)
        ? await storeFile(request, env, ctx)
        : Response.json({ error: "sign-in-not-configured" }, { status: 503 });
    } else if (parseGitAddress(pathname) || (parseResourcePath(pathname, "") && !isPageLoad(request))) {
      res = await address(request, env);
      if (res.status === 101) return res;
      addressed = true;
    } else if (pathname.startsWith("/__appos/")) {
      res = new Response("Not found: this is a hosted build without the dev server.\n", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    } else {
      res = await shellFile(request, env, ctx);
    }
    const out = new Response(res.body, res);
    const h = out.headers;
    h.set("X-Content-Type-Options", "nosniff");
    h.set("Referrer-Policy", "strict-origin-when-cross-origin");
    h.set("X-Frame-Options", "DENY");
    if (addressed) {
      // Served at appOS's own origin but written by an app: nothing in it runs, whatever its type says (the cloud sets
      // the same on an agent's answers; the shell's page CSP would let scripts from 'self' run).
      h.set("Content-Security-Policy", "sandbox; default-src 'none'");
    } else if ((h.get("Content-Type") ?? "").startsWith("text/html")) {
      h.set("Content-Security-Policy", csp(env.APPOS_APPS_SRC ?? APPS_SRC, issuerOf(env)));
      h.set("Cache-Control", "no-cache");
    } else if (pathname === "/sw.js" || pathname === "/manifest.webmanifest") {
      // The PWA's service worker and manifest: always checked for updates.
      h.set("Cache-Control", "no-cache");
    } else if (isStorePath(pathname)) {
      // Per person: never shared by a cache, never readable by other sites.
      h.set("Cache-Control", "private, no-cache");
      h.set("Vary", "Cookie");
      // Members' files: no other site reads them (staticFile opens bundles to every origin).
      for (const name of ["Access-Control-Allow-Origin", "Access-Control-Expose-Headers"]) h.delete(name);
      if (pathname.endsWith(".swbn") && res.ok) h.set("Content-Type", "application/webbundle");
    } else if (pathname.startsWith("/apps/")) {
      // Published app feeds (public/apps/: the Docs app). Signed files, so
      // any dashboard may fetch them; always revalidated, so a push to main
      // is the release.
      h.set("Cache-Control", "no-cache");
      h.set("Access-Control-Allow-Origin", "*");
      if (pathname.endsWith(".swbn")) h.set("Content-Type", "application/webbundle");
    } else if (pathname.startsWith("/assets/") && res.ok) {
      h.set("Cache-Control", "public, max-age=31536000, immutable");
    }
    return out;
  },
};
