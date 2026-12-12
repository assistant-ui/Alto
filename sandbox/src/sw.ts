/// <reference lib="webworker" />
import { RESERVED_PREFIX, originLabel } from "./config";
import { agentScript, injectIntoHtml } from "./inject";
import { lookup, openStore, readBound, readMeta, readNested, readRange, readRemote, readSignedBundle, readUrlBundle, sha512Hex, toResponse, type RemoteMeta, type StoredResponse } from "./store";
import { verifyStored, verifyStoredHead } from "../../src/lib/swbn/verify";
import { BundleRangeError, bundleKey, HttpRangeSource, RangeBundle, type FileEntry, type RangeSource } from "../../src/lib/swbn/range";
import { bundleUrl, cacheStorageBytes, pruneRangeCaches } from "./range";
import { labelIn } from "../../src/lib/swbn/identity";
import { manifestPaths, parseServer } from "../../src/lib/swbn/manifest";
import { compile } from "../../packages/appos-client/src/next/routes";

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

const LABEL = originLabel(self.location.hostname);

/**
 * The parent this origin was made for, on a nested origin (frame-policy.ts); null on an app's own origin. Read until
 * the boot page records it at the first install; a record that doesn't hash to this origin's label serves nothing.
 */
let nested: string | null = null;
async function nestedParent(database: IDBDatabase): Promise<string | null> {
  nested ??= (await readNested(database)) ?? null;
  return nested;
}

/**
 * The label the stored app `id` (a DID, or an unsigned bundle's URL) is checked against: this origin's; on a nested
 * origin id's own label when this origin's is labelIn(id, parent); on a salted one id's own label when the boot page
 * bound this origin to id (boot.ts's labelFor); else none.
 */
async function labelFor(database: IDBDatabase, id: string): Promise<string | undefined> {
  const parent = await nestedParent(database);
  if (parent) return LABEL && LABEL === (await labelIn(id, parent).catch(() => "")) ? labelIn(id) : undefined;
  // A salted origin (labelSalted): the app its boot page checked with the salt, which this worker never has. An own
  // origin (labelForId): this origin's label, checked against the app's as before.
  const own = await labelIn(id).catch(() => undefined);
  if (own === LABEL) return LABEL;
  return (await readBound(database)) === id ? own : undefined;
}

/** The agent for this origin's pages (inject.ts): they run only in a frame the boot page put them in. */
const AGENT = agentScript();

let verified = false;
/**
 * True if the stored bundle checks out for this origin: its .swbn is read
 * back and its signatures, SHA-512, appos.did and label are checked again
 * (verify.ts), so nothing unverified is ever served. Once true it stays
 * true for this worker: the label can't change, and a revoked app's
 * records are deleted.
 */
async function storeIsVerified(database: IDBDatabase): Promise<boolean> {
  if (verified) return true;
  const meta = await readMeta(database);
  if (!LABEL || !meta) return false;
  try {
    await verifyStored(await readSignedBundle(database, meta.bundleHash), meta.bundleHash, await labelFor(database, meta.identity.id), meta.identity);
    verified = true;
  } catch (error) {
    console.error("[appos] stored app failed verification", error);
  }
  return verified;
}

let unsignedOk = false;
/**
 * True if this origin holds an unsigned bundle from a URL (boot.ts,
 * appos:load-url) that belongs here: the URL hashes to this origin's label
 * and the stored .wbn still matches its SHA-512. Checked once per worker.
 */
async function urlBundleIsValid(database: IDBDatabase): Promise<boolean> {
  if (unsignedOk) return true;
  const meta = await readUrlBundle(database);
  if (!LABEL || !meta) return false;
  try {
    const wbn = await readSignedBundle(database, meta.bundleHash);
    unsignedOk = !!wbn && !!LABEL && (await labelFor(database, meta.url)) === (await labelIn(meta.url)) && (await sha512Hex(wbn)) === meta.bundleHash;
  } catch {
    unsignedOk = false;
  }
  return unsignedOk;
}

let remote: RemoteMeta | null | undefined;
/**
 * An app from a URL (src/lib/remote.ts), if this origin is one: its stored
 * URL must hash to this origin's label. Read once per worker.
 */
async function remoteApp(database: IDBDatabase): Promise<RemoteMeta | undefined> {
  if (remote === undefined) {
    const r = await readRemote(database);
    // Only appOS opens apps from a URL, so never on a nested origin.
    remote = r && LABEL && !(await nestedParent(database)) && LABEL === (await labelIn(r.base).catch(() => "")) ? r : null;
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

/**
 * A bundle's reads, telling this origin's pages (inject.ts, then the shell) when its host no longer has the build: the
 * shell moves the app to its feed's newest (src/lib/sandbox.ts), as an open session two builds behind needs.
 */
function tellingGone(source: RangeSource): RangeSource {
  return {
    read: (start, end) =>
      source.read(start, end).catch(async (error: unknown) => {
        if (error instanceof BundleRangeError && error.code === "gone") {
          for (const client of await self.clients.matchAll({ type: "window" })) client.postMessage({ type: "appos:gone" });
        }
        throw error;
      }),
  };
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
    const head = await verifyStoredHead(meta.block, await labelFor(database, meta.identity.id), meta.identity);
    const bundle = new RangeBundle(tellingGone(sourceFor(bundleUrl(meta.url, DEV_BUNDLE_ORIGINS))), head, cacheStorageBytes(bundleKey(head)));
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
  const fail = (error: unknown) =>
    port.postMessage({ error: error instanceof Error ? error.message : String(error), ...(error instanceof BundleRangeError && error.code === "gone" && { code: "gone" }) });
  event.waitUntil(read().catch(fail));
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

/** Serves a stored response; HTML documents get the log/location agent. */
function serve(record: StoredResponse): Response {
  const type = Object.entries(record.headers).find(
    ([k]) => k.toLowerCase() === "content-type",
  )?.[1];
  if (!type?.toLowerCase().startsWith("text/html") || record.status !== 200) {
    return toResponse(record);
  }
  const html = injectIntoHtml(new TextDecoder().decode(record.body), AGENT);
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
  const meta = (await readMeta(database)) ?? (await readUrlBundle(database));
  if (!meta || !((await storeIsVerified(database)) || (await urlBundleIsValid(database)))) return [];
  if (serverRoutes?.hash === meta.bundleHash) return serverRoutes.match;
  let match: ((path: string) => unknown)[] = [];
  // Where readManifest looks: the page's link, then the usual paths.
  const page = await lookup(database, meta.primaryPath, { navigate: false });
  for (const path of manifestPaths(page ? new TextDecoder().decode(page.body) : "", meta.primaryPath)) {
    const record = await lookup(database, path, { navigate: false });
    if (!record) continue;
    try {
      const server = parseServer(JSON.parse(new TextDecoder().decode(record.body))?.appos?.server);
      if (!("error" in server)) match = server.routes.map(compile);
    } catch {
      // Not JSON: no server.
    }
    break;
  }
  serverRoutes = { hash: meta.bundleHash, match };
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
    const database = await getDb();
    if (!((await storeIsVerified(database)) || (await urlBundleIsValid(database)))) return false;
    return !!(await lookup(database, path, { navigate: false }));
  } catch {
    return false;
  }
}

/**
 * Hands a request to the page that made it (packages/appos-client/src/next/page.ts):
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

async function serveBootFile(event: FetchEvent, path: string) {
  const cache = await caches.open(BOOT_CACHE);
  const hit = await cache.match(path);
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
  event.waitUntil(refreshBoot().catch(() => {}));
  void self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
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
      const app = await remoteApp(database);
      if (app) return await serveRemote(app, event.request, url);
      const bundle = await rangeApp(database, event.request.mode === "navigate");
      if (bundle) return await serveRange(bundle, event.request, url);
      const record = (await storeIsVerified(database)) || (await urlBundleIsValid(database))
        ? await lookup(database, url.pathname, { navigate: event.request.mode === "navigate" })
        : undefined;
      if (record) return serve(record);
      // Nothing stored for this origin: let the server's "no app here"
      // page answer, which tells appOS to boot the app the long way.
      if (event.request.mode === "navigate") return fetch(event.request);
      return text(404, "Not found in bundle");
    } catch (error) {
      return text(500, `appOS sandbox error: ${error}`);
    }
  })();
}
