// The sandbox's own endpoints on every app origin. Served by the Cloudflare Worker (workers/sandbox/worker.ts) and,
// for local runs, by the sandbox's Vite preview server (workers/sandbox/vite.config.ts).
//
//   No DID documents: the boot page reads them itself, straight from the
//   publisher, which must send Access-Control-Allow-Origin: * (AUI-856; the
//   sandbox's server never learns which app runs). packages/app-bundle/src/swbn/did-fetch.ts.
//   No update proxy: a page reads an app's update feed and bundle straight
//   from their host, which must send Access-Control-Allow-Origin: * (AUI-856;
//   packages/app-bundle/src/swbn/updates.ts fetchPublished). A proxy any page may use is one
//   anyone may use.
//   No proxy for apps from a URL: the app's service worker reads its server
//   straight from the browser, which must send Access-Control-Allow-Origin
//   (AUI-889; serveRemote), and Alto reads its
//   manifest the same way (readRemoteManifest).
//   POST /__alto/clear
//       Clear-Site-Data for the origin, to its own pages only (src/erase.ts): erasing an app, or its companion, whole.
//   GET /__alto/warm
//       204 No Content (no document commit, no renderer process): warms the browser's subframe HTTP/2 socket pool on
//       appos-keep so cross-site app frames coalesce onto it.
//   GET /__alto/probe.js
//       A sealed boot page's worker (src/sealed.ts): whether a worker there gets out.
//   GET <any path but /__alto/sw.js>, as a service worker on a sealed address
//       404: the app registers none of its own there, which Chrome would let out on a later visit (src/sw.ts, sealed).
//   GET <any other path>, unless a page may answer it (src/downloads.ts)
//       404: a download, or a file asked for where no service worker answers.
import { mayAnswerPage, notSaved } from "./src/downloads.ts";
import { CLEAR_PATH, EMBEDDER_SOURCES, PROBE_PATH, SW_PATH, WARM_PATH, sealedHost } from "./src/config.ts";
import { PROBE } from "./src/sealed.ts";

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
  if (request.headers.has("service-worker") && url.pathname !== SW_PATH && sealedHost(url.hostname)) return Promise.resolve(notSaved(request));
  if (url.pathname === PROBE_PATH && request.method === "GET") {
    return Promise.resolve(new Response(PROBE, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" } }));
  }
  if ((request.method === "GET" || request.method === "HEAD") && !mayAnswerPage(request, url.pathname)) return Promise.resolve(notSaved(request));
  return undefined;
}
