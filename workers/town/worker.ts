// alto.town: the public face of what people publish with Alto. <name>.alto.town lists a person's apps, /apps/<app> shows one, and /apps/<app>/did.json and /updates.json are its DID document and feed.
//
// All names are one site to a browser (alto.town isn't on the Public Suffix List), so nothing here is worth reaching
// from a neighbour: only pages drawn here (pages.ts), and no file, markup or script of a person's, cookie, sign-in or
// API. What it shows it reads from the cloud's TownEntry, which knows only what is public.
//
// alto.town and www.alto.town themselves lead to the same path on alto-os.com, for now. A 302, so no browser remembers
// it once alto.town has pages of its own.
//
// Every address that is nothing answers alike, whatever the reason, so nobody learns here which handles exist (a first
// handle comes from its person's email).
import type { TownEntry } from "../cloud/town";
import { ipKey } from "../cloud/ip-key";
import { isTownName, parseTownPath, TOWN, townPage } from "../cloud/town-did";
import { appPage, nothingPage, personPage, STYLE } from "./pages";

interface Env {
  TOWN: Pick<TownEntry, "page" | "file">;
  READ_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/**
 * How long the edge keeps an answer that is something: what a page or document is still served for after it is taken
 * down. A 404 is never kept, or an app published after someone looked would stay missing. Browsers keep nothing.
 */
const EDGE_SECONDS = 60;

const styleHash = `'sha256-${btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(STYLE)))))}'`;
const HEADERS = {
  "Content-Security-Policy": `default-src 'none'; style-src ${styleHash}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  "Cross-Origin-Opener-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  // Any browser reads a DID document and a feed, and their 404 too: one it can't read counts as an outage
  // (packages/app-bundle/src/swbn/identity.ts allowedKeys), and a taken down app would go on for days.
  "Access-Control-Allow-Origin": "*",
};

function answer(body: string, type: string, status = 200, headers: Record<string, string> = { "Cache-Control": `public, max-age=0, s-maxage=${EDGE_SECONDS}` }): Response {
  return new Response(body, { status, headers: { ...HEADERS, "Content-Type": type, ...headers } });
}
const page = (body: string) => answer(body, "text/html; charset=utf-8");
const NO_STORE = { "Cache-Control": "no-store" };
const nothing = () => answer(nothingPage(), "text/html; charset=utf-8", 404, NO_STORE);
/** Never a 4xx for a read that failed or wasn't made: a device takes that for the publisher's word that the app is gone. */
const later = () => answer("Try again in a minute.\n", "text/plain; charset=utf-8", 503, { ...NO_STORE, "Retry-After": "60" });
const to = (location: string, status: 301 | 302) => new Response(null, { status, headers: { ...HEADERS, ...NO_STORE, Location: location } });

async function read(env: Env, name: string, at: NonNullable<ReturnType<typeof parseTownPath>>): Promise<Response> {
  if (at.file) {
    const doc = await env.TOWN.file(name, at.app!, at.file);
    return doc ? answer(JSON.stringify(doc), at.file === "did.json" ? "application/did+json" : "application/json") : nothing();
  }
  const found = await env.TOWN.page(name, at.app);
  if (!found) return nothing();
  // The person's name now. Not a lasting redirect: they may take the old one back.
  if ("moved" in found) return to(townPage(found.moved, at.app), 302);
  return page(at.app ? appPage(name, found.apps[0]!) : personPage(name, found.apps));
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname === TOWN || url.hostname === `www.${TOWN}`) return new Response(null, { status: 302, headers: { ...NO_STORE, Location: `https://alto-os.com${url.pathname}${url.search}` } });
    if (request.method !== "GET" && request.method !== "HEAD") return answer("Only GET.\n", "text/plain; charset=utf-8", 405, { ...NO_STORE, Allow: "GET, HEAD" });
    if (url.protocol === "http:") return to(`https://${url.hostname}${url.pathname}`, 301);
    const name = url.hostname.endsWith(`.${TOWN}`) ? url.hostname.slice(0, -TOWN.length - 1) : "";
    const at = parseTownPath(url.pathname);
    if (!isTownName(name) || !at) return nothing();
    // By its address alone: a query makes no other entry.
    const key = new Request(`https://${url.hostname}${url.pathname}`);
    const cache = (caches as unknown as { default: Cache }).default;
    const kept = await cache.match(key);
    if (kept) return kept;
    if (!(await env.READ_LIMIT.limit({ key: ipKey(request.headers.get("cf-connecting-ip") ?? "unknown") })).success) return later();
    let res: Response;
    try {
      res = await read(env, name, at);
    } catch (e) {
      console.error(JSON.stringify({ src: "alto-town", event: "read-failed", error: e instanceof Error ? e.name : "unknown" }));
      return later();
    }
    if (res.status === 200) ctx.waitUntil(cache.put(key, res.clone()));
    return res;
  },
};
