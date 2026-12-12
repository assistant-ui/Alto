// Same-origin endpoints the sandbox uses to check who may sign an app.
// Served by the Cloudflare Worker (workers/sandbox/worker.ts) and, for local runs,
// by the sandbox's Vite preview server (workers/sandbox/vite.config.ts).
//
//   GET /__appos/dns?name=_appos.<domain>&type=TXT
//       DNS-over-HTTPS JSON from Cloudflare's resolver, with the AD flag.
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

export const DNS_PATH = `${RESERVED_PREFIX}dns`;

const DNS_NAME_RE = /^_appos\.([a-z0-9-]+\.)+[a-z]{2,63}$/;
const TIMEOUT_MS = 5000;
const CACHE_SECONDS = 60;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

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

// Limited to _appos TXT records so it can't be used as an open resolver.
export async function resolveDns(url: URL, fetcher: Fetch = fetch): Promise<Response> {
  const name = (url.searchParams.get("name") ?? "").toLowerCase();
  const type = (url.searchParams.get("type") ?? "TXT").toUpperCase();
  if (type !== "TXT" || name.length > 253 || !DNS_NAME_RE.test(name)) {
    return json({ error: "only TXT lookups of _appos.<domain>" }, 400);
  }
  let upstream: Response;
  try {
    upstream = await fetcher(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT&do=1`,
      { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
  } catch {
    return json({ error: "DNS lookup failed" }, 504);
  }
  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      "Content-Type": "application/dns-json",
      "Cache-Control": `public, max-age=${CACHE_SECONDS}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** The proxies for apps from a URL, gone since AUI-889: a 404, not the "no app here" page, for an old service worker. */
const RETIRED_PATHS = new Set([`${RESERVED_PREFIX}remote`, `${RESERVED_PREFIX}remote-manifest`]);

/** Workers' edge cache, when there is one (not in Node). */
async function cached(request: Request, make: () => Promise<Response>): Promise<Response> {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  if (!cache) return make();
  const key = new Request(request.url, { method: "GET" });
  const hit = await cache.match(key).catch(() => undefined);
  if (hit) return hit;
  const res = await make();
  if (res.headers.get("Cache-Control")?.startsWith("public")) {
    await cache.put(key, res.clone()).catch(() => {});
  }
  return res;
}

/**
 * Erases the asking page's origin whole, in the browser's storage partition it asks from: its storage, cookies, cache
 * and service worker. Only for a page of that origin (Sec-Fetch-Site): another app's frame asking would otherwise
 * erase this app's copy in the same page.
 */
function clearSite(request: Request): Response {
  const own = request.headers.get("sec-fetch-site") === "same-origin";
  return new Response(null, {
    status: own ? 204 : 403,
    headers: { "Cache-Control": "no-store", ...(own ? { "Clear-Site-Data": '"cache", "cookies", "storage"' } : {}) },
  });
}

/** Answers the API paths; undefined for anything else. */
export function handleApi(request: Request, fetcher?: Fetch): Promise<Response> | undefined {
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
  if (request.method !== "GET") return undefined;
  if (url.pathname === DNS_PATH) return cached(request, () => resolveDns(url, fetcher));
  return undefined;
}
