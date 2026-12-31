// Cloudflare Worker for Alto. Signed out, it is a guest's, on the device. With ALTO_DISCORD_GATE, signing in is for people
// in Alto's Discord, which anyone may join; with ALTO_MEMBERS_ONLY, for members, and a guest gets Home
// alone. Both are in the Worker's wrangler.jsonc.
// Serves the built dashboard (dist/) from Workers static assets, with SPA
// fallback, and adds security headers. The dev-only endpoints under
// /__alto/ (relay, MCP, push, token) don't exist here: they answer 404
// instead of falling back to index.html.
//
// Sign-in: /api/auth/* is aui-auth (an installed Safari app's through the browser), as the origin client
// https://appos.assistant-ui.workers.dev (aui.json; the Worker appos), or https://alto-os.com on that host (the Worker
// alto, wrangler.alto.jsonc; assistant-internal docs/first-party-auth.md, section 9): no registration, each Worker proves
// its origin with a fresh Cloudflare OIDC token from its ACCOUNTS_OIDC binding (oidc_tokens), which names the Worker;
// accounts ties it to the origin by its rule and Cloudflare's routing. Tokens live in host-only
// cookies page scripts never see. /api/cloud/* goes to the cloud worker's ShellEntry with the
// person's access token as a bearer, so the cloud verifies who they are
// itself. On a laptop (`pnpm dev`) it runs with
// AUI_ENV=dev: sign-in goes through staging accounts as http://localhost:10031,
// or through AUI_ISSUER, and the local cloud. /api/cloud/app/* goes to the cloud's
// AppEntry: app backend requests the shell relays from an app's handle, and
// an app's own with its DBAT token, from its origin.
import { cookieOf } from "../cloud/identity/auth/cookies";
import { DBCR_FLOW_HEADER, FLOW_COOKIE } from "../cloud/identity/oauth/sign-in";
import { csp } from "./csp";
import { isStorePath, normalize } from "./store";
import { EXPLORE } from "./members-only";
import { movedDoc } from "./explore/pages";
import { ALTO_VIDEO } from "./src/name";
import { miniAt } from "./src/mini/apps";
import { leaving } from "../cloud/platform/bodies";
import { withoutCookies } from "../cloud/identity/auth/cookies";
import { parseGitAddress } from "../../packages/protocol/src/address";
import { parseResourcePath } from "../cloud/identity/oauth/oauth";
import { sessionOfPath } from "../cloud/agents/sessions/protocol";
import { GUEST_REPORTS } from "../../packages/protocol/src/error-reports";
import { GUEST_TIMINGS } from "./src/platform/telemetry/timings";
import { atprotoClientMetadata, clientScopeOf } from "../cloud/integrations/connections/atproto-client";
import { clientMetadata } from "./client-metadata";
import { dbatRoute, isDbatPath } from "./worker/dbat/dbat";
import { appPreflight, directAppOrigin, withAppCors } from "./app-direct";
import { FORM_TO, APP_SITE_ASSOCIATION, handoffRoute } from "./worker/sign-in/handoff";
import { beforeSignIn, discordAuthRoute, discordGateOn, signInFirst, SIGN_IN_TAKES } from "./worker/sign-in/discord-gate";
import { dropsToken } from "./worker/sign-in/renewal";
import { DISCORD_INVITE } from "../cloud/integrations/discord";
import type { Env, Ctx } from "./worker/env";
import { isFilesPath, isSecretsPath, isHookPath, isAgentbasePath, isStoreUploadPath, hook, fromMint, agentbase, cli, address, sessionMcp, files, secrets } from "./worker/programs";
import { ALTO_ORIGIN, ALTO_ORIGINS, movedTo, APPS_SRC, sandboxesOf } from "./worker/origins";
import { signInReady, issuerOf, sessionOf, names, authRoute, hasTokenCookie } from "./worker/sign-in/session";
import { isWrite, isPageLoad, CLOUD_MADE } from "./worker/request";
import { NOT_FOUND, appAnswer, withCookies } from "./worker/answers";
import { storeFile, storeUpload } from "./worker/store/store-files";
import { APP_TAB_SPA_ROUTE, APP_FILE } from "./worker/store/app-files";
import { appBackend, cloud } from "./worker/cloud";
import { cachedShell, loadShellHtml, firstPage } from "./worker/page/shell-html";
import { miniPage, shellFile, arrived } from "./worker/page/pages";
import { OAUTH_PUBLIC, RESOURCE_METADATA, oauth } from "./worker/oauth";
import { dbatDeps } from "./worker/dbat/dbat-deps";
import { SITE_VIDEO, siteVideo, WHATS_NEW_FILE, whatsNewFile, macDownload } from "./worker/downloads";
import { guestErrorReports, guestTimings } from "./worker/guest-reports";
import { keptFile, isHashed } from "./worker/built";
export { StoreFiles } from "./worker/store/store-files";

export default {
  /** Every answer leaves here: whatever of the request's body nothing read is read first. */
  fetch: (request: Request, env: Env, ctx: Ctx): Promise<Response> => leaving(request, () => noted(request, () => answer(request, env, ctx))),
};

/**
 * Alto's own routes by their fixed starts, the longer first. A failed request's line names the route
 * without anything a person wrote.
 */
const ROUTES = [
  "/api/cloud/app/", "/api/cloud/cli", "/api/cloud/agentbase/", "/api/cloud/hook/", "/api/cloud/secrets/", "/api/cloud/store/", "/api/cloud/files/", "/api/cloud/bundles/",
  "/api/cloud/", "/api/auth/", "/api/", "/dbat/", "/dbcr/", "/oauth/", "/.well-known/", "/desktop/", "/agentbase/", "/mint/", "/apps/", "/assets/", "/explore/",
];

/**
 * A request this Worker failed, as one line of its own (Cloudflare writes none per request here: wrangler.jsonc): it
 * threw, or answered 5xx. Its method, its route (ROUTES) and the status or the error's name: nothing else of the
 * request. Not an answer the cloud made (CLOUD_MADE), which the cloud's own log has.
 */
async function noted(request: Request, answer: () => Promise<Response>): Promise<Response> {
  const line = (what: string) => {
    const { pathname } = new URL(request.url);
    const route = ROUTES.find((r) => pathname.startsWith(r)) ??
      (SITE_VIDEO.test(pathname) ? "/static/video/" : WHATS_NEW_FILE.test(pathname) ? "/whats-new/" : sessionOfPath(pathname) ? "session-mcp" : parseResourcePath(pathname, "") ? "file" : "page");
    console.log(JSON.stringify({ src: "alto", event: "request-failed", message: `${what} ${request.method} ${route}` }));
  };
  try {
    const res = await answer();
    if (res.status < 500) return res;
    if (!res.headers.has(CLOUD_MADE)) {
      line(String(res.status));
      return res;
    }
    const out = new Response(res.body, res);
    out.headers.delete(CLOUD_MADE);
    return out;
  } catch (e) {
    line(e instanceof Error ? e.name : "threw");
    throw e;
  }
}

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
  // /appos-cli.json, the same CLI under that name. Newer ones ask with ?names=alto-cli.
  if (pathname === "/alto-cli.json" && !requestUrl.searchParams.has("names")) return Response.json({ error: "not-found" }, { status: 404 });
  if (pathname === GUEST_REPORTS) return guestErrorReports(request, env);
  if (pathname === GUEST_TIMINGS) return guestTimings(request, env);
  const moved = movedTo(request, env);
  if (moved) return moved;
  // DBAT: the broker sets its own headers (any shell frames it; every other page of it, none).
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
    // So are live files: the link is the capability.
    (pathname.startsWith("/api/cloud/") && !pathname.startsWith("/api/cloud/bundles/") && !isFilesPath(pathname) && !isSecretsPath(pathname) && !isStoreUploadPath(pathname));
  if (needsSignIn && !signInReady(env)) {
    // The dashboard shows no sign-in (and apps no cloud) until then.
    res = Response.json({ error: "sign-in-not-configured" }, { status: 501 });
  } else if (pathname.startsWith("/api/cloud/app/")) {
    // App code's answer: never a cookie at this origin (the cloud drops them too), a WebSocket's 101 included. An app's
    // own call with its DBAT token: CORS for its origin, after the app's own headers were sorted.
    if (request.method === "OPTIONS") res = appPreflight(request, sandboxesOf(env));
    else {
      const direct = directAppOrigin(request, sandboxesOf(env));
      res = appAnswer(await appBackend(request, env, direct));
      if (res.status === 101) return res;
      if (direct) res = withAppCors(res, direct);
    }
    addressed = true;
  } else if (pathname.startsWith("/api/auth/")) {
    // An installed app's sign-in through the browser, then aui-auth's own routes.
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
    // Joining Alto's Discord, for its gate.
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
    res = await cloud(request, env, ctx);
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
    // Host-owned sign-in: the way to a provider's page for an app's file, and the way
    // back with its code, which the cloud routes to the file's backend. With the session, as /api/cloud, and the flow
    // cookie; its answers keep the cloud's own headers (a redirect, the flow cookie, a page's CSP, no referrer).
    // A start with no sign-in on this host (alto-os.com's app sign-ins start here), or with one that accounts has ended
    // (signing out at alto-os.com ends it too, and leaves its cookies here), signs in first:
    // accounts sends the person straight back when they are signed in there.
    const signIn = pathname.endsWith("/start") && signInReady(env) ? signInFirst(`${pathname}${requestUrl.search}`) : undefined;
    if (signIn && !hasTokenCookie(request, names(request, env))) return signIn;
    const flow = cookieOf(request.headers.get("cookie"), FLOW_COOKIE);
    res = await cloud(new Request(new URL(`/api/cloud${pathname}${requestUrl.search}`, requestUrl), request), env, ctx, flow ? { [DBCR_FLOW_HEADER]: flow } : {});
    // One that has ended: this answer clears its cookies. The flow is still good: startFlow keeps those it refuses.
    const set = res.headers.getSetCookie();
    if (signIn && dropsToken(set, names(request, env))) return withCookies(signIn, set);
    // A start answers a way on (302: to the provider, or back to the shell with why not) or the cloud's own page of why
    // not (400). Anything else means that nobody can sign in this way: an error in the log, with the status alone.
    if (pathname.endsWith("/start") && res.status !== 302 && res.status !== 400) console.error("dbcr-start", res.status);
    signInPage = true;
  } else if (pathname === "/.well-known/apple-app-site-association") {
    // Which iPhone apps are ours: iOS gives a sign-in's last address to no other (NATIVE_APPS).
    res = Response.json(APP_SITE_ASSOCIATION, { headers: { "Cache-Control": "public, max-age=300" } });
  } else if (pathname === "/atproto-client.json") {
    // This shell as an atproto OAuth client, one per scope it asks for: a person's server reads it when they connect their Atmosphere account.
    const url = new URL(request.url);
    const scope = clientScopeOf(url);
    res = scope === null ? new Response("Not found", { status: 404 }) : Response.json(atprotoClientMetadata(url.origin, scope), { headers: { "Cache-Control": "public, max-age=300" } });
  } else if (pathname === "/oauth-client.json") {
    res = Response.json(clientMetadata(new URL(request.url).origin), { headers: { "Cache-Control": "public, max-age=300" } });
  } else if (isStorePath(pathname)) {
    res = signInReady(env)
      ? await storeFile(request, env, ctx)
      : Response.json({ error: "sign-in-not-configured" }, { status: 501 });
  } else if (fromMint(request)) {
    // Before files' addresses: "mint" is a reserved handle, so no file is at these paths.
    res = fromMint(request)!;
  } else if (sessionOfPath(pathname) && !isPageLoad(request)) {
    // An agent session's MCP server: as a file's address, for programs with a token.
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
  } else if (pathname === "/linux") {
    // curl -fsSL https://alto-os.com/linux | sh: Alto Agent Host's installer, as its release has it (packages/cli/scripts/site.mjs packHost). In a browser, its text to read.
    const file = await env.ASSETS.fetch(new Request(new URL("/alto-agent-host.sh", request.url), { method: request.method === "HEAD" ? "HEAD" : "GET" }));
    res = file.ok ? new Response(file.body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" } }) : new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  } else if (pathname === "/llms.txt") {
    // For agents: what Alto is, how to start, and the docs as Markdown (the landing page's build makes it with the docs).
    res = await env.ASSETS.fetch(new Request(new URL(`${EXPLORE}llms.txt`, request.url)));
  } else if (pathname === `${EXPLORE}list.json`) {
    // The store's list for everyone, which the Explore app reads from its own origin.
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
  // The sign-in's last page goes to Alto Desktop on this computer with the code (showCode), which takes it from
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
    h.set("Vary", "Cookie, Origin");
    // Members' files: no other site reads them (the cloud opens bundles to every origin). Alto's own two may read each
    // other's, without the sign-in: an app's DID document names one address for its feed, and the shell runs at both.
    for (const name of ["Access-Control-Allow-Origin", "Access-Control-Expose-Headers"]) h.delete(name);
    const from = request.headers.get("Origin");
    if (from && ALTO_ORIGINS.includes(from)) h.set("Access-Control-Allow-Origin", from);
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
