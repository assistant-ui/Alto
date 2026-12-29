// Cloudflare Worker for Alto. Signed out, it is a guest's, on the device. With ALTO_DISCORD_GATE, signing in is for people
// in Alto's Discord, which anyone may join (discord-gate.ts); with ALTO_MEMBERS_ONLY, for members, and a guest gets Home
// alone (members-only.ts). Both are in workers/dashboard/wrangler.jsonc.
// Serves the built dashboard (dist/) from Workers static assets, with SPA
// fallback, and adds security headers. The dev-only endpoints under
// /__alto/ (relay, MCP, push, token) don't exist here: they answer 404
// instead of falling back to index.html.
//
// Sign-in: /api/auth/* is aui-auth (an installed Safari app's through the browser: handoff.ts), as the origin client
// https://appos.assistant-ui.workers.dev (aui.json; the Worker appos), or https://alto-os.com on that host (the Worker
// alto, wrangler.alto.jsonc; assistant-internal docs/first-party-auth.md, section 9): no registration, each Worker proves
// its origin with a fresh Cloudflare OIDC token from its ACCOUNTS_OIDC binding (oidc_tokens), which names the Worker;
// accounts ties it to the origin by its rule and Cloudflare's routing. Tokens live in host-only
// cookies page scripts never see. /api/cloud/* goes to the cloud worker's ShellEntry with the
// person's access token as a bearer, so the cloud verifies who they are
// itself. On a laptop (`pnpm dev`, scripts/dev/dev-backend.ts) it runs with
// AUI_ENV=dev: sign-in goes through staging accounts as http://localhost:10031,
// or through AUI_ISSUER, and the local cloud. /api/cloud/app/* goes to the cloud's
// AppEntry: app backend requests the shell relays from an app's handle, and
// an app's own with its DBAT token, from its origin (app-direct.ts).
import { cookieOf, cookiePairs } from "../cloud/identity/auth/cookies";
import { DBCR_FLOW_HEADER, FLOW_COOKIE } from "../cloud/identity/oauth/sign-in";
import { createAuth, resolveEnvironment, tokenCookieNames, type AuiJson } from "aui-auth";
import aui from "./aui.json";
import { csp } from "./csp";
import { WorkerEntrypoint } from "cloudflare:workers";
import { isStoreMember, isStorePath, isTeam, normalize, STORE_PAGE } from "./store";
import { EXPLORE, isLandingFile, isLandingPage, isProgramFile, membersOnly, refusal } from "./members-only";
import { movedDoc, pageAt, wordsAt } from "./explore/pages";
import { ALTO_VIDEO } from "./src/name";
import { miniAt, miniRoot, type MiniApp } from "./src/mini/apps";
import { SHELL_PAGES, isGuestPage, isNowhere } from "./src/shell/shell-paths";
import { parseMintPath } from "../cloud/apps/publishing/mint-core";
import { NEW_HOST, newDid, OLD_HOST, oldDocument, servedOnNew } from "./app-moves";
import { appFileAt, catalogFor, feedPath, mayListNone, storeCatalog, uploadsFeed, type Upload } from "./store-uploads";
import { BUNDLE_BY_HASH, BUNDLE_FILES, bundleUrl } from "./src/lib/bundle-url";
import { DESKTOP_APP, END_SIGN_IN, PERSON_HEADER, SIGNED_IN_COOKIE, CLIENT_IP_HEADER, GUEST_HEADER, UNSHARED_APPS, isPlatformHeader, isProxyHeader } from "../../packages/protocol/src/cloud-headers";
import { FILE_KEY_HEADER } from "./src/files/livefile/protocol";
import { cachedResponse, type CachedAsset } from "./src/lib/cached-asset";
import { leaving, readRequestCapped } from "../cloud/platform/bodies";
import { withoutCookies } from "../cloud/identity/auth/cookies";
import { cutAnswer, isRestart } from "../cloud/runtime/runner/runner-reset";
import { batchFiles, HttpRangeSource, RangeBundle, readHead } from "../../packages/app-bundle/src/swbn/range";
import { hex } from "../../packages/app-bundle/src/swbn/digest";
import { emailVerifiedIn, dropsToken, renewOnce, withoutBody, type RenewalStore, type TokenNames } from "./renewal";
import { signInUnread, signInUnsure } from "./sign-in-state";
import { parseGitAddress } from "./src/lib/address";
import { parseResourcePath } from "../cloud/identity/oauth/oauth";
import { sessionOfPath } from "../cloud/agents/sessions/protocol";
import { OAUTH_FRONT } from "../cloud/identity/oauth/routes";
import { ipKey } from "../cloud/ip-key";
import { GUEST_REPORTS, MAX_REPORTS_BYTES, errorReportLines, reportEvent } from "./src/platform/telemetry/error-reports";
import { GUEST_TIMINGS, MAX_TIMINGS_BYTES, readTimings, timingFields } from "./src/platform/telemetry/timings";
import { MEMBERS_ONLY } from "../cloud/identity/auth/auth";
import { atprotoClientMetadata } from "../cloud/integrations/connections/atproto-client";
import { clientMetadata } from "./client-metadata";
import { dbatRoute, endBrokerCookie, isDbatPath, syncBrokerCookie, type DbatCloud, type DbatDeps } from "./dbat";
import { guestAnswer, guestIn, namingGuest, takesGuest, type GuestCloud } from "./guest";
import { appPreflight, directAppOrigin, withAppCors } from "./app-direct";
import { FORM_TO, APP_SITE_ASSOCIATION, handoffRoute } from "./handoff";
import { beforeSignIn, discordAuthRoute, discordGateOn, discordRefusal, sharedFilePage, SIGN_IN_TAKES, type DiscordCloud } from "./discord-gate";
import { DISCORD_GATE, DISCORD_INVITE } from "../cloud/integrations/discord";
import { HASHED_FILE } from "./built-files";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  CLOUD?: DbatCloud & DiscordCloud & GuestCloud & {
    fetch(request: Request): Promise<Response>;
    /** The record of sign-in renewals (workers/cloud/integrations/renewals.ts, through ShellEntry): see workers/dashboard/renewal.ts. */
    renewalGet(id: string): Promise<string | null>;
    renewalPut(id: string, value: string): Promise<void>;
    /** Installed apps' sign-in hand-offs (handoff.ts, workers/cloud/integrations/renewals.ts). */
    handoffBegin(id: string, value: string, key: string): Promise<boolean>;
    handoffLook(id: string): Promise<{ value: string; done: boolean } | null>;
    handoffContinue(id: string, safari: string, had: string | null): Promise<"bound" | "again" | null>;
    handoffKeep(id: string, safari: string, result: string, code: string): Promise<string | null>;
    handoffRedeem(id: string, key: string, code: string): Promise<{ result: string } | { left: number } | null>;
    /** An app's builds uploaded to the App Store, newest first (workers/dashboard/store-uploads.ts). */
    storeFeed(did: string): Promise<Upload[]>;
    storeHeads(dids: string[]): Promise<Record<string, Upload>>;
  };
  /** The cloud's AppEntry: app backend requests from this page's handle bridge. */
  CLOUD_APP?: { fetch(request: Request): Promise<Response> };
  AUI_ENV?: string;
  /** A local accounts for `pnpm dev` (http://localhost:3000); aui-auth refuses it in place of production's. */
  AUI_ISSUER?: string;
  /** The oidc_tokens binding for accounts (wrangler.jsonc): each token proves this Worker's origin. Has no signer under wrangler dev. */
  ACCOUNTS_OIDC?: { getToken(): Promise<string> };
  /** Set (https://alto-os.com): the shell moved there, and its page loads on any other origin redirect (movedTo). */
  ALTO_MOVED_TO?: string;
  /** "1": first-party apps' old DID documents say AltoMovedTo their alto-os.com DIDs (app-moves.ts). Simon's to set. */
  ALTO_APPS_MOVED?: string;
  /** More emails that see the App Store once verified, comma separated (a secret; workers/dashboard/store.ts). */
  STORE_EXTRA_MEMBERS?: string;
  /** "1": only App Store members load the shell or use the signed-in cloud routes (workers/dashboard/members-only.ts). */
  ALTO_MEMBERS_ONLY?: string;
  /** Who may open Alto's apps by themselves, at /app/<name>/ (miniPage): accounts' ids, by spaces, "*" for everyone. Unset: nobody. */
  ALTO_MINI?: string;
  /** "1": Alto's Discord gate, using Alto signed in takes being in Alto's Discord (discord-gate.ts, workers/cloud/integrations/discord.ts). */
  ALTO_DISCORD_GATE?: string;
  /** Dynamic client registrations and device authorizations (POST /oauth/register, /oauth/device_authorization), one count per client IP (an IPv6 /64) per minute, before the cloud. */
  /** The token and revocation endpoints, per address: far above what the agents behind one address ask. */
  TOKEN_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  REGISTER_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  GUEST_REPORT_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** The web shims apps run on, comma separated, `{key}` for the label: whose origins DBAT's broker serves (dbat.ts). */
  ALTO_SANDBOXES?: string;
  /** The bucket alto-built-files: every deploy's hashed files (keptFile). */
  BUILT_FILES?: Pick<NonNullable<Env["DOWNLOADS"]>, "get">;
  /**
   * The bucket alto-downloads, which macDownload hands out: desktop/ holds Alto for Mac's builds and the manifest that
   * names the newest, once it is released; agentbase/ keeps Agentbase's last build, which nothing updates any more.
   * video/ holds the videos that are too large for the repository (siteVideo), and whats-new/ what changed, day by day (whatsNewFile).
   */
  DOWNLOADS?: {
    get(key: string, options?: { range: { offset: number; length: number } }): Promise<{ body: ReadableStream; size: number; httpEtag: string; httpMetadata?: { contentType?: string }; json<T>(): Promise<T> } | null>;
    head(key: string): Promise<{ size: number; httpEtag: string; httpMetadata?: { contentType?: string } } | null>;
  };
}

/** A live file, by its link. Making one (/api/cloud/files itself) takes a sign-in, as the rest of the cloud does. */
const isFilesPath = (p: string) => p.startsWith("/api/cloud/files/");
/** An app server's secrets (workers/cloud/apps/deployment/secrets.ts): the publisher's signature is the credential, from the CLI. */
const isSecretsPath = (p: string) => p.startsWith("/api/cloud/secrets/");
/** A webhook delivery to a LiveWorker: the path's key is the credential, from the sending service. */
const isHookPath = (p: string) => p.startsWith("/api/cloud/hook/");
/** An Agentbase host's own calls (workers/cloud/agents/sessions/agentbase.ts): its socket and its sessions' logs, on the host's token. */
const isAgentbasePath = (p: string) => p.startsWith("/api/cloud/agentbase/");
/** A build uploaded to the App Store (workers/dashboard/store-uploads.ts): its signature is the credential. */
const isStoreUploadPath = (p: string) => p.startsWith("/api/cloud/store/");

/**
 * The shell's origins in production, each its own origin client at accounts: aui.json's (the Worker appos) and
 * alto-os.com (the Worker alto). Both run the same build; each origin's sign-in is its own (host-only cookies), and the cloud takes either's tokens (AUI_AUDIENCE).
 */
const ALTO_ORIGIN = "https://alto-os.com";
/** The origin client that serves `request`: alto-os.com's on that host, aui.json's everywhere else. */
const clientOriginOf = (request: Request) => (new URL(request.url).origin === ALTO_ORIGIN ? ALTO_ORIGIN : aui.origin);

/** Production signs in only once the origin can be proven (the OIDC binding); a local dev worker (AUI_ENV=dev) needs none. */
function signInReady(env: Env) {
  return Boolean(env.ACCOUNTS_OIDC) || env.AUI_ENV === "dev";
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

/**
 * What stays on the old origin once the shell moved (ALTO_MOVED_TO): everything programs and other sites reach by
 * its address, which nothing can move. Its APIs and sign-in (accounts' callback, apps' provider callbacks at /dbcr),
 * its OAuth issuer and consent page, DBAT's broker, Mint's, and the ways back a sign-in started here comes to
 * (/accounts, /settings/atproto, /settings/connections: src/main.tsx's routes for them). The DID documents and update
 * feeds under /apps/ stay too, as programs' fetches and store files; /apps/<id> page loads are an open app's tab,
 * which moves.
 */
const STAYS = ["/api/", "/dbcr/", "/dbat/", "/oauth/", "/.well-known/", "/mint/", "/accounts", "/settings/atproto", "/settings/connections"];

/**
 * A page load of the shell on an origin it moved from: a 301 to the same page at ALTO_MOVED_TO (alto-os.com since
 * Dec 17: Simon, AUI-1052, "should go away", and the browser data people had there is dropped). An installed app (PWA)
 * of the old origin opens the new one as a page out of its scope; people install it again from there.
 */
function movedTo(request: Request, env: Env): Response | undefined {
  const to = env.ALTO_MOVED_TO;
  const url = new URL(request.url);
  if (!to || url.origin === to || !isPageLoad(request) || isStorePath(url.pathname)) return undefined;
  if (STAYS.some((p) => url.pathname === p.replace(/\/$/, "") || url.pathname.startsWith(p))) return undefined;
  return new Response(null, { status: 301, headers: { Location: `${to}${url.pathname}${url.search}` } });
}

/** Sent by a browser: an Origin or fetch metadata, or (`cookie`) a cookie. Routes for programs refuse these. */
function fromBrowser(request: Request, cookie = true): boolean {
  const h = request.headers;
  return h.get("origin") !== null || h.get("sec-fetch-site") !== null || (cookie && h.get("cookie") !== null);
}

/** App origins. */
const APPS_SRC = "https://*.apps.auiusercontent.com";

/** Runs a call a sign-in waits for (accounts, this origin's proof, the renewal record) and logs which one it was and how long it took: no address, person or token. */
async function timed<T>(step: string, run: () => Promise<T>): Promise<T> {
  const at = Date.now();
  try {
    return await run();
  } finally {
    console.log(JSON.stringify({ src: "alto", event: "sign-in-step", step, ms: Date.now() - at }));
  }
}

type Auth = { auth: ReturnType<typeof createAuth>; issuer: string; clientId: string };
/** Each origin client's sign-in, made once per isolate. */
const auths = new Map<string, Auth>();
function signInOf(env: Env, request: Request): Auth {
  const origin = clientOriginOf(request);
  let a = auths.get(origin);
  if (!a) {
    const where = resolveEnvironment({ ...(aui as AuiJson), origin }, {
      AUI_ENV: env.AUI_ENV,
      AUI_ISSUER: env.AUI_ISSUER,
    });
    const proof = env.ACCOUNTS_OIDC;
    a = {
      issuer: where.issuer,
      clientId: where.clientId,
      auth: createAuth({
        ...where,
        oidcToken: proof && { getToken: () => timed("proof", () => proof.getToken()) },
        fetch: (input, init) => timed(new URL(input instanceof Request ? input.url : input).pathname.split("/").at(-1)!, () => fetch(input, init)),
        errorPath: "/",
        afterLogoutPath: "/",
      }),
    };
    auths.set(origin, a);
  }
  return a;
}
const authFor = (env: Env, request: Request) => signInOf(env, request).auth;

/** Whether an access token verifies for this sign-in (renewal.ts trusts its expiry only then). */
const verifyFor = (env: Env, request: Request) => async (token: string) => (await authFor(env, request).verifier.verify(token)) !== null;

/** The accounts issuer, once sign-in is set up (the CSP lets Sign out's form go there). */
function issuerOf(env: Env, request: Request): string | undefined {
  if (!signInReady(env)) return undefined;
  try {
    return signInOf(env, request).issuer;
  } catch {
    return undefined;
  }
}

/** The part of the Workers execution context this file uses. */
type Ctx = { waitUntil(promise: Promise<unknown>): void };

/**
 * The request's session. The auth library shares one in-flight load of the issuer's keys between requests, and
 * a request that ends (its client went away) while it loads leaves the others waiting on a promise that never
 * settles. waitUntil keeps this request alive until its part is done, so a load it started always finishes.
 */
function sessionOf(request: Request, env: Env, ctx: Ctx) {
  const resolving = renewOnce(withoutBody(request), renewals(env), names(request, env), verifyFor(env, request), (r) => authFor(env, request).resolve(r), (r) => r.setCookies, (p) => ctx.waitUntil(p)).then(({ result, setCookies, stale }) => ({
    ...result,
    // Only a browser's sign-in names a web session: a CLI's device login token, put in the cookie, signs nobody in.
    session: result.session?.principal.sessionId ? result.session : null,
    /** Resolved to someone with no web session: definitely no sign-in here, not one that couldn't be renewed. */
    resolvedWithoutWebSession: !!result.session && !result.session.principal.sessionId,
    /** Who is signed in couldn't be read just now: answered with unread(), never as signed out. */
    unread: signInUnread({ signedIn: !!result.session, stale, dropped: result.refused || dropsToken(setCookies, names(request, env)), hasTokenCookie: hasTokenCookie(request, names(request, env)) }),
    setCookies,
  }));
  ctx.waitUntil(resolving.catch(() => {}));
  return resolving;
}

/**
 * The request's sign-in and what refuses it: what a page, the check it asks for (arrived) and DBAT go by, so a new gate is
 * added here, for all three. `refusal`: the answer in its place, for someone signed in: `members` (Members only), else an
 * address that isn't confirmed or the Discord. Nobody signed in is refused nothing here. `unsure`: nobody, but not for
 * certain (accounts unreachable): no sign-out.
 */
async function gatedSession(request: Request, env: Env, ctx: Ctx) {
  // Before the Worker has its key (a new Worker's first deploy), nobody is signed in.
  if (!signInReady(env)) return { session: null, setCookies: [], unread: false, unsure: false, members: null, refusal: null };
  const { session, setCookies, refused, resolvedWithoutWebSession, unread } = await sessionOf(request, env, ctx);
  const members = membersOnly(env) && session ? refusal(request, session, env.STORE_EXTRA_MEMBERS, isPageLoad(request)) : null;
  const gate = members ? null : await discordRefusal(request, session, env, env.CLOUD, isPageLoad(request));
  const unsure = signInUnsure({ session, refused, resolvedWithoutWebSession, hasTokenCookie: hasTokenCookie(request, names(request, env)) });
  return { session, setCookies, unread, unsure, members, refusal: members ?? gate };
}

/** The sign-in's token cookies for this request: only these are renewed (workers/dashboard/renewal.ts). */
function names(request: Request, env: Env): TokenNames {
  return tokenCookieNames(request, signInOf(env, request).clientId);
}

/** Where sign-in renewals are written down (workers/dashboard/renewal.ts): the cloud's record, else nowhere. */
function renewals(env: Env): RenewalStore {
  const cloud = env.CLOUD;
  return {
    get: async (id) => (cloud ? timed("record-read", () => cloud.renewalGet(id)) : null),
    put: async (id, value) => {
      if (cloud) await timed("record-write", () => cloud.renewalPut(id, value));
    },
  };
}

/** The answer while who is signed in can't be read: ask again soon. */
const unread = () =>
  Response.json({ error: "temporarily_unavailable", message: "Alto can't check your sign-in right now. Try again in a moment." }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "5" } });

/** Whether aui-auth's answer to /api/auth/session says nobody is signed in only because it couldn't be read. */
async function sessionUnread(request: Request, env: Env, res: Response, setCookies: string[], stale: boolean): Promise<boolean> {
  if (new URL(request.url).pathname !== "/api/auth/session" || !res.ok) return false;
  const { user } = (await res.clone().json()) as { user: unknown };
  const n = names(request, env);
  return signInUnread({ signedIn: !!user, stale, dropped: dropsToken(setCookies, n), hasTokenCookie: hasTokenCookie(request, n) });
}

/**
 * aui-auth's answer to /api/auth/session, with whether accounts has confirmed the person's address (`user.emailConfirmed`):
 * for Alto Desktop, whose dialog before a Mac is added names an address only when it is (harness-sdk; nothing here reads it).
 * The address alone counts, not that accounts vouches for its staff. From the access token the answer was made of, the renewed one if there is one.
 */
async function withConfirmed(request: Request, env: Env, res: Response, setCookies: string[]): Promise<Response> {
  if (new URL(request.url).pathname !== "/api/auth/session" || !res.ok) return res;
  const said = (await res.clone().json()) as { user?: object | null };
  if (!said.user) return res;
  const name = names(request, env).accessToken;
  const token = setCookies.find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1).split(";")[0] ?? cookieOf(request.headers.get("cookie"), name);
  const emailConfirmed = !!token && emailVerifiedIn(token);
  const headers = new Headers(res.headers);
  headers.delete("Content-Length");
  return Response.json({ ...said, user: { ...said.user, emailConfirmed } }, { status: res.status, headers });
}

/** aui-auth's own routes (/api/auth/*), with renewals handled as for every other request. */
async function authRoute(asked: Request, env: Env, ctx: Ctx): Promise<Response | null> {
  // The page's own sign-out (packages/protocol/src/cloud-headers.ts): a logout in all, but for its answer.
  const ends = new URL(asked.url).pathname === END_SIGN_IN;
  const request = ends ? new Request(new URL("/api/auth/logout", asked.url), asked) : asked;
  const handling = renewOnce(request, renewals(env), names(request, env), verifyFor(env, request), (r) => authFor(env, request).handle(r), (res) => res?.headers.getSetCookie() ?? [], (p) => ctx.waitUntil(p));
  ctx.waitUntil(handling.catch(() => {}));
  const { result, setCookies, stale } = await handling;
  if (!result) return null;
  const said = (await sessionUnread(request, env, result, setCookies, stale)) ? unread() : await withConfirmed(request, env, result, setCookies);
  const { pathname } = new URL(request.url);
  const res = pathname === "/api/auth/session" ? namingGuest(request, said) : said;
  // Starting to sign in counts as opening the drafts made without an account: they are there when the person is back.
  const guest = pathname === "/api/auth/login" ? guestIn(request) : undefined;
  if (guest) ctx.waitUntil(Promise.resolve(env.CLOUD?.guestSeen?.(guest)).catch(() => {}));
  // Signed out (aui-auth answered its redirect): the broker cookie's sign-in ends too, its refresh cookies with it.
  if (env.CLOUD && request.method === "POST" && new URL(request.url).pathname === "/api/auth/logout" && res.status === 303) {
    const token = cookieOf(request.headers.get("cookie"), names(request, env).accessToken);
    if (token) await env.CLOUD.dbatSignOut?.(token).catch(() => {});
    setCookies.push(...(await endBrokerCookie(request, env.CLOUD)));
  }
  // Another sign-in, or none: the next page is looked at whole. One that has ended takes the broker's with it: the page didn't wait to do that.
  if (passed(request)) {
    const ended = dropsToken(setCookies, names(request, env)) || !hasTokenCookie(request, names(request, env));
    if (ended && env.CLOUD && pathname === "/api/auth/session") setCookies.push(...(await endBrokerCookie(request, env.CLOUD)));
    if (ended || pathname === "/api/auth/callback" || pathname === "/api/auth/logout") setCookies.push(passedCookie(false));
  }
  // Signed in, whoever sent them here: the next page knows that somebody is, before it can read who.
  const token = `${names(request, env).accessToken}=`;
  if (new URL(request.url).pathname === "/api/auth/callback" && setCookies.some((c) => c.startsWith(token) && !c.startsWith(`${token};`))) {
    setCookies.push(`${SIGNED_IN_COOKIE}=1; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}`);
  }
  if (ends && res.status === 303) {
    const headers = new Headers({ "cache-control": "no-store" });
    for (const c of setCookies) headers.append("set-cookie", c);
    return Response.json({ to: res.headers.get("location") }, { headers });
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
// Who may read the catalog (/apps/catalog.json) and the apps listed only in the store
// (/apps/<dir>/ for STORE_ONLY_DIRS): store.ts says. Draw stays public: its install links and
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
 * Immutable build-number → hash map for /apps/<app>/<app>-<build>.wbn (or .swbn, from before; capped at 256 entries). Feeds list builds by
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
  const { session, setCookies, unread: unknown } = await sessionOf(request, env, ctx);
  let res: Response;
  // Open sign-up: the store's apps are for anyone, as links open them signed out; the catalog for anyone signed in and
  // through the Discord gate; the apps it doesn't list yet for members alone.
  const path = normalize(new URL(request.url).pathname);
  const everyone = !membersOnly(env) && path !== "/apps/unpublished.json";
  const gate = everyone && path === "/apps/catalog.json" ? await discordRefusal(request, session, env, env.CLOUD, false) : null;
  if (everyone && path !== "/apps/catalog.json") {
    res = await appFile(request, env);
  } else if (unknown) {
    res = unread();
  } else if (!session) {
    res = Response.json({ error: "sign-in-required", message: "Sign in to see the App Store." }, { status: 401 });
  } else if (gate) {
    res = gate;
  } else if (!everyone && !isStoreMember(session, env.STORE_EXTRA_MEMBERS)) {
    res = Response.json(
      { error: "not-a-member", message: "The App Store is for verified @assistant-ui.com emails and a few listed others." },
      { status: 403 },
    );
  } else if (path === "/apps/catalog.json") {
    // The index is an optimization. An unavailable or slow cloud still leaves the ordinary catalog and feeds. Never the
    // file itself, which lists the team's apps too (catalogFor).
    const cloud = env.CLOUD;
    const team = isTeam(session);
    const latest = !cloud ? Promise.resolve(undefined) : storeCatalog(team, (dids) => cloud.storeHeads(dids)).catch(() => undefined);
    ctx.waitUntil(latest);
    const snapshot = await Promise.race([latest, new Promise<undefined>((resolve) => setTimeout(resolve, 500))]);
    res = Response.json(snapshot ?? catalogFor(team), { headers: { "Cache-Control": "private, no-store" } });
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
  firstScripts?: string;
}

// Settled shell index.html per isolate, skipping env.ASSETS.fetch() on warm SPA navigations (each deploy starts fresh isolates).
let cachedShell: CachedShellHtml | undefined;

/** The page's own scripts and styles under `dir` (the shell's /assets/, the landing page's /explore/assets/) as a Link header. */
function extractShellLinks(html: string, dir = "/"): string | undefined {
  const links: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<[^>]*\b(?:href|src)="(\/[^"]+\.(?:css|js))"[^>]*>/g)) {
    // One the page itself preloads with its integrity (scripts/build/react-runtime.ts): asked for without it here, the browser refuses the page's own.
    if (!m[1]!.startsWith(`${dir}assets/`) || /\bintegrity=/.test(m[0])) continue;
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
      firstScripts: html.match(/<meta name="first-home-scripts" content="('sha256-[A-Za-z0-9+/]{43}=' 'sha256-[A-Za-z0-9+/]{43}=')">/)?.[1],
      headers: linkHeader ? { Link: linkHeader } : undefined,
    };
    return cachedShell;
  } catch {
    return undefined;
  }
}

/** Home in the page itself, as the build drew it (scripts/build/first-home.ts), and the hashes of its scripts, which show it and Welcome over it, for the page's policy. */
let firstPage: (CachedAsset & { scripts: string }) | undefined;
async function loadFirstPage(env: Env, url: string) {
  if (firstPage) return firstPage;
  const compressed = async () => {
    const r = await env.ASSETS.fetch(new Request(new URL("/first-home.html.br", url)));
    if (!r.ok || (r.headers.get("Content-Type") ?? "").startsWith("text/html")) {
      void r.body?.cancel();
      return undefined;
    }
    return { body: await r.arrayBuffer(), etag: r.headers.get("ETag") ?? undefined };
  };
  const [shell, small] = await Promise.all([loadShellHtml(env, url), compressed().catch(() => undefined)]);
  if (!shell?.firstScripts || !small?.body.byteLength) return shell;
  return (firstPage = { ...small, contentType: shell.contentType, headers: shell.headers, scripts: shell.firstScripts });
}

/** That page, compressed as the build has it. Cloudflare compresses none of our pages (no-transform). */
function firstHome(page: CachedAsset, request: Request): Response {
  const res = cachedResponse(page, request);
  if (res.status !== 200) return res;
  const headers = new Headers(res.headers);
  headers.set("Content-Encoding", "br");
  headers.append("Vary", "Accept-Encoding");
  return new Response(res.body, { headers, encodeBody: "manual" } as ResponseInit);
}

/** What sites and newsletters add to a link to say where it was: it asks nothing of Home. Any other name may (a store tab, a sign-in's error). */
const CAMPAIGN = /^(?:utm_\w+|ref|fbclid|gclid|gbraid|wbraid|dclid|msclkid|twclid|ttclid|li_fat_id|igshid|igsh|mc_cid|mc_eid)$/;

/**
 * Whether Home is asked for by a browser with no sign-in and no draft of a guest's (guest.ts): it may be a first visit, and
 * gets Home in the page. Whoever arranged their Home without an account has nothing here that says so: the page looks
 * at what this browser has and shows it to nobody it isn't for (src/first-home-page.ts).
 */
const mayBeFirst = (request: Request, env: Env): boolean =>
  [...new URL(request.url).searchParams.keys()].every((name) => CAMPAIGN.test(name)) && takesBrotli(request) && !hasTokenCookie(request, names(request, env)) && !guestIn(request) && !passed(request) && cookieOf(request.headers.get("cookie"), SIGNED_IN_COOKIE) === undefined;

/** The shell's pages. Not apps nor explore, which files are under too: those have their own checks (appFile), and Apps' page is /apps alone. */
const KNOWN_SPA_ROUTE = new RegExp(`^/(?:${SHELL_PAGES.filter((p) => p !== "apps" && p !== "explore").join("|")})(?:/|$)`, "i");
const APP_TAB_SPA_ROUTE = /^\/apps\/(?:start-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i;

/** A file's address under /apps/ and Mint's /mint/, which no page of the shell has. */
const APP_FILE = /^\/(?:apps|mint)\/.+\.(?:json|s?wbn)$/;

/**
 * An app's files under /apps/ from the App Store's uploads (workers/dashboard/store-uploads.ts): its feed, its stable bundle
 * (the newest build), each build's own file name, and its CLI from the newest build. Every other path is a static
 * file (DID documents, icons, the catalog).
 */
async function appFile(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  const clean = new URL(normalize(pathname), "https://alto.local").pathname;
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    (clean === "/" ||
      KNOWN_SPA_ROUTE.test(clean) ||
      isLandingPage(clean) ||
      STORE_PAGE.test(clean) ||
      /^\/apps\/?$/i.test(clean) ||
      APP_TAB_SPA_ROUTE.test(clean) ||
      (isPageLoad(request) && Boolean(parseResourcePath(clean, ""))))
  ) {
    const shell = await loadShellHtml(env, request.url);
    if (shell) return cachedResponse(shell, request);
  }
  const read = request.method === "GET" || request.method === "HEAD";
  const didDoc = read ? /^\/apps\/([a-z0-9][a-z0-9-]{0,62})\/did\.json$/.exec(normalize(pathname))?.[1] : undefined;
  if (didDoc) return appDidDocument(request, env, didDoc);
  const host = new URL(request.url).hostname;
  let file = read ? appFileAt(pathname, host) : undefined;
  if (file?.own) {
    const id = await ownDocumentId(env, file.own, request.url);
    if (id === undefined) return env.ASSETS.fetch(request);
    // An app made on alto-os.com (pnpm app:new): its files there are its own DID's, not the old host's.
    if (id === newDid(file.own)) {
      if (host !== NEW_HOST) return NOT_FOUND();
      file = { ...file, did: id };
    }
  }
  if (!file) return (await squeezedFile(request, env, pathname)) ?? env.ASSETS.fetch(request);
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
    if (file.kind === "feed") return uploads.length || mayListNone(file.did) ? Response.json(uploadsFeed(uploads, file.did)) : NOT_FOUND();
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

/**
 * A first-party app's DID document (app-moves.ts): on alto-os.com its new DID's, made from the old one's; on any other
 * host the old DID's, with AltoMovedTo once ALTO_APPS_MOVED is "1", and another app's as it is there. An app made on
 * alto-os.com (pnpm app:new) has its own document there, served as it is, and none on other hosts.
 */
async function appDidDocument(request: Request, env: Env, app: string): Promise<Response> {
  const asset = await env.ASSETS.fetch(new Request(new URL(`/apps/${app}/did.json`, request.url)));
  if (!asset.ok || (asset.headers.get("Content-Type") ?? "").startsWith("text/html")) return NOT_FOUND();
  const old: unknown = await asset.json().catch(() => undefined);
  const native = (old as { id?: unknown } | undefined)?.id === newDid(app);
  const onNew = new URL(request.url).hostname === NEW_HOST;
  const doc = onNew ? servedOnNew(app, old) : native ? undefined : oldDocument(old, env.ALTO_APPS_MOVED === "1");
  if (!doc) return NOT_FOUND();
  return new Response(request.method === "HEAD" ? null : `${JSON.stringify(doc, null, 2)}\n`, { headers: { "Content-Type": "application/did+json" } });
}

/** The id of public/apps/<app>/did.json; undefined when there is none (a missing file falls back to the SPA's index.html). */
async function ownDocumentId(env: Env, app: string, base: string): Promise<string | null | undefined> {
  const res = await env.ASSETS.fetch(new Request(new URL(`/apps/${app}/did.json`, base)));
  if (!res.ok || (res.headers.get("Content-Type") ?? "").startsWith("text/html")) return undefined;
  const id = ((await res.json().catch(() => null)) as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id : null;
}

/** The page of an app by itself (src/mini/main.tsx), as the build has it, kept per isolate as the shell's is. */
const miniPages = new Map<string, CachedAsset>();
async function loadMiniPage(env: Env, app: MiniApp, url: string): Promise<CachedAsset | undefined> {
  const kept = miniPages.get(app.path);
  if (kept) return kept;
  const r = await env.ASSETS.fetch(new Request(new URL(miniRoot(app), url)));
  const body = await r.arrayBuffer();
  const html = new TextDecoder().decode(body);
  // The assets answer a page they don't have with the shell's.
  if (!r.ok || !html.includes(`href="${miniRoot(app)}manifest.webmanifest"`)) return undefined;
  const link = extractShellLinks(html);
  const page = { body, contentType: "text/html; charset=utf-8", etag: r.headers.get("ETag") ?? undefined, headers: link ? { Link: link } : undefined };
  miniPages.set(app.path, page);
  return page;
}

/**
 * A page load at /app/<name>/ or under it: that app's own page, for whom ALTO_MINI names, past the gates every page has.
 * Anyone else goes to Alto, and someone signed out signs in first. The page itself holds nothing of anybody's.
 */
async function miniPage(request: Request, env: Env, ctx: Ctx, app: MiniApp): Promise<Response> {
  const url = new URL(request.url);
  // The manifest's scope ends in the slash.
  if (url.pathname === miniRoot(app).slice(0, -1)) return new Response(null, { status: 301, headers: { Location: `${miniRoot(app)}${url.search}` } });
  const to = (path: string) => new Response(null, { status: 302, headers: { Location: path, "Cache-Control": "no-store" } });
  const on = (env.ALTO_MINI ?? "").split(/\s+/).filter(Boolean);
  if (!on.length || !signInReady(env)) return to("/");
  const { session, setCookies, unread: unknown, refusal: no } = await gatedSession(request, env, ctx);
  if (unknown) return withCookies(unread(), setCookies);
  if (no) return withCookies(no, setCookies);
  if (!session) return withCookies(to(`/api/auth/login?${new URLSearchParams({ return: url.pathname + url.search })}`), setCookies);
  if (!on.includes("*") && !on.includes(session.user.id)) return withCookies(to("/"), setCookies);
  const page = await loadMiniPage(env, app, request.url);
  if (!page) return withCookies(to("/"), setCookies);
  const broker = env.CLOUD ? await syncBrokerCookie(request, dbatSession(session), env.CLOUD, extraMembers(env)) : [];
  return withCookies(cachedResponse(page, request), [...setCookies, ...broker, passedCookie(true)]);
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
 * The shell's page and files. With ALTO_MEMBERS_ONLY they are for members (workers/dashboard/members-only.ts), and for
 * a guest, someone signed out, at Home, Explore, the privacy policy, the terms and the pages of what is on the device
 * (src/shell/shell-paths.ts GUEST_PAGES): the shell as it is with no account,
 * and its code is served to run it. Signing in is still a member's, and so are the cloud's routes (cloudRoute). A file
 * programs fetch is served to anyone.
 */
async function shellFile(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  const { pathname } = new URL(request.url);
  const read = request.method === "GET" || request.method === "HEAD";
  // / is Home, the shell: for someone signed out too, as a guest.
  const atHome = pathname === "/" && read && isPageLoad(request);
  // /explore, the docs, Alto for Mac, the privacy policy and the terms are for everyone. They are pages of the shell (src/pages/explore.tsx) for
  // whoever has it, a member or a guest; anyone else gets the landing page's own, which draws the same (explore/), and
  // /explore/ is where its files are. The texts are for whatever asks: a program that reads them says nothing of itself.
  const landing = pageAt(pathname);
  const words = wordsAt(pathname);
  const atLanding = landing !== undefined && read && (isPageLoad(request) || words !== undefined);
  // An address nothing can be at: the shell says so (src/pages/path-open.tsx), to a guest too.
  const nowhere = read && isPageLoad(request) && isNowhere(pathname);
  // With both gates off anyone may have the shell, but a page load still says so to whoever signed in under an address that
  // isn't confirmed (discordRefusal).
  if (!membersOnly(env) && !discordGateOn(env) && !atLanding && !isPageLoad(request)) return notFound(await appFile(request, env), nowhere);
  if (isProgramFile(pathname) || isLandingFile(pathname)) {
    const res = await appFile(request, env);
    if (!(res.headers.get("Content-Type") ?? "").startsWith("text/html")) return res;
  }
  // A browser whose sign-in passed all below, not long ago (PASSED_COOKIE): the page and its scripts go out at once, and
  // the page has it all looked at again (arrived). A guest gets the same ones, and every call to the cloud is checked by itself.
  // Not a link to a cloud file: signed out by now, they get the gate's page there.
  if (read && !membersOnly(env) && signInReady(env) && passed(request) && hasTokenCookie(request, names(request, env)) && !(isPageLoad(request) && sharedFilePage(request, env))) {
    const shell = notFound(await appFile(request, env), nowhere);
    return atLanding && words ? withWords(shell, request, env, words) : shell;
  }
  // Both Home pages are public build assets. Only the gate's answer decides which, if either, can go out.
  const home = atHome ? (signInReady(env) && mayBeFirst(request, env) ? loadFirstPage(env, request.url) : loadShellHtml(env, request.url)) : undefined;
  const { session, setCookies, unread: unknown, unsure, ...found } = await gatedSession(request, env, ctx);
  const members = found.members ?? (membersOnly(env) && !session ? refusal(request, session, env.STORE_EXTRA_MEMBERS, isPageLoad(request)) : null);
  // The Discord gate (discord-gate.ts): for someone signed in, and at a link to a cloud file, for someone signed out too.
  const gate = members ? null : session ? found.refusal : read && isPageLoad(request) && !unsure ? sharedFilePage(request, env) : null;
  const no = members ?? gate;
  // The landing page's own: for someone signed in who may not have the shell, and for what reads a text without loading a page.
  // Not Explore for someone yet to join the Discord: its + sends people to sign in and back to it, so the gate asks them there.
  if (atLanding && (!isPageLoad(request) || (session && no && !(gate && landing === "explore")))) return withCookies(await landingPage(request, env), setCookies);
  // A guest: signed out at Home, one of those pages or one that shows what is on the device (shell-paths.ts
  // GUEST_PAGES: a board of theirs opens again on a reload), or fetching what they run on (scripts, styles and fonts).
  // Any other page of the shell asks a guest to sign in first, and comes back to it. Someone whose sign-in couldn't be read
  // just now gets the shell too, which says so and reads it again.
  const guest = !session && (atHome || atLanding || (read && isGuestPage(pathname)) || nowhere || unknown || !isPageLoad(request));
  if (members && session) noteRefusedSignIn(request, session, env, ctx);
  // DBAT's broker cookie (dbat.ts), next to the sign-in on this host's own pages; left as it is when the sign-in is unsure.
  const broker = env.CLOUD && isPageLoad(request) && signInReady(env) && !unsure ? await syncBrokerCookie(request, no ? null : dbatSession(session), env.CLOUD, extraMembers(env)) : [];
  // A page that is refused is the refusal's own plain page (members-only.ts page), as a file's is the refusal itself: not the landing page, which nobody signed out is shown in the shell's place.
  const answer = guest ? null : no;
  let shell = answer;
  if (!shell && home) {
    const page = await home;
    if (page && !("scripts" in page)) shell = cachedResponse(page, request);
    else if (page && !session) shell = firstHome(page, request);
  }
  shell ??= notFound(await appFile(request, env), nowhere);
  const mark = session && isPageLoad(request) ? [passedCookie(!no)] : [];
  return withCookies(atLanding && words && !answer ? await withWords(shell, request, env, words) : shell, [...setCookies, ...broker, ...mark]);
}

/**
 * The mark of a browser whose sign-in may have the shell: its next page doesn't wait for accounts, the Discord and the
 * broker, up to 3 s (shellFile). It opens nothing. Gone with a sign-in and a sign-out (authRoute), and after PASSED_SECONDS.
 */
const PASSED_COOKIE = "__Host-alto.passed";
const PASSED_SECONDS = 12 * 3600;
const passed = (request: Request): boolean => cookiePairs(request.headers.get("cookie")).some(([name]) => name === PASSED_COOKIE);
const passedCookie = (yes: boolean): string => `${PASSED_COOKIE}=${yes ? 1 : ""}; Path=/; SameSite=Lax; HttpOnly; Secure; Max-Age=${yes ? PASSED_SECONDS : 0}`;

/**
 * What a page load looks at, asked by the page itself once it is there (src/lib/arrived.ts): its sign-in renewed, the
 * gates, the broker's cookie. The next page load goes by it. `refused`: this one would have been the gate's page.
 */
async function arrived(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  if (request.headers.get("sec-fetch-site") !== "same-origin") return Response.json({ error: "own-page-only" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const { session, setCookies, unsure, refusal: no } = await gatedSession(request, env, ctx);
  const broker = env.CLOUD && !unsure ? await syncBrokerCookie(request, no ? null : dbatSession(session), env.CLOUD, extraMembers(env)) : [];
  return withCookies(Response.json({ refused: !!no }, { headers: { "Cache-Control": "no-store" } }), [...setCookies, ...broker, ...(unsure ? [] : [passedCookie(!!session && !no)])]);
}

/** The shell's page as a 404, where nothing can be at the address (`nowhere`). A file that is there (/static/welcome-video-2.jpg) is itself. */
const notFound = (res: Response, nowhere: boolean): Response =>
  nowhere && res.status === 200 && (res.headers.get("Content-Type") ?? "").startsWith("text/html") ? new Response(res.body, { status: 404, headers: res.headers }) : res;

/**
 * The shell's page at a text of ours (the docs, the privacy policy, the terms), with the text in it too, as the landing
 * page's own has it (explore/words.ts): whoever reads the page without running its scripts, as a search engine or a
 * provider's review of a sign-in may, still reads all of it. The shell draws over nothing: the words are in a <noscript>.
 * `at`: the text's own page in that build. One the docs don't have is a 404, on which the shell shows their list.
 */
/** What a page says of itself in its head, for a search engine and for the preview of a link: its own in place of the shell's. */
const SAYS = /<meta (?:name="description"|property="og:(?:title|description|image|image:alt)")[^>]*>/g;
const saysWhat = (tag: string) => /(?:name|property)="[^"]*"/.exec(tag)![0];
async function withWords(shell: Response, request: Request, env: Env, at: string): Promise<Response> {
  if (shell.status !== 200 || request.method !== "GET") return shell;
  const own = await env.ASSETS.fetch(new Request(new URL(`${EXPLORE}${at}`, request.url)));
  const theirs = own.ok ? await own.text() : "";
  const words = /<article[\s\S]*<\/article>/.exec(theirs)?.[0];
  const title = /<title>[^<]*<\/title>/.exec(theirs)?.[0];
  if (!words) return notFound(shell, true);
  const says = new Map((theirs.match(SAYS) ?? []).map((tag) => [saysWhat(tag), tag]));
  const html = (await shell.text()).replace('<div id="root"></div>', () => `<div id="root"></div><noscript>${words}</noscript>`).replace("<title>Alto</title>", () => title ?? "<title>Alto</title>").replace(SAYS, (tag) => says.get(saysWhat(tag)) ?? tag);
  const headers = new Headers(shell.headers);
  // Not the shell's own page any more: no cache takes one for the other.
  headers.delete("ETag");
  headers.delete("Content-Length");
  return new Response(html, { status: 200, headers });
}

/**
 * The landing page's own page, from its build at /explore/ (explore/vite.config.ts), with its own files to preload: for
 * someone signed in who may not have the shell, and for what reads a text without loading a page (shellFile).
 */
async function landingPage(request: Request, env: Env): Promise<Response> {
  // A text has a page of its own beside it, with its words in (explore/words.ts).
  const at = wordsAt(new URL(request.url).pathname);
  let res = await env.ASSETS.fetch(new Request(new URL(`${EXPLORE}${at ?? ""}`, request.url)));
  // The assets answer a file they don't have with the shell's page: a page the docs don't have is their list, as a 404.
  const missing = at !== undefined && res.ok && !(await res.clone().text()).includes(`src="${EXPLORE}`);
  if (missing) res = await env.ASSETS.fetch(new Request(new URL(`${EXPLORE}docs`, request.url)));
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  const link = extractShellLinks(await res.clone().text(), EXPLORE);
  if (link) headers.set("Link", link);
  // One page signed in, another signed out: no cache keeps either for the other.
  headers.delete("ETag");
  headers.set("Cache-Control", "private, no-cache");
  return new Response(res.body, { status: missing ? 404 : 200, headers });
}

/**
 * A sign-in refused as no member's now still reaches the cloud once, in the background: the cloud keeps what each
 * sign-in says of membership (workers/cloud/shell-entry.ts #person), and an agent's refresh is asked against that, so a
 * record from when they were one must not outlive this. The cloud's /me records it, then refuses it too.
 */
function noteRefusedSignIn(request: Request, session: { accessToken: string }, env: Env, ctx: Ctx): void {
  if (!env.CLOUD) return;
  const note = new Request(new URL("/api/cloud/me", request.url), { headers: { Authorization: `Bearer ${session.accessToken}`, ...gateHeaders(env) } });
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
  // A build over 32 MB comes in parts (workers/cloud/shell-entry.ts, "A bundle over 32 MB"): <DID>/parts, each part a PUT.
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
 * The headers an answer app code wrote keeps at Alto's origin: what describes the body and its caching, a redirect,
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

/** Whose address a call comes from, for the cloud's limits per address: this Worker's word, over any the client sent. */
const setClientIp = (headers: Headers, request: Request) => headers.set(CLIENT_IP_HEADER, request.headers.get("cf-connecting-ip") ?? "unknown");

/**
 * A request to the cloud's AppEntry. A call a deploy or Cloudflare cut off (workers/cloud/runtime/runner/runner-reset.ts
 * isRestart) gets the 503 the cloud answers for one; anything else throws as it came.
 */
async function toCloudApp(app: NonNullable<Env["CLOUD_APP"]>, request: Request): Promise<Response> {
  try {
    return await app.fetch(request);
  } catch (e) {
    if (!isRestart(e)) throw e;
    console.log(JSON.stringify({ src: "alto", event: "cloud-app-cut", method: request.method }));
    return cutAnswer(request.method);
  }
}

/** The web shims apps run on, `{key}` for the label (ALTO_SANDBOXES). */
const sandboxesOf = (env: Env) => (env.ALTO_SANDBOXES ?? "https://{key}.apps.auiusercontent.com").split(",").map((t) => t.trim()).filter(Boolean);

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
      { error: "wrong-origin", message: "Only the Alto shell, or an app with its own token, reaches app backends." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  setClientIp(headers, request);
  headers.delete(GUEST_HEADER);
  const target = new URL(url.pathname.slice("/api/cloud/app".length) + url.search, "https://alto-cloud.internal");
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
  // A WebSocket (the shell's watch of an Agentbase host, GET /agents/hosts/<id>/watch): its handshake passes on.
  const upgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
  // Writes and sockets from other origins never act as the person.
  if ((write || upgrade) && request.headers.get("origin") !== url.origin) {
    return Response.json({ error: "cross-origin" }, { status: 403 });
  }
  const { session, setCookies, unread: unknown } = await sessionOf(request, env, ctx);
  // Bundles stay public (share links, hosts and publish scripts read them), but for the hash of a store-only app's newest build.
  // So do apps' DID moves (workers/cloud/identity/did/did-moves.ts): every device follows them, signed in or not;
  // and the Alto Recovery Log (workers/cloud/identity/recovery/recovery-log.ts), which anyone may read and check.
  // Reading them, that is: a person's upload of one takes their sign-in, and so the gates.
  const open = (url.pathname.startsWith("/api/cloud/bundles/") && !write) || url.pathname === "/api/cloud/did-moves" || /^\/api\/cloud\/recovery-log(\/|$)/.test(url.pathname);
  if (unknown && !open) return withCookies(unread(), setCookies);
  const no = membersOnly(env) && !open ? refusal(request, session, env.STORE_EXTRA_MEMBERS, false) : null;
  if (no) {
    if (session) noteRefusedSignIn(request, session, env, ctx);
    return withCookies(no, setCookies);
  }
  // The Discord gate (discord-gate.ts): a dbcr page load gets its page, any other call its 403.
  const gate = open ? null : await discordRefusal(request, session, env, env.CLOUD, isPageLoad(request));
  if (gate) {
    // Their drafts wait for them on the other side of the gate.
    const waits = url.pathname === "/api/cloud/guest/claim" ? guestIn(request) : undefined;
    if (waits) ctx.waitUntil(Promise.resolve(env.CLOUD.guestSeen?.(waits)).catch(() => {}));
    return withCookies(gate, setCookies);
  }
  const headers = pickHeaders(request, ["content-type", "content-length", DESKTOP_APP, PERSON_HEADER, ...(upgrade ? SOCKET_HEADERS : [])]);
  const unshared = url.pathname === "/api/cloud/actors/people" && request.headers.get(UNSHARED_APPS);
  if (unshared) headers.set(UNSHARED_APPS, unshared);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  if (session) headers.set("Authorization", `Bearer ${session.accessToken}`);
  // Someone without an account, by their cookie (guest.ts), never by what the page sent. A token is the account's once there is one.
  if (takesGuest(url.pathname)) {
    const guest = guestIn(request);
    if (guest && !(session && url.pathname === "/api/cloud/token")) headers.set(GUEST_HEADER, guest);
    setClientIp(headers, request);
  }
  // Built before the call: a request this Worker can't make is its own fault, not a cloud that didn't answer.
  const forward = new Request(url, { method: request.method, headers, body: write ? request.body : undefined });
  let res: Response;
  try {
    res = await env.CLOUD.fetch(forward);
  } catch (e) {
    // The cloud worker threw: say so as JSON the shell can read, never a bare 500, and to a write that it may be done.
    console.error("cloud", url.pathname, e instanceof Error ? e.message : String(e));
    res = cutAnswer(request.method);
  }
  if (res.ok && membersOnly(env) && storeOnlyLatest(url.pathname) && !(session && isStoreMember(session, env.STORE_EXTRA_MEMBERS))) {
    const { version, build, did } = (await res.json()) as { version: string; build?: number; did: string };
    res = Response.json({ version, build, did }, { headers: { "Cache-Control": "no-store" } });
  }
  return withCookies(guestAnswer(res, url.pathname === "/api/cloud/guest/claim" && res.status === 409), setCookies);
}

/**
 * POST /api/cloud/hook/<DID>/<LiveWorker id>/<key>: a webhook delivery to a LiveWorker that asked for its URL
 * (env.alto.webhookUrl()). No session, no cookies, and never from a page: a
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
    if (name === "cookie" || name === "authorization" || isPlatformHeader(name) || isProxyHeader(name) || name === "host") continue;
    headers.set(k, v);
  }
  return env.CLOUD.fetch(new Request(request.url, { method: "POST", headers, body: request.body }));
}

/**
 * For the cloud, on a sign-in only it sees (a CLI's, an agent's refresh, an Agentbase host's owner): with ALTO_MEMBERS_ONLY
 * it lets only members through (workers/cloud/identity/auth/auth.ts MEMBERS_ONLY), and with ALTO_DISCORD_GATE only those in Alto's
 * Discord (workers/cloud/integrations/discord.ts DISCORD_GATE).
 */
const gateHeaders = (env: Env): Record<string, string> => ({
  ...(membersOnly(env) ? { [MEMBERS_ONLY]: env.STORE_EXTRA_MEMBERS ?? "" } : {}),
  ...(discordGateOn(env) ? { [DISCORD_GATE]: "1" } : {}),
});

/**
 * Mint's public files (workers/cloud/apps/publishing/mint.ts): its apps' DID documents and feeds, and its stores' catalogs, at
 * /mint/<store>[/<app>]/<file>. What programs fetch (the sandbox resolves the DIDs), so no sign-in and no members-only.
 * Only on the host their DIDs name: nothing of a person's is served under alto-os.com, which leads there.
 */
async function mintFile(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not found\n", { status: 404 });
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  if (url.hostname === NEW_HOST) return new Response(null, { status: 301, headers: { Location: `https://${OLD_HOST}${url.pathname}`, "Access-Control-Allow-Origin": "*" } });
  return env.CLOUD.fetch(new Request(new URL(`/api/cloud${url.pathname}`, url), { method: request.method }));
}

/**
 * /api/cloud/agentbase/*: an Agentbase host's daemon (workers/cloud/agents/sessions/agentbase.ts), on its own token, never a page's: no
 * session and no cookie go along, and a request with an Origin, fetch metadata or a cookie is refused. Its WebSocket's
 * handshake and the tailer's chunk headers pass on.
 */
async function agentbase(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (fromBrowser(request)) {
    return Response.json({ error: "browser", message: "This route is for the hosts that run agents." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const headers = pickHeaders(request, ["authorization", "content-type", "content-length", "offset", "prefix-digest", "complete", "restart", ...SOCKET_HEADERS]);
  // The cloud checks the host's owner is still a member where its token reaches past the host's own routes.
  for (const [k, v] of Object.entries(gateHeaders(env))) headers.set(k, v);
  return env.CLOUD.fetch(new Request(request.url, { method: request.method, headers, body: isWrite(request) ? request.body : undefined }));
}

/**
 * /api/cloud/cli/*: for a CLI signed in by device login (aui.json
 * "deviceLogin": /api/auth/device/*). Never for a browser: any Origin, fetch
 * metadata or cookie on the request refuses it, so a page can't turn the
 * person's session into a CLI token or use one.
 *
 *   POST /api/cloud/cli/token { app | url }   the CLI's accounts access token
 *     (a bearer) for an app token marked via: "cli"; the cloud verifies it.
 *   /api/cloud/cli/relay[/<id>/pull|ack|later] a personal host's side of the webhook relay (workers/cloud/agents/relay/relay.ts)
 *   /api/cloud/cli/drive                       the person's file tree (workers/cloud/files/drive/tree.ts), as /api/cloud/drive
 *   GET /api/cloud/cli/path?p=<address>        the file a short address names, as /api/cloud/path
 *   /api/cloud/cli/mint/*                       Mint (workers/cloud/apps/publishing/mint.ts), as the person
 *   /api/cloud/cli/admin/*                      an Alto admin's: prepares a change they confirm in the browser (workers/cloud/identity/accounts/admin-changes.ts)
 *   POST /api/cloud/cli/agentbase/hosts         agentbase login: the person's machine as an Agentbase host (workers/cloud/agents/sessions/agentbase.ts)
 *   /api/cloud/cli/app/<DID>/<rest>            the app's backend, as
 *     /api/cloud/app/v1/<rest> with that app token as the bearer. So one URL
 *     names a LiveWorker for a CLI: …/cli/app/<DID>/actor/<id>, and its routes
 *     sit under it. The DID in the path only says which token to ask for;
 *     the token decides which app is reached. Without a bearer: 401. The open
 *     web reaches a file at its address instead (gitAddress).
 *
 * With ALTO_MEMBERS_ONLY the cloud answers a sign-in that isn't a member's with 403 not-a-member, so no new app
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
  // cloud holds it to (workers/cloud/identity/auth/auth.ts verifyRequest): both go on as they came.
  const device = /^(Bearer|DPoP) /.test(auth ?? "");
  const dpop = h.get("dpop");
  const write = isWrite(request);
  const app = /^\/api\/cloud\/cli\/app\/([^/]+)\/(.+)$/.exec(url.pathname);
  if (app) {
    if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
    if (!auth?.startsWith("Bearer ")) return Response.json({ error: "signed-out", message: "Send the app token as a bearer." }, { status: 401, headers: noStore });
    const target = new URL(`/v1/${app[2]}${url.search}`, "https://alto-cloud.internal");
    const headers = new Headers(h);
    setClientIp(headers, request);
    return toCloudApp(env.CLOUD_APP, new Request(target, { method: request.method, headers, body: write ? request.body : undefined, redirect: "manual" }));
  }
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  // The webhook relay's host side (workers/cloud/agents/relay/relay.ts), the person's file tree (workers/cloud/files/drive/tree.ts), a file's address
  // ("File paths") and Mint: the owner's accounts token, as on the token route.
  if (/^\/api\/cloud\/cli\/(relay|drive|path|mint|agents|agentbase|admin)(\/|$)/.test(url.pathname)) {
    if (!device) return Response.json({ error: "signed-out", message: "Send the device login's access token as a bearer." }, { status: 401, headers: noStore });
    const headers = new Headers({ Authorization: auth!, ...gateHeaders(env) });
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
  for (const [k, v] of Object.entries(gateHeaders(env))) headers.set(k, v);
  return env.CLOUD.fetch(new Request(url, { method: "POST", headers, body: request.body }));
}

/**
 * A browser loading a page: a navigation (Sec-Fetch-Mode, which every current browser sends), or, from one that
 * sends no fetch metadata, a GET for HTML without credentials. A file's address is then the shell's page
 * (src/pages/path-open.tsx); anything else at it is for the file (address()).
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
 * /<handle>/<folders>/<name>[/<path>], to the cloud's AppEntry as /v1/at/<that path>. An agent with an Alto token
 * for it reaches the file's fetch() as its person; git's routes reach a file its owner opened to the web; anything
 * else gets the 401 that names Alto's OAuth server. No session and no cookie go along, and never from a page: an
 * Origin, fetch metadata or a cookie refuses it before the address is looked at. WebSockets pass through.
 */
async function address(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (fromBrowser(request)) {
    return Response.json({ error: "browser", message: "Programs reach this address with a token; browsers open the file at it." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const url = new URL(request.url);
  const headers = new Headers();
  for (const [k, v] of request.headers) if (!isPlatformHeader(k)) headers.set(k, v);
  const target = new URL(`/v1/at${url.pathname}${url.search}`, "https://alto-cloud.internal");
  return toCloudApp(env.CLOUD_APP, new Request(target, { method: request.method, headers, body: isWrite(request) ? request.body : undefined, redirect: "manual" }));
}

/**
 * /agents/<id>/mcp: an agent session's MCP server, to the cloud's AppEntry as /v1/agents/<id>/mcp. As a file's address:
 * no session and no cookie go along, and never from a page; the agent's token is checked there.
 */
async function sessionMcp(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (fromBrowser(request)) {
    return Response.json({ error: "browser", message: "Agents reach an agent session with a token; open it in Alto's Settings, under Agents." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const url = new URL(request.url);
  const headers = new Headers();
  for (const [k, v] of request.headers) if (!isPlatformHeader(k)) headers.set(k, v);
  const target = new URL(`/v1${url.pathname}${url.search}`, "https://alto-cloud.internal");
  return toCloudApp(env.CLOUD_APP, new Request(target, { method: request.method, headers, body: isWrite(request) ? request.body : undefined, redirect: "manual" }));
}

/**
 * /api/cloud/files/* (live files, workers/cloud/files/live/livefile.ts): no sign-in and no
 * cookies. The link's key is the credential, so the person's session never
 * goes along. Only this origin's page may write or connect (another site
 * can't use the cloud as its storage).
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
  return env.CLOUD.fetch(new Request(url, { method: request.method, headers, body: write ? request.body : undefined }));
}

/**
 * /api/cloud/secrets/<did> (`alto secrets`): no session and no cookies go
 * along; the body is signed with the app's key, which the cloud checks.
 */
async function secrets(request: Request, env: Env): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  const headers = pickHeaders(request, ["content-type", "content-length"]);
  // The cloud counts uploads per network: they come with no sign-in.
  headers.set(CLIENT_IP_HEADER, request.headers.get("cf-connecting-ip") ?? "unknown");
  return env.CLOUD.fetch(new Request(request.url, { method: "POST", headers, body: request.body }));
}

/** Alto's OAuth endpoints for agents (workers/cloud/identity/oauth/routes.ts), from their public paths. */
const OAUTH_PUBLIC: Record<string, string> = {
  "/.well-known/oauth-authorization-server": "/api/cloud/oauth/metadata",
  "/oauth/token": "/api/cloud/oauth/token",
  "/oauth/register": "/api/cloud/oauth/register",
  "/oauth/revoke": "/api/cloud/oauth/revoke",
  "/oauth/device_authorization": "/api/cloud/oauth/device_authorization",
};
const RESOURCE_METADATA = "/.well-known/oauth-protected-resource/";

/**
 * Alto as an OAuth server: its metadata, a resource's metadata (RFC 9728, the well-known path before an address),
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
  // The cloud serves registration, tokens and revocation only with this (workers/cloud/identity/oauth/routes.ts OAUTH_FRONT).
  headers.set(OAUTH_FRONT, "1");
  // Members only: an agent's refresh is asked again against today's list (workers/cloud/identity/oauth/routes.ts membershipNow).
  for (const [k, v] of Object.entries(gateHeaders(env))) headers.set(k, v);
  // Registration takes no sign-in: counted here, per address (an IPv6 /64), before it reaches the cloud's one store.
  // So does a device authorization (RFC 8628), which keeps a code for its person to approve.
  // Tokens and revocation take none either: a made-up token still reaches the object it names.
  const counted =
    url.pathname === "/oauth/register" || url.pathname === "/oauth/device_authorization" ? env.REGISTER_LIMIT : url.pathname === "/oauth/token" || url.pathname === "/oauth/revoke" ? env.TOKEN_LIMIT : undefined;
  if (counted && !(await counted.limit({ key: ipKey(ip) })).success) {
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
  return cookiePairs(request.headers.get("cookie")).some(([name]) => name === n.accessToken || name === n.refreshToken);
}

/** A sign-in as DBAT needs it: its access token and its session id at accounts. */
const dbatSession = (s: { accessToken: string; principal: { sessionId?: string | null } } | null) =>
  s?.principal.sessionId ? { accessToken: s.accessToken, sid: s.principal.sessionId } : null;

/** Members-only's extra members, for the cloud's own check of a sign-in; undefined when anyone may sign in. */
const extraMembers = (env: Env) => (membersOnly(env) ? (env.STORE_EXTRA_MEMBERS ?? "") : undefined);

/** DBAT's routes (dbat.ts), with this request's sign-in and the cloud's record. */
function dbatDeps(request: Request, env: Env, ctx: Ctx, cloud: DbatCloud): DbatDeps {
  return {
    cloud,
    guest: {
      value: guestIn(request),
      mint: async (guest, requester, issuer) => (await env.CLOUD?.guestMint?.({ guest, requester, issuer })) ?? { ok: false, error: "login_required" },
    },
    sandboxes: sandboxesOf(env),
    members: extraMembers(env),
    session: async () => {
      // Signed out is no refusal here: the sign-in page sends them to sign in.
      const { session, setCookies, unsure, refusal: no } = await gatedSession(request, env, ctx);
      return { session: no ? null : dbatSession(session), setCookies, refusal: no, ...(unsure ? { unsure: true } : {}) };
    },
  };
}

/** /static/video/<name>-<the start of its SHA-256>.mp4: a video of the site, which is in the bucket. The assets binding answers no ranges. */
const SITE_VIDEO = /^\/static\/(video\/[a-z0-9-]+-[0-9a-f]{12}\.mp4)$/;

/** GET or HEAD of one, for anyone, by the range asked for, as Safari plays no video it can't have in parts. Its name is its bytes', so it is kept for good. */
async function siteVideo(request: Request, env: Env, key: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const notFound = () => new Response("Not found\n", { status: 404, headers: { "Cache-Control": "no-store" } });
  const info = await env.DOWNLOADS?.head(key);
  if (!info) return notFound();
  const { size } = info;
  const headers = new Headers({ "Content-Type": "video/mp4", "Accept-Ranges": "bytes", ETag: info.httpEtag, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
  // "-n" is the last n bytes; "n-" runs to the end. Anything else, several ranges too, gets the whole file.
  const [, from, to] = (request.method === "GET" && /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") ?? "")) || [];
  let start = 0, end = size - 1;
  const part = !!(from || to);
  if (part) {
    start = from ? Number(from) : Math.max(size - Number(to), 0);
    end = from && to ? Math.min(Number(to), size - 1) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes */${size}` } });
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  headers.set("Content-Length", String(end - start + 1));
  if (request.method === "HEAD") return new Response(null, { headers });
  const object = await env.DOWNLOADS!.get(key, part ? { range: { offset: start, length: end - start + 1 } } : undefined);
  return object ? new Response(object.body, { status: part ? 206 : 200, headers }) : notFound();
}

/** What's new's files (src/lib/whats-new.ts): the days, each of them, and the feed. */
const WHATS_NEW_FILE = /^\/(whats-new\/(?:(?:index|\d{4}-\d\d-\d\d)\.json|feed\.xml))$/;

/** GET or HEAD of one, for anyone, other sites too. They change without a release, today's every hour, so a browser asks each time. */
async function whatsNewFile(request: Request, env: Env, key: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const object = await env.DOWNLOADS?.get(key);
  if (!object) return new Response("Not found\n", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (request.method === "HEAD") void object.body.cancel();
  return new Response(request.method === "HEAD" ? null : object.body, {
    headers: { "Content-Type": key.endsWith(".xml") ? "application/rss+xml; charset=utf-8" : "application/json", "Cache-Control": "no-cache", ETag: object.httpEtag, "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" },
  });
}

/** The Mac apps people download, by their folder in the site and in the bucket: Alto, and Agentbase, whose place it takes. */
const MAC_APPS: Record<string, string> = { desktop: "Alto", agentbase: "Agentbase" };
/** /<folder>/<name>-mac.zip or .dmg, a build's own of either, or the manifest that names the newest (each app's src/release.ts). */
const MAC_FILE = /^\/(desktop|agentbase)\/((Alto|Agentbase)-mac(-[0-9a-f]{16})?\.(zip|dmg|json))$/;

/**
 * GET or HEAD of those, for anyone: the download people get, and installed apps' updates. <name>-mac.zip is the newest
 * build's zip, the one <name>-mac.json names as `file`, and <name>-mac.dmg its disk image, `dmg.file` there, or that
 * zip while it has none; each build's own keep.
 */
async function macDownload(request: Request, env: Env, pathname: string): Promise<Response> {
  const notFound = () => Response.json({ error: "not-found" }, { status: 404 });
  const [, folder, name, app, build, kind] = MAC_FILE.exec(pathname) ?? [];
  if (!folder || !name || MAC_APPS[folder] !== app || (build && kind === "json") || !env.DOWNLOADS) return notFound();
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  let file = name;
  if (!build && kind !== "json") {
    const manifest = await env.DOWNLOADS.get(`${folder}/${app}-mac.json`);
    const newest = manifest && (await manifest.json<{ file?: unknown; dmg?: { file?: unknown } }>());
    // A new build is out as a zip some minutes before its disk image is: the image's address leads to that meanwhile.
    if (kind === "dmg" && newest?.file && !newest.dmg) return new Response(null, { status: 302, headers: { Location: `/${folder}/${app}-mac.zip`, "Cache-Control": "no-store" } });
    const named = kind === "zip" ? newest?.file : newest?.dmg?.file;
    const [, , , of, , as] = (typeof named === "string" && MAC_FILE.exec(`/${folder}/${named}`)) || [];
    if (typeof named !== "string" || of !== app || as !== kind) return notFound();
    file = named;
  }
  const key = `${folder}/${file}`;
  const download = request.method === "GET" ? await env.DOWNLOADS.get(key) : null;
  const object = request.method === "HEAD" ? await env.DOWNLOADS.head(key) : download;
  if (!object) return notFound();
  const headers = new Headers({
    "Content-Type": object.httpMetadata?.contentType ?? { json: "application/json", zip: "application/zip", dmg: "application/x-apple-diskimage" }[kind!]!,
    "Content-Length": String(object.size),
    ETag: object.httpEtag,
    // A build's own never change; the newest ones and the manifest do.
    "Cache-Control": build ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  if (kind !== "json") headers.set("Content-Disposition", `attachment; filename="${app}.${kind}"`);
  return new Response(download?.body ?? null, { headers });
}

/**
 * POST /api/guest-error-reports: errors in a signed-out visitor's shell and its apps' pages (src/lib/error-filing.ts),
 * which the cloud's error-reports takes only signed in: the shell's own only, read as there (errorReportLines), each one
 * client-error line (shell-count for one of the shell's counts) in this Worker's log with a code the shell files, the error's name, its build and a count, marked guest (nomOS takes
 * a guest's report as unverified: one case per kind, never a flush). No sign-in, so counted
 * per address (GUEST_REPORT_LIMIT). Who sent it isn't logged.
 */
async function guestErrorReports(request: Request, env: Env): Promise<Response> {
  const no = await guestRefused(request, env);
  if (no) return no;
  const r = errorReportLines(await readRequestCapped(request, MAX_REPORTS_BYTES), true);
  if ("refused" in r) return Response.json({ error: r.refused.code, message: r.refused.message }, { status: r.refused.status });
  for (const line of r.lines) console.log(JSON.stringify({ src: "alto", event: reportEvent(line), ...line }));
  return Response.json({ kept: r.lines.length }, { status: 202 });
}

/**
 * POST GUEST_TIMINGS: how long a signed-out visitor's shell took (src/platform/telemetry/timings.ts), as the cloud's shell-timings takes a
 * signed-in one's: one line, marked guest, as anyone can send one. Taken as guestErrorReports' are, and
 * counted apart from them.
 */
async function guestTimings(request: Request, env: Env): Promise<Response> {
  const no = await guestRefused(request, env, "timings ");
  if (no) return no;
  const timings = readTimings(await readRequestCapped(request, MAX_TIMINGS_BYTES));
  if (!timings) return Response.json({ error: "bad-request" }, { status: 400 });
  console.log(JSON.stringify({ src: "alto", event: "shell-timings", guest: true, ...timingFields(timings) }));
  return Response.json({ kept: timings.rows.length }, { status: 202 });
}

/** Why a guest's report isn't taken; undefined when it is. `kind`: what it counts with, of an address's. */
async function guestRefused(request: Request, env: Env, kind = ""): Promise<Response | undefined> {
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  // This site's own pages only: a browser says where a request comes from, and another site's is refused.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return Response.json({ error: "cross-site" }, { status: 403 });
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!env.GUEST_REPORT_LIMIT || !(await env.GUEST_REPORT_LIMIT.limit({ key: kind + ipKey(ip) })).success) return Response.json({ error: "too-many" }, { status: 429 });
}

export default {
  /** Every answer leaves here: whatever of the request's body nothing read is read first (workers/cloud/platform/bodies.ts). */
  fetch: (request: Request, env: Env, ctx: Ctx): Promise<Response> => leaving(request, () => answer(request, env, ctx)),
};

/**
 * A built file this version doesn't have, from the bucket alto-built-files (scripts/built-files.mjs); undefined when it
 * isn't there. When the bucket can't be asked, a 503: a 404 would tell an open tab that the file is gone for good
 * (src/lib/stale-chunks.ts). One line in the log says why, as a warning: a bucket that is down is one problem, not one a file.
 */
async function keptFile(request: Request, env: Env, pathname: string): Promise<Response | undefined> {
  if (!env.BUILT_FILES || !HASHED_FILE.test(pathname) || (request.method !== "GET" && request.method !== "HEAD")) return undefined;
  const file = await env.BUILT_FILES.get(pathname.slice(1)).catch((e: unknown) => {
    console.warn("built file: the bucket didn't answer:", e instanceof Error ? e.message : String(e));
    return "unread" as const;
  });
  if (file === "unread") return new Response("Try again in a moment\n", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  if (!file) return undefined;
  if (request.method === "HEAD") void file.body.cancel();
  return new Response(request.method === "HEAD" ? null : (file.body as BodyInit), {
    headers: { "Content-Type": file.httpMetadata?.contentType ?? "application/octet-stream", ETag: file.httpEtag },
  });
}

/**
 * One of the shell's scripts or styles as the build compressed it (scripts/build/brotli.ts), for a browser that takes Brotli.
 * Any other request, a Range's too, gets the file itself, which Cloudflare compresses.
 */
async function squeezedFile(request: Request, env: Env, pathname: string): Promise<Response | undefined> {
  const type = /^\/assets\/[^/]+\.(js|css)$/.exec(pathname)?.[1];
  if (!type || request.method !== "GET" || request.headers.has("Range") || !takesBrotli(request)) return undefined;
  const res = await env.ASSETS.fetch(new Request(new URL(`${pathname}.br`, request.url)));
  if (!res.ok || (res.headers.get("Content-Type") ?? "").startsWith("text/html")) {
    void res.body?.cancel();
    return undefined;
  }
  return new Response(res.body, { headers: { "Content-Type": type === "js" ? "text/javascript" : "text/css", "Content-Encoding": "br", Vary: "Accept-Encoding" }, encodeBody: "manual" } as ResponseInit);
}

/** Whether the browser takes Brotli. Cloudflare writes the header anew for a Worker: what the browser takes is in `cf`. */
const takesBrotli = (request: Request): boolean =>
  /\bbr\b(?!\s*;\s*q=0(?:\.0*)?(?:,|$))/.test((request as { cf?: { clientAcceptEncoding?: string } }).cf?.clientAcceptEncoding ?? request.headers.get("Accept-Encoding") ?? "");

/** A built file named by its contents' hash: the shell's, or the landing page's. */
const isHashed = (pathname: string) => pathname.startsWith("/assets/") || pathname.startsWith("/explore/assets/");

async function answer(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  const requestUrl = new URL(request.url);
  // www.alto-os.com is the apex's: a GET or HEAD gets 301, anything else 308, which keeps its method and body.
  if (requestUrl.hostname === "www.alto-os.com") {
    const read = request.method === "GET" || request.method === "HEAD";
    return new Response(null, { status: read ? 301 : 308, headers: { Location: `${ALTO_ORIGIN}${requestUrl.pathname}${requestUrl.search}` } });
  }
  const { pathname } = requestUrl;
  const video = SITE_VIDEO.exec(pathname)?.[1];
  if (video) return siteVideo(request, env, video);
  // Where the video was before, for a page loaded then.
  if (pathname === "/static/alto.mp4") return new Response(null, { status: 302, headers: { Location: ALTO_VIDEO, "Cache-Control": "no-store" } });
  const whatsNew = WHATS_NEW_FILE.exec(pathname)?.[1];
  if (whatsNew) return whatsNewFile(request, env, whatsNew);
  if (pathname.startsWith("/desktop/") || pathname.startsWith("/agentbase/")) return macDownload(request, env, pathname);
  // A CLI before 0.1.5 asks /alto-cli.json first but takes only a package named appos-cli: 404 sends it on to
  // /appos-cli.json, the same CLI under that name (packages/cli/scripts/site.mjs). Newer ones ask with ?names=alto-cli.
  if (pathname === "/alto-cli.json" && !requestUrl.searchParams.has("names")) return Response.json({ error: "not-found" }, { status: 404 });
  if (pathname === GUEST_REPORTS) return guestErrorReports(request, env);
  if (pathname === GUEST_TIMINGS) return guestTimings(request, env);
  const moved = movedTo(request, env);
  if (moved) return moved;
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
    // So are live files: the link is the capability (workers/cloud/files/live/livefile.ts).
    (pathname.startsWith("/api/cloud/") && !pathname.startsWith("/api/cloud/bundles/") && !isFilesPath(pathname) && !isSecretsPath(pathname) && !isStoreUploadPath(pathname));
  if (needsSignIn && !signInReady(env)) {
    // The dashboard shows no sign-in (and apps no cloud) until then.
    res = Response.json({ error: "sign-in-not-configured" }, { status: 501 });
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
    // An installed app's sign-in through the browser (handoff.ts), then aui-auth's own routes.
    const cloud = env.CLOUD;
    const handoff = cloud
      ? await handoffRoute(request, {
          store: {
            begin: (id, v, key) => cloud.handoffBegin(id, v, key),
            look: (id) => cloud.handoffLook(id),
            continue: (id, safari, had) => cloud.handoffContinue(id, safari, had),
            keep: (id, safari, r, code) => cloud.handoffKeep(id, safari, r, code),
            redeem: (id, key, code) => cloud.handoffRedeem(id, key, code),
          },
          auth: (r) => authRoute(r, env, ctx),
          native: requestUrl.origin === ALTO_ORIGIN ? ALTO_ORIGIN : undefined,
          ...(discordGateOn(env) ? { takes: SIGN_IN_TAKES } : {}),
        })
      : null;
    // Joining Alto's Discord (discord-gate.ts), for its gate.
    const discord = handoff ? null : await discordAuthRoute(request, { cloud: env.CLOUD, session: () => sessionOf(request, env, ctx) });
    res = handoff ?? discord ?? (pathname === "/api/auth/arrived" && request.method === "GET" ? await arrived(request, env, ctx) : null) ?? beforeSignIn(request, env, hasTokenCookie(request, names(request, env))) ?? (await authRoute(request, env, ctx)) ?? new Response("Not found\n", { status: 404 });
  } else if (pathname === "/api/cloud/cli" || pathname.startsWith("/api/cloud/cli/")) {
    res = appAnswer(await cli(request, env));
    if (res.status === 101) return res;
    addressed = true;
  } else if (isAgentbasePath(pathname)) {
    res = withoutCookies(await agentbase(request, env));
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
    // A new live file is counted per network as well (workers/cloud/files/live/livefile.ts).
    res = await cloud(request, env, ctx, pathname === "/api/cloud/files" ? { [CLIENT_IP_HEADER]: request.headers.get("cf-connecting-ip") ?? "unknown" } : {});
  } else if (pathname.startsWith("/api/")) {
    res = new Response("Not found\n", { status: 404 });
  } else if (Object.hasOwn(OAUTH_PUBLIC, pathname) || (pathname.startsWith(RESOURCE_METADATA) && pathname.length > RESOURCE_METADATA.length)) {
    res = signInReady(env) ? await oauth(request, env) : Response.json({ error: "sign-in-not-configured" }, { status: 501 });
  } else if (pathname === "/.well-known/oauth-protected-resource") {
    // Protected resource metadata (RFC 9728): who signs people in for this origin's APIs. A CLI given a URL here
    // (a LiveWorker's CLI URL) reads the issuer from it, as it takes a personal host, which names none, for its own.
    const iss = issuerOf(env, request);
    res = iss
      ? Response.json({ resource: new URL(request.url).origin, authorization_servers: [new URL(iss).origin] }, { headers: { "Cache-Control": "public, max-age=300" } })
      : Response.json({ error: "sign-in-not-configured" }, { status: 501 });
  } else if (request.method === "GET" && /^\/dbcr\/[^/]+\/(start|callback)$/.test(pathname)) {
    // Host-owned sign-in (workers/cloud/identity/oauth/sign-in.ts): the way to a provider's page for an app's file, and the way
    // back with its code, which the cloud routes to the file's backend. With the session, as /api/cloud, and the flow
    // cookie; its answers keep the cloud's own headers (a redirect, the flow cookie, a page's CSP, no referrer).
    // A start with no sign-in on this host (alto-os.com's app sign-ins start here, sign-in-start.ts) signs in first:
    // accounts sends the person straight back when they are signed in there.
    if (pathname.endsWith("/start") && signInReady(env) && !hasTokenCookie(request, names(request, env))) {
      return new Response(null, { status: 302, headers: { Location: `/api/auth/login?${new URLSearchParams({ return: `${pathname}${requestUrl.search}` })}`, "Cache-Control": "no-store" } });
    }
    const flow = cookieOf(request.headers.get("cookie"), FLOW_COOKIE);
    res = await cloud(new Request(new URL(`/api/cloud${pathname}${requestUrl.search}`, requestUrl), request), env, ctx, flow ? { [DBCR_FLOW_HEADER]: flow } : {});
    signInPage = true;
  } else if (pathname === "/.well-known/apple-app-site-association") {
    // Which iPhone apps are ours: iOS gives a sign-in's last address to no other (handoff.ts NATIVE_APPS).
    res = Response.json(APP_SITE_ASSOCIATION, { headers: { "Cache-Control": "public, max-age=300" } });
  } else if (pathname === "/atproto-client.json") {
    // This shell as an atproto OAuth client: a person's server reads it when they connect their Atmosphere account.
    res = Response.json(atprotoClientMetadata(new URL(request.url).origin), { headers: { "Cache-Control": "public, max-age=300" } });
  } else if (pathname === "/oauth-client.json") {
    res = Response.json(clientMetadata(new URL(request.url).origin), { headers: { "Cache-Control": "public, max-age=300" } });
  } else if (isStorePath(pathname)) {
    res = signInReady(env)
      ? await storeFile(request, env, ctx)
      : Response.json({ error: "sign-in-not-configured" }, { status: 501 });
  } else if (parseMintPath(pathname)) {
    // Before files' addresses: "mint" is a reserved handle (src/lib/handles.ts), so no file is at these paths.
    res = await mintFile(request, env);
  } else if (sessionOfPath(pathname) && !isPageLoad(request)) {
    // An agent session's MCP server (workers/cloud/agents/sessions/agent-session.ts): as a file's address, for programs with a token.
    res = appAnswer(await sessionMcp(request, env));
    addressed = true;
  } else if (parseGitAddress(pathname) || (parseResourcePath(pathname, "") && !isPageLoad(request))) {
    res = appAnswer(await address(request, env));
    if (res.status === 101) return res;
    addressed = true;
  } else if (pathname.startsWith("/__alto/")) {
    res = new Response("Not found: this is a hosted build without the dev server.\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  } else if (/^\/discord\/?$/i.test(pathname)) {
    // Alto's Discord, for whoever reads or types the address: a file's address has a name after the handle.
    res = new Response(null, { status: 302, headers: { Location: DISCORD_INVITE, "Cache-Control": "no-store" } });
  } else if (movedDoc(pathname)) {
    res = new Response(null, { status: 301, headers: { Location: `${movedDoc(pathname)}${requestUrl.search}`, "Cache-Control": "public, max-age=3600" } });
  } else if (pathname === "/llms.txt") {
    // For agents: what Alto is, how to start, and the docs as Markdown (explore/guides.ts makes it with the docs).
    res = await env.ASSETS.fetch(new Request(new URL(`${EXPLORE}llms.txt`, request.url)));
  } else if (pathname === `${EXPLORE}list.json`) {
    // The store's list for everyone (explore/store-apps.ts), which the Explore app reads from its own origin.
    res = await env.ASSETS.fetch(request);
    res = new Response(res.body, res);
    res.headers.set("Access-Control-Allow-Origin", "*");
  } else if (pathname === "/robots.txt") {
    // Home itself and the icons, for the preview a site makes of a link to Alto (index.html og:image).
    res = new Response("User-agent: *\nAllow: /$\nAllow: /icons/\nAllow: /explore\nAllow: /docs\nAllow: /mac\nAllow: /whats-new\nAllow: /llms.txt\nAllow: /privacy\nAllow: /terms\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  } else if (miniAt(pathname) && isPageLoad(request) && !isWrite(request)) {
    res = await miniPage(request, env, ctx, miniAt(pathname)!);
  } else {
    res = await shellFile(request, env, ctx);
    // A top-level file this deploy doesn't have (/sitemap.xml, /AGENTS.md, /favicon.ico) is a 404, never the shell's page.
    if (/^\/[^/]+\.(?:txt|xml|md|json|ico)$/i.test(pathname) && (res.headers.get("Content-Type") ?? "").startsWith("text/html")) {
      res = new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    // A feed, a bundle or another file of an app that isn't there (/apps/<app>/feed.json, /mint/<store>/<app>/<app>.wbn): a
    // program reads the shell's page as a broken file. Not a path inside an app's tab, which is a page.
    if (APP_FILE.test(normalize(pathname)) && !APP_TAB_SPA_ROUTE.test(pathname) && res.status === 200 && (res.headers.get("Content-Type") ?? "").startsWith("text/html")) {
      res = NOT_FOUND();
    }
    // A chunk this deploy doesn't have, which the assets' page fallback answers with the page's HTML: a 404, never
    // kept, so no browser stores the page as the chunk. First from the bucket every deploy's files are in: a version newer or older than this one has it.
    if (isHashed(pathname) && (res.headers.get("Content-Type") ?? "").startsWith("text/html")) {
      res = (res.ok && (await keptFile(request, env, pathname))) || new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
  }
  const out = new Response(res.body, res);
  const h = out.headers;
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  if (signInPage) return out;
  // The sign-in's last page goes to Alto Desktop on this computer with the code (handoff.ts showCode), which takes it from
  // this origin alone: "origin" has the browser name it there, http as that is.
  const formTo = requestUrl.pathname === "/api/auth/callback" ? h.get(FORM_TO) : null;
  h.delete(FORM_TO);
  h.set("Referrer-Policy", formTo ? "origin" : "strict-origin-when-cross-origin");
  if (addressed) {
    // Served at Alto's own origin but written by an app: nothing in it runs, whatever its type says (the cloud sets
    // the same on an agent's answers; the shell's page CSP would let scripts from 'self' run).
    h.set("Content-Security-Policy", "sandbox; default-src 'none'");
  } else if ((h.get("Content-Type") ?? "").startsWith("text/html")) {
    h.set("Content-Security-Policy", csp(APPS_SRC, issuerOf(env, request), `${requestUrl.origin}/dbat/frame`, formTo ?? undefined, pathname === "/" ? firstPage?.scripts : undefined));
    // No other site's window keeps a handle on the shell's; the popups it opens itself (a connection's sign-in) keep theirs.
    h.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    // no-transform: no proxy rewrites the page, Cloudflare's own included (it put its analytics beacon into alto-os.com's
    // pages, which the CSP refuses: the page is the one its startup script's hash was made for).
    h.set("Cache-Control", "no-cache, no-transform");
    if ((out.status === 200 || out.status === 304) && !h.has("Link")) {
      const linkHeader = (cachedShell ?? (await loadShellHtml(env, request.url)))?.linkHeader;
      if (linkHeader) h.set("Link", linkHeader);
    }
  } else if (pathname === "/sw.js" || pathname.endsWith("/manifest.webmanifest")) {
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
  } else if (isHashed(pathname) && res.ok) {
    h.set("Cache-Control", "public, max-age=31536000, immutable");
  }
  // A publisher's CLI (any script under /apps/) is a file to download and run on Node, never one this origin runs: its
  // script-src 'self' would take it. The shell's own page, for an open app whose page path ends in .js, stays HTML.
  if (/^\/apps\/.*\.[cm]?js$/.test(normalize(pathname)) && !(h.get("Content-Type") ?? "").startsWith("text/html")) h.set("Content-Type", "text/plain; charset=utf-8");
  return out;
}
