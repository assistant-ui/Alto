// Cloudflare Worker for the sandbox origin, `<app-key>.apps.auiusercontent.com`.
// Serves the built sandbox (workers/sandbox/dist) from Workers static assets and adds
// the headers the boot page and service worker need. Paths with no file get
// index.html, the "no app here" page, which tells appOS to boot the app.
// Once the service worker is installed it answers app paths itself.
import { handleApi } from "./api";
import { cachedResponse, type CachedAsset } from "../dashboard/src/lib/cached-asset";
import { ASSETS_PREFIX, AUTH_LABEL, AUTH_PATH, BOOT_HASH_PATH, BOOT_PATH, CLOUD_PREFIX, ERASE_PATH, EMBEDDER_SOURCES, FONTS_PREFIX, SW_PATH, companionApp, companionOrigin, movedFrom, originLabel } from "./src/config";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}


/**
 * A sandbox page's CSP on `origin`. Its frame-ancestors are any page that may embed an app (appOS, sites and apps,
 * @assistant-ui/appos-host; app origins are https). The boot page checks the rest itself (src/frame-policy.ts): an app
 * runs only on the origin made for its parent. A companion origin's page (src/companion.ts)
 * opens only in frames of its app, so that app's origin is its one ancestor source besides the shells above it. The
 * boot page frames the app's companion origin to erase it with the app (boot.ts), and the app's origin from before
 * AUI-941 to bring its data over (src/move.ts), and nothing else; the erase page (src/erase-page.ts) frames both, to
 * erase them.
 */
function pageCsp(origin: string, scriptHash?: string, boot = false, erase = false): string {
  const app = companionApp(origin);
  const ancestors = app ? [...EMBEDDER_SOURCES, app] : EMBEDDER_SOURCES;
  return [
    "default-src 'self'",
    // The boot page runs its one inline script, and nothing from this origin: the app's code is served here too, and a
    // page of it that put a script in the boot page would speak as the boot page.
    boot && scriptHash ? `script-src ${scriptHash}` : scriptHash ? `script-src 'self' ${scriptHash}` : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    // The boot page reads the app's DID document from its publisher (workers/dashboard/src/lib/swbn/did-fetch.ts): no server of ours sees it.
    boot ? "connect-src 'self' https:" : "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${ancestors.join(" ")}`,
    `frame-src ${[companionOrigin(origin), boot || erase ? movedFrom(origin) : undefined].filter(Boolean).join(" ") || "'none'"}`,
  ].join("; ");
}

// Only settled values live across requests: a promise made in one request can't settle in another (the runtime
// fails it), so a request that finds nothing reads for itself, and concurrent cold requests may each read.
const cachedAssets = new Map<string, CachedAsset>();
/**
 * Reads a static sandbox asset once per isolate (`boot.html`, `sw.js`), skipping `env.ASSETS.fetch()` on warm hits.
 * Safe across deploys because each deployment starts fresh isolates.
 */
async function loadCachedAsset(env: Env, pathname: string, url: string): Promise<CachedAsset | undefined> {
  const hit = cachedAssets.get(pathname);
  if (hit) return hit;
  try {
    const r = await env.ASSETS.fetch(new Request(new URL(pathname, url)));
    if (!r.ok) return undefined;
    const asset = {
      body: await r.arrayBuffer(),
      contentType: r.headers.get("Content-Type") ?? "application/octet-stream",
      etag: r.headers.get("ETag") ?? undefined,
    };
    cachedAssets.set(pathname, asset);
    return asset;
  } catch {
    return undefined;
  }
}

let bootHash: string | undefined;
async function loadBootHash(env: Env, url: string): Promise<string | undefined> {
  if (bootHash) return bootHash;
  try {
    const r = await env.ASSETS.fetch(new Request(new URL(BOOT_HASH_PATH, url)));
    if (!r.ok) return undefined;
    bootHash = (await r.text()).trim() || undefined;
    return bootHash;
  } catch {
    return undefined;
  }
}

/**
 * appOS's auth proxy's CSP (src/auth-proxy.ts): its own script, framed by any app (https, or a local sandbox's
 * `<label>.localhost`), framing nothing. It opens the developer's page as a popup, which CSP doesn't govern.
 */
const AUTH_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'unsafe-inline'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  `frame-ancestors ${[...EMBEDDER_SOURCES, "http://*.localhost:*"].join(" ")}`,
].join("; ");

const notFound = () => new Response("Not found.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

/** The auth proxy's origin answers its page and the sandbox's assets, nothing else; no other origin answers its page. */
async function authProxy(request: Request, env: Env, pathname: string, isAuthOrigin: boolean): Promise<Response | undefined> {
  if (!isAuthOrigin) return pathname === AUTH_PATH ? notFound() : undefined;
  if (pathname.startsWith(ASSETS_PREFIX) || pathname.startsWith(FONTS_PREFIX)) return undefined;
  if (pathname !== AUTH_PATH || (request.method !== "GET" && request.method !== "HEAD")) return notFound();
  const res = await env.ASSETS.fetch(request);
  // A browser opening the page again revalidates it: 304 is its answer too.
  if (!res.ok && res.status !== 304) return notFound();
  const out = new Response(res.body, res);
  out.headers.set("Content-Security-Policy", AUTH_CSP);
  out.headers.set("Cache-Control", "no-cache");
  out.headers.set("X-Content-Type-Options", "nosniff");
  out.headers.set("Referrer-Policy", "no-referrer");
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname, hostname } = new URL(request.url);
    const auth = await authProxy(request, env, pathname, originLabel(hostname) === AUTH_LABEL);
    if (auth) return auth;
    if (pathname === BOOT_HASH_PATH) {
      return new Response("Not found.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
    }
    if (pathname.startsWith(CLOUD_PREFIX)) {
      return Response.json(
        {
          error: "no-fetch-path",
          message: "App backends have no URL. Use the backend handle from @assistant-ui/appos (backend.fetch, backend.connect).",
        },
        { status: 404, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
      );
    }
    // A companion origin (src/config.ts) has no boot page: nothing is installed, updated or erased there by a parent.
    if (pathname === BOOT_PATH && companionApp(new URL(request.url).origin)) {
      return new Response("Not found.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
    }
    const api = handleApi(request);
    if (api) return api;
    // boot.html and sw.js come from isolate memory on warm hits, skipping the per-request env.ASSETS.fetch() subrequest.
    // Only the source differs: the headers below are the same either way.
    const cached =
      (request.method === "GET" || request.method === "HEAD") && (pathname === BOOT_PATH || pathname === SW_PATH)
        ? // The boot page's hash, read below, loads alongside it.
          (await Promise.all([loadCachedAsset(env, pathname, request.url), pathname === BOOT_PATH && loadBootHash(env, request.url)]))[0]
        : undefined;
    const res = cached ? cachedResponse(cached, request) : await env.ASSETS.fetch(request);
    // The sandbox's assets and appos-ui's fonts: a name that isn't one (an old hashed name after a deploy) is a 404,
    // never the "no app here" page in its place, cached for a year.
    if ((pathname.startsWith(ASSETS_PREFIX) || pathname.startsWith(FONTS_PREFIX)) && (res.headers.get("Content-Type") ?? "").startsWith("text/html")) {
      return new Response("Not found.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
    }
    const out = new Response(res.body, res);
    const h = out.headers;
    h.set("X-Content-Type-Options", "nosniff");
    h.set("Referrer-Policy", "no-referrer");

    if (pathname === SW_PATH) {
      // sw.js lives under /__appos/ but controls the whole origin.
      h.set("Service-Worker-Allowed", "/");
      h.set("Cache-Control", "no-cache");
    } else if ((pathname.startsWith(ASSETS_PREFIX) || pathname.startsWith(FONTS_PREFIX)) && res.ok) {
      h.set("Cache-Control", "public, max-age=31536000, immutable");
    } else if ((h.get("Content-Type") ?? "").startsWith("text/html")) {
      const hash = pathname === BOOT_PATH ? await loadBootHash(env, request.url) : undefined;
      // The boot page's one script is inline: without its hash in the CSP it can't run. A 503 the service worker
      // doesn't cache (refreshBoot keeps only ok answers), never a dead page it would serve again.
      if (pathname === BOOT_PATH && (res.ok || res.status === 304) && !hash) {
        return new Response("The sandbox couldn't read its boot page's script hash. Try again.\n", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Retry-After": "5" },
        });
      }
      h.set("Content-Security-Policy", pageCsp(new URL(request.url).origin, hash, pathname === BOOT_PATH, pathname === ERASE_PATH));
      h.set("Cache-Control", "no-cache");
    }
    return out;
  },
};
