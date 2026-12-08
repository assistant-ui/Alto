// Same-origin endpoints the sandbox uses to check who may sign an app.
// Served by the Cloudflare Worker (sandbox/worker.ts) and, for local runs,
// by the sandbox's Vite preview server (sandbox/vite.config.ts).
//
//   GET /__appos/dns?name=_appos.<domain>&type=TXT
//       DNS-over-HTTPS JSON from Cloudflare's resolver, with the AD flag.
//   GET /__appos/did?id=<did>
//       The DID document of a did:web (https://<host>/.well-known/did.json or
//       https://<host>/<path>/did.json) or did:plc (https://plc.directory/<did>),
//       fetched server side because publishers rarely send CORS headers.
//       Never cached, at the edge or in the browser (no-store): each request
//       asks the publisher.
//   GET /__appos/fetch-update?type=manifest|bundle&url=<https URL>
//       An app's update manifest (updates.json) or a newer .swbn, for the
//       appOS dashboard (src/lib/updates.ts). Only for allowed dashboard
//       origins (CORS); the bytes are verified by the sandbox, not trusted.
//   GET /__appos/remote?base=<app URL>&url=<URL>
//       For an app from a URL, on its own origin: a path of its server, for
//       its service worker to serve (inert; see fetchRemote).
//   GET /__appos/remote-manifest?base=<app URL>
//       Its name, start path and icon, for appOS dashboards (CORS).
//   Both remote endpoints are rate limited per client IP and app server
//   (RemoteLimiters, Workers Rate Limiting bindings in wrangler.jsonc).
import { labelForUrl, parseDid } from "../src/lib/swbn/identity.ts";
import { REMOTE_LIMITS, isAppContentType, normalizeAppUrl, onAppServer } from "../src/lib/remote.ts";
import { BUNDLE_MAX_BYTES, MANIFEST_MAX_BYTES, checkUpdateUrl } from "../src/lib/swbn/updates.ts";
import { ALLOWED_PARENTS, RESERVED_PREFIX, originLabel } from "./src/config.ts";

export const DNS_PATH = `${RESERVED_PREFIX}dns`;
export const DID_PATH = `${RESERVED_PREFIX}did`;
export const FETCH_UPDATE_PATH = `${RESERVED_PREFIX}fetch-update`;

const DNS_NAME_RE = /^_appos\.([a-z0-9-]+\.)+[a-z]{2,63}$/;
const DOC_MAX_BYTES = 64 * 1024;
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

/** Reads at most `max` bytes of a body; undefined if it is bigger. */
async function readCapped(res: Response, max: number): Promise<Uint8Array | undefined> {
  const declared = Number(res.headers.get("content-length"));
  if (declared > max) return undefined;
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const JSON_TYPE = /^application\/(did\+ld\+json|did\+json|ld\+json|json)\s*(;|$)/i;

/**
 * Fetches a DID document. HTTPS only, no redirects at all, 64 KB at most,
 * 5 s timeout, a JSON content type. Only canonical public hosts get this
 * far (parseDid refuses ports, IP literals, localhost and other special-use
 * names); Workers can't reach private networks anyway. Answers 200 with
 * the JSON, 404 if there is none, 422 if it is for another DID, 400 for an
 * unsupported DID and 502 when the publisher could not be asked.
 */
export async function fetchDidDocument(url: URL, fetcher: Fetch = fetch): Promise<Response> {
  const did = parseDid(url.searchParams.get("id") ?? "");
  if (!did || did.method === "key") return json({ error: "id must be a did:web or did:plc" }, 400);
  const target = new URL(did.url);
  if (target.protocol !== "https:" || target.port !== "") return json({ error: "https on 443 only" }, 400);
  let res: Response;
  try {
    res = await fetcher(target.href, {
      // No redirects at all. Workers' fetch has no redirect: "error", so take
      // the 3xx as is ("manual") and refuse it below.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/did+json, application/json" },
    });
  } catch {
    return json({ error: `could not fetch ${target.href} (redirects are not followed)` }, 502);
  }
  try {
    if (res.status >= 300 && res.status < 400) return json({ error: "redirects are not followed" }, 502);
    if (res.status === 404 || res.status === 410) return json({ error: `no DID document at ${target.href}` }, 404);
    if (!res.ok) return json({ error: `${target.host} answered ${res.status}` }, 502);
    if (!JSON_TYPE.test(res.headers.get("content-type") ?? "")) {
      return json({ error: "the DID document must be served as JSON" }, 502);
    }
    const bytes = await readCapped(res, DOC_MAX_BYTES);
    if (!bytes) return json({ error: "DID document is over 64 KB" }, 502);
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return json({ error: "DID document is not valid JSON" }, 502);
    }
    if ((parsed as { id?: unknown } | null)?.id !== did.id) {
      // An answer, not an outage: the publisher serves no document for this DID.
      return json({ error: `the document at ${target.href} is not for ${did.id}` }, 422);
    }
    return json(parsed, 200);
  } finally {
    await res.body?.cancel().catch(() => {});
  }
}

const UPDATE_LIMITS = {
  manifest: { max: MANIFEST_MAX_BYTES, timeout: 10_000, label: "256 KB" },
  bundle: { max: BUNDLE_MAX_BYTES, timeout: 60_000, label: "32 MB" },
} as const;

/**
 * Fetches an update manifest or bundle for an allowed dashboard. The same
 * rules as the DID proxy: https on 443 to a public host (no IP addresses,
 * localhost or special-use names), no redirects at all, a size cap
 * (256 KB for updates.json, 32 MB for a .swbn) and a timeout (10 s, 60 s).
 * Manifests must be JSON and are re-serialized. Answers are never
 * renderable on the app's origin: octet-stream or JSON, nosniff,
 * attachment, CSP sandbox. 403 for other origins (apps on this origin
 * included: their same-origin requests carry no allowed Origin).
 */
export async function fetchUpdate(
  request: Request,
  fetcher: Fetch = fetch,
  allowed: readonly string[] = ALLOWED_PARENTS,
  devOrigins: readonly string[] = [],
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("origin") ?? "";
  if (!allowed.includes(origin)) return json({ error: "only appOS dashboards may fetch updates" }, 403);
  const cors = { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
  const fail = (error: string, status: number) => {
    const res = json({ error }, status);
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  };
  const type = url.searchParams.get("type");
  if (type !== "manifest" && type !== "bundle") return fail("type must be manifest or bundle", 400);
  const target = checkUpdateUrl(url.searchParams.get("url"), devOrigins);
  if (typeof target === "string") return fail(target, 400);
  const limit = UPDATE_LIMITS[type];
  let res: Response;
  try {
    res = await fetcher(target.href, {
      redirect: "manual",
      signal: AbortSignal.timeout(limit.timeout),
      headers: { accept: type === "manifest" ? "application/json" : "application/webbundle, */*" },
    });
  } catch {
    return fail(`could not fetch ${target.href} (redirects are not followed)`, 502);
  }
  try {
    if (res.status >= 300 && res.status < 400) return fail(`${target.href} redirects; redirects are not followed`, 502);
    if (res.status === 404 || res.status === 410) return fail(`nothing at ${target.href}`, 404);
    if (!res.ok) return fail(`${target.host} answered ${res.status}`, 502);
    let bytes: Uint8Array | undefined;
    try {
      bytes = await readCapped(res, limit.max);
    } catch {
      return fail(`${target.href} timed out or broke off`, 504);
    }
    if (!bytes) return fail(`${type === "manifest" ? "the update manifest" : "the bundle"} is over ${limit.label}`, 413);
    let body: BodyInit;
    let contentType: string;
    if (type === "manifest") {
      try {
        body = JSON.stringify(JSON.parse(new TextDecoder().decode(bytes)));
      } catch {
        return fail("the update manifest is not valid JSON", 502);
      }
      contentType = "application/json";
    } else {
      body = bytes as BodyInit;
      contentType = "application/octet-stream";
    }
    return new Response(body, {
      status: 200,
      headers: {
        ...cors,
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "attachment",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } finally {
    await res.body?.cancel().catch(() => {});
  }
}

// --- Apps from a URL (src/lib/remote.ts, decision 17)

export const REMOTE_PATH = `${RESERVED_PREFIX}remote`;
export const REMOTE_MANIFEST_PATH = `${RESERVED_PREFIX}remote-manifest`;

/** Response headers of an inert proxy answer: never rendered, sniffed or embedded as is. */
const INERT = {
  "Content-Type": "application/octet-stream",
  "Content-Disposition": "attachment",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

/** A Workers Rate Limiting binding (`ratelimits` in sandbox/wrangler.jsonc). */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/**
 * The remote proxy's budgets: `perClient` is keyed on the client IP plus the
 * app's host (REMOTE_LIMITS.perClientPerMinute), `perHost` on the host alone
 * (REMOTE_LIMITS.perHostPerMinute). Missing ones don't limit (local runs).
 */
export interface RemoteLimiters {
  perClient?: RateLimiter;
  perHost?: RateLimiter;
}

/** 429 if this request is over a budget for the app at `base`; undefined if it may go on. */
export async function overRemoteLimit(request: Request, base: string, limiters: RemoteLimiters = {}): Promise<Response | undefined> {
  const host = new URL(base).host;
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const checks: [RateLimiter | undefined, string][] = [
    [limiters.perClient, `${ip} ${host}`],
    [limiters.perHost, host],
  ];
  for (const [limiter, key] of checks) {
    if (!limiter) continue;
    let ok = true;
    try {
      ok = (await limiter.limit({ key })).success;
    } catch {
      // A limiter outage doesn't take apps down; the other limits still hold.
    }
    if (!ok) {
      const res = json({ error: `too many requests for ${host}; try again in a minute` }, 429);
      res.headers.set("Retry-After", "60");
      return res;
    }
  }
  return undefined;
}

/**
 * What the proxy does with an upstream answer, by its type: serve its body
 * (an app's file type, see isAppContentType), pass on only the status (an
 * error or bodiless answer of another type), or refuse it (415).
 */
export function remoteTypeRule(res: Response): "read" | "drop" | "refuse" {
  if (isAppContentType(res.headers.get("content-type") ?? "")) return "read";
  if (res.status < 200 || res.status >= 300 || res.status === 204) return "drop";
  return "refuse";
}

const TYPE_RE = /^[\w.+-]+\/[\w.+-]+(\s*;\s*[\w-]+=("[^"\r\n]*"|[\w.+-]+))*$/;

/**
 * The app's base URL from `?base=`, normalized, and only on the origin whose
 * label is its hash: an app origin fetches its own server and nothing else.
 */
async function remoteBase(url: URL, devOrigins: readonly string[]): Promise<string | Response> {
  const raw = url.searchParams.get("base");
  const base = normalizeAppUrl(raw, devOrigins);
  if (typeof base !== "string") return json({ error: base.error }, 400);
  if (base !== raw) return json({ error: "base must be a normalized app URL" }, 400);
  const label = originLabel(url.hostname);
  if (!label || label !== (await labelForUrl(base))) return json({ error: "this origin is not that app's" }, 403);
  return base;
}

/**
 * GETs `target` on the app's server: no cookies or credentials, redirects
 * followed only while they stay on that server, capped and timed out.
 */
async function getUpstream(
  base: string,
  target: URL,
  fetcher: Fetch,
  accept: string,
  max: number,
  typeRule?: (res: Response) => "read" | "drop" | "refuse",
): Promise<{ res: Response; bytes: Uint8Array; url: URL } | Response> {
  let at = target;
  for (let hop = 0; ; hop++) {
    let res: Response;
    try {
      res = await fetcher(at.href, { redirect: "manual", signal: AbortSignal.timeout(REMOTE_LIMITS.timeoutMs), headers: { accept } });
    } catch {
      return json({ error: `could not fetch ${at.href}` }, 502);
    }
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel().catch(() => {});
      let next: URL;
      try {
        next = new URL(location, at);
      } catch {
        return json({ error: "a bad redirect" }, 502);
      }
      if (!onAppServer(base, next)) return json({ error: `${at.href} redirects off the app's server` }, 502);
      if (hop >= REMOTE_LIMITS.redirects) return json({ error: "too many redirects" }, 502);
      at = next;
      continue;
    }
    const rule = typeRule?.(res) ?? "read";
    if (rule !== "read") {
      await res.body?.cancel().catch(() => {});
      if (rule === "refuse") {
        const type = res.headers.get("content-type")?.split(";")[0].trim() || "no type";
        return json({ error: `${at.href} is ${type}; the proxy serves only web app files (HTML, JS, CSS, JSON, wasm, images, fonts)` }, 415);
      }
      return { res, bytes: new Uint8Array(), url: at };
    }
    let bytes: Uint8Array | undefined;
    try {
      bytes = await readCapped(res, max);
    } catch {
      return json({ error: `${at.href} timed out or broke off` }, 504);
    }
    if (!bytes) return json({ error: `${at.href} is over ${Math.round(max / 1024 / 1024) || 1} MB` }, 413);
    return { res, bytes, url: at };
  }
}

/**
 * GET /__appos/remote?base=<app URL>&url=<URL on its server>
 *
 * What an app from a URL's service worker asks for each path of its
 * origin. The answer is inert (octet-stream, attachment, CSP sandbox); the
 * upstream status and type ride X-Appos-Status and X-Appos-Type, and the
 * service worker serves the body with them. No cookies go up, none come
 * back. Only same-origin requests from the app's own origin, only web app
 * file types (isAppContentType; 415 otherwise), 10 MB, and within the rate
 * limits (429).
 */
export async function fetchRemote(
  request: Request,
  fetcher: Fetch = fetch,
  devOrigins: readonly string[] = [],
  limiters: RemoteLimiters = {},
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  // Browsers send Sec-Fetch-Site on every request from a secure context;
  // the app's own service worker sends "same-origin". Anything else is not it.
  if ((origin !== null && origin !== url.origin) || site !== "same-origin") {
    return json({ error: "only the app's own origin may use its proxy" }, 403);
  }
  const base = await remoteBase(url, devOrigins);
  if (base instanceof Response) return base;
  let target: URL;
  try {
    target = new URL(url.searchParams.get("url") ?? "");
  } catch {
    return json({ error: "url must be a URL" }, 400);
  }
  if (!onAppServer(base, target) || target.username || target.password) {
    return json({ error: "the proxy fetches only from the app's own server" }, 403);
  }
  target.hash = "";
  const limited = await overRemoteLimit(request, base, limiters);
  if (limited) return limited;
  const got = await getUpstream(base, target, fetcher, request.headers.get("accept") ?? "*/*", REMOTE_LIMITS.maxBytes, remoteTypeRule);
  if (got instanceof Response) return got;
  const type = got.res.headers.get("content-type") ?? "";
  return new Response(got.bytes as BodyInit, {
    status: 200,
    headers: {
      ...INERT,
      "X-Appos-Status": String(got.res.status),
      ...(TYPE_RE.test(type) ? { "X-Appos-Type": type } : {}),
    },
  });
}

/** The first `<link rel="manifest" href>` of an HTML page. */
export function manifestHref(html: string): string | undefined {
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1] ?? "";
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (href && rel.toLowerCase().split(/\s+/).includes("manifest")) return href.replace(/&amp;/g, "&");
  }
  return undefined;
}

interface ManifestIcon {
  src?: unknown;
  sizes?: unknown;
  type?: unknown;
  purpose?: unknown;
}

/** The icon to show: square-ish, "any" purpose, the largest up to 512 px, SVG first. */
export function pickIcon(icons: unknown): string | undefined {
  if (!Array.isArray(icons)) return undefined;
  // "any" (an SVG) first, then the largest up to 512 px, then smaller-is-better above that.
  const score = (i: ManifestIcon) => {
    const sizes = typeof i.sizes === "string" ? i.sizes.split(/\s+/) : [];
    if (sizes.includes("any")) return 100_000;
    const px = Math.max(0, ...sizes.map((s) => Number(s.split("x")[0]) || 0));
    return px <= 512 ? px : 1000 - px;
  };
  const usable = (icons as ManifestIcon[]).filter(
    (i) => i && typeof i.src === "string" && (typeof i.purpose !== "string" || i.purpose.split(/\s+/).includes("any")),
  );
  const ranked = usable.sort((a, b) => score(b) - score(a));
  return ranked[0]?.src as string | undefined;
}

/**
 * GET /__appos/remote-manifest?base=<app URL>, for appOS dashboards (CORS):
 * the app's page, its Web App Manifest and an icon. Answers
 * { name, start, icon? } (start: the path to open; icon: a data: URL), or
 * 422 when the page links no manifest.
 */
export async function fetchRemoteManifest(
  request: Request,
  fetcher: Fetch = fetch,
  devOrigins: readonly string[] = [],
  allowed: readonly string[] = ALLOWED_PARENTS,
  limiters: RemoteLimiters = {},
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("origin") ?? "";
  if (!allowed.includes(origin)) return json({ error: "only appOS dashboards may read app manifests" }, 403);
  const answer = (res: Response) => {
    res.headers.set("Access-Control-Allow-Origin", origin);
    res.headers.append("Vary", "Origin");
    return res;
  };
  const base = await remoteBase(url, devOrigins);
  if (base instanceof Response) return answer(base);
  const limited = await overRemoteLimit(request, base, limiters);
  if (limited) return answer(limited);
  const page = await getUpstream(base, new URL(base), fetcher, "text/html", REMOTE_LIMITS.manifestBytes);
  if (page instanceof Response) return answer(page);
  if (!page.res.ok) return answer(json({ error: `${base} answered ${page.res.status}` }, 502));
  const href = manifestHref(new TextDecoder().decode(page.bytes));
  if (!href) return answer(json({ error: `${base} links no web app manifest (<link rel="manifest">).` }, 422));
  let manifestUrl: URL;
  try {
    manifestUrl = new URL(href, page.url);
  } catch {
    return answer(json({ error: "the manifest link is not a URL" }, 422));
  }
  if (!onAppServer(base, manifestUrl)) return answer(json({ error: "the manifest is not on the app's server" }, 422));
  const m = await getUpstream(base, manifestUrl, fetcher, "application/manifest+json, application/json", REMOTE_LIMITS.manifestBytes);
  if (m instanceof Response) return answer(m);
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(new TextDecoder().decode(m.bytes));
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error();
  } catch {
    return answer(json({ error: "the manifest is not JSON" }, 422));
  }
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : undefined);
  const name = text(manifest.name) ?? text(manifest.short_name);
  if (!name) return answer(json({ error: "the manifest has no name" }, 422));
  let start = new URL(base).pathname;
  try {
    const s = new URL(typeof manifest.start_url === "string" ? manifest.start_url : ".", m.url);
    if (onAppServer(base, s)) start = s.pathname + s.search;
  } catch {
    /* the base path */
  }
  let icon: string | undefined;
  const src = pickIcon(manifest.icons);
  if (src) {
    try {
      const iconUrl = new URL(src, m.url);
      if (onAppServer(base, iconUrl)) {
        const got = await getUpstream(base, iconUrl, fetcher, "image/*", REMOTE_LIMITS.iconBytes);
        const type = got instanceof Response ? "" : (got.res.headers.get("content-type") ?? "").split(";")[0].trim();
        if (!(got instanceof Response) && got.res.ok && /^image\/(png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)$/.test(type)) {
          let bin = "";
          for (const b of got.bytes) bin += String.fromCharCode(b);
          icon = `data:${type};base64,${btoa(bin)}`;
        }
      }
    } catch {
      /* no icon: a monogram */
    }
  }
  return answer(
    new Response(JSON.stringify({ name, start, ...(icon ? { icon } : {}) }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    }),
  );
}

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

/** Answers the API paths; undefined for anything else. */
export function handleApi(
  request: Request,
  fetcher?: Fetch,
  {
    devUpdateOrigins = [],
    devRemoteOrigins = [],
    remoteLimiters = {},
  }: { devUpdateOrigins?: readonly string[]; devRemoteOrigins?: readonly string[]; remoteLimiters?: RemoteLimiters } = {},
): Promise<Response> | undefined {
  const url = new URL(request.url);
  if (request.method !== "GET") return undefined;
  if (url.pathname === DNS_PATH) return cached(request, () => resolveDns(url, fetcher));
  if (url.pathname === DID_PATH) {
    // The app's sandbox fetches it when it stores a bundle, and when it opens
    // the app if it last checked the keys over 10 minutes ago (recheck,
    // sandbox/src/boot.ts). The dashboard reads it too (CORS for allowed
    // dashboards only; DID documents are public): to check who signed a bundle
    // before it installs or updates it, and to find a shared app's update
    // feeds. Neither the edge nor the browser keeps it (no-store): another
    // app's frame could time a fetch of this URL against a kept copy to learn
    // the app was just opened, and a key the publisher removed would stay
    // valid while the copy lasted.
    const origin = request.headers.get("origin") ?? "";
    return fetchDidDocument(url, fetcher).then((res) => {
      if (ALLOWED_PARENTS.includes(origin)) {
        res.headers.set("Access-Control-Allow-Origin", origin);
        res.headers.append("Vary", "Origin");
      }
      return res;
    });
  }
  if (url.pathname === FETCH_UPDATE_PATH) return fetchUpdate(request, fetcher, ALLOWED_PARENTS, devUpdateOrigins);
  if (url.pathname === REMOTE_PATH) return fetchRemote(request, fetcher, devRemoteOrigins, remoteLimiters);
  if (url.pathname === REMOTE_MANIFEST_PATH) return fetchRemoteManifest(request, fetcher, devRemoteOrigins, ALLOWED_PARENTS, remoteLimiters);
  return undefined;
}
