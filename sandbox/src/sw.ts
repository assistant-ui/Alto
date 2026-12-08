/// <reference lib="webworker" />
import { ALLOWED_PARENTS, APP_HOST_SUFFIXES, COMPANION_PARAM, COMPANION_PATH, COMPANION_RELAY, RESERVED_PREFIX, companionApp, companionOrigin, originLabel } from "./config";
import { agentScript, companionRelayScript, injectIntoHtml } from "./inject";
import {
  bundleDigests,
  clearBundle,
  lookup,
  matchesBundle,
  openStore,
  readHighest,
  readMeta,
  readRange,
  readRemote,
  readSignedBundle,
  readUrlBundle,
  sha256Hex,
  sha512Hex,
  toResponse,
  type CompanionBundle,
  type RemoteMeta,
  type StoredResponse,
} from "./store";
import { verifyStored, verifyStoredHead } from "../../src/lib/swbn/verify";
import { bundleKey, hex, HttpRangeSource, parseHead, RangeBundle, sha256, type FileEntry } from "../../src/lib/swbn/range";
import { bundleUrl, cacheStorageBytes, pruneRangeCaches } from "./range";
import { labelForUrl } from "../../src/lib/swbn/identity";
import { isSigned, parseSignedBundle } from "../../src/lib/swbn/integrity";
import { manifestPaths, parseCompanion, parseServer, readManifest } from "../../src/lib/swbn/manifest";
import { asRelease, releaseLabel, releaseLess } from "../../src/lib/swbn/release";
import { compile } from "../../packages/appos-host/src/next/routes";

declare const self: ServiceWorkerGlobalScope;

let db: Promise<IDBDatabase> | undefined;
function getDb() {
  db ??= openStore().then(
    (d) => {
      // Let the store be deleted or upgraded; reopen on the next request.
      d.onversionchange = () => {
        d.close();
        db = undefined;
      };
      return d;
    },
    (error) => {
      db = undefined;
      throw error;
    },
  );
  return db;
}

/** On an app's companion origin (config.ts), the app's origin: this worker then serves that app's bundle. */
const APP_ORIGIN = companionApp(self.location.origin, APP_HOST_SUFFIXES);
const AGENT = agentScript(ALLOWED_PARENTS, undefined, APP_ORIGIN ? undefined : companionOrigin(self.location.origin, APP_HOST_SUFFIXES));
/** The label the stored bundle must belong to: this origin's, or on a companion origin its app's. */
const LABEL = originLabel(new URL(APP_ORIGIN ?? self.location.origin).hostname);

/** The bundle this origin serves, checked: what each of its responses must be (bundleDigests), and its manifest's pages for a companion origin. */
interface Verified {
  bundleHash: string;
  digests: Map<string, string>;
  companion: string[];
  /** The app's record of it, on the app's origin only (companionBundle). */
  record?: CompanionBundle;
  /** On a companion origin, a range-loaded app's bundle, read from its URL: its files aren't in this origin's store. */
  range?: RangeBundle;
}

/**
 * On a companion origin: what the app vouched for (companionPin in store.ts), the SHA-512 of the bundle it sent or a
 * range-loaded app's head hash, in companion.ts's allow
 * message or, after this worker restarted, through a page of this origin (inject.ts's companionRelay). Held only here: this
 * origin's storage, the stored records included, is open to the code it runs.
 */
let pinned: string | undefined;

let verifying: { bundleHash: string; result: Promise<Verified> } | undefined;
/**
 * The stored bundle, if it checks out. On the app's origin, a signed one's
 * .swbn is read back and its signatures, SHA-512, appos.did and label
 * checked again (verify.ts); an unsigned one from a URL (boot.ts,
 * appos:load-url) must be from a URL that hashes to the label and still
 * match its SHA-512; and neither may be older than the highest release this
 * origin ran. On a companion origin only the bytes count: they must hash to
 * the pin, or they are dropped and companion.ts gets the bundle from the app
 * again; a range-loaded app's pinned head is then what every file read from
 * its URL is checked against. Checked once per bundle and worker, so nothing
 * unverified is ever served.
 */
async function verifiedBundle(database: IDBDatabase): Promise<Verified | undefined> {
  let bundleHash: string | undefined;
  let check: () => Promise<Verified>;
  if (APP_ORIGIN) {
    bundleHash = pinned ?? (await repin());
    if (!bundleHash) return undefined;
    const hash = bundleHash;
    check = hash.startsWith("range:")
      ? async () => {
          const meta = await readRange(database);
          if (!meta || `range:${hex(await sha256(meta.block))}` !== hash) throw new Error("The stored bundle head isn't the one the app sent.");
          const head = parseHead(meta.block);
          const range = new RangeBundle(sourceFor(bundleUrl(meta.url, DEV_BUNDLE_ORIGINS)), head, cacheStorageBytes(bundleKey(head)));
          return { bundleHash: hash, digests: new Map(), companion: await rangeCompanionPages(range, meta.primaryPath), range };
        }
      : async () => {
          const bytes = await readSignedBundle(database, hash);
          const inner = bytes && isSigned(bytes) ? parseSignedBundle(bytes).bundle : bytes;
          if (!inner || (await sha512Hex(inner)) !== hash) {
            await clearBundle(database);
            throw new Error("The stored bundle isn't the one the app sent.");
          }
          return { bundleHash: hash, digests: await bundleDigests(inner), companion: readManifest(inner).companion ?? [] };
        };
  } else {
    const meta = await readMeta(database);
    const record: CompanionBundle | undefined = meta ? { kind: "signed", meta } : await readUrlBundle(database).then((m) => m && { kind: "url", meta: m });
    if (!LABEL || !record) return undefined;
    bundleHash = record.meta.bundleHash;
    const hash = bundleHash;
    check = async () => {
      const bytes = await readSignedBundle(database, hash);
      let inner: Uint8Array;
      if (record.kind === "signed") inner = await verifyStored(bytes, hash, LABEL, record.meta.identity);
      else if (bytes && LABEL === (await labelForUrl(record.meta.url)) && (await sha512Hex(bytes)) === hash) inner = bytes;
      else throw new Error("The stored bundle from a URL doesn't belong to this origin.");
      const manifest = readManifest(inner);
      const release = { version: manifest.version ?? "0", ...(manifest.build !== undefined ? { build: manifest.build } : {}) };
      const highest = await readHighest(database);
      if (highest && releaseLess(release, asRelease(highest))) {
        throw new Error(`The stored app is ${releaseLabel(release)}, older than ${releaseLabel(asRelease(highest))}, which already ran here.`);
      }
      return { bundleHash: hash, digests: await bundleDigests(inner), companion: manifest.companion ?? [], record };
    };
  }
  if (verifying?.bundleHash !== bundleHash) {
    const result = check();
    verifying = { bundleHash, result };
    // A check that failed is tried again on the next request.
    result.catch((error) => {
      console.error("[appos] stored app failed verification", error);
      if (verifying?.result === result) verifying = undefined;
    });
  }
  return verifying.result.catch(() => undefined);
}

let repinning: Promise<string | undefined> | undefined;
/**
 * A companion origin's pin after this worker restarted: a page of this origin that opened through companion.ts asks
 * the app's page for it (inject.ts's companionRelay). Pages only: workers here run the code this origin doesn't trust.
 */
function repin(): Promise<string | undefined> {
  repinning ??= (async () => {
    for (const client of await self.clients.matchAll({ type: "window" })) {
      const hash = await new Promise<unknown>((resolve) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = (e) => resolve(e.data);
        setTimeout(() => resolve(undefined), 3000);
        client.postMessage({ type: "appos:companion-pin" }, [port2]);
      });
      if (typeof hash === "string" && PIN.test(hash)) return (pinned ??= hash);
    }
    return undefined;
  })().finally(() => (repinning = undefined));
  return repinning;
}

/** A companionPin: a bundle's SHA-512, hex, or "range:" and a head's SHA-256, hex. */
const PIN = /^(?:[0-9a-f]{128}|range:[0-9a-f]{64})$/;

/** appos.companion from a range-loaded bundle's manifest, found as readManifest finds it. */
async function rangeCompanionPages(bundle: RangeBundle, primaryPath: string): Promise<string[]> {
  const read = async (path: string) => {
    const entry = bundle.find(path, false);
    return entry && new TextDecoder().decode(await bundle.file(entry));
  };
  for (const path of manifestPaths((await read(primaryPath)) ?? "", primaryPath)) {
    const json = await read(path);
    if (json === undefined) continue;
    try {
      return parseCompanion(JSON.parse(json)?.appos?.companion) ?? [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Finds the stored response for a path in the verified bundle. A row that
 * isn't the bundle's response for its path was changed after the bundle
 * was checked: it is refused, and the stored bundle dropped, so the app is
 * installed again the next time it opens.
 */
async function verifiedLookup(database: IDBDatabase, path: string, navigate: boolean): Promise<StoredResponse | "tampered" | undefined> {
  const verified = await verifiedBundle(database);
  const record = verified && (await lookup(database, path, { navigate }));
  if (!verified || !record) return undefined;
  if (await matchesBundle(record, verified.digests)) return record;
  console.error(`[appos] ${record.path} doesn't match the app's verified bundle; dropping the stored bundle`);
  await clearBundle(database);
  verifying = undefined;
  return "tampered";
}

let remote: RemoteMeta | null | undefined;
/**
 * An app from a URL (src/lib/remote.ts), if this origin is one: its stored
 * URL must hash to this origin's label. Read once per worker.
 */
async function remoteApp(database: IDBDatabase): Promise<RemoteMeta | undefined> {
  if (remote === undefined) {
    const r = await readRemote(database);
    remote = r && LABEL && LABEL === (await labelForUrl(r.base).catch(() => "")) ? r : null;
  }
  return remote ?? undefined;
}

const NULL_BODY = new Set([101, 204, 205, 304]);

// --- Range-loaded bundles (src/lib/swbn/range.ts): a signed .swbn at a URL,
// read a file at a time. The host is never trusted: the head was verified
// like an install (boot.ts), its signatures are checked again here, and every
// byte is checked against the signed list before the page gets it.

/** Local test servers a bundle may come from (set at build time; never in production). */
const DEV_BUNDLE_ORIGINS = self.location.hostname.endsWith(".localhost")
  ? ((import.meta.env?.VITE_APPOS_DEV_REMOTE_ORIGINS as string | undefined) ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : [];

/** One reader per bundle URL, so a host without Range support is read whole once. */
const sources = new Map<string, HttpRangeSource>();
function sourceFor(url: string, fresh = false): HttpRangeSource {
  let source = sources.get(url);
  if (!source || fresh) sources.set(url, (source = new HttpRangeSource(url)));
  return source;
}

let ranged: { hash: string; bundle: RangeBundle } | null | undefined;
/**
 * The range-loaded bundle this origin holds, its stored head checked again
 * (signatures, label, identity). Read again on every navigation, so a new
 * version the boot page stored is picked up by the next page.
 */
async function rangeApp(database: IDBDatabase, navigate: boolean): Promise<RangeBundle | undefined> {
  if (ranged !== undefined && !navigate) return ranged?.bundle;
  const meta = await readRange(database);
  if (!meta || !LABEL) {
    ranged = null;
    return undefined;
  }
  if (ranged?.hash === meta.hash) return ranged.bundle;
  try {
    const head = await verifyStoredHead(meta.block, LABEL, meta.identity);
    const bundle = new RangeBundle(sourceFor(bundleUrl(meta.url, DEV_BUNDLE_ORIGINS)), head, cacheStorageBytes(bundleKey(head)));
    ranged = { hash: meta.hash, bundle };
    void pruneRangeCaches(bundle.key).catch(() => {});
  } catch (error) {
    console.error("[appos] stored range head failed verification", error);
    ranged = null;
  }
  return ranged?.bundle;
}

/** Serves a file of a range-loaded bundle. HTML documents are checked whole, then get the log/location agent. */
async function serveRange(bundle: RangeBundle, request: Request, url: URL): Promise<Response> {
  const navigate = request.mode === "navigate";
  const entry: FileEntry | undefined = bundle.find(url.pathname, navigate);
  if (!entry) return text(404, "Not found in bundle");
  const type = Object.entries(entry.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  try {
    if (entry.status === 200 && type.toLowerCase().startsWith("text/html")) {
      return serve({ path: entry.path, status: 200, headers: entry.headers, body: await bundle.file(entry) });
    }
    return bundle.respond(entry, request.headers.get("range"));
  } catch (error) {
    return text(502, `appOS: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// The boot page reads a bundle's URL through here: its CSP keeps it to its own origin (sandbox/src/range.ts).
// Only the boot page: an app's pages keep to their own CSP's connect-src.
self.addEventListener("message", (event) => {
  const data = event.data as { type?: string; url?: unknown; start?: unknown; end?: unknown; fresh?: unknown } | null;
  const port = event.ports[0];
  if (data?.type !== "appos:range-read" || !port) return;
  const from = (event.source as Client | null)?.url;
  if (!from || new URL(from).pathname !== BOOT_PAGE) {
    port.postMessage({ error: "Only the sandbox's boot page reads bundles." });
    return;
  }
  const read = async () => {
    const { start, end } = data;
    if (typeof start !== "number" || typeof end !== "number" || start < 0 || end < start) throw new Error("bad range");
    const bytes = await sourceFor(bundleUrl(data.url, DEV_BUNDLE_ORIGINS), data.fresh === true).read(start, end);
    const copy = bytes.slice();
    port.postMessage({ bytes: copy.buffer }, [copy.buffer]);
  };
  event.waitUntil(read().catch((error) => port.postMessage({ error: error instanceof Error ? error.message : String(error) })));
});

/**
 * Serves a path of an app from a URL: the same path on its server, through
 * the sandbox's proxy (/__appos/remote), which sends no cookies and only
 * fetches from that server. HTML documents get the log/location agent.
 */
async function serveRemote(app: RemoteMeta, request: Request, url: URL): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return text(405, "Apps from a URL can only load files from their server here. Send other requests to your server's own URL.");
  }
  const upstream = new URL(url.pathname + url.search, app.base);
  const proxied = await fetch(
    `${RESERVED_PREFIX}remote?base=${encodeURIComponent(app.base)}&url=${encodeURIComponent(upstream.href)}`,
    { headers: { accept: request.headers.get("accept") ?? "*/*" }, cache: "no-store" },
  );
  if (!proxied.ok) return text(proxied.status, `appOS could not load ${upstream.href}: ${await proxied.text()}`);
  const status = Number(proxied.headers.get("x-appos-status")) || 502;
  const type = proxied.headers.get("x-appos-type") ?? "application/octet-stream";
  const headers = { "content-type": type, "x-content-type-options": "nosniff" };
  if (NULL_BODY.has(status) || status < 200 || status > 599) return new Response(null, { status: status < 200 || status > 599 ? 502 : status, headers });
  if (status === 200 && type.toLowerCase().startsWith("text/html")) {
    return new Response(injectIntoHtml(await proxied.text(), AGENT), { status, headers });
  }
  return new Response(proxied.body, { status, headers });
}

/**
 * Serves a stored response. HTML documents get the log/location agent, or on a companion origin, which has no shell,
 * the relay that lets this worker ask the app for its pin again (inject.ts).
 */
function serve(record: StoredResponse, range: string | null = null): Response {
  const type = Object.entries(record.headers).find(
    ([k]) => k.toLowerCase() === "content-type",
  )?.[1];
  if (!type?.toLowerCase().startsWith("text/html") || record.status !== 200) {
    return toResponse(record, range);
  }
  // An external script: the page's own CSP may refuse inline ones, but takes its own origin's.
  const html = injectIntoHtml(new TextDecoder().decode(record.body), APP_ORIGIN ? `<script src="${COMPANION_RELAY}"></script>` : AGENT);
  const headers = Object.fromEntries(
    Object.entries(record.headers).filter(([k]) => k.toLowerCase() !== "content-length"),
  );
  return new Response(html, { status: record.status, headers });
}

function text(status: number, body: string) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

// --- appos.server: requests for the app's server go to its page

/** The host @ai-sdk/gateway calls; an app server's model calls go to appOS instead (docs/nextjs.md, "AI"). */
const AI_GATEWAY_HOST = "ai-gateway.vercel.sh";

let serverRoutes: { hash: string; match: ((path: string) => unknown)[] } | undefined;
/** The verified bundle's appos.server routes, as matchers ([] without a server). */
async function routesOf(database: IDBDatabase): Promise<((path: string) => unknown)[]> {
  const verified = await verifiedBundle(database);
  if (!verified) return [];
  if (serverRoutes?.hash === verified.bundleHash) return serverRoutes.match;
  let match: ((path: string) => unknown)[] = [];
  for (const path of ["/manifest.webmanifest", "/manifest.json"]) {
    const record = await verifiedLookup(database, path, false);
    if (!record || record === "tampered") continue;
    try {
      const server = parseServer(JSON.parse(new TextDecoder().decode(record.body))?.appos?.server);
      if (!("error" in server)) match = server.routes.map(compile);
    } catch {
      // Not JSON: no server.
    }
    break;
  }
  serverRoutes = { hash: verified.bundleHash, match };
  return match;
}

/** Whether a request is for the app's server: a route it declares, or (another host) its model calls. */
async function forServer(url: URL): Promise<boolean> {
  try {
    const match = await routesOf(await getDb());
    return match.length > 0 && (url.origin !== self.location.origin || match.some((m) => m(url.pathname)));
  } catch {
    return false;
  }
}

/**
 * Whether the verified bundle has a file at `path`. A file wins over a server
 * route at its path, as files do in `next start` and on Vercel: a catch-all
 * route (`/[...path]`) leaves the app's public files and scripts to the bundle.
 */
async function inBundle(path: string): Promise<boolean> {
  try {
    // Only whether a file is there: serveApp checks the row itself, and refuses one changed since the bundle was verified.
    const database = await getDb();
    if (!(await verifiedBundle(database))) return false;
    return !!(await lookup(database, path, { navigate: false }));
  } catch {
    return false;
  }
}

/**
 * Hands a request to the page that made it (packages/appos-host/src/next/page.ts):
 * it sends route handler requests to the app's server Worker through the backend
 * handle, or runs the server module itself, and model calls to the shell's AI.
 * The response streams back over a MessagePort.
 */
async function relayToPage(event: FetchEvent): Promise<Response> {
  const request = event.request;
  const client = event.clientId ? await self.clients.get(event.clientId) : undefined;
  if (!client || client.type !== "window") return text(503, "appOS: only the app's page can reach its server.");
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  const { port1, port2 } = new MessageChannel();
  return new Promise<Response>((resolve) => {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    let settled = false;
    const stream = new ReadableStream<Uint8Array>({
      start: (c) => void (controller = c),
      cancel: () => {
        port1.postMessage({ op: "abort" });
        port1.close();
      },
    });
    const timer = setTimeout(() => finish(text(504, "appOS: the app's page did not answer.")), 60_000);
    const finish = (res: Response) => {
      clearTimeout(timer);
      if (!settled) resolve(res);
      settled = true;
    };
    request.signal?.addEventListener("abort", () => port1.postMessage({ op: "abort" }), { once: true });
    port1.onmessage = (e) => {
      const m = e.data as { op: string; status?: number; statusText?: string; headers?: [string, string][]; data?: ArrayBuffer; message?: string };
      if (m.op === "head") {
        const status = m.status && m.status >= 200 && m.status <= 599 ? m.status : 502;
        finish(new Response(NULL_BODY.has(status) ? null : stream, { status, statusText: m.statusText, headers: m.headers }));
      } else if (m.op === "chunk" && m.data) controller?.enqueue(new Uint8Array(m.data));
      else if (m.op === "end") {
        controller?.close();
        port1.close();
      } else if (m.op === "error") {
        if (settled) controller?.error(new Error(m.message));
        else finish(text(502, `appOS: ${m.message}`));
        port1.close();
      }
    };
    client.postMessage(
      { type: "appos:server-fetch", url: request.url, method: request.method, headers: [...request.headers], body },
      body ? [port2, body] : [port2],
    );
  });
}

// The boot page and its assets are served cache-first, then refreshed in
// the background, so opening an app never waits on the network for them.
const BOOT_CACHE = "appos-boot";
const BOOT_PAGE = `${RESERVED_PREFIX}boot.html`;
const SW_PATH = `${RESERVED_PREFIX}sw.js`;
const CLOUD_PREFIX = `${RESERVED_PREFIX}cloud/`;
const FONTS_PREFIX = `${RESERVED_PREFIX}fonts/`;
const API_PATHS = new Set([
  `${RESERVED_PREFIX}dns`,
  `${RESERVED_PREFIX}did`,
  `${RESERVED_PREFIX}fetch-update`,
  `${RESERVED_PREFIX}remote`,
  `${RESERVED_PREFIX}remote-manifest`,
]);

/** Fetches boot.html and everything it references, and drops stale assets. */
async function refreshBoot(): Promise<void> {
  const cache = await caches.open(BOOT_CACHE);
  const page = await fetch(BOOT_PAGE, { cache: "no-cache" });
  if (!page.ok) return;
  const html = await page.clone().text();
  const assets = [
    ...html.matchAll(/(?:src|href)="([^"]*\/__appos\/assets\/[^"]+)"/g),
  ].map((m) => new URL(m[1], self.location.origin).pathname);
  await Promise.all(
    assets.map(async (path) => {
      if (await cache.match(path)) return;
      const res = await fetch(path, { cache: "no-cache" });
      if (res.ok) await cache.put(path, res);
    }),
  );
  await cache.put(BOOT_PAGE, page);
  const keep = new Set([BOOT_PAGE, ...assets]);
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    // appos-ui's fonts (sandbox/vite.config.ts) stay once a page has needed them: they never change under one name.
    if (!keep.has(path) && !path.startsWith(FONTS_PREFIX)) await cache.delete(request);
  }
}

declare const __APPOS_BOOT_DIGESTS__: Record<string, string> | undefined;
/** Each boot file's SHA-256, from this sandbox build (vite.sw.config.ts); none when built without it. */
const BOOT_DIGESTS: Record<string, string> = typeof __APPOS_BOOT_DIGESTS__ === "undefined" ? {} : __APPOS_BOOT_DIGESTS__;

/**
 * A cached boot file, if it is still what this build shipped: the cache is this origin's own storage, which a page of
 * it could fill with anything. Any other copy is dropped.
 */
async function cachedBootFile(cache: Cache, path: string): Promise<Response | undefined> {
  const hit = await cache.match(path);
  if (!hit) return undefined;
  const expected = BOOT_DIGESTS[path];
  if (expected && expected === (await sha256Hex(new Uint8Array(await hit.clone().arrayBuffer())))) return hit;
  await cache.delete(path);
  return undefined;
}

async function serveBootFile(event: FetchEvent, path: string) {
  const cache = await caches.open(BOOT_CACHE);
  const hit = await cachedBootFile(cache, path);
  if (hit) {
    // Hashed assets never change; only the page needs revalidating.
    if (path === BOOT_PAGE) event.waitUntil(refreshBoot().catch(() => {}));
    return hit;
  }
  const res = await fetch(event.request);
  if (res.ok && path !== BOOT_PAGE) await cache.put(path, res.clone());
  return res;
}

self.addEventListener("install", (event) => {
  // A companion origin has no boot page to keep: its pages come from companion.ts on the network (companionFetch).
  if (!APP_ORIGIN) event.waitUntil(refreshBoot().catch(() => {}));
  void self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (APP_ORIGIN) return companionFetch(event, APP_ORIGIN);
  const request = event.request;
  const url = new URL(request.url);
  const same = url.origin === self.location.origin;
  const isGet = request.method === "GET" || request.method === "HEAD";
  // An app with appos.server: its route handlers (any method) and its model calls go to its page.
  const maybeServer = request.mode !== "navigate" && (same ? !url.pathname.startsWith(RESERVED_PREFIX) : url.hostname === AI_GATEWAY_HOST);
  if (maybeServer && (!isGet || !same)) {
    event.respondWith(forServer(url).then((yes) => (yes ? relayToPage(event) : fetch(request))));
    return;
  }
  if (!same || !isGet) return;
  if (url.pathname === COMPANION_PATH) {
    event.respondWith(companionBundle(url));
    return;
  }
  if (url.pathname.startsWith(RESERVED_PREFIX)) {
    // The service worker script and the verification endpoints always go
    // to the network, never through the boot cache.
    // So does the old cloud path, which the server refuses: backends have no URL.
    if (url.pathname === SW_PATH || API_PATHS.has(url.pathname) || url.pathname.startsWith(CLOUD_PREFIX)) return;
    event.respondWith(
      serveBootFile(event, url.pathname).catch(() => fetch(event.request)),
    );
    return;
  }

  // A GET goes to the app's server only when the bundle has no file at its path.
  const toServer = async () => !(await inBundle(url.pathname)) && (await forServer(url));
  event.respondWith(maybeServer ? toServer().then((yes) => (yes ? relayToPage(event) : serveApp(event, url))) : serveApp(event, url));
});

/** An app file: the bundle's, or its remote server's. */
function serveApp(event: FetchEvent, url: URL): Promise<Response> {
  return (async () => {
    try {
      const database = await getDb();
      // A companion origin's storage is open to the code it runs: it serves only the bundle the app sent (verifiedBundle).
      const app = APP_ORIGIN ? undefined : await remoteApp(database);
      if (app) return await serveRemote(app, event.request, url);
      const navigate = event.request.mode === "navigate";
      const bundle = APP_ORIGIN ? (await verifiedBundle(database))?.range : await rangeApp(database, navigate);
      if (bundle) return await serveRange(bundle, event.request, url);
      // A companion's navigation is a page of the bundle by its own path, never the app's page in its place.
      const record = await verifiedLookup(database, url.pathname, navigate && !APP_ORIGIN);
      if (record && record !== "tampered") return serve(record, event.request.headers.get("range"));
      // Nothing stored for this origin, or a page that was changed and is now
      // dropped with the rest: let the server's "no app here" page answer,
      // which tells appOS to boot the app the long way (on a companion
      // origin, companion.ts gets the bundle from the app again).
      if (navigate && (!APP_ORIGIN || record === "tampered")) return fetch(event.request);
      if (record === "tampered") return text(500, `appOS refused ${url.pathname}: it doesn't match the app's signed bundle. Open the app again to reinstall it.`);
      return text(404, "Not found in bundle");
    } catch (error) {
      return text(500, `appOS sandbox error: ${error}`);
    }
  })();
}

// --- The app's companion origin (config.ts)

/**
 * On the app's origin: the verified bundle, for the app's companion origin,
 * which a page of the app hands it (inject.ts). The app's record of it goes
 * in a header; with ?have= its hash, or ?record=1, the bundle itself stays
 * out (204).
 */
async function companionBundle(url: URL): Promise<Response> {
  try {
    const database = await getDb();
    // A range-loaded app hands over its checked head (the integrity block) as the bytes, and the companion reads the
    // files from the bundle's URL as this origin does.
    const range = await readRange(database);
    if (range && (await rangeApp(database, false))) {
      const { block, ...meta } = range;
      const record: CompanionBundle = { kind: "range", meta };
      const headers = { "x-appos-companion": encodeURIComponent(JSON.stringify(record)), "cache-control": "no-store" };
      if (url.searchParams.get("have") === range.hash || url.searchParams.has("record")) return new Response(null, { status: 204, headers });
      return new Response(block as BodyInit, { headers: { ...headers, "content-type": "application/octet-stream" } });
    }
    const verified = await verifiedBundle(database);
    if (!verified) return text(404, "appOS: this app has no verified bundle to share.");
    const headers = { "x-appos-companion": encodeURIComponent(JSON.stringify(verified.record)), "cache-control": "no-store" };
    if (url.searchParams.get("have") === verified.bundleHash || url.searchParams.has("record")) return new Response(null, { status: 204, headers });
    const bytes = await readSignedBundle(database, verified.bundleHash);
    if (!bytes) return text(404, "appOS: this app has no verified bundle to share.");
    return new Response(bytes as BodyInit, { headers: { ...headers, "content-type": "application/octet-stream" } });
  } catch (error) {
    return text(500, `appOS sandbox error: ${error}`);
  }
}

/** Navigations companion.ts let through, each once, by the nonce in their COMPANION_PARAM: the bundle hash the app sent. */
const allowed = new Map<string, string>();

self.addEventListener("message", (event) => {
  const data = event.data as { type?: unknown; nonce?: unknown; bundleHash?: unknown } | null;
  if (!APP_ORIGIN || data?.type !== "appos:companion-allow" || typeof data.nonce !== "string" || typeof data.bundleHash !== "string" || !PIN.test(data.bundleHash)) return;
  if (!(event.source && "type" in event.source && event.source.type === "window")) return;
  allowed.set(data.nonce, data.bundleHash);
  event.ports[0]?.postMessage(true);
});

/**
 * On a companion origin: GETs for the bundle's files, at this origin's URLs
 * or the app's (its workbench hands its extension host the app's URLs), from
 * this origin's pages and their workers. A navigation is served only when
 * companion.ts let it through, which it does in a frame of the app, and only
 * to a page the app's manifest names (appos.companion); it pins the bundle
 * hash the app sent. Any other navigation gets companion.ts, from the
 * network. The sandbox's own paths go to the network too, except this
 * worker's relay script: nothing here comes from a cache this origin's code
 * could write.
 */
function companionFetch(event: FetchEvent, app: string): void {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") return;
  if (url.origin === self.location.origin && url.pathname === COMPANION_RELAY) {
    event.respondWith(new Response(companionRelayScript(app), { headers: { "content-type": "text/javascript" } }));
    return;
  }
  if ((url.origin !== self.location.origin && url.origin !== app) || url.pathname.startsWith(RESERVED_PREFIX)) return;
  if (request.mode !== "navigate") return event.respondWith(serveApp(event, url));
  const nonce = url.searchParams.get(COMPANION_PARAM);
  const bundleHash = nonce ? allowed.get(nonce) : undefined;
  if (url.origin !== self.location.origin || !nonce || !bundleHash) return;
  allowed.delete(nonce);
  pinned = bundleHash;
  event.respondWith(
    (async () => {
      const verified = await verifiedBundle(await getDb());
      // Not the app's bundle (now dropped): companion.ts gets it again.
      if (!verified) return fetch(request);
      if (!verified.companion.includes(url.pathname)) return text(403, `appOS: ${url.pathname} isn't a page this app opens on its companion origin (appos.companion).`);
      return serveApp(event, url);
    })(),
  );
}
