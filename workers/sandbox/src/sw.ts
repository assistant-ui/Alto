/// <reference lib="webworker" />
import { ASSETS_PREFIX, BOOT_PATH, COMPANION_PARAM, COMPANION_PATH, COMPANION_RELAY, FONTS_PREFIX, OPEN_PATH, PROOF_PATH, RESERVED_PREFIX, companionApp, companionOrigin, movedFrom, originLabel } from "./config";
import { agentScript, companionRelayScript, injectIntoHtml } from "./inject";
import {
  bundleDigests,
  clearBundle,
  forgetRangeHash,
  lookup,
  matchesBundle,
  openStore,
  parseBundle,
  moveDue,
  raiseFloor,
  readOriginMeta,
  readBundleBytes,
  toResponse,
  writeIdentity,
  type CompanionBundle,
  type OriginMeta,
  type RangeMeta,
  type RemoteMeta,
  type StoredResponse,
} from "./store";
import { verifyStoredHead } from "../../dashboard/src/lib/swbn/verify";
import { formatKey } from "../../dashboard/src/lib/swbn/keys";
import { CHUNK_SIZE } from "../../dashboard/src/lib/swbn/chunks";
import { BundleRangeError, HttpRangeSource, KeptSource, NULL_BODY, parseHead, parseRangeHeader, RangeBundle, rangeHash, rangeManifest, seedParts, type FileEntry, type RangeSource, type WaitUntil } from "../../dashboard/src/lib/swbn/range";
import { hex, sha256Hex, sha512Hex } from "../../dashboard/src/lib/swbn/digest";
import { bundleBatch, cachedScript, cacheStorageBytes, checkedBundleUrl, isScript, keepOnly, migrateRangeCache } from "./range";
import { canOpenCached, checkIdentity, IdentityError, KEYS_RECHECK_MS, labelIn, labelInChain } from "../../dashboard/src/lib/swbn/identity";
import { fetchOnAppServer } from "../../dashboard/src/lib/remote";
import { findManifestAsync, findWbnManifest, type ManifestJson } from "../../dashboard/src/lib/swbn/boot-manifest";
import { parseCompanion, parseServer } from "../../dashboard/src/lib/swbn/manifest";
import { compile } from "../../../packages/appos-client/src/next/routes";
import { appPath } from "./app-path";
import { keepFloor } from "./floor";
import { AI_GATEWAY_HOST } from "../../dashboard/src/lib/ai-gateway";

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

/**
 * The label the stored app `id` (a DID, or an unsigned bundle's URL) is checked against: id's own label when this
 * origin's is labelIn(id, the recorded parent), or when the boot page bound this salted origin to id (boot.ts's
 * labelFor; this worker has neither the salt nor the key); else none.
 */
async function labelFor(id: string, meta: Pick<OriginMeta, "parent" | "bound">): Promise<string | undefined> {
  const own = await labelIn(id).catch(() => undefined);
  if (!own || !LABEL) return undefined;
  if (meta.parent && LABEL === (await labelIn(id, meta.parent).catch(() => ""))) return own;
  if (meta.bound === id) return own;
  return undefined;
}

/**
 * PROOF_PATH: on a salted origin, the app the boot page bound it to and the chain it checked, `{ did, chain }`, once
 * they still hash to this origin's label. The app could write the record, but a record that doesn't hash to the label
 * proves nothing, so it gains nothing by it.
 */
async function originProof(): Promise<Response> {
  const none = () => new Response("Not a salted origin.", { status: 404, headers: { "cache-control": "no-store" } });
  try {
    const meta = await readOriginMeta(await getDb());
    if (!LABEL || !meta.bound || !meta.chain || LABEL !== (await labelInChain(meta.bound, meta.chain).catch(() => ""))) return none();
    return new Response(JSON.stringify({ did: meta.bound, chain: meta.chain }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return none();
  }
}

const COMPANION_ORIGIN = APP_ORIGIN ? undefined : companionOrigin(self.location.origin);
let cachedAgent: { parent: string | null; script: string } | undefined;

/**
 * The agent for this origin's pages (inject.ts): they run only in a frame the boot page put them in, one a page of
 * this origin made, or one the recorded parent opened directly. With it, the responder that hands the app's companion
 * origin its bundle.
 */
function agent(parent: string | null): string {
  if (cachedAgent?.parent !== parent) {
    cachedAgent = { parent, script: agentScript(parent, COMPANION_ORIGIN) };
  }
  return cachedAgent.script;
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
 * origin: an unsigned bundle from a URL (boot.ts, appos:load-url), which must be from a URL this origin is for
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
          await migrateRangeCache(head).catch(() => {});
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
  console.error(`[appos] ${record.path} doesn't match the app's verified bundle; dropping the stored bundle`);
  await clearBundle(database);
  verifying = undefined;
  rangedCopy = undefined;
  return "tampered";
}

let remote: { meta: OriginMeta; app: RemoteMeta | undefined } | undefined;
/**
 * An app from a URL (workers/dashboard/src/lib/remote.ts), if this origin is one: its stored URL and the recorded parent must hash to this
 * origin's label (no salt). Checked once per META snapshot (servedMeta).
 */
async function remoteApp(meta: OriginMeta): Promise<RemoteMeta | undefined> {
  if (remote?.meta !== meta) {
    const r = meta.remote;
    const parent = meta.parent;
    const ok = r && LABEL && parent && LABEL === (await labelIn(r.base, parent).catch(() => ""));
    remote = { meta, app: ok ? r : undefined };
  }
  return remote.app;
}

// --- Range-loaded bundles (workers/dashboard/src/lib/swbn/range.ts): a signed .swbn at a URL,
// read a file at a time. The host is never trusted: the head was verified
// like an install (boot.ts), its signatures are checked again here, and every
// byte is checked against the signed list before the page gets it.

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

let rechecking: Promise<void> | undefined;
/**
 * Offline-first DID key-revocation re-check: runs in event.waitUntil on navigations so opening an app never waits on
 * did.json (both direct opens and boot.html opens). Offline or slow answers keep the cached copy; a DID document that
 * no longer lists the signing key drops the stored bundle for the next open.
 */
function maybeRecheck(checked: RangeMeta, waitUntil: (p: Promise<unknown>) => void) {
  const { identity } = checked;
  if (rechecking || identity.method === "key" || !self.navigator.onLine) return;
  const age = Date.now() - identity.verifiedAt;
  if (age >= 0 && age < KEYS_RECHECK_MS) return;
  // The build it serves: rangeApp has just set `ranged` to this record's. One without appos.build is build 0.
  const build = ranged?.hash === checked.hash ? (ranged.bundle.head.list.build ?? 0) : undefined;
  const job = (async () => {
    const database = await getDb();
    if (!(await labelFor(identity.id, await readOriginMeta(database)))) return;
    // Stops the copies still on screen once the stored build goes. Never interrupts a boot or a new build.
    const stop = async () => {
      ranged = null;
      const pages = await self.clients.matchAll({ type: "window" });
      if ((await readOriginMeta(database)).range) return;
      await Promise.allSettled(pages.filter((p) => !new URL(p.url).pathname.startsWith(RESERVED_PREFIX)).map((p) => p.navigate(OPEN_PATH)));
    };
    try {
      const next = await checkIdentity(identity.id, identity.signers, { previous: identity });
      // A floor the DID document raised (identity.ts buildFloorFromDidDocument), kept in the copy's own record as the
      // boot page keeps it (boot.ts keepFloor): a running build below it stops until the app updates.
      await keepFloor((f) => raiseFloor(database, f), next, build === undefined ? undefined : { build });
      await writeIdentity(database, checked, next);
    } catch (error) {
      // A confirmed removal stops it too.
      const stops = error instanceof IdentityError || (error as { code?: unknown } | null)?.code === "below-floor";
      if (stops && (await clearBundle(database, checked))) await stop();
    }
  })()
    .catch(() => {})
    .finally(() => {
      rechecking = undefined;
    });
  rechecking = job;
  waitUntil(job);
}

let ranged: { hash: string; url: string; bundle: RangeBundle } | null | undefined;
/**
 * The signed bundle this origin holds (URL-hosted or installed whole), its stored head checked again
 * (signatures, label, identity). Read again on every navigation, so a new
 * version the boot page stored is picked up by the next page.
 */
async function rangeApp(
  database: IDBDatabase,
  navigate: boolean,
  origin: OriginMeta,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<RangeBundle | undefined> {
  if (ranged !== undefined && !navigate) return ranged?.bundle;
  const meta = origin.range;
  if (!meta || !LABEL) {
    ranged = null;
    return undefined;
  }
  // The deadline gates opens. A page already running can still read its verified files after this worker restarts.
  if (navigate && !canOpenCached(meta.identity.id, meta.identity)) return undefined;
  // The same build opened from another address (or installed whole since) reads from where it is now.
  if (ranged?.hash === meta.hash && ranged.url === meta.url && ranged.bundle.head.signed.webBundleId === meta.identity.id) {
    if (navigate && waitUntil) maybeRecheck(meta, waitUntil);
    return ranged.bundle;
  }
  try {
    // A bundle signed without a file list is kept whole: its list and its files come from that.
    const swbn = meta.url ? undefined : await readBundleBytes(database, meta.bundleHash);
    if (!(await labelFor(meta.identity.id, origin))) throw new Error(`${meta.identity.id} does not run on this origin.`);
    const head = await verifyStoredHead(meta.block, meta.identity, swbn);
    const source = meta.url
      ? tellingGone(sourceFor(checkedBundleUrl(meta.url), meta.hash))
      : swbn
        ? new KeptSource(undefined, [{ start: 0, bytes: swbn }])
        : localOnlySource(meta.hash);
    // Before it is served: a build installed whole has its files only in the cache (localOnlySource).
    await migrateRangeCache(head).catch(() => {});
    const bundle = new RangeBundle(source, head, cacheStorageBytes(), meta.url ? bundleBatch(checkedBundleUrl(meta.url)) : undefined);
    ranged = { hash: meta.hash, url: meta.url, bundle };
    void keepOnly(head).catch(() => {});
    if (navigate && waitUntil) maybeRecheck(meta, waitUntil);
  } catch (error) {
    console.error("[appos] stored range head failed verification", error);
    ranged = null;
  }
  return ranged?.bundle;
}

/** Serves a file of a range-loaded bundle. HTML documents are checked whole, then get the log/location agent. */
async function serveRange(
  bundle: RangeBundle,
  request: Request,
  url: URL,
  parent: string | null,
  waitUntil?: WaitUntil,
): Promise<Response> {
  const navigate = request.mode === "navigate";
  const entry: FileEntry | undefined = bundle.find(url.pathname, navigate);
  if (!entry) return text(404, "Not found in bundle");
  const type = Object.entries(entry.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  try {
    if (isDocument(type)) {
      if (waitUntil) waitUntil(bundle.warmCachedStartup().catch(() => {}));
      return await serve({ path: entry.path, status: entry.status, headers: entry.headers, body: await bundle.file(entry, waitUntil) }, null, parent);
    }
    // The first bytes it needs, read (or found in the cache) before the answer starts: a file that can't be read now
    // fails here, with a status and a reason, not as a broken stream.
    const rangeHeader = request.headers.get("range");
    const range = entry.status === 200 ? parseRangeHeader(rangeHeader, entry.length) : undefined;
    const start = range && range !== "unsatisfiable" ? range.start : 0;
    if (entry.table) {
      if (entry.length === 0) return bundle.respond(entry, rangeHeader);
      // The table and the first chunk go into the answer as checked here: each is read and hashed once.
      const table = await bundle.table(entry, waitUntil);
      const index = Math.floor(start / CHUNK_SIZE);
      return bundle.respond(entry, rangeHeader, undefined, { table, index, bytes: await bundle.chunk(entry, table, index, waitUntil) }, waitUntil);
    }
    // A script the boot page put in as this origin's own response (range.ts primeScripts): that entry, its bytes checked,
    // so the browser's compiled code for it is used again.
    if (!rangeHeader && isScript(entry)) {
      const hit = await cachedScript(request.url, entry).catch(() => undefined);
      if (hit) return hit;
    }
    const bytes = entry.length > 0 ? await bundle.file(entry, waitUntil) : new Uint8Array(0);
    return bundle.respond(entry, rangeHeader, bytes, undefined, waitUntil);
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
 * Serves a path of an app from a URL: the same path on its server, read straight from it (fetchOnAppServer: CORS, so
 * the server must send Access-Control-Allow-Origin: *; AUI-889, no proxy). HTML documents get the log/location agent.
 */
async function serveRemote(app: RemoteMeta, url: URL, parent: string | null): Promise<Response> {
  const upstream = new URL(url.pathname + url.search, app.base);
  let res: Response;
  try {
    res = await fetchOnAppServer(app.base, upstream);
  } catch (error) {
    return text(502, `appOS: ${error instanceof Error ? error.message : String(error)}`);
  }
  const status = res.status;
  const type = res.headers.get("content-type") ?? "application/octet-stream";
  const headers = { "content-type": type, "x-content-type-options": "nosniff" };
  if (NULL_BODY.has(status)) return new Response(null, { status, headers });
  if (isDocument(type)) {
    return new Response(withAgent(await res.text(), type, agent(parent)), { status, headers });
  }
  return new Response(res.body, { status, headers });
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
async function serve(record: StoredResponse, range: string | null, parent: string | null): Promise<Response> {
  const type = Object.entries(record.headers).find(
    ([k]) => k.toLowerCase() === "content-type",
  )?.[1];
  if (!type || !isDocument(type) || NULL_BODY.has(record.status)) {
    return toResponse(record, range);
  }
  // An external script: the page's own CSP may refuse inline ones, but takes its own origin's.
  const html = withAgent(new TextDecoder().decode(record.body), type, APP_ORIGIN ? `<script src="${COMPANION_RELAY}"></script>` : agent(parent));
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


let serverRoutes: { hash: string; match: ((path: string) => unknown)[] } | undefined;
let pendingRoutes: { hash: string; promise: Promise<((path: string) => unknown)[]> } | undefined;
/** The verified bundle's appos.server routes, as matchers ([] without a server). */
async function routesOf(database: IDBDatabase): Promise<((path: string) => unknown)[]> {
  const meta = await servedMeta(database, false);
  const bundle = await rangeApp(database, false, meta);
  if (bundle && ranged) {
    const hash = ranged.hash;
    if (serverRoutes?.hash === hash) return serverRoutes.match;
    if (pendingRoutes?.hash === hash) return pendingRoutes.promise;
    const promise = rangeManifest(bundle)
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
  const verified = await verifiedBundle(database, meta);
  if (!verified) return [];
  const hash = verified.bundleHash;
  if (serverRoutes?.hash === hash) return serverRoutes.match;
  if (pendingRoutes?.hash === hash) return pendingRoutes.promise;
  const read = async (path: string) => {
    const record = await verifiedLookup(database, meta, path, false);
    return record && record !== "tampered" ? new TextDecoder().decode(record.body) : undefined;
  };
  const promise = findManifestAsync(read, verified.primaryPath)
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
    const meta = await servedMeta(database, false);
    const bundle = await rangeApp(database, false, meta);
    if (bundle) return !!bundle.find(path, false);
    // Only whether a file is there: serveApp checks the row itself, and refuses one changed since the bundle was verified.
    if (!(await verifiedBundle(database, meta))) return false;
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

// The boot page (self-contained: its script and style are inline) and appos-ui's fonts are served cache-first, then
// the page is refreshed in the background, so opening an app never waits on the network for them.
const BOOT_CACHE = "appos-boot";

/** Fetches boot.html and drops anything else the cache holds but the fonts. */
async function refreshBoot(): Promise<void> {
  const cache = await caches.open(BOOT_CACHE);
  const page = await fetch(BOOT_PATH, { cache: "no-cache" });
  if (!page.ok) return;
  await cache.put(BOOT_PATH, page);
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    // appos-ui's fonts (workers/sandbox/vite.config.ts) stay once a page has needed them: they never change under one name.
    if (path !== BOOT_PATH && !path.startsWith(FONTS_PREFIX)) await cache.delete(request);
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
    // Fonts never change under one name; only the page needs revalidating.
    if (path === BOOT_PATH) event.waitUntil(refreshBoot().catch(() => {}));
    return hit;
  }
  const res = await fetch(event.request);
  if (res.status === 200 && event.request.method === "GET") event.waitUntil(cache.put(path, res.clone()).catch(() => {}));
  return res;
}

self.addEventListener("install", () => {
  void self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
  // Populate the boot cache in the background without blocking install or activate on a cold origin.
  // A companion origin has no boot page; it keeps companion.ts's page for offline opens (companionPage).
  if (!APP_ORIGIN) void refreshBoot().catch(() => {});
  else void keepCompanionPages().catch(() => {});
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
    event.respondWith(quickOpen(event, url));
    return;
  }
  if (url.pathname === PROOF_PATH) {
    event.respondWith(originProof());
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
        .catch(() => text(503, "appOS couldn't load this sandbox page. Try again.")),
    );
    return;
  }

  // A GET goes to the app's server only when the app has server routes and the bundle has no file at its path.
  // Static bundle files always win over server routes, so an in-memory range bundle match bypasses routesOf() immediately.
  const toServer = async () => {
    if (served && ranged?.bundle?.find(url.pathname, false)) return false;
    return (await forServer(url)) && !(await inBundle(url.pathname));
  };
  event.respondWith(maybeServer ? toServer().then((yes) => (yes ? relayToPage(event) : serveApp(event, url))) : serveApp(event, url));
});

/**
 * A parent's quick open (workers/dashboard/src/lib/sandbox.ts), with no boot page: OPEN_PATH?bundle=<the build the
 * boot page last told it this origin serves>&path=<a page>. The page opens only if this origin serves that build, as
 * its signed list says (or an unsigned bundle's bytes, or an app from a URL's address), never as a stored record says:
 * the app writes those, and could keep the build it is running when the parent has moved on, or another app's. Else
 * answer appos:empty here, even offline, so the parent boots the app with its own records (boot.ts).
 */
/**
 * The META snapshots quick opens checked, by navigation (resultingClientId, which a same-origin redirect keeps), for the
 * page each redirect opens (takeQuickOpen): that page is served from what was checked, so the app's code can't rewrite
 * META between the check and the serve, nor have another frame's navigation to the same path take the snapshot first.
 */
const quickOpened = new Map<string, { targetPath: string; at: number; meta: OriginMeta }>();
const QUICK_OPEN_MS = 1500;

/** The snapshot quickOpen checked for this navigation, once, if it is that quick open's redirect target. */
function takeQuickOpen(event: FetchEvent, url: URL): OriginMeta | undefined {
  const handed = event.resultingClientId ? quickOpened.get(event.resultingClientId) : undefined;
  if (handed) quickOpened.delete(event.resultingClientId);
  return handed && handed.targetPath === url.pathname && Date.now() - handed.at < QUICK_OPEN_MS ? handed.meta : undefined;
}

async function quickOpen(event: FetchEvent, url: URL): Promise<Response> {
  const path = appPath(url.searchParams.get("path"));
  const want = url.searchParams.get("bundle");
  try {
    if (path && want) {
      const database = await getDb();
      // The old origin's data hasn't come over yet and a try is due (move.ts): the long way, whose boot page tries it and
      // records a failure, so its own open of the app here goes through. Offline it wouldn't try.
      if (movedFrom(self.location.origin) && navigator.onLine && (await moveDue(database))) throw new Error("move due");
      const meta = await readOriginMeta(database);
      if (want === (await servedBuild(database, meta, url.searchParams.getAll("key")))) {
        const target = new URL(path, self.location.origin);
        const now = Date.now();
        for (const [id, q] of quickOpened) if (now - q.at >= QUICK_OPEN_MS) quickOpened.delete(id);
        if (event.resultingClientId) quickOpened.set(event.resultingClientId, { targetPath: target.pathname, at: now, meta });
        served = meta;
        const waitUntil: WaitUntil = (p) => event.waitUntil(p);
        const entry = ranged?.bundle.find(target.pathname, true);
        if (entry && !entry.table) waitUntil(ranged!.bundle.file(entry, waitUntil).catch(() => {}));
        if (ranged) waitUntil(ranged.bundle.warmCachedStartup().catch(() => {}));
        waitUntil(routesOf(database).catch(() => {}));
        return Response.redirect(target.href, 302);
      }
    }
  } catch {
    // Unreadable: the long way.
  }
  return new Response('<!doctype html><script>if(parent!==window)parent.postMessage({type:"appos:empty"},"*")</script>', {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

/**
 * The build this origin serves now (boot.ts's Loaded.bundleHash), checked as serveApp checks it before serving it, and
 * a signed one also against `keys`, the parent's (AUI-888): what this origin stores, the identity its head is checked
 * against included, is the app's code's to write, and a head it signed itself must not open as the publisher's build.
 */
async function servedBuild(database: IDBDatabase, meta: OriginMeta, keys: string[]): Promise<string | undefined> {
  const app = await remoteApp(meta);
  if (app) return `remote:${app.base}`;
  const bundle = await rangeApp(database, true, meta);
  if (bundle) return bundle.head.signed.signatures.some((sig) => keys.includes(formatKey(sig.key))) ? hex(bundle.head.list.wbn) : undefined;
  return (await verifiedBundle(database, meta))?.bundleHash;
}

/** An app file: the bundle's, or its remote server's. */
async function serveApp(event: FetchEvent, url: URL): Promise<Response> {
    try {
      const database = await getDb();
      const navigate = event.request.mode === "navigate";
      const handed = navigate && !APP_ORIGIN ? takeQuickOpen(event, url) : undefined;
      const meta = handed ? (served = handed) : await servedMeta(database, navigate);
      const parent = meta.parent ?? null;
      // A companion origin's storage is open to the code it runs: it serves only the bundle the app sent (verifiedBundle).
      const app = APP_ORIGIN ? undefined : await remoteApp(meta);
      if (app) return await serveRemote(app, url, parent);
      // Keeping the worker alive must never fail a read: past the event's end waitUntil throws (a stream's body takes its
      // own while the event is live, RangeBundle.stream), and the work runs on regardless.
      const waitUntil: WaitUntil = (p) => {
        try {
          event.waitUntil(p);
        } catch {}
      };
      const bundle = APP_ORIGIN ? (await verifiedBundle(database, meta))?.range : await rangeApp(database, navigate, meta, waitUntil);
      if (navigate && !APP_ORIGIN) waitUntil(routesOf(database).catch(() => {}));
      if (bundle) return await serveRange(bundle, event.request, url, parent, waitUntil);
      // A companion's navigation is a page of the bundle by its own path, never the app's page in its place.
      const range = navigate ? null : event.request.headers.get("range");
      const record = await verifiedLookup(database, meta, url.pathname, navigate && !APP_ORIGIN, range !== null);
      if (record && record !== "tampered") return await serve(record, range, parent);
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
    const meta = await servedMeta(database, false);
    const range = meta.range;
    const ranged = range && (await rangeApp(database, false, meta));
    if (range && ranged) {
      if (!(await rangeCompanionPages(ranged)).length) return none();
      if (!range.url) return text(404, "appOS: companion pages require a URL-served bundle.");
      const { block, ...meta } = range;
      const record: CompanionBundle = { kind: "range", meta };
      const headers = { "x-appos-companion": encodeURIComponent(JSON.stringify(record)), "cache-control": "no-store" };
      if (url.searchParams.get("have") === range.hash || url.searchParams.has("record")) return new Response(null, { status: 204, headers });
      return new Response(block as BodyInit, { headers: { ...headers, "content-type": "application/octet-stream" } });
    }
    const verified = await verifiedBundle(database, meta);
    if (!verified) return text(404, "appOS: this app has no verified bundle to share.");
    // An app that names no companion page hands its bundle to nobody: nothing runs on its companion origin.
    if (!verified.companion.length) return none();
    const headers = { "x-appos-companion": encodeURIComponent(JSON.stringify(verified.record)), "cache-control": "no-store" };
    if (url.searchParams.get("have") === verified.bundleHash || url.searchParams.has("record")) return new Response(null, { status: 204, headers });
    const bytes = await readBundleBytes(database, verified.bundleHash);
    if (!bytes) return text(404, "appOS: this app has no verified bundle to share.");
    return new Response(bytes as BodyInit, { headers: { ...headers, "content-type": "application/octet-stream" } });
  } catch (error) {
    return text(500, `appOS sandbox error: ${error}`);
  }
}

const COMPANION_CACHE = "appos-companion";
/** The sandbox's page (the server's "no app here" page, which runs companion.ts on a companion origin). */
const COMPANION_PAGE = "/index.html";

/**
 * On a companion origin, companion.ts's page and its scripts: from the network, and offline from the copy kept here,
 * only while it is still what this sandbox build shipped (cachedBootFile; this origin's code can write the cache). So
 * an app opened offline (its own origin serves it from what it keeps) still gets its companion pages.
 */
async function companionPage(event: FetchEvent, path: string): Promise<Response> {
  const cache = await caches.open(COMPANION_CACHE);
  let res: Response;
  try {
    res = await fetch(event.request);
  } catch (error) {
    const hit = await cachedBootFile(cache, path);
    if (hit) return hit;
    throw error;
  }
  event.waitUntil(keepCompanionCopy(cache, path, res.clone()).catch(() => {}));
  return res;
}

/** Keeps `res` as the copy of `path` if it is what this build shipped (BOOT_DIGESTS). */
async function keepCompanionCopy(cache: Cache, path: string, res: Response): Promise<void> {
  const expected = BOOT_DIGESTS[path];
  if (res.status !== 200 || !expected) return;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if ((await sha256Hex(bytes)) === expected) await cache.put(path, new Response(bytes, res));
}

/**
 * As this worker starts on a companion origin: the first page there came from the network before it ran. Once this
 * build's copies are all kept, any other build's go (asset names change with each build, so nothing asks for them again).
 */
async function keepCompanionPages(): Promise<void> {
  const cache = await caches.open(COMPANION_CACHE);
  const paths = new Set([COMPANION_PAGE, ...Object.keys(BOOT_DIGESTS).filter((p) => p.startsWith(ASSETS_PREFIX))]);
  await Promise.all([...paths].map(async (path) => keepCompanionCopy(cache, path, await fetch(path, { cache: "no-cache" }))));
  for (const path of paths) if (!(await cache.match(path))) return;
  for (const request of await cache.keys()) if (!paths.has(new URL(request.url).pathname)) await cache.delete(request);
}

/** Navigations companion.ts let through, each once, by the nonce in their COMPANION_PARAM: the bundle hash the app sent. */
const allowed = new Map<string, string>();

self.addEventListener("message", (event) => {
  const data = event.data as { type?: unknown; nonce?: unknown; bundleHash?: unknown; hash?: unknown; parts?: unknown } | null;
  if (!APP_ORIGIN && data?.type === "appos:warm-range" && typeof data.hash === "string") {
    if (!(event.source && "type" in event.source && event.source.type === "window")) return;
    const hash = data.hash;
    const parts = seedParts(data.parts);
    const port = event.ports[0];
    event.waitUntil(
      (async () => {
        try {
          const database = await getDb();
          const meta = await servedMeta(database, true);
          if (meta.range?.hash !== hash) {
            port?.postMessage(false);
            return;
          }
          // A new build the boot page just stored: read again, so the scripts it puts in are this build's (primeScripts).
          const bundle = await rangeApp(database, ranged?.hash !== hash, meta);
          if (!bundle || ranged?.hash !== hash) {
            port?.postMessage(false);
            return;
          }
          const persist = await bundle.warmFromParts(parts);
          void routesOf(database).catch(() => {});
          port?.postMessage(true);
          await persist();
        } catch {
          port?.postMessage(false);
        }
      })(),
    );
    return;
  }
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
  if (request.mode !== "navigate") return event.respondWith(serveApp(event, url));
  const nonce = url.searchParams.get(COMPANION_PARAM);
  const bundleHash = nonce ? allowed.get(nonce) : undefined;
  if (own && (!nonce || !bundleHash)) return event.respondWith(companionPage(event, COMPANION_PAGE));
  if (!own || !nonce || !bundleHash) return;
  allowed.delete(nonce);
  pinned = bundleHash;
  event.respondWith(
    (async () => {
      const database = await getDb();
      const verified = await verifiedBundle(database, await servedMeta(database, true));
      // Not the app's bundle (now dropped): companion.ts gets it again.
      if (!verified) return fetch(request);
      if (!verified.companion.includes(url.pathname)) return text(403, `appOS: ${url.pathname} isn't a page this app opens on its companion origin (appos.companion).`);
      return serveApp(event, url);
    })(),
  );
}
