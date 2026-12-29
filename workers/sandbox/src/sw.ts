/// <reference lib="webworker" />
import { ASSETS_PREFIX, BOOT_PATH, COMPANION_PARAM, COMPANION_PATH, COMPANION_RELAY, FONTS_PREFIX, HANDED_PREFIX, OPEN_PATH, PROOF_PATH, RESERVED_PREFIX, companionApp, companionOrigin, originLabel } from "./config";
import { agentSource, companionRelayScript, withAgent } from "./inject.ts";
import {
  bundleDigests,
  clearBundle,
  forgetRangeHash,
  lookup,
  matchesBundle,
  noteStreamEnded,
  openStore,
  parseBundle,
  raiseFloor,
  readOriginMeta,
  readRangeBefore,
  readBundleBytes,
  takeStreamEnded,
  toResponse,
  writeIdentity,
  type CompanionBundle,
  type OriginMeta,
  type RangeMeta,
  type RemoteMeta,
  type StoredResponse,
} from "./store";
import { verifyStoredHead } from "../../../packages/app-bundle/src/swbn/verify";
import { formatKey } from "../../../packages/app-bundle/src/swbn/keys";
import { BundleRangeError, HttpRangeSource, keptParts, NULL_BODY, outage, parseHead, RangeBundle, rangeHash, rangeManifest, type FileEntry, type RangeSource, type WaitUntil } from "../../../packages/app-bundle/src/swbn/range";
import { hex, sha256Hex, sha512Hex } from "../../../packages/app-bundle/src/swbn/digest";
import { platformFields } from "../../../packages/app-bundle/src/swbn/platform-key.ts";
import { bundleBatch, cachedScript, cacheStorageBytes, checkedBundleUrl, isScript, keepOnly, migrateRangeCache } from "./range";
import { canOpenCached, checkIdentity, IdentityError, KEYS_RECHECK_MS, labelIn, labelOnChain } from "../../../packages/app-bundle/src/swbn/identity";
import { fetchOnAppServer } from "../../dashboard/src/lib/remote";
import { findManifestAsync, findWbnManifest, type ManifestJson } from "../../../packages/app-bundle/src/swbn/boot-manifest";
import { parseCompanion, parseServer } from "../../../packages/app-bundle/src/swbn/manifest";
import { compile } from "../../../packages/sdk/src/next/routes";
import { appPath } from "./app-path";
import { dispositionName, type SavedFile } from "./downloads";
import { keepFloor } from "./floor";
import type { EmptyMessage, EmptyReason } from "../../dashboard/src/lib/empty-reason";
import { AI_GATEWAY_HOST } from "../../../packages/protocol/src/ai-gateway";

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
    if (!LABEL || !meta.bound || !meta.chain || !(await labelOnChain(LABEL, meta.bound, meta.chain))) return none();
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
    cachedAgent = { parent, script: agentSource(parent, COMPANION_ORIGIN) };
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

// --- Range-loaded bundles (packages/app-bundle/src/swbn/range.ts): a signed bundle at a URL,
// read a file at a time. The host is never trusted: the head was verified
// like an install (boot.ts), its signatures are checked again here, and every
// byte is checked against the signed head before the page gets it.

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
 * shell moves the app to its feed's newest (workers/dashboard/src/runtime/sandbox/sandbox.ts), as an open session two builds behind needs.
 */
function tellingGone(source: RangeSource): RangeSource {
  return {
    read: (start, end) =>
      source.read(start, end).catch(async (error: unknown) => {
        if (error instanceof BundleRangeError && error.code === "gone") {
          for (const client of await self.clients.matchAll({ type: "window" })) client.postMessage({ type: "alto:gone" });
        }
        throw error;
      }),
  };
}

/**
 * RangeSource for signed bundles installed whole (url === ""): every file is in ByteCache. A miss
 * (the app cleared its caches, or the browser stopped keeping them: range.ts keeping) makes the next open ask the parent
 * for the bundle again (forgetRangeHash), and read it from the cache as it is then.
 */
const localOnlySource = (hash: string): RangeSource => ({
  read: async () => {
    if (ranged?.hash === hash) ranged = undefined;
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
  // The build it serves: rangeApp has just set `ranged` to this record's. One without alto.build is build 0.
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
      const next = await checkIdentity(identity.id, identity.signers);
      // A floor the DID document raised (identity.ts buildFloorFromDidDocument), kept in the copy's own record as the
      // boot page keeps it (floor.ts keepFloor): a running build below it stops until the app updates.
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
  if (ranged?.hash === meta.hash && ranged.url === meta.url && ranged.bundle.head.signed.did === meta.identity.id) {
    if (navigate && waitUntil) maybeRecheck(meta, waitUntil);
    return ranged.bundle;
  }
  try {
    if (!(await labelFor(meta.identity.id, origin))) throw new Error(`${meta.identity.id} does not run on this origin.`);
    const head = await verifyStoredHead(meta.block, meta.identity);
    const source = meta.url ? tellingGone(sourceFor(checkedBundleUrl(meta.url), meta.hash)) : localOnlySource(meta.hash);
    await migrateRangeCache().catch(() => {});
    const bundle = new RangeBundle(source, head, cacheStorageBytes(), meta.url ? bundleBatch(checkedBundleUrl(meta.url)) : undefined);
    ranged = { hash: meta.hash, url: meta.url, bundle };
    void keepOnly(head).catch(() => {});
    if (navigate && waitUntil) maybeRecheck(meta, waitUntil);
  } catch (error) {
    console.error("[alto] stored range head failed verification", error);
    ranged = null;
  }
  return ranged?.bundle;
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

/** Who asks for a file: a fetch event, or a page that saves one (saveFile). */
type Asker = Pick<FetchEvent, "request" | "clientId" | "resultingClientId" | "waitUntil">;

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

/**
 * Serves a path of an app from a URL: the same path on its server, read straight from it (fetchOnAppServer: CORS, so
 * the server must send Access-Control-Allow-Origin: *; AUI-889, no proxy). HTML documents get the log/location agent,
 * unless `save`d.
 */
async function serveRemote(app: RemoteMeta, url: URL, parent: string | null, save = false): Promise<Response> {
  const upstream = new URL(url.pathname + url.search, app.base);
  let res: Response;
  try {
    res = await fetchOnAppServer(app.base, upstream);
  } catch (error) {
    return text(502, `Alto: ${error instanceof Error ? error.message : String(error)}`);
  }
  const status = res.status;
  const type = res.headers.get("content-type") ?? "application/octet-stream";
  const headers = { "content-type": type, "x-content-type-options": "nosniff" };
  if (NULL_BODY.has(status)) return new Response(null, { status, headers });
  if (!save && isDocument(type)) {
    const page = withAgent(await res.text(), type, headers, { source: agent(parent) });
    return new Response(page.html, { status, headers: page.headers });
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
  // The app's own Content-Security-Policy headers are kept, each letting the agent's one script run (withAgent).
  const page = withAgent(new TextDecoder().decode(record.body), type, record.headers, APP_ORIGIN ? { src: COMPANION_RELAY } : { source: agent(parent) });
  return new Response(page.html, { status: record.status, headers: page.headers });
}

function text(status: number, body: string) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

// --- alto.server: requests for the app's server go to its page


let serverRoutes: { hash: string; match: ((path: string) => unknown)[] } | undefined;
let pendingRoutes: { hash: string; promise: Promise<((path: string) => unknown)[]> } | undefined;
/** The verified bundle's alto.server routes, as matchers ([] without a server). */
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
 * Hands a request to the page that made it (packages/sdk/src/next/page.ts):
 * it sends route handler requests to the app's server Worker through the backend
 * handle, or runs the server module itself, and model calls to the shell's AI.
 * The response streams back over a MessagePort.
 */
async function relayToPage(event: Asker): Promise<Response> {
  const request = event.request;
  const client = event.clientId ? await self.clients.get(event.clientId) : undefined;
  if (!client || client.type !== "window") return text(503, "Alto: only the app's page can reach its server.");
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
    const timer = setTimeout(() => finish(text(504, "Alto: the app's page did not answer.")), 60_000);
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
        else finish(text(502, `Alto: ${m.message}`));
        port1.close();
      }
    };
    client.postMessage(
      { type: "alto:server-fetch", url: request.url, method: request.method, headers: [...request.headers], body },
      body ? [port2, body] : [port2],
    );
  });
}

// The boot page (self-contained: its script and style are inline) and alto-ui's fonts are served cache-first, then
// the page is refreshed in the background, so opening an app never waits on the network for them.
const BOOT_CACHE = "appos-boot"; // stored under its name from before the Alto rename, so it stays

/** Fetches boot.html and drops anything else the cache holds but the fonts. */
async function refreshBoot(): Promise<void> {
  const cache = await caches.open(BOOT_CACHE);
  const page = await fetch(BOOT_PATH, { cache: "no-cache" });
  if (!page.ok) return;
  await cache.put(BOOT_PATH, page);
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    // alto-ui's fonts (workers/sandbox/vite.config.ts) stay once a page has needed them: they never change under one name.
    if (path !== BOOT_PATH && !path.startsWith(FONTS_PREFIX)) await cache.delete(request);
  }
}

declare const __ALTO_BOOT_DIGESTS__: Record<string, string> | undefined;
/** Each boot file's SHA-256, from this sandbox build (vite.sw.config.ts); none when built without it. */
const BOOT_DIGESTS: Record<string, string> = typeof __ALTO_BOOT_DIGESTS__ === "undefined" ? {} : __ALTO_BOOT_DIGESTS__;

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
  // An app with alto.server: its route handlers (any method) and its model calls go to its page.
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

  const answer = maybeServer ? toServer(url).then((yes) => (yes ? relayToPage(event) : serveApp(event, url))) : serveApp(event, url).then(asFile);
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
 * A navigation to a file of no known type (application/octet-stream): every browser saves one, but WebKit takes that
 * type for HTML when it comes from here, and shows the file as text in the app's place. A type it has no name for it saves.
 */
function asFile(res: Response): Response {
  if (!/^application\/octet-stream\b/i.test(res.headers.get("content-type") ?? "")) return res;
  const headers = new Headers(res.headers);
  headers.set("content-type", "application/x-download");
  return new Response(res.body, { status: res.status, headers });
}

/**
 * A GET goes to the app's server only when the app has server routes and the bundle has no file at its path. Static
 * bundle files always win over server routes, so an in-memory range bundle match bypasses routesOf() immediately.
 */
async function toServer(url: URL): Promise<boolean> {
  if (served && ranged?.bundle?.find(url.pathname, false)) return false;
  return (await forServer(url)) && !(await inBundle(url.pathname));
}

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
  return new Response(file.blob, { headers: { "content-type": type, "content-disposition": name ? `attachment; filename*=UTF-8''${name}` : "attachment", "x-content-type-options": "nosniff" } });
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
      return { blob: await res.blob(), name: dispositionName(res.headers.get("content-disposition")) };
    }
    void res.body?.cancel().catch(() => {});
    const next: URL | null = URL.parse(to, url);
    if (!next || !/^https?:$/.test(next.protocol)) return { error: "it redirects to no web address" };
    url = next;
  }
  return { error: "it redirects too many times" };
}

/**
 * A parent's quick open (workers/dashboard/src/runtime/sandbox/sandbox.ts), with no boot page: OPEN_PATH?bundle=<the build the
 * boot page last told it this origin serves>&path=<a page>. The page opens only if this origin serves that build, as
 * its signed head says (or an unsigned bundle's bytes, or an app from a URL's address), never as a stored record says:
 * the app writes those, and could keep the build it is running when the parent has moved on, or another app's. Else
 * answer alto:empty here, even offline, so the parent boots the app with its own records (boot.ts).
 */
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

async function quickOpen(event: FetchEvent, url: URL): Promise<Response> {
  let reason: EmptyReason;
  const path = appPath(url.searchParams.get("path"));
  const want = url.searchParams.get("bundle");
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
      if ((await remoteApp(meta)) || (await rangeApp(database, true, meta)) || (await verifiedBundle(database, meta))) reason = "other-build";
      else reason = meta.range || meta.urlBundle ? "unverified" : "none";
    } else reason = "unreadable";
  } catch {
    reason = "unreadable";
  }
  return emptyPage(reason);
}

/** The page that tells a parent to boot the app the long way, and why (empty-reason.ts); opened by itself, it says what index.html does. */
function emptyPage(reason: EmptyReason): Response {
  const message = JSON.stringify({ type: "alto:empty", reason } satisfies EmptyMessage);
  return new Response(
    `<!doctype html><title>Alto sandbox</title><body><script>if(parent!==window)parent.postMessage(${message},"*");else document.body.textContent="No app is loaded in this sandbox. Open one from Alto."</script>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
  );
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
      const bundle = APP_ORIGIN ? (await verifiedBundle(database, meta))?.range : await rangeApp(database, navigate, meta, waitUntil);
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
    const ranged = range && (await rangeApp(database, false, meta));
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

const COMPANION_CACHE = "appos-companion"; // stored under its name from before the Alto rename, so it stays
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
      saveFile(event, event.source.id, data.url).then(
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
      (async () => {
        let streaming: Promise<number> | undefined;
        try {
          const database = await getDb();
          const meta = await servedMeta(database, true);
          if (meta.range?.hash !== hash) {
            port?.postMessage(false);
            return;
          }
          // A new build the boot page just stored: read again, so the scripts it puts in are this build's (primeScripts).
          const bundle = await rangeApp(database, true, meta);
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
      })(),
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
      if (!verified.companion.includes(url.pathname)) return text(403, `Alto: ${url.pathname} isn't a page this app opens on its companion origin (alto.companion).`);
      return serveApp(event, url);
    })(),
  );
}
