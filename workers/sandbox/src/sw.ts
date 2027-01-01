/// <reference lib="webworker" />
import { ASSETS_PREFIX, BOOT_PATH, COMPANION_PARAM, COMPANION_PATH, COMPANION_RELAY, FONTS_PREFIX, HANDED_PREFIX, OPEN_PATH, PROOF_PATH, RESERVED_PREFIX } from "./config";
import { companionRelayScript } from "./inject.ts";
import {
  bundleDigests,
  clearBundle,
  lookup,
  matchesBundle,
  noteStreamEnded,
  parseBundle,
  readOriginMeta,
  readRangeBefore,
  readBundleBytes,
  takeStreamEnded,
  toResponse,
  type CompanionBundle,
  type OriginMeta,
  type StoredResponse,
} from "./store";
import { verifyStoredHead } from "../../../packages/app-bundle/src/swbn/verify";
import { formatKey } from "../../../packages/app-bundle/src/swbn/keys";
import { BundleRangeError, keptParts, outage, parseHead, RangeBundle, rangeHash, rangeManifest, type FileEntry, type WaitUntil } from "../../../packages/app-bundle/src/swbn/range";
import { hex, sha512Hex } from "../../../packages/app-bundle/src/swbn/digest";
import { platformFields } from "../../../packages/app-bundle/src/swbn/platform-key.ts";
import { bundleBatch, cachedScript, cacheStorageBytes, checkedBundleUrl, isScript, keepOnly, migrateRangeCache } from "./range";
import { findManifestAsync, findWbnManifest, type ManifestJson } from "../../../packages/app-bundle/src/swbn/boot-manifest";
import { parseCompanion, parseServer } from "../../../packages/app-bundle/src/swbn/manifest";
import { compile } from "../../../packages/sdk/src/next/routes";
import { appPath } from "./app-path";
import { dispositionName, type SavedFile } from "./downloads";
import type { EmptyReason } from "../../../packages/protocol/src/empty-reason";
import { AI_GATEWAY_HOST } from "../../../packages/protocol/src/ai-gateway";
import { seal, stopped, type Hold } from "./sealed";
import { getDb, APP_ORIGIN, LABEL, SEALED, labelFor, originProof, remoteApp } from "./sw/origin";
import { sourceFor, ranged, rangeApp } from "./sw/range-app";
import { type Asker, stayUp, passOn, serveRemote, isDocument, serve, text, relayToPage, asFile, emptyPage } from "./sw/answers";
import { COMPANION_PAGE, companionPage, keepCompanionPages, refreshBoot, serveBootFile } from "./sw/boot-cache";

declare const self: ServiceWorkerGlobalScope;

/**
 * META (the origin's bundle and binding records) as this worker serves it, one snapshot read in one transaction: read
 * again on each navigation (or handed over by the quick open that checked it, takeQuickOpen). One per worker, not per
 * page: a page's document goes by the snapshot its own navigation read (a salted origin's recorded parent may change,
 * with two pages of the same salt), and file requests, any page's, by the newest, as they read the one bundle this
 * origin keeps (ranged, verifying) and its stored rows.
 */
let served: OriginMeta | undefined;
async function servedMeta(database: IDBDatabase, navigate: boolean): Promise<OriginMeta> {
  if (navigate || !served) served = await readOriginMeta(database);
  return served;
}

/** The bundle this origin serves, checked: what each of its responses must be (bundleDigests), and its manifest's pages for a companion origin. */
interface Verified {
  bundleHash: string;
  primaryPath: string;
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
 * The stored bundle that isn't a signed one's range record (rangeApp serves those), if it checks out. On the app's
 * origin: an unsigned bundle from a URL (boot.ts, alto:load-url), which must be from a URL this origin is for
 * (labelFor) and still match its SHA-512. On a companion origin only the bytes count: they must hash to the pin, or
 * they are dropped and companion.ts gets the bundle from the app again; a range-loaded app's pinned head is then what
 * every file read from its URL is checked against. Checked once per bundle and worker, so nothing unverified is ever
 * served.
 */
async function verifiedBundle(database: IDBDatabase, meta: OriginMeta): Promise<Verified | undefined> {
  let bundleHash: string | undefined;
  let check: () => Promise<Verified>;
  if (APP_ORIGIN) {
    bundleHash = pinned ?? (await repin());
    if (!bundleHash) return undefined;
    const hash = bundleHash;
    check = hash.startsWith("range:")
      ? async () => {
          const range = meta.range;
          if (!range || (await rangeHash(range.block)) !== hash) throw new Error("The stored bundle head isn't the one the app sent.");
          const head = parseHead(range.block);
          await migrateRangeCache().catch(() => {});
          const url = checkedBundleUrl(range.url);
          const bundle = new RangeBundle(sourceFor(url, range.hash), head, cacheStorageBytes(), bundleBatch(url));
          void keepOnly(head).catch(() => {});
          return { bundleHash: hash, primaryPath: range.primaryPath, digests: new Map(), companion: await rangeCompanionPages(bundle), range: bundle };
        }
      : async () => {
          const bytes = await readBundleBytes(database, hash);
          if (!bytes || (await sha512Hex(bytes)) !== hash) {
            await clearBundle(database);
            throw new Error("The stored bundle isn't the one the app sent.");
          }
          return { bundleHash: hash, primaryPath: parseBundle(bytes).primaryPath, digests: await bundleDigests(bytes), companion: wbnCompanionPages(bytes) };
        };
  } else {
    const record: CompanionBundle | undefined = meta.urlBundle ? { kind: "url", meta: meta.urlBundle } : undefined;
    if (!LABEL || !record) return undefined;
    bundleHash = record.meta.bundleHash;
    const hash = bundleHash;
    check = async () => {
      const bytes = await readBundleBytes(database, hash);
      if (!bytes || !(await labelFor(record.meta.url, meta)) || (await sha512Hex(bytes)) !== hash) {
        throw new Error("The stored bundle from a URL doesn't belong to this origin.");
      }
      return { bundleHash: hash, primaryPath: record.meta.primaryPath, digests: await bundleDigests(bytes), companion: wbnCompanionPages(bytes), record };
    };
  }
  if (verifying?.bundleHash !== bundleHash) {
    const result = check();
    verifying = { bundleHash, result };
    // A check that failed is tried again on the next request.
    result.catch((error) => {
      console.error("[alto] stored app failed verification", error);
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
        client.postMessage({ type: "alto:companion-pin" }, [port2]);
      });
      if (typeof hash === "string" && PIN.test(hash)) return (pinned ??= hash);
    }
    return undefined;
  })().finally(() => (repinning = undefined));
  return repinning;
}

/** A companionPin: an unsigned bundle's SHA-512, hex, or "range:" and a head's SHA-256, hex. */
const PIN = /^(?:[0-9a-f]{128}|range:[0-9a-f]{64})$/;

/** alto.companion from an unsigned .wbn's manifest. */
function wbnCompanionPages(wbn: Uint8Array): string[] {
  return companionOf(findWbnManifest(wbn));
}

/** alto.companion from a range-loaded bundle's manifest. */
async function rangeCompanionPages(bundle: RangeBundle): Promise<string[]> {
  return companionOf(await rangeManifest(bundle));
}

function companionOf(m: ManifestJson | undefined): string[] {
  return parseCompanion(platformFields(m)?.companion) ?? [];
}

/**
 * The last response a Range request read, already checked against the verified bundle, kept in this worker's memory:
 * code that reads one big file a piece at a time (the Code app's Linux image, 1 MiB a read) gets each piece from
 * this copy, without the row being read and hashed whole again. One file at a time, so memory holds one. It is the
 * bytes that were checked, so a row changed since is never served from here either.
 */
let rangedCopy: { verified: Verified; path: string; record: StoredResponse } | undefined;

/**
 * Finds the stored response for a path in the verified bundle. A row that
 * isn't the bundle's response for its path was changed after the bundle
 * was checked: it is refused, and the stored bundle dropped, so the app is
 * installed again the next time it opens. `keep`: a Range request, whose
 * checked response is kept for the reads that follow (rangedCopy).
 */
async function verifiedLookup(database: IDBDatabase, meta: OriginMeta, path: string, navigate: boolean, keep = false): Promise<StoredResponse | "tampered" | undefined> {
  const verified = await verifiedBundle(database, meta);
  if (!verified) return undefined;
  if (keep && rangedCopy?.verified === verified && rangedCopy.path === path) return rangedCopy.record;
  const record = await lookup(database, path, { navigate });
  if (!record) return undefined;
  if (await matchesBundle(record, verified.digests)) {
    if (keep) rangedCopy = { verified, path, record };
    return record;
  }
  console.error(`[alto] ${record.path} doesn't match the app's verified bundle; dropping the stored bundle`);
  await clearBundle(database);
  verifying = undefined;
  rangedCopy = undefined;
  return "tampered";
}

let before: { hash: string; bundle: RangeBundle } | undefined;
/**
 * The build this origin served before its current one, for a page still on it: the shell moves that page once nothing
 * in it waits (workers/dashboard/src/apps/updates/build-moves.ts), and till then it loads the scripts it hasn't yet from its own
 * build. Its head is checked as rangeApp checks the current one's.
 */
async function beforeApp(database: IDBDatabase): Promise<RangeBundle | undefined> {
  const meta = await readRangeBefore(database);
  if (!meta || !LABEL) return undefined;
  if (before?.hash === meta.hash) return before.bundle;
  if (!(await labelFor(meta.identity.id, await servedMeta(database, false)))) return undefined;
  const bundle = new RangeBundle(sourceFor(checkedBundleUrl(meta.url), meta.hash), await verifyStoredHead(meta.block, meta.identity));
  before = { hash: meta.hash, bundle };
  return bundle;
}

/** Serves a file of a range-loaded bundle. HTML documents are checked whole, then get the log/location agent, unless `save`d. */
async function serveRange(
  bundle: RangeBundle,
  request: Request,
  url: URL,
  parent: string | null,
  waitUntil?: WaitUntil,
  save = false,
): Promise<Response> {
  const navigate = request.mode === "navigate";
  const entry: FileEntry | undefined = bundle.find(url.pathname, navigate);
  if (!entry) {
    // What an element or an import loads or a link saves, never a page's own fetch, which may only ask whether a file is there.
    const old = !navigate && (save || request.destination) ? await getDb().then(beforeApp).catch(() => undefined) : undefined;
    const kept = old?.find(url.pathname, false);
    if (!old || !kept) return text(404, "Not found in bundle");
    try {
      return old.respond(kept, request.headers.get("range"), await old.file(kept, waitUntil));
    } catch {
      return text(404, "Not found in bundle");
    }
  }
  try {
    // A file says its status and headers once read: it is read whole first, a big one too (once: range.ts #big), so
    // a file that can't be read now fails here, with a status and a reason, not as a broken stream.
    const read = await bundle.file(entry, waitUntil, save);
    const type = Object.entries(entry.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
    if (!save && isDocument(type)) {
      if (waitUntil) waitUntil(bundle.warmCachedStartup().catch(() => {}));
      return await serve({ path: entry.path, status: entry.status, headers: entry.headers, body: read }, null, parent);
    }
    const rangeHeader = request.headers.get("range");
    // A script the boot page put in as this origin's own response (range.ts primeScripts): that entry, its bytes checked,
    // so the browser's compiled code for it is used again.
    if (!rangeHeader && isScript(entry)) {
      const hit = await cachedScript(request.url, entry, read).catch(() => undefined);
      if (hit) return hit;
    }
    return bundle.respond(entry, rangeHeader, read);
  } catch (error) {
    // A page whose files went from the cache (localOnlySource): Alto boots it the long way and sends the bundle again. On a
    // companion origin the server's page answers: there companion.ts gets it from the app.
    if (navigate && error instanceof BundleRangeError && error.code === "missing") return APP_ORIGIN ? fetch(request) : emptyPage("missing");
    // A file this device hasn't read yet, with the bundle's host out of reach: offline, say that plainly.
    if (outage(error) && !self.navigator.onLine) {
      return text(503, `You're offline, and ${entry.path} isn't on this device yet. Reconnect and try again.`);
    }
    return text(502, `Alto: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// --- alto.server: requests for the app's server go to its page


let serverRoutes: { hash: string; match: ((path: string) => unknown)[] } | undefined;
let pendingRoutes: { hash: string; promise: Promise<((path: string) => unknown)[]> } | undefined;
function cachedRoutes(hash: string, manifest: () => Promise<ManifestJson | undefined>) {
  if (serverRoutes?.hash === hash) return serverRoutes.match;
  if (pendingRoutes?.hash === hash) return pendingRoutes.promise;
  const promise = manifest()
    .then((m) => {
      const match = serverMatchers(m);
      serverRoutes = { hash, match };
      return match;
    })
    .finally(() => {
      if (pendingRoutes?.promise === promise) pendingRoutes = undefined;
    });
  pendingRoutes = { hash, promise };
  return promise;
}

/** The verified bundle's alto.server routes, as matchers ([] without a server). */
async function routesOf(database: IDBDatabase): Promise<((path: string) => unknown)[]> {
  const meta = await servedMeta(database, false);
  const bundle = await rangeApp(false, meta);
  if (bundle && ranged) return cachedRoutes(ranged.hash, () => rangeManifest(bundle));
  const verified = await verifiedBundle(database, meta);
  if (!verified) return [];
  return cachedRoutes(verified.bundleHash, () => {
    const read = async (path: string) => {
      const record = await verifiedLookup(database, meta, path, false);
      return record && record !== "tampered" ? new TextDecoder().decode(record.body) : undefined;
    };
    return findManifestAsync(read, verified.primaryPath);
  });
}

/** alto.server's routes, as matchers ([] without a server). */
function serverMatchers(m: ManifestJson | undefined): ((path: string) => unknown)[] {
  const server = parseServer(platformFields(m)?.server);
  return "error" in server ? [] : server.routes.map(compile);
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
 * `todos.html` doesn't count as one at `/todos`: an app can have both that page
 * and a route there, and fetches the route.
 */
async function inBundle(path: string): Promise<boolean> {
  try {
    const database = await getDb();
    const meta = await servedMeta(database, false);
    const bundle = await rangeApp(false, meta);
    if (bundle) return !!bundle.find(path, false, false);
    // Only whether a file is there: serveApp checks the row itself, and refuses one changed since the bundle was verified.
    if (!(await verifiedBundle(database, meta))) return false;
    return !!(await lookup(database, path, { navigate: false, html: false }));
  } catch {
    return false;
  }
}

// A sealed copy has this one service worker. The app could register it a second time, for a part of the address, and Chrome would let
// that one out later, as nothing puts a fresh one in its place (sealed). Every other script is refused it by the server (api.ts).
if (SEALED && self.registration.scope !== `${self.location.origin}/`) throw new Error("A sealed copy has one service worker, for its whole address.");

self.addEventListener("install", (event: ExtendableEvent & { addRoutes?(rules: object[]): Promise<void> }) => {
  void self.skipWaiting();
  // So that a page's last save or beacon gets out in Chrome: a request to a host the fetch listener doesn't answer for goes
  // to the network without asking this worker. Asked, Chrome has the page send it once this worker has declined it, and a
  // page that goes is gone by then, always so where this worker has to start first. Not in other browsers: they lose none,
  // and with these routes WebKit asks a server for preflights that it skips without. A companion origin's listener answers
  // for the app's address, and for no model calls. A sealed copy reaches no other server, so it gets none.
  if (SEALED || !self.navigator.userAgent.includes("Chrome/")) return;
  const answered = [self.location.hostname, APP_ORIGIN ? new URL(APP_ORIGIN).hostname : AI_GATEWAY_HOST].map((hostname) => ({ condition: { urlPattern: new URLPattern({ hostname }) }, source: "fetch-event" }));
  void event.addRoutes?.([...answered, { condition: { urlPattern: new URLPattern({}) }, source: "network" }]).catch(() => {});
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
  // Populate the boot cache in the background without blocking install or activate on a cold origin.
  // A companion origin has no boot page; it keeps companion.ts's page for offline opens (companionPage).
  if (!APP_ORIGIN) void refreshBoot().catch(() => {});
  else void keepCompanionPages().catch(() => {});
});

/** Whether this worker is held to its address too (sealed.ts): asked each time it starts, before its first page, and again while it is unsure. */
let workerHold: Promise<Hold> | undefined;
/**
 * A sealed copy's answer, whichever of the paths below it comes from: under the seal, or none where a worker isn't held. One that
 * couldn't look says so to the page around it, in the boot page's place. One that got out goes: Chrome 159 holds a worker only while
 * it keeps the registration in memory, and not one it read back from the disk. The boot page is then loaded again, from the server, and
 * registers a fresh one. By a refresh: a page around it that has a Connection-Allowlist of its own stops a redirect.
 */
async function sealed(event: FetchEvent, given: Response | PromiseLike<Response>): Promise<Response> {
  const res = await given;
  if (event.request.mode === "navigate") {
    const hold = await (workerHold ??= stopped());
    if (hold !== "held") {
      if (hold === "unsure") workerHold = undefined;
      const boot = new URL(event.request.url).pathname === BOOT_PATH;
      let says = hold === "open" ? "This browser doesn't keep this app from other servers, so it isn't opened." : "Whether this browser keeps this app from other servers couldn't be checked, so it isn't opened. Check the connection and try again.";
      if (boot && hold === "unsure") says += `<script>parent.postMessage(${JSON.stringify({ type: "alto:error", message: says, code: "network-not-checked" })}, "*")</script>`;
      if (boot && hold === "open" && (await self.registration.unregister())) says = '<meta http-equiv="refresh" content="0">';
      return new Response(says, { status: hold === "open" ? 403 : 503, headers: seal(new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" })) });
    }
  }
  if (res.type === "error") return res;
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: seal(new Headers(res.headers)) });
}

self.addEventListener("fetch", (event) => {
  if (APP_ORIGIN) return companionFetch(event, APP_ORIGIN);
  if (SEALED) {
    const respondWith = event.respondWith.bind(event);
    event.respondWith = (given) => respondWith(sealed(event, given));
  }
  const request = event.request;
  const url = new URL(request.url);
  const same = url.origin === self.location.origin;
  const isGet = request.method === "GET" || request.method === "HEAD";
  // An app with alto.server: its route handlers (any method) and its model calls go to its page.
  const maybeServer = request.mode !== "navigate" && (same ? !url.pathname.startsWith(RESERVED_PREFIX) : url.hostname === AI_GATEWAY_HOST);
  if (maybeServer && (!isGet || !same)) {
    event.respondWith(stayUp(forServer(url).then((yes) => (yes ? relayToPage(event) : fetch(request).then(passOn))), event.clientId));
    return;
  }
  if (!same || !isGet) return;
  if (url.pathname === COMPANION_PATH) {
    event.respondWith(companionBundle(url));
    return;
  }
  if (url.pathname === OPEN_PATH && request.mode === "navigate") {
    event.respondWith(quickOpen(event, url));
    return;
  }
  if (url.pathname === PROOF_PATH) {
    event.respondWith(originProof());
    return;
  }
  if (url.pathname.startsWith(HANDED_PREFIX)) {
    event.respondWith(giveHanded(url.pathname.slice(HANDED_PREFIX.length)));
    return;
  }
  if (url.pathname.startsWith(RESERVED_PREFIX)) {
    // Only the boot page and the fonts go through the boot cache; every other sandbox path (the service worker's
    // script, the "no app here" page's scripts, the erase page, the old cloud path the server refuses) goes to the
    // network.
    if (url.pathname !== BOOT_PATH && !url.pathname.startsWith(FONTS_PREFIX)) return;
    // Neither the cache nor the network (offline, or the frame went away mid-load): an answer that says so, never a
    // rejected respondWith, which the browser shows as a network error and an uncaught rejection.
    event.respondWith(
      serveBootFile(event, url.pathname)
        .catch(() => fetch(event.request))
        .catch(() => text(503, "Alto couldn't load this sandbox page. Try again.")),
    );
    return;
  }

  const answer = maybeServer
    ? stayUp(toServer(url).then((yes) => (yes ? relayToPage(event) : serveApp(event, url))), event.clientId)
    : stayUp(serveApp(event, url)).then(asFile);
  if (event.clientId) {
    reading.set(event.clientId, (reading.get(event.clientId) ?? 0) + 1);
    const read = () => {
      const left = reading.get(event.clientId)! - 1;
      if (left) reading.set(event.clientId, left);
      else reading.delete(event.clientId);
    };
    answer.then(read, read);
  }
  event.respondWith(answer);
});

/** How many files are being read for each page: one that threw asks (alto:loading), and says it is empty only once none is (blank.ts). */
const reading = new Map<string, number>();

/**
 * A GET goes to the app's server only when the app has server routes and the bundle has no file at its path. Static
 * bundle files always win over server routes, so an in-memory range bundle match bypasses routesOf() immediately.
 */
async function toServer(url: URL): Promise<boolean> {
  if (served && ranged?.bundle?.find(url.pathname, false, false)) return false;
  return (await forServer(url)) && !(await inBundle(url.pathname));
}

/**
 * A file this worker gives away, held for five minutes. WebKit passes on only the Blob's address, in an answer and (up to
 * Safari 26) in a message to a page in another process, and reads the bytes later: an answer's once it knows where to save the
 * file, which it may ask the person. If the garbage collector takes the Blob first, the file is lost. No browser says when it
 * has read one, so it is held as long as the page waits for a file and keeps the frame it comes to (downloads.ts).
 */
const holdFile = (file: Blob): Blob => {
  setTimeout(() => {}, 300_000, file);
  return file;
};

/** The files pages of this origin save, each for its one navigation here (downloads.ts give). */
const handed = new Map<string, { blob: Blob; name: string; given?: () => void }>();

/** A handed file, once, always as an attachment: never a page. Nothing where it's gone, so the app's page stays. */
function giveHanded(id: string): Response {
  const file = handed.get(id);
  handed.delete(id);
  if (!file) return new Response(null, { status: 204 });
  file.given?.();
  const name = encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(file.name))).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  // A named file goes without its type: WebKit would put that type's ending on the name. One with no name goes with it, for
  // the browser to choose both (asFile says why never as application/octet-stream).
  const type = name || /^(application\/octet-stream\b.*)?$/i.test(file.blob.type) ? "application/x-download" : file.blob.type;
  // A page with an embedder policy lets only answers that have one into its frames, a download too.
  return new Response(holdFile(file.blob), { headers: { "content-type": type, "content-disposition": name ? `attachment; filename*=UTF-8''${name}` : "attachment", "cross-origin-embedder-policy": "require-corp", "x-content-type-options": "nosniff" } });
}

/** How many redirects of the app's server a download follows. */
const SAVE_REDIRECTS = 5;

/**
 * The file a page's link with `download` names (downloads.ts), as fetch would answer it, but whole and as the app has it:
 * no agent. A redirect of the app's server is followed as fetch follows one, here through this worker again; one to another origin is read as
 * the page itself could, by that origin's CORS and with no cookies.
 */
async function saveFile(event: ExtendableMessageEvent, clientId: string, href: string): Promise<SavedFile> {
  let url = URL.parse(href);
  if (url?.origin !== self.location.origin) return { error: "it isn't one of the app's files" };
  for (let step = 0; step <= SAVE_REDIRECTS; step++) {
    const own = url.origin === self.location.origin;
    if (own && url.pathname.startsWith(RESERVED_PREFIX)) return { error: "it isn't one of the app's files" };
    const asker: Asker = { request: new Request(url), clientId, resultingClientId: "", waitUntil: (p) => event.waitUntil(p) };
    const res: Response = own ? await ((await toServer(url)) ? relayToPage(asker) : serveApp(asker, url, true)) : await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
    const to: string | null = own && [301, 302, 303, 307, 308].includes(res.status) ? res.headers.get("location") : null;
    if (to === null) {
      if (!res.ok) return { error: `${res.status} ${(await res.text()).slice(0, 200)}` };
      return { blob: holdFile(await res.blob()), name: dispositionName(res.headers.get("content-disposition")) };
    }
    void res.body?.cancel().catch(() => {});
    const next: URL | null = URL.parse(to, url);
    if (!next || !/^https?:$/.test(next.protocol)) return { error: "it redirects to no web address" };
    url = next;
  }
  return { error: "it redirects too many times" };
}

/**
 * The META snapshots quick opens checked, by navigation (resultingClientId, which a same-origin redirect keeps), for the
 * page each redirect opens (takeQuickOpen): that page is served from what was checked, so the app's code can't rewrite
 * META between the check and the serve, nor have another frame's navigation to the same path take the snapshot first.
 */
const quickOpened = new Map<string, { targetPath: string; at: number; meta: OriginMeta }>();
const QUICK_OPEN_MS = 1500;

/** The snapshot quickOpen checked for this navigation, once, if it is that quick open's redirect target. */
function takeQuickOpen(event: Asker, url: URL): OriginMeta | undefined {
  const handed = event.resultingClientId ? quickOpened.get(event.resultingClientId) : undefined;
  if (handed) quickOpened.delete(event.resultingClientId);
  return handed && handed.targetPath === url.pathname && Date.now() - handed.at < QUICK_OPEN_MS ? handed.meta : undefined;
}

/**
 * A quick open: a parent's (packages/shell/src/sandbox-frame.ts directOpenUrl), with no boot page, or the boot page's own
 * (boot.ts checkedOpen). OPEN_PATH?bundle=<the build the boot page last said this origin serves>&path=<a page>&key=<a key
 * that may have signed it, one or more for a signed app>. The page opens only if this origin serves that build, as
 * its signed head says (or an unsigned bundle's bytes, or an app from a URL's address), never as a stored record says:
 * the app writes those, and could keep the build it is running when the parent has moved on, or another app's. Else
 * answer alto:empty here, even offline, so the parent boots the app with its own records (boot.ts).
 */
async function quickOpen(event: FetchEvent, url: URL): Promise<Response> {
  let reason: EmptyReason;
  const path = appPath(url.searchParams.get("path"));
  const want = url.searchParams.get("bundle");
  // Its page opens from the boot page alone, which looks at the browser first; and the seal lets no redirect through.
  if (SEALED) return emptyPage("none");
  try {
    if (path && want) {
      const database = await getDb();
      const meta = await readOriginMeta(database);
      if (want === (await servedBuild(database, meta, url.searchParams.getAll("key")))) {
        const target = new URL(path, self.location.origin);
        const now = Date.now();
        for (const [id, q] of quickOpened) if (now - q.at >= QUICK_OPEN_MS) quickOpened.delete(id);
        if (event.resultingClientId) quickOpened.set(event.resultingClientId, { targetPath: target.pathname, at: now, meta });
        served = meta;
        const waitUntil: WaitUntil = (p) => event.waitUntil(p);
        const entry = ranged?.bundle.find(target.pathname, true);
        if (entry) waitUntil(ranged!.bundle.file(entry, waitUntil).catch(() => {}));
        if (ranged) waitUntil(ranged.bundle.warmCachedStartup().catch(() => {}));
        waitUntil(routesOf(database).catch(() => {}));
        return Response.redirect(target.href, 302);
      }
      if ((await remoteApp(meta)) || (await rangeApp(true, meta)) || (await verifiedBundle(database, meta))) reason = "other-build";
      else reason = meta.range || meta.urlBundle ? "unverified" : "none";
    } else reason = "unreadable";
  } catch {
    reason = "unreadable";
  }
  return emptyPage(reason);
}

/**
 * The build this origin serves now (boot.ts's Loaded.bundleHash), checked as serveApp checks it before serving it, and
 * a signed one also against `keys`, the parent's (AUI-888): what this origin stores, the identity its head is checked
 * against included, is the app's code's to write, and a head it signed itself must not open as the publisher's build.
 */
async function servedBuild(database: IDBDatabase, meta: OriginMeta, keys: string[]): Promise<string | undefined> {
  const app = await remoteApp(meta);
  if (app) return `remote:${app.base}`;
  const bundle = await rangeApp(true, meta);
  if (bundle) return bundle.head.signed.signatures.some((sig) => keys.includes(formatKey(sig.key))) ? hex(bundle.head.list.hash) : undefined;
  return (await verifiedBundle(database, meta))?.bundleHash;
}

/** An app file: the bundle's, or its remote server's. `save`: for a download (saveFile), without the agent. */
async function serveApp(event: Asker, url: URL, save = false): Promise<Response> {
    try {
      const database = await getDb();
      const navigate = event.request.mode === "navigate";
      const handed = navigate && !APP_ORIGIN ? takeQuickOpen(event, url) : undefined;
      const meta = handed ? (served = handed) : await servedMeta(database, navigate);
      const parent = meta.parent ?? null;
      // A companion origin's storage is open to the code it runs: it serves only the bundle the app sent (verifiedBundle).
      const app = APP_ORIGIN ? undefined : await remoteApp(meta);
      if (app) return await serveRemote(app, url, parent, save);
      // Keeping the worker alive must never fail a read: past the event's end waitUntil throws, and the work runs on
      // regardless.
      const waitUntil: WaitUntil = (p) => {
        try {
          event.waitUntil(p);
        } catch {}
      };
      const bundle = APP_ORIGIN ? (await verifiedBundle(database, meta))?.range : await rangeApp(navigate, meta, waitUntil);
      if (navigate && !APP_ORIGIN) waitUntil(routesOf(database).catch(() => {}));
      if (bundle) return await serveRange(bundle, event.request, url, parent, waitUntil, save);
      // A companion's navigation is a page of the bundle by its own path, never the app's page in its place.
      const range = navigate ? null : event.request.headers.get("range");
      const record = await verifiedLookup(database, meta, url.pathname, navigate && !APP_ORIGIN, range !== null);
      if (record && record !== "tampered") return save ? toResponse(record) : await serve(record, range, parent);
      // Stored, but not to be served (rangeApp), or a page that was changed.
      if (navigate && !APP_ORIGIN && (meta.range || record === "tampered")) return emptyPage("unverified");
      // Nothing stored for this origin, or a page that was changed and is now
      // dropped with the rest: let the server's "no app here" page answer,
      // which tells Alto to boot the app the long way (on a companion
      // origin, companion.ts gets the bundle from the app again).
      if (navigate && (!APP_ORIGIN || record === "tampered")) return fetch(event.request);
      if (record === "tampered") return text(500, `Alto refused ${url.pathname}: it doesn't match the app's signed bundle. Open the app again to reinstall it.`);
      return text(404, "Not found in bundle");
    } catch (error) {
      return text(500, `Alto sandbox error: ${error}`);
    }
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
    const none = () => text(404, "Alto: this app opens no page on its companion origin (alto.companion).");
    // A range-loaded app hands over its checked head as the bytes, and the companion reads the
    // files from the bundle's URL as this origin does.
    const meta = await servedMeta(database, false);
    const range = meta.range;
    const ranged = range && (await rangeApp(false, meta));
    if (range && ranged) {
      if (!(await rangeCompanionPages(ranged)).length) return none();
      if (!range.url) return text(404, "Alto: companion pages require a URL-served bundle.");
      const { block, ...meta } = range;
      const record: CompanionBundle = { kind: "range", meta };
      const headers = { "x-alto-companion": encodeURIComponent(JSON.stringify(record)), "cache-control": "no-store" };
      if (url.searchParams.get("have") === range.hash || url.searchParams.has("record")) return new Response(null, { status: 204, headers });
      return new Response(block as BodyInit, { headers: { ...headers, "content-type": "application/octet-stream" } });
    }
    const verified = await verifiedBundle(database, meta);
    if (!verified) return text(404, "Alto: this app has no verified bundle to share.");
    // An app that names no companion page hands its bundle to nobody: nothing runs on its companion origin.
    if (!verified.companion.length) return none();
    const headers = { "x-alto-companion": encodeURIComponent(JSON.stringify(verified.record)), "cache-control": "no-store" };
    if (url.searchParams.get("have") === verified.bundleHash || url.searchParams.has("record")) return new Response(null, { status: 204, headers });
    const bytes = await readBundleBytes(database, verified.bundleHash);
    if (!bytes) return text(404, "Alto: this app has no verified bundle to share.");
    return new Response(bytes as BodyInit, { headers: { ...headers, "content-type": "application/octet-stream" } });
  } catch (error) {
    return text(500, `Alto sandbox error: ${error}`);
  }
}

/** Navigations companion.ts let through, each once, by the nonce in their COMPANION_PARAM: the bundle hash the app sent. */
const allowed = new Map<string, string>();

self.addEventListener("message", (event) => {
  const data = event.data as {
    type?: unknown;
    nonce?: unknown;
    bundleHash?: unknown;
    hash?: unknown;
    url?: unknown;
    id?: unknown;
    blob?: unknown;
    name?: unknown;
    parts?: unknown;
    fetch?: unknown;
  } | null;
  // The carry page (carry.ts): how many other pages of this origin are open, the app's own or a boot page about to run
  // it. While any is, the app could write what a carry would leave behind.
  if (!APP_ORIGIN && data?.type === "alto:open-pages") {
    const port = event.ports[0];
    const asker = event.source && "id" in event.source ? event.source.id : undefined;
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(
        (list) => port?.postMessage(list.filter((c) => c.id !== asker).length),
        () => port?.postMessage(-1),
      ),
    );
    return;
  }
  if (!APP_ORIGIN && data?.type === "alto:save-file" && typeof data.url === "string") {
    if (!(event.source && "type" in event.source && event.source.type === "window")) return;
    const port = event.ports[0];
    event.waitUntil(
      stayUp(saveFile(event, event.source.id, data.url), event.source.id).then(
        (file) => port?.postMessage(file),
        (error) => port?.postMessage({ error: String(error) } satisfies SavedFile),
      ),
    );
    return;
  }
  if (!APP_ORIGIN && data?.type === "alto:hand-over" && data.blob instanceof Blob && typeof data.name === "string") {
    if (!(event.source && "type" in event.source && event.source.type === "window")) return;
    const id = crypto.randomUUID();
    handed.set(id, { blob: data.blob, name: data.name });
    // One whose page never came for it.
    setTimeout(() => {
      handed.get(id)?.given?.();
      handed.delete(id);
    }, 10_000);
    event.ports[0]?.postMessage({ id });
    return;
  }
  if (!APP_ORIGIN && data?.type === "alto:handed" && typeof data.id === "string") {
    const port = event.ports[0];
    const file = handed.get(data.id);
    if (file) file.given = () => port?.postMessage({});
    else port?.postMessage({});
    return;
  }
  if (data?.type === "alto:loading") event.ports[0]?.postMessage(event.source instanceof Client && reading.has(event.source.id));
  // An app page asks whether this build's cold open streamed short (inject.ts), on load and when told: the count, taken
  // so no other page reports it again; 0 when it didn't.
  if (!APP_ORIGIN && data?.type === "alto:stream-report") {
    const port = event.ports[0];
    event.waitUntil(
      (async () => {
        const database = await getDb();
        const hash = (await servedMeta(database, false)).range?.hash;
        port?.postMessage(hash ? await takeStreamEnded(database, hash) : 0);
      })().catch(() => port?.postMessage(0)),
    );
    return;
  }
  if (!APP_ORIGIN && data?.type === "alto:stream-range" && typeof data.hash === "string") {
    if (!(event.source && "type" in event.source && event.source.type === "window")) return;
    const hash = data.hash;
    const parts = keptParts(data.parts);
    const fetchStream = data.fetch === true;
    const port = event.ports[0];
    event.waitUntil(
      stayUp((async () => {
        let streaming: Promise<number> | undefined;
        try {
          const database = await getDb();
          const meta = await servedMeta(database, true);
          if (meta.range?.hash !== hash) {
            port?.postMessage(false);
            return;
          }
          // A new build the boot page just stored: read again, so the scripts it puts in are this build's (primeScripts).
          const bundle = await rangeApp(true, meta);
          if (!bundle || ranged?.hash !== hash) {
            port?.postMessage(false);
            return;
          }
          const persist = await bundle.warmFromParts(parts);
          // A cold open: this worker GETs the whole bundle and streams it to its end, keeping every file it checks (the
          // boot page's own GET is its document's, which its navigation to the app ends).
          if (fetchStream && meta.range?.url) streaming = bundle.streamInBackground({ url: checkedBundleUrl(meta.range.url) });
          void routesOf(database).catch(() => {});
          port?.postMessage(true);
          const [, unreached] = await Promise.all([persist(), streaming]);
          // Not to its end: the rest is read file by file, and the app doesn't open offline yet. Kept for the first app
          // page of this build to take and report (alto:stream-report), once per open; the ones open now are told to ask.
          if (unreached) {
            await noteStreamEnded(database, hash, unreached);
            for (const client of await self.clients.matchAll({ type: "window" })) client.postMessage({ type: "alto:stream-ended" });
          }
        } catch {
          port?.postMessage(false);
        }
      })()),
    );
    return;
  }
  if (!APP_ORIGIN || data?.type !== "alto:companion-allow" || typeof data.nonce !== "string" || typeof data.bundleHash !== "string" || !PIN.test(data.bundleHash)) return;
  if (!(event.source && "type" in event.source && event.source.type === "window")) return;
  allowed.set(data.nonce, data.bundleHash);
  event.ports[0]?.postMessage(true);
});

/**
 * On a companion origin: GETs for the bundle's files, at this origin's URLs
 * or the app's (its workbench hands its extension host the app's URLs), from
 * this origin's pages and their workers. A navigation is served only when
 * companion.ts let it through, which it does in a frame of the app, and only
 * to a page the app's manifest names (alto.companion); it pins the bundle
 * hash the app sent. Any other navigation gets companion.ts, from the
 * network, or offline from a copy that still hashes to this build's
 * (companionPage). The sandbox's other paths go to the network, except this
 * worker's relay script: nothing else here comes from a cache this origin's
 * code could write.
 */
function companionFetch(event: FetchEvent, app: string): void {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") return;
  if (url.origin === self.location.origin && url.pathname === COMPANION_RELAY) {
    event.respondWith(new Response(companionRelayScript(app), { headers: { "content-type": "text/javascript" } }));
    return;
  }
  const own = url.origin === self.location.origin;
  if (own && url.pathname.startsWith(ASSETS_PREFIX)) return event.respondWith(companionPage(event, url.pathname));
  if ((!own && url.origin !== app) || url.pathname.startsWith(RESERVED_PREFIX)) return;
  if (request.mode !== "navigate") {
    return event.respondWith(stayUp(serveApp(event, url), event.clientId));
  }
  const nonce = url.searchParams.get(COMPANION_PARAM);
  const bundleHash = nonce ? allowed.get(nonce) : undefined;
  if (own && (!nonce || !bundleHash)) return event.respondWith(companionPage(event, COMPANION_PAGE));
  if (!own || !nonce || !bundleHash) return;
  allowed.delete(nonce);
  pinned = bundleHash;
  // Checking the manifest can itself take a slow range read, before serveApp reads the page.
  const openPage = async () => {
    const database = await getDb();
    const verified = await verifiedBundle(database, await servedMeta(database, true));
    // Not the app's bundle (now dropped): companion.ts gets it again.
    if (!verified) return fetch(request);
    if (!verified.companion.includes(url.pathname)) {
      return text(
        403,
        `Alto: ${url.pathname} isn't a page this app opens on its companion origin (alto.companion).`,
      );
    }
    return serveApp(event, url);
  };
  event.respondWith(stayUp(openPage()));
}
