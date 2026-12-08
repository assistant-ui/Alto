// Cloudflare Worker for the sandbox origin, `<app-key>.apps.auiusercontent.com`.
// Serves the built sandbox (sandbox/dist) from Workers static assets and adds
// the headers the boot page and service worker need. Paths with no file get
// index.html, the "no app here" page, which tells appOS to boot the app.
// Once the service worker is installed it answers app paths itself.
import { handleApi, type RateLimiter } from "./api";
import { ALLOWED_PARENTS, EMBEDDER_SOURCES, RESERVED_PREFIX, companionApp, companionOrigin } from "./src/config";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Apps from a URL: per client IP + app host, and per app host (wrangler.jsonc). */
  REMOTE_CLIENT_LIMIT?: RateLimiter;
  REMOTE_HOST_LIMIT?: RateLimiter;
}

/**
 * The old same-origin cloud path. Nothing serves it: a URL an app fetches
 * never reaches a backend (docs/backend.md, "No fetch path to a backend").
 */
const CLOUD_PREFIX = `${RESERVED_PREFIX}cloud/`;

const SW_PATH = `${RESERVED_PREFIX}sw.js`;
const ASSETS_PREFIX = `${RESERVED_PREFIX}assets/`;
const FONTS_PREFIX = `${RESERVED_PREFIX}fonts/`;

// For the sandbox's own pages (boot page and "no app here" page). App pages
// come from the service worker and keep the headers in their bundle.
const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/**
 * A sandbox page's CSP on `origin`. Its frame-ancestors are appOS shells and any site embedding an app (appos-host);
 * the boot page checks the rest itself (src/frame-policy.ts): no appOS and no other app among the ancestors of an
 * embed. A companion origin's page also opens in frames of its app (companion.ts; the boot page erasing it), so that
 * app's origin is an ancestor too, which `https:` covers once deployed but not an app on http://<label>.localhost.
 * The boot page frames the app's companion origin to erase it with the app (boot.ts).
 */
export function pageCsp(origin: string): string {
  const app = companionApp(origin);
  const companion = companionOrigin(origin);
  return `${PAGE_CSP}; frame-ancestors ${[...ALLOWED_PARENTS, ...EMBEDDER_SOURCES, ...(app ? [app] : [])].join(" ")}; frame-src ${companion ?? "'none'"}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith(CLOUD_PREFIX)) {
      return Response.json(
        {
          error: "no-fetch-path",
          message: "App backends have no URL. Use the backend handle from appos-client (backend.fetch, backend.connect).",
        },
        { status: 404, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
      );
    }
    const api = handleApi(request, undefined, {
      remoteLimiters: { perClient: env.REMOTE_CLIENT_LIMIT, perHost: env.REMOTE_HOST_LIMIT },
    });
    if (api) return api;
    const res = await env.ASSETS.fetch(request);
    // appos-ui's fonts (vite.config.ts): a name that isn't one is a 404, never the "no app here" page in its place.
    if (pathname.startsWith(FONTS_PREFIX) && (res.headers.get("Content-Type") ?? "").startsWith("text/html")) {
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
      h.set("Content-Security-Policy", pageCsp(new URL(request.url).origin));
      h.set("Cache-Control", "no-cache");
    }
    return out;
  },
};
