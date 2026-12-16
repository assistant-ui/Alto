// The sandbox's own endpoints on every app origin. Served by the Cloudflare Worker (workers/sandbox/worker.ts) and,
// for local runs, by the sandbox's Vite preview server (workers/sandbox/vite.config.ts).
//
//   No DID documents: the boot page reads them itself, straight from the
//   publisher, which must send Access-Control-Allow-Origin: * (AUI-856; the
//   sandbox's server never learns which app runs). workers/dashboard/src/lib/swbn/did-fetch.ts.
//   No update proxy: a page reads an app's update feed and bundle straight
//   from their host, which must send Access-Control-Allow-Origin: * (AUI-856;
//   workers/dashboard/src/lib/swbn/updates.ts fetchPublished). A proxy any page may use is one
//   anyone may use.
//   No proxy for apps from a URL: the app's service worker reads its server
//   straight from the browser, which must send Access-Control-Allow-Origin
//   (AUI-889; workers/sandbox/src/sw.ts serveRemote), and appOS reads its
//   manifest the same way (workers/dashboard/src/lib/remote-apps.ts).
//   /__appos/remote and /__appos/remote-manifest answer 404.
//   POST /__appos/clear
//       Clear-Site-Data for the origin, to its own pages only (src/erase.ts): erasing an app, or its companion, whole.
//   GET /__appos/warm
//       204 No Content (no document commit, no renderer process): warms the browser's subframe HTTP/2 socket pool on
//       appos-keep so cross-site app frames coalesce onto it.
import { CLEAR_PATH, EMBEDDER_SOURCES, RESERVED_PREFIX, WARM_PATH } from "./src/config.ts";

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** The proxies for apps from a URL, gone since AUI-889: a 404, not the "no app here" page, for an old service worker. */
const RETIRED_PATHS = new Set([`${RESERVED_PREFIX}remote`, `${RESERVED_PREFIX}remote-manifest`]);

/**
 * Erases the asking page's origin whole, in the browser's storage partition it asks from: its storage, cookies and
 * service worker. Not "cache": the HTTP cache holds no data the app wrote (its pages come from its service worker), and
 * Chrome clears it by walking the whole profile's cache, seconds on a used one, which held each remove up 5 s per
 * origin. Only for a page of that origin (Sec-Fetch-Site): another app's frame asking would otherwise
 * erase this app's copy in the same page.
 */
function clearSite(request: Request): Response {
  const own = request.headers.get("sec-fetch-site") === "same-origin";
  return new Response(null, {
    status: own ? 204 : 403,
    headers: { "Cache-Control": "no-store", ...(own ? { "Clear-Site-Data": '"cookies", "storage"' } : {}) },
  });
}

/** Answers the API paths; undefined for anything else. */
export function handleApi(request: Request): Promise<Response> | undefined {
  const url = new URL(request.url);
  if (url.pathname === CLEAR_PATH && request.method === "POST") return Promise.resolve(clearSite(request));
  if (url.pathname === WARM_PATH && (request.method === "GET" || request.method === "HEAD")) {
    return Promise.resolve(
      new Response(null, {
        status: 204,
        headers: {
          "Cache-Control": "no-store",
          "Content-Security-Policy": `default-src 'none'; sandbox; frame-ancestors ${EMBEDDER_SOURCES.join(" ")}`,
          "X-Content-Type-Options": "nosniff",
        },
      }),
    );
  }
  if (RETIRED_PATHS.has(url.pathname)) return Promise.resolve(json({ error: "not found" }, 404));
  return undefined;
}
