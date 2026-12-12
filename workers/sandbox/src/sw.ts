/// <reference lib="webworker" />
import { CLEAR_PATH, COMPANION_PARAM, COMPANION_PATH, COMPANION_RELAY, RESERVED_PREFIX, companionApp, companionOrigin, originLabel } from "./config";
import { agentScript, companionRelayScript, injectIntoHtml } from "./inject";
import {
  bundleDigests,
  clearBundle,
  forgetRangeHash,
  lookup,
  matchesBundle,
  openStore,
  parseBundle,
  readBound,
  readParent,
  readRange,
  readRemote,
  readSignedBundle,
  readUrlBundle,
  sha256Hex,
  sha512Hex,
  toResponse,
  writeIdentity,
  type CompanionBundle,
  type RemoteMeta,
  type StoredResponse,
} from "./store";
import { verifyStoredHead } from "../../dashboard/src/lib/swbn/verify";
import { BundleRangeError, bundleKey, CHUNK_SIZE, hex, HttpRangeSource, KeptSource, parseHead, parseRangeHeader, RangeBundle, rangeManifest, sha256, type FileEntry, type RangeSource } from "../../dashboard/src/lib/swbn/range";
import { bundleUrl, cacheStorageBytes, pruneRangeCaches } from "./range";
import { checkIdentity, IdentityError, labelIn, type VerifiedIdentity } from "../../dashboard/src/lib/swbn/identity";
import { findManifestAsync, findWbnManifest, type ManifestJson } from "../../dashboard/src/lib/swbn/boot-manifest";
import { parseCompanion, parseServer } from "../../dashboard/src/lib/swbn/manifest";
import { compile } from "../../../packages/appos-client/src/next/routes";
import { appPath } from "./app-path";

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
const APP_ORIGIN = companionApp(self.location.origin);
/** This origin's label; none on a companion origin, which holds whatever its app vouched for (verifiedBundle). */
const LABEL = APP_ORIGIN ? undefined : originLabel(self.location.hostname);

/**
 * The page this origin was opened for (frame-policy.ts), as the boot page recorded it; null before it opened an app.
 * Read again each time: a salted origin's parent may change (two pages with the same salt), and a record that doesn't
 * hash to this origin's label serves nothing.
 */
async function recordedParent(database: IDBDatabase): Promise<string | null> {
  return (await readParent(database)) ?? null;
}

/**
 * The label the stored app `id` (a DID, or an unsigned bundle's URL) is checked against: id's own label when this
 * origin's is labelIn(id, the recorded parent), or when the boot page bound this salted origin to id (boot.ts's
 * labelFor; this worker never has the salt); else none.
 */
async function labelFor(database: IDBDatabase, id: string): Promise<string | undefined> {
  const own = await labelIn(id).catch(() => undefined);
  if (!own || !LABEL) return undefined;
  const parent = await recordedParent(database);
  if (parent && LABEL === (await labelIn(id, parent).catch(() => ""))) return own;
  if ((await readBound(database)) === id) return own;
  return undefined;
}

/**
 * The agent for this origin's pages (inject.ts): they run only in a frame the boot page put them in, one a page of
 * this origin made, or one the recorded parent opened directly. With it, the responder that hands the app's companion
 * origin its bundle.
 */
async function agent(database: IDBDatabase): Promise<string> {
  return agentScript(await recordedParent(database), APP_ORIGIN ? undefined : companionOrigin(self.location.origin));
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
 * The stored bundle, if it checks out. On the app's origin, a signed one's
 * .swbn is read back and its signatures, SHA-512, appos.did and label
 * checked again (verify.ts, against labelFor); an unsigned one from a URL
 * (boot.ts, appos:load-url) must be from a URL this origin is for (labelFor)
 * and still match its SHA-512; and neither may be older than the highest release this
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
          const range = new RangeBundle(sourceFor(bundleUrl(meta.url, DEV_BUNDLE_ORIGINS), meta.hash), head, cacheStorageBytes(bundleKey(head)));
          return { bundleHash: hash, primaryPath: meta.primaryPath, digests: new Map(), companion: await rangeCompanionPages(range), range };
        }
      : async () => {
          const bytes = await readSignedBundle(database, hash);
          if (!bytes || (await sha512Hex(bytes)) !== hash) {
            await clearBundle(database);
            throw new Error("The stored bundle isn't the one the app sent.");
          }
          return { bundleHash: hash, primaryPath: parseBundle(bytes).primaryPath, digests: await bundleDigests(bytes), companion: wbnCompanionPages(bytes) };
        };
  } else {
    const meta = await readUrlBundle(database);
    const record: CompanionBundle | undefined = meta ? { kind: "url", meta } : undefined;
    if (!LABEL || !record) return undefined;
    bundleHash = record.meta.bundleHash;
    const hash = bundleHash;
    check = async () => {
      const bytes = await readSignedBundle(database, hash);
      if (!bytes || (await labelFor(database, record.meta.url)) !== (await labelIn(record.meta.url)) || (await sha512Hex(bytes)) !== hash) {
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

/** appos.companion from an unsigned .wbn's manifest. */
function wbnCompanionPages(wbn: Uint8Array): string[] {
  return companionOf(findWbnManifest(wbn));
}

/** appos.companion from a range-loaded bundle's manifest. */
async function rangeCompanionPages(bundle: RangeBundle): Promise<string[]> {
  return companionOf(await rangeManifest(bundle));
}

function companionOf(m: ManifestJson | undefined): string[] {
  return parseCompanion((m?.appos as { companion?: unknown } | undefined)?.companion) ?? [];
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
async function verifiedLookup(database: IDBDatabase, path: string, navigate: boolean, keep = false): Promise<StoredResponse | "tampered" | undefined> {
  const verified = await verifiedBundle(database);
  if (!verified) return undefined;
  if (keep && rangedCopy?.verified === verified && rangedCopy.path === path) return rangedCopy.record;
  const record = await lookup(database, path, { navigate });
  if (!record) return undefined;
  if (await matchesBundle(record, verified.digests)) {
    if (keep) rangedCopy = { verified, path, record };
    return record;
  }
  console.error(`[appos] ${record.path} doesn't match the app's verified bundle; dropping the stored bundle`);
  await clearBundle(database);
  verifying = undefined;
  rangedCopy = undefined;
  return "tampered";
}

let remote: RemoteMeta | null | undefined;
/** The parent an app from a URL's origin is labelIn(base, parent) for, sent to the proxy (api.ts). */
let remoteParent: string | undefined;
/**
 * An app from a URL (workers/dashboard/src/lib/remote.ts), if this origin is one: its stored URL and the recorded parent must hash to this
 * origin's label (no salt: the sandbox's proxy checks it too). Read once per worker.
 */
async function remoteApp(database: IDBDatabase): Promise<RemoteMeta | undefined> {
  if (remote === undefined) {
    const r = await readRemote(database);
    const parent = await recordedParent(database);
    if (r && LABEL && parent && LABEL === (await labelIn(r.base, parent).catch(() => ""))) {
      remote = r;
      remoteParent = parent;
    } else remote = null;
  }
  return remote ?? undefined;
}

const NULL_BODY = new Set([101, 204, 205, 304]);

// --- Range-loaded bundles (workers/dashboard/src/lib/swbn/range.ts): a signed .swbn at a URL,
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

/**
 * One reader per bundle URL and head, so a host without Range support is read whole once. The reader must not
 * outlive its head: it keeps such a host's whole file, and a new version published at the same URL has other bytes.
 */
const sources = new Map<string, { hash: string; source: HttpRangeSource }>();
function sourceFor(url: string, hash: string): HttpRangeSource {
  let held = sources.get(url);
  if (held?.hash !== hash) sources.set(url, (held = { hash, source: new HttpRangeSource(url) }));
  return held.source;
}

/**
 * A bundle's reads, telling this origin's pages (inject.ts, then the shell) when its host no longer has the build: the
 * shell moves the app to its feed's newest (workers/dashboard/src/lib/sandbox.ts), as an open session two builds behind needs.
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

/**
 * RangeSource for signed bundles installed whole (url === "") with a signed list: every file is in ByteCache. A miss
 * (the app cleared its caches) makes the next open ask the parent for the bundle again (forgetRangeHash).
 */
const localOnlySource = (hash: string): RangeSource => ({
  read: async () => {
    await forgetRangeHash(await getDb(), hash).catch(() => {});
    throw new BundleRangeError("This app's cached files are missing. Open it again to reinstall.", "missing");
  },
});

/** How often to re-check a stored app's DID document against its current keys, in the background. */
const RECHECK_MS = 10 * 60 * 1000;
let rechecking: Promise<void> | undefined;
/**
 * Offline-first DID key-revocation re-check: runs in event.waitUntil on navigations so opening an app never waits on
 * did.json (both direct opens and boot.html opens). Offline or slow answers keep the cached copy; a DID document that
 * no longer lists the signing key drops the stored bundle for the next open.
 */
function maybeRecheck(identity: VerifiedIdentity, waitUntil: (p: Promise<unknown>) => void) {
  if (rechecking || identity.method === "key" || !self.navigator.onLine) return;
  const age = Date.now() - identity.verifiedAt;
  if (age >= 0 && age < RECHECK_MS) return;
  const job = (async () => {
    const database = await getDb();
    const expected = await labelFor(database, identity.id);
    if (!expected) return;
    try {
      const next = await checkIdentity(identity.id, identity.signers, expected, { previous: identity });
      if (!next.offline) await writeIdentity(database, next);
    } catch (error) {
      if (error instanceof IdentityError) {
        await clearBundle(database);
        ranged = null;
      }
    }
  })()
    .catch(() => {})
    .finally(() => {
      rechecking = undefined;
    });
  rechecking = job;
  waitUntil(job);
}

let ranged: { hash: string; bundle: RangeBundle } | null | undefined;
/**
 * The signed bundle this origin holds (URL-hosted or installed whole), its stored head checked again
 * (signatures, label, identity). Read again on every navigation, so a new
 * version the boot page stored is picked up by the next page.
 */
async function rangeApp(database: IDBDatabase, navigate: boolean, waitUntil?: (p: Promise<unknown>) => void): Promise<RangeBundle | undefined> {
  if (ranged !== undefined && !navigate) return ranged?.bundle;
  const meta = await readRange(database);
  if (!meta || !LABEL) {
    ranged = null;
    return undefined;
  }
  if (ranged?.hash === meta.hash) {
    if (navigate && waitUntil) maybeRecheck(meta.identity, waitUntil);
    return ranged.bundle;
  }
  try {
    // A bundle signed without a file list is kept whole: its list and its files come from that.
    const swbn = meta.url ? undefined : await readSignedBundle(database, meta.bundleHash);
    const head = await verifyStoredHead(meta.block, await labelFor(database, meta.identity.id), meta.identity, swbn);
    const source = meta.url
      ? tellingGone(sourceFor(bundleUrl(meta.url, DEV_BUNDLE_ORIGINS), meta.hash))
      : swbn
        ? new KeptSource(undefined, [{ start: 0, bytes: swbn }])
        : localOnlySource(meta.hash);
    const bundle = new RangeBundle(source, head, cacheStorageBytes(bundleKey(head)));
    ranged = { hash: meta.hash, bundle };
    void pruneRangeCaches(bundle.key).catch(() => {});
    if (navigate && waitUntil) maybeRecheck(meta.identity, waitUntil);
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
    if (isDocument(type)) {
      return await serve({ path: entry.path, status: entry.status, headers: entry.headers, body: await bundle.file(entry) });
    }
    // The first bytes it needs, read (or found in the cache) before the answer starts: a file that can't be read now
    // fails here, with a status and a reason, not as a broken stream.
    const rangeHeader = request.headers.get("range");
    const range = entry.status === 200 ? parseRangeHeader(rangeHeader, entry.length) : undefined;
    const start = range && range !== "unsatisfiable" ? range.start : 0;
    if (entry.table) {
      if (entry.length > 0) await bundle.chunk(entry, await bundle.table(entry), Math.floor(start / CHUNK_SIZE));
      return bundle.respond(entry, rangeHeader);
    }
    const bytes = entry.length > 0 ? await bundle.file(entry) : new Uint8Array(0);
    return bundle.respond(entry, rangeHeader, bytes);
  } catch (error) {
    // A page whose files went from the cache (localOnlySource): the server's "no app here" page, so appOS boots it the
    // long way and sends the bundle again.
    if (navigate && error instanceof BundleRangeError && error.code === "missing") return fetch(request);
    // A file this device hasn't read yet, with the bundle's host out of reach: offline, say that plainly.
    if (!(error instanceof BundleRangeError) && !self.navigator.onLine) {
      return text(503, `You're offline. This app reads its files from where it is published, and this part of ${entry.path} hasn't been read on this device yet.`);
    }
    return text(502, `appOS: ${error instanceof Error ? error.message : String(error)}`);
  }
}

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
    `${RESERVED_PREFIX}remote?base=${encodeURIComponent(app.base)}&url=${encodeURIComponent(upstream.href)}${remoteParent ? `&parent=${encodeURIComponent(remoteParent)}` : ""}`,
    { headers: { accept: request.headers.get("accept") ?? "*/*" }, cache: "no-store" },
  );
  if (!proxied.ok) return text(proxied.status, `appOS could not load ${upstream.href}: ${await proxied.text()}`);
  const status = Number(proxied.headers.get("x-appos-status")) || 502;
  const type = proxied.headers.get("x-appos-type") ?? "application/octet-stream";
  const headers = { "content-type": type, "x-content-type-options": "nosniff" };
  if (NULL_BODY.has(status) || status < 200 || status > 599) return new Response(null, { status: status < 200 || status > 599 ? 502 : status, headers });
  if (isDocument(type)) {
    return new Response(withAgent(await proxied.text(), type, await agent(await getDb())), { status, headers });
  }
  return new Response(proxied.body, { status, headers });
}

/**
 * A page that runs the app's scripts, whatever its status (an error page is a page): HTML, or XHTML. Each gets the
 * agent first (inject.ts), which stops it outside the frame its boot page made. (SVG still gets none: frame-policy.md.)
 */
function isDocument(type: string | undefined): boolean {
  return /^\s*(text\/html|application\/xhtml\+xml)\s*(;|$)/i.test(type ?? "");
}

/** `html` with `script` first in it; in XHTML, which is XML, its source kept out of the markup. */
function withAgent(html: string, type: string, script: string): string {
  const xml = /^\s*application\/xhtml\+xml/i.test(type);
  return injectIntoHtml(html, xml ? script.replace(/^<script>/, "<script>//<![CDATA[\n").replace(/<\/script>$/, "\n//]]></script>") : script);
}

/**
 * Serves a stored response. Pages (isDocument) get the log/location agent, or on a companion origin, which has no
 * shell, the relay that lets this worker ask the app for its pin again (inject.ts).
 */
async function serve(record: StoredResponse, range: string | null = null): Promise<Response> {
  const type = Object.entries(record.headers).find(
    ([k]) => k.toLowerCase() === "content-type",
  )?.[1];
  if (!type || !isDocument(type) || NULL_BODY.has(record.status)) {
    return toResponse(record, range);
  }
  // An external script: the page's own CSP may refuse inline ones, but takes its own origin's.
  const html = withAgent(new TextDecoder().decode(record.body), type, APP_ORIGIN ? `<script src="${COMPANION_RELAY}"></script>` : await agent(await getDb()));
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

/** The host @ai-sdk/gateway calls; an app server's model calls go to appOS instead. */
const AI_GATEWAY_HOST = "ai-gateway.vercel.sh";

let serverRoutes: { hash: string; match: ((path: string) => unknown)[] } | undefined;
/** The verified bundle's appos.server routes, as matchers ([] without a server). */
async function routesOf(database: IDBDatabase): Promise<((path: string) => unknown)[]> {
  const bundle = await rangeApp(database, false);
  if (bundle && ranged) {
    if (serverRoutes?.hash === ranged.hash) return serverRoutes.match;
    const match = serverMatchers(await rangeManifest(bundle));
    serverRoutes = { hash: ranged.hash, match };
    return match;
  }
  const verified = await verifiedBundle(database);
  if (!verified) return [];
  if (serverRoutes?.hash === verified.bundleHash) return serverRoutes.match;
  const read = async (path: string) => {
    const record = await verifiedLookup(database, path, false);
    return record && record !== "tampered" ? new TextDecoder().decode(record.body) : undefined;
  };
  const match = serverMatchers(await findManifestAsync(read, verified.primaryPath));
  serverRoutes = { hash: verified.bundleHash, match };
  return match;
}

/** appos.server's routes, as matchers ([] without a server). */
function serverMatchers(m: ManifestJson | undefined): ((path: string) => unknown)[] {
  const server = parseServer((m?.appos as { server?: unknown } | undefined)?.server);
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
 */
async function inBundle(path: string): Promise<boolean> {
  try {
    const database = await getDb();
    const bundle = await rangeApp(database, false);
    if (bundle) return !!bundle.find(path, false);
    // Only whether a file is there: serveApp checks the row itself, and refuses one changed since the bundle was verified.
    if (!(await verifiedBundle(database))) return false;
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
const OPEN_PATH = `${RESERVED_PREFIX}open`;
const API_PATHS = new Set([
  CLEAR_PATH,
  `${RESERVED_PREFIX}dns`,
  `${RESERVED_PREFIX}remote`,
  `${RESERVED_PREFIX}remote-manifest`,
]);

/** Fetches boot.html (its script is inlined) and drops any stale boot assets. */
async function refreshBoot(): Promise<void> {
  const cache = await caches.open(BOOT_CACHE);
  const page = await fetch(BOOT_PAGE, { cache: "no-cache" });
  if (!page.ok) return;
  await cache.put(BOOT_PAGE, page);
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    // appos-ui's fonts (workers/sandbox/vite.config.ts) stay once a page has needed them: they never change under one name.
    if (path !== BOOT_PAGE && !path.startsWith(FONTS_PREFIX)) await cache.delete(request);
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
  // boot.html is self-contained (its script is inlined), so a miss can cache it right away too.
  if (res.status === 200 && event.request.method === "GET") event.waitUntil(cache.put(path, res.clone()).catch(() => {}));
  return res;
}

self.addEventListener("install", () => {
  void self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
  // Populate the boot cache in the background without blocking install or activate on a cold origin.
  // A companion origin has no boot page to keep: its pages come from companion.ts on the network (companionFetch).
  if (!APP_ORIGIN) void refreshBoot().catch(() => {});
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
  if (url.pathname === OPEN_PATH && request.mode === "navigate") {
    event.respondWith(quickOpen(request, url));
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

  // A GET goes to the app's server only when the app has server routes and the bundle has no file at its path.
  // Checking forServer() first caches an empty route list in memory, avoiding per-asset IDB lookups.
  const toServer = async () => (await forServer(url)) && !(await inBundle(url.pathname));
  event.respondWith(maybeServer ? toServer().then((yes) => (yes ? relayToPage(event) : serveApp(event, url))) : serveApp(event, url));
});

/**
 * A parent's quick open (workers/dashboard/src/lib/sandbox.ts), with no boot page: OPEN_PATH?bundle=<the build the
 * boot page last told it this origin serves>&path=<a page>. The page opens only if this origin serves that build, as
 * its signed list says (or an unsigned bundle's bytes, or an app from a URL's address), never as a stored record says:
 * the app writes those, and could keep the build it is running when the parent has moved on, or another app's. Else
 * the server's "no app here" page answers, and the parent boots the app the long way, with its own records (boot.ts).
 */
async function quickOpen(request: Request, url: URL): Promise<Response> {
  const path = appPath(url.searchParams.get("path"));
  const want = url.searchParams.get("bundle");
  try {
    if (path && want && want === (await servedBuild(await getDb()))) return Response.redirect(new URL(path, self.location.origin).href, 302);
  } catch {
    // Unreadable: the long way.
  }
  return fetch(request);
}

/** The build this origin serves now (boot.ts's Loaded.bundleHash), checked as serveApp checks it before serving it. */
async function servedBuild(database: IDBDatabase): Promise<string | undefined> {
  const app = await remoteApp(database);
  if (app) return `remote:${app.base}`;
  const bundle = await rangeApp(database, true);
  if (bundle) return hex(bundle.head.list.wbn);
  return (await verifiedBundle(database))?.bundleHash;
}

/** An app file: the bundle's, or its remote server's. */
function serveApp(event: FetchEvent, url: URL): Promise<Response> {
  return (async () => {
    try {
      const database = await getDb();
      // A companion origin's storage is open to the code it runs: it serves only the bundle the app sent (verifiedBundle).
      const app = APP_ORIGIN ? undefined : await remoteApp(database);
      if (app) return await serveRemote(app, event.request, url);
      const navigate = event.request.mode === "navigate";
      const bundle = APP_ORIGIN ? (await verifiedBundle(database))?.range : await rangeApp(database, navigate, (p) => event.waitUntil(p));
      if (bundle) return await serveRange(bundle, event.request, url);
      // A companion's navigation is a page of the bundle by its own path, never the app's page in its place.
      const range = navigate ? null : event.request.headers.get("range");
      const record = await verifiedLookup(database, url.pathname, navigate && !APP_ORIGIN, range !== null);
      if (record && record !== "tampered") return await serve(record, range);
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
    const none = () => text(404, "appOS: this app opens no page on its companion origin (appos.companion).");
    // A range-loaded app hands over its checked head (the integrity block) as the bytes, and the companion reads the
    // files from the bundle's URL as this origin does.
    const range = await readRange(database);
    const ranged = range && (await rangeApp(database, false));
    if (range && ranged) {
      if (!(await rangeCompanionPages(ranged)).length) return none();
      if (!range.url) return text(404, "appOS: companion pages require a URL-served bundle.");
      const { block, ...meta } = range;
      const record: CompanionBundle = { kind: "range", meta };
      const headers = { "x-appos-companion": encodeURIComponent(JSON.stringify(record)), "cache-control": "no-store" };
      if (url.searchParams.get("have") === range.hash || url.searchParams.has("record")) return new Response(null, { status: 204, headers });
      return new Response(block as BodyInit, { headers: { ...headers, "content-type": "application/octet-stream" } });
    }
    const verified = await verifiedBundle(database);
    if (!verified) return text(404, "appOS: this app has no verified bundle to share.");
    // An app that names no companion page hands its bundle to nobody: nothing runs on its companion origin.
    if (!verified.companion.length) return none();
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
