import { Bundle } from "wbn";
import type { VerifiedIdentity } from "../../src/lib/swbn/identity";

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
  tx.objectStore(META).put(meta, URL_BUNDLE_KEY);
  return done(tx);
}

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

/** Updates the stored identity (after a re-check), keeping the bundle. */
export async function writeIdentity(db: IDBDatabase, identity: VerifiedIdentity): Promise<void> {
  const tx = db.transaction(META, "readwrite");
  const store = tx.objectStore(META);
  const meta = (await req(store.get(META_KEY))) as BundleMeta | undefined;
  if (meta) store.put({ ...meta, identity } satisfies BundleMeta, META_KEY);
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

export function toResponse(record: StoredResponse): Response {
  const body = NULL_BODY_STATUS.has(record.status)
    ? null
    : (record.body as BodyInit);
  return new Response(body, {
    status: record.status,
    headers: record.headers,
  });
}
