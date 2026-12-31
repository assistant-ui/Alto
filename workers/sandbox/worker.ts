// Cloudflare Worker for the sandbox origin, `<app-key>.apps.auiusercontent.com`.
// Serves the built sandbox (workers/sandbox/dist) from Workers static assets and adds
// the headers the boot page and service worker need. Navigations to a path with no
// file get index.html, the "no app here" page, which tells Alto to boot the app,
// as a 404 where Firefox's service worker asks; downloads and the rest get a 404
// without it (src/downloads.ts).
// Once the service worker is installed it answers app paths itself.
import { handleApi } from "./api";
import { cachedResponse, type CachedAsset } from "../../packages/protocol/src/cached-asset";
import { ASSETS_PREFIX, BOOT_HASH_PATH, BOOT_PATH, CARRY_PATH, EMBEDDER_SOURCES, FONTS_PREFIX, OLD_SW_PATH, SW_PATH, appOriginsSource, companionApp, companionOrigin, sealedHost } from "./src/config";
import { fromFirefoxWorker } from "./src/downloads";
import { seal } from "./src/sealed";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}


/**
 * A sandbox page's CSP on `origin`. Its frame-ancestors are any page that may embed an app (Alto, sites and apps,
 * @alto-os/shell; app origins are https). The boot page checks the rest itself (src/frame-policy.ts): an app
 * runs only on the origin made for its parent. A companion origin's page (src/companion.ts)
 * opens only in frames of its app, so that app's origin is its one ancestor source besides the shells above it. The
 * boot page frames the app's companion origin to erase it with the app (boot.ts) and the page's copy of the app's old
 * DID, on another app origin, to carry its data over (src/carry.ts, AUI-1063); the erase page (src/erase-page.ts)
 * frames the companion origin to erase it. The carry page reads the old DID's document from its publisher, as the boot
 * page does.
 */
function pageCsp(origin: string, scriptHash?: string, boot = false, carry = false): string {
  const app = companionApp(origin);
  const ancestors = app ? [...EMBEDDER_SOURCES, app] : EMBEDDER_SOURCES;
  return [
    "default-src 'self'",
    // The boot page runs its one inline script, and nothing from this origin: the app's code is served here too, and a
    // page of it that put a script in the boot page would speak as the boot page.
    boot && scriptHash ? `script-src ${scriptHash}` : scriptHash ? `script-src 'self' ${scriptHash}` : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    // The boot page reads the app's DID document from its publisher (packages/app-bundle/src/swbn/did-fetch.ts): no server of ours sees it.
    boot || carry ? "connect-src 'self' https:" : "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${ancestors.join(" ")}`,
    `frame-src ${[companionOrigin(origin), boot ? appOriginsSource(origin) : undefined].filter(Boolean).join(" ") || "'none'"}`,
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
 * What an old worker updates to (OLD_SW_PATH). The browser checks a registered worker's script on each navigation it
 * serves; while that path answered the "no app here" page, the check failed and the old worker stayed, serving the
 * app's page in place of the boot page, so the app never booted again (the Board's frame in nomOS timed out). This one
 * takes over, unregisters, and loads its pages again from the network: the boot page then installs SW_PATH. The
 * origin's stored data stays; the new worker reads the same store.
 */
const RETIRE_SW = `self.addEventListener("install", () => void self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    await self.clients.claim().catch(() => {});
    await self.registration.unregister().catch(() => {});
    const pages = await self.clients.matchAll({ type: "window" }).catch(() => []);
    await Promise.allSettled(pages.map((page) => page.navigate(page.url)));
  })());
});
`;

export default {
  /** Every answer on a sealed address carries the seal (src/sealed.ts), whichever way it comes about: it is put on here alone. */
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!sealedHost(new URL(request.url).hostname)) return answer(request, env);
    const res = await answer(request, env).catch((e: unknown) => {
      console.error(e);
      return new Response("The sandbox couldn't answer. Try again.\n", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    });
    const out = new Response(res.body, res);
    seal(out.headers, true);
    return out;
  },
};

async function answer(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === BOOT_HASH_PATH) {
    return new Response("Not found.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
  }
  // A companion origin (src/config.ts) has no boot page: nothing is installed, updated or erased there by a parent.
  if (pathname === BOOT_PATH && companionApp(new URL(request.url).origin)) {
    return new Response("Not found.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  }
  if (pathname === OLD_SW_PATH) {
    return new Response(RETIRE_SW, {
      headers: { "Content-Type": "text/javascript; charset=utf-8", "Service-Worker-Allowed": "/", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" },
    });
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
  const handedOn = fromFirefoxWorker(request, pathname);
  // Without its If-None-Match: a 304 would have Firefox save the page it stored from an earlier 200.
  const res = cached ? cachedResponse(cached, request) : await env.ASSETS.fetch(handedOn ? new Request(request, { headers: {} }) : request);
  // The sandbox's assets and alto-ui's fonts: a name that isn't one (an old hashed name after a deploy) is a 404,
  // never the "no app here" page in its place, cached for a year.
  if ((pathname.startsWith(ASSETS_PREFIX) || pathname.startsWith(FONTS_PREFIX)) && (res.headers.get("Content-Type") ?? "").startsWith("text/html")) {
    return new Response("Not found.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
  }
  const out = new Response(res.body, handedOn && res.ok ? { status: 404, headers: res.headers } : res);
  const h = out.headers;
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "no-referrer");

  if (pathname === SW_PATH) {
    // sw.js lives under /__alto/ but controls the whole origin.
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
    h.set("Content-Security-Policy", pageCsp(new URL(request.url).origin, hash, pathname === BOOT_PATH, pathname === CARRY_PATH));
    h.set("Cache-Control", "no-cache");
  }
  return out;
}
