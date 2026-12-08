import { Bundle } from "wbn";
import type { VerifiedIdentity } from "../../src/lib/swbn/identity";
import { parseRangeHeader } from "../../src/lib/swbn/range";

/** One HTTP response from a bundle, keyed by its URL path. */
export interface StoredResponse {
  path: string;
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

export interface BundleMeta {
  /** SHA-256 of the .swbn the parent sent (the parent's cache key). */
  hash: string;
  /** SHA-512 of the inner .wbn, hex: the key of the stored .swbn in BUNDLES. */
  bundleHash: string;
  primaryPath: string;
  /** The manifest version, "0" if none. */
  version: string;
  /** appos.build, if the bundle has one. */
  build?: number;
  /** Who signed the stored bundle, checked against this origin's label. */
  identity: VerifiedIdentity;
}

/**
 * The highest release this origin has run, kept across updates (see
 * src/lib/swbn/release.ts). Stores from before builds have only a version.
 */
export interface Highest {
  version?: string;
  build?: number;
}

export interface ParsedBundle {
  primaryPath: string;
  records: StoredResponse[];
}

const DB_NAME = "appos-sandbox";
const RESPONSES = "responses";
const META = "meta";
/** Signed bundles (.swbn bytes) keyed by the SHA-512 of their inner .wbn. */
const BUNDLES = "bundles";
const META_KEY = "current";
const HIGHEST_KEY = "highest";
/** An app from a URL: { base } (src/lib/remote.ts). Never alongside a bundle. */
const REMOTE_KEY = "remote";

/** An unsigned bundle from the parent's own URL (appos:load-url). Never alongside a signed one. */
const URL_BUNDLE_KEY = "url-bundle";
/** A signed bundle read by ranges from its URL (appos:load-range, swbn/range.ts). Never alongside another kind. */
const RANGE_KEY = "range";

export interface RangeMeta {
  /** The .swbn's URL. Any host: every byte read from it is checked against the signed list. */
  url: string;
  /** The integrity block: signatures and the signed file list. */
  block: Uint8Array;
  /** "range:" + SHA-256 of the block, hex: the parent's cache key. */
  hash: string;
  /** SHA-512 of the .wbn, hex, from the signed list. */
  bundleHash: string;
  primaryPath: string;
  version: string;
  build?: number;
  identity: VerifiedIdentity;
}

export async function readRange(db: IDBDatabase): Promise<RangeMeta | undefined> {
  const m = (await req(db.transaction(META).objectStore(META).get(RANGE_KEY))) as RangeMeta | undefined;
  return m && typeof m.url === "string" && m.block instanceof Uint8Array && m.identity ? m : undefined;
}

/** Makes this origin a range-loaded bundle: whatever it held goes; the highest release stays and rises. */
export async function writeRange(db: IDBDatabase, meta: RangeMeta, highest: Highest): Promise<void> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  tx.objectStore(RESPONSES).clear();
  tx.objectStore(BUNDLES).clear();
  tx.objectStore(META).delete(META_KEY);
  tx.objectStore(META).delete(URL_BUNDLE_KEY);
  tx.objectStore(META).delete(REMOTE_KEY);
  tx.objectStore(META).put(meta, RANGE_KEY);
  tx.objectStore(META).put(
    {
      ...(highest.version !== undefined ? { version: highest.version } : {}),
      ...(highest.build !== undefined ? { build: highest.build } : {}),
    } satisfies Highest,
    HIGHEST_KEY,
  );
  return done(tx);
}

export interface UrlBundleMeta {
  /** The bundle's URL (bundleUrlId); this origin's label is its hash. */
  url: string;
  /** SHA-256 of the .wbn (the parent's cache key). */
  hash: string;
  /** SHA-512 of the .wbn, hex: its key in BUNDLES. */
  bundleHash: string;
  primaryPath: string;
}

export async function readUrlBundle(db: IDBDatabase): Promise<UrlBundleMeta | undefined> {
  const m = (await req(db.transaction(META).objectStore(META).get(URL_BUNDLE_KEY))) as UrlBundleMeta | undefined;
  return m && typeof m.url === "string" && typeof m.bundleHash === "string" ? m : undefined;
}

/** Replaces whatever this origin holds with an unsigned bundle from a URL. */
export async function writeUrlBundle(db: IDBDatabase, parsed: ParsedBundle, meta: UrlBundleMeta, wbn: Uint8Array): Promise<void> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  const responses = tx.objectStore(RESPONSES);
  responses.clear();
  for (const record of parsed.records) responses.put(record);
  tx.objectStore(BUNDLES).clear();
  tx.objectStore(BUNDLES).put(wbn, meta.bundleHash);
  tx.objectStore(META).delete(META_KEY);
  tx.objectStore(META).delete(REMOTE_KEY);
  tx.objectStore(META).delete(RANGE_KEY);
  tx.objectStore(META).put(meta, URL_BUNDLE_KEY);
  return done(tx);
}

/**
 * What the app's page hands its companion origin (config.ts, companion.ts)
 * with the bundle: the app's own record of it, stored there as it is here.
 */
export type CompanionBundle =
  | { kind: "signed"; meta: BundleMeta }
  | { kind: "url"; meta: UrlBundleMeta }
  // A range-loaded app (RangeMeta): its integrity block travels as the message's bytes, not in the record.
  | { kind: "range"; meta: Omit<RangeMeta, "block"> };

/**
 * What the app vouches for when it hands its companion origin a bundle: a whole bundle's SHA-512, or for a range-loaded
 * one its RangeMeta hash ("range:" + SHA-256 of the integrity block). The block is the head the files are checked
 * against, so pinning it pins every byte the companion serves.
 */
export const companionPin = ({ kind, meta }: CompanionBundle): string => (kind === "range" ? meta.hash : meta.bundleHash);

export interface RemoteMeta {
  /** The app's normalized URL; this origin's label is its hash. */
  base: string;
  /** Where it opens, a path on its server. */
  start: string;
}

export async function readRemote(db: IDBDatabase): Promise<RemoteMeta | undefined> {
  const r = (await req(db.transaction(META).objectStore(META).get(REMOTE_KEY))) as RemoteMeta | undefined;
  return r && typeof r.base === "string" && typeof r.start === "string" ? r : undefined;
}

/** Makes this origin an app from a URL. Bundle records are dropped. */
export async function writeRemote(db: IDBDatabase, remote: RemoteMeta): Promise<void> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  tx.objectStore(RESPONSES).clear();
  tx.objectStore(BUNDLES).clear();
  tx.objectStore(META).delete(META_KEY);
  tx.objectStore(META).delete(URL_BUNDLE_KEY);
  tx.objectStore(META).delete(RANGE_KEY);
  tx.objectStore(META).put(remote, REMOTE_KEY);
  return done(tx);
}

/** Maps a bundle URL (relative or absolute) to the path it is served at. */
export function urlToPath(url: string): string {
  return new URL(url, "https://bundle.invalid/").pathname;
}

export function parseBundle(bytes: Uint8Array): ParsedBundle {
  const bundle = new Bundle(bytes);
  const records: StoredResponse[] = bundle.urls.map((url) => {
    const res = bundle.getResponse(url);
    return {
      path: urlToPath(url),
      status: res.status,
      headers: { ...res.headers },
      // wbn returns views into the whole bundle. Copy, or IndexedDB would
      // store the entire bundle once per response.
      body: res.body.slice(),
    };
  });
  const primaryPath = bundle.primaryURL
    ? urlToPath(bundle.primaryURL)
    : records.some((r) => r.path === "/")
      ? "/"
      : "/index.html";
  return { primaryPath, records };
}

/**
 * What a response must be to be served: its status, its headers and the
 * SHA-256 of its body. Equal only for the same response.
 */
export async function recordDigest(record: Pick<StoredResponse, "status" | "headers" | "body">): Promise<string> {
  const headers = Object.entries(record.headers).map(([k, v]) => [k.toLowerCase(), v]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${record.status} ${JSON.stringify(headers)} ${await sha256Hex(record.body)}`;
}

/**
 * Each path's recordDigest in a bundle (its inner .wbn) that was just
 * verified. The service worker keeps them and checks every stored row
 * against them before serving it (matchesBundle), so a row changed in
 * IndexedDB after the bundle was checked is never served.
 */
export async function bundleDigests(wbn: Uint8Array): Promise<Map<string, string>> {
  const bundle = new Bundle(wbn);
  const digests = new Map<string, string>();
  for (const url of bundle.urls) digests.set(urlToPath(url), await recordDigest(bundle.getResponse(url)));
  return digests;
}

/** Whether a stored row is the response the verified bundle has at its path. */
export async function matchesBundle(record: StoredResponse, digests: Map<string, string>): Promise<boolean> {
  const expected = digests.get(record.path);
  return expected !== undefined && expected === (await recordDigest(record));
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
}

/**
 * Version 2 stores only verified, signed bundles, and the bundle itself so
 * it can be checked again. Version 1 held unsigned ones, so upgrading drops
 * them; appOS sends the bundle again on next open.
 */
export function openStore(): Promise<IDBDatabase> {
  const open = indexedDB.open(DB_NAME, 2);
  open.onupgradeneeded = (e) => {
    if (e.oldVersion < 1) {
      open.result.createObjectStore(RESPONSES, { keyPath: "path" });
      open.result.createObjectStore(META);
    } else {
      open.transaction!.objectStore(RESPONSES).clear();
      open.transaction!.objectStore(META).clear();
    }
    open.result.createObjectStore(BUNDLES);
  };
  return req(open);
}

export async function sha512Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-512", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The stored .swbn for the current bundle (or the .wbn of an unsigned one). */
export async function readSignedBundle(db: IDBDatabase, bundleHash: string): Promise<Uint8Array | undefined> {
  const value = await req(db.transaction(BUNDLES).objectStore(BUNDLES).get(bundleHash));
  return value instanceof Uint8Array ? value : undefined;
}

export async function readHighest(db: IDBDatabase): Promise<Highest | undefined> {
  return req(db.transaction(META).objectStore(META).get(HIGHEST_KEY));
}

export async function readMeta(
  db: IDBDatabase,
): Promise<BundleMeta | undefined> {
  const meta = (await req(db.transaction(META).objectStore(META).get(META_KEY))) as
    | BundleMeta
    | undefined;
  return meta?.identity && meta.bundleHash ? meta : undefined;
}

/** Updates the stored identity (after a re-check), keeping the bundle (or range head). */
export async function writeIdentity(db: IDBDatabase, identity: VerifiedIdentity): Promise<void> {
  const tx = db.transaction(META, "readwrite");
  const store = tx.objectStore(META);
  const meta = (await req(store.get(META_KEY))) as BundleMeta | undefined;
  if (meta) store.put({ ...meta, identity } satisfies BundleMeta, META_KEY);
  const range = (await req(store.get(RANGE_KEY))) as RangeMeta | undefined;
  if (range) store.put({ ...range, identity } satisfies RangeMeta, RANGE_KEY);
  return done(tx);
}

/**
 * Forgets the stored bundle, e.g. when its DID stops listing the key. The
 * highest version seen stays, so an older bundle can't come back.
 */
export async function clearBundle(db: IDBDatabase): Promise<void> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  tx.objectStore(RESPONSES).clear();
  tx.objectStore(META).delete(META_KEY);
  tx.objectStore(META).delete(REMOTE_KEY);
  tx.objectStore(META).delete(URL_BUNDLE_KEY);
  tx.objectStore(META).delete(RANGE_KEY);
  tx.objectStore(BUNDLES).clear();
  return done(tx);
}

/** Replaces whatever bundle is stored with this one, atomically. */
export async function writeBundle(
  db: IDBDatabase,
  parsed: ParsedBundle,
  hash: string,
  identity: VerifiedIdentity,
  signed: { swbn: Uint8Array; bundleHash: string; version: string; build?: number; highest: Highest },
): Promise<void> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  const responses = tx.objectStore(RESPONSES);
  responses.clear();
  for (const record of parsed.records) responses.put(record);
  const bundles = tx.objectStore(BUNDLES);
  bundles.clear();
  bundles.put(signed.swbn, signed.bundleHash);
  const meta: BundleMeta = {
    hash,
    bundleHash: signed.bundleHash,
    primaryPath: parsed.primaryPath,
    version: signed.version,
    ...(signed.build !== undefined ? { build: signed.build } : {}),
    identity,
  };
  tx.objectStore(META).delete(URL_BUNDLE_KEY);
  tx.objectStore(META).delete(RANGE_KEY);
  tx.objectStore(META).put(meta, META_KEY);
  const highest: Highest = {
    ...(signed.highest.version !== undefined ? { version: signed.highest.version } : {}),
    ...(signed.highest.build !== undefined ? { build: signed.highest.build } : {}),
  };
  tx.objectStore(META).put(highest, HIGHEST_KEY);
  return done(tx);
}

/**
 * Finds the stored response for a path. Directory paths try `index.html`.
 * Navigations to unknown paths get the primary document, so client-side
 * routes survive a reload.
 */
export async function lookup(
  db: IDBDatabase,
  path: string,
  opts: { navigate: boolean },
): Promise<StoredResponse | undefined> {
  // A fresh transaction per read: a transaction commits as soon as it has no
  // pending requests, so it cannot be reused after awaiting another one.
  const get = (p: string) =>
    req(db.transaction(RESPONSES).objectStore(RESPONSES).get(p)) as Promise<
      StoredResponse | undefined
    >;

  const candidates = [path];
  if (path.endsWith("/")) candidates.push(`${path}index.html`);
  for (const p of candidates) {
    const hit = await get(p);
    if (hit) return hit;
  }
  if (!opts.navigate) return undefined;

  const meta = (await readMeta(db)) ?? (await readUrlBundle(db));
  for (const p of [meta?.primaryPath, "/", "/index.html"]) {
    if (!p) continue;
    const hit = await get(p);
    if (hit) return hit;
  }
  return undefined;
}

const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);

/**
 * A stored response as the page gets it. With a request's Range header, a 200 answers with just those bytes (206), as
 * a range-loaded bundle's do (swbn/range.ts): code that reads a big file a piece at a time (the VS Code app's Linux
 * disk image) needs it from either kind of bundle.
 */
export function toResponse(record: StoredResponse, range: string | null = null): Response {
  const part = record.status === 200 && range ? parseRangeHeader(range, record.body.length) : undefined;
  if (part === "unsatisfiable") return new Response(null, { status: 416, headers: { "content-range": `bytes */${record.body.length}` } });
  if (part) {
    const headers = new Headers(record.headers);
    headers.set("content-range", `bytes ${part.start}-${part.end - 1}/${record.body.length}`);
    headers.set("content-length", String(part.end - part.start));
    headers.set("accept-ranges", "bytes");
    return new Response(record.body.slice(part.start, part.end) as BodyInit, { status: 206, headers });
  }
  const body = NULL_BODY_STATUS.has(record.status)
    ? null
    : (record.body as BodyInit);
  return new Response(body, {
    status: record.status,
    headers: record.headers,
  });
}
