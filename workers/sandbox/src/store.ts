import type { VerifiedIdentity } from "../../dashboard/src/lib/swbn/identity";
import { parseRangeHeader } from "../../dashboard/src/lib/swbn/range";
import { asRanBuilds, type RanBuilds } from "../../dashboard/src/lib/swbn/release";
import { readWbn } from "../../dashboard/src/lib/swbn/wbn";

/** One HTTP response from an unsigned bundle, keyed by its URL path. */
export interface StoredResponse {
  path: string;
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

export interface ParsedBundle {
  primaryPath: string;
  records: StoredResponse[];
}

const DB_NAME = "appos-sandbox";
const RESPONSES = "responses";
const META = "meta";
/** Stored unsigned .wbn bytes keyed by their SHA-512. */
const BUNDLES = "bundles";
/** Legacy key from before signed bundles unified onto RANGE_KEY; still cleared on write/erase. */
const META_KEY = "current";
/**
 * The builds this copy ran (release.ts RanBuilds): its floor, and the highest build with its hash. Only goes up; erasing
 * the origin takes it (boot.ts checkRan). A record from before, when this key held the highest release, reads as none.
 */
const HIGHEST_KEY = "highest";
/** An app from a URL: { base } (workers/dashboard/src/lib/remote.ts). Never alongside a bundle. */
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

/** The builds this copy ran (HIGHEST_KEY), if it keeps any yet. */
export async function readRan(db: IDBDatabase): Promise<RanBuilds | undefined> {
  return asRanBuilds(await req(db.transaction(META).objectStore(META).get(HIGHEST_KEY)));
}

/**
 * Makes this origin a range-loaded bundle: whatever it held goes. `swbn`: the
 * whole bundle, kept (under meta.bundleHash) for one signed without a file list, whose list comes from it (wholeHead).
 * `ran`: the builds the copy ran, this one included (release.ts ranAfter), kept in the same write.
 */
export async function writeRange(db: IDBDatabase, meta: RangeMeta, swbn?: Uint8Array, ran?: RanBuilds): Promise<void> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  tx.objectStore(RESPONSES).clear();
  tx.objectStore(BUNDLES).clear();
  if (swbn) tx.objectStore(BUNDLES).put(swbn, meta.bundleHash);
  tx.objectStore(META).delete(META_KEY);
  tx.objectStore(META).delete(URL_BUNDLE_KEY);
  tx.objectStore(META).delete(REMOTE_KEY);
  if (ran) tx.objectStore(META).put(ran, HIGHEST_KEY);
  tx.objectStore(META).put(meta, RANGE_KEY);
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
  | { kind: "url"; meta: UrlBundleMeta }
  // A signed bundle (RangeMeta): its integrity block travels as the message's bytes, not in the record.
  | { kind: "range"; meta: Omit<RangeMeta, "block"> };

/**
 * What the app vouches for when it hands its companion origin a bundle: an unsigned bundle's SHA-512, or for a signed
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

export function parseBundle(bytes: Uint8Array): ParsedBundle {
  const { primary, responses } = readWbn(bytes);
  const records: StoredResponse[] = responses.map((res) => ({
    path: res.path,
    status: res.status,
    headers: { ...res.headers },
    // Copy out of the whole bundle buffer so IndexedDB doesn't retain the full buffer per response.
    body: res.body.slice(),
  }));
  const primaryPath =
    primary ??
    (records.some((r) => r.path === "/") ? "/" : "/index.html");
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
 * Each path's recordDigest in a bundle (.wbn) that was just verified. The service worker keeps them and checks every
 * stored row against them before serving it (matchesBundle).
 */
export async function bundleDigests(wbn: Uint8Array): Promise<Map<string, string>> {
  const { responses } = readWbn(wbn);
  const digests = new Map<string, string>();
  for (const r of responses) digests.set(r.path, await recordDigest(r));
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

/** The stored unsigned .wbn for the current URL bundle, or the .swbn of a signed one kept whole (writeRange). */
export async function readSignedBundle(db: IDBDatabase, bundleHash: string): Promise<Uint8Array | undefined> {
  const value = await req(db.transaction(BUNDLES).objectStore(BUNDLES).get(bundleHash));
  return value instanceof Uint8Array ? value : undefined;
}

/**
 * The origin of the page that opened the app here (frame-policy.ts), recorded by the boot page as it opens it. On an
 * origin labelIn(the app's id, parent), a changed record only makes the app's files unservable (sw.ts); on a salted one
 * the service worker serves the app the boot page bound it to (readBound), and the record only says which page may open
 * the app's pages directly (inject.ts). The app learns nothing from it: every message its parent sends carries the same
 * origin. Kept under its old name, from when only nested origins had one.
 */
const PARENT_KEY = "nested";

export async function readParent(db: IDBDatabase): Promise<string | undefined> {
  const parent = await req(db.transaction(META).objectStore(META).get(PARENT_KEY));
  return typeof parent === "string" && parent ? parent : undefined;
}

export async function writeParent(db: IDBDatabase, parent: string): Promise<void> {
  const tx = db.transaction(META, "readwrite");
  tx.objectStore(META).put(parent, PARENT_KEY);
  return done(tx);
}

/**
 * On a salted origin (labelInSalted, identity.ts), the app id the boot page checked this origin's label against with
 * the app's key in its fragment. The salt itself never reaches an app's origin, where the app could read it: the
 * service worker serves the stored app only when its id is this one (sw.ts). An app that changes the record only
 * changes what its own origin serves.
 */
const BOUND_KEY = "bound";

export async function readBound(db: IDBDatabase): Promise<string | undefined> {
  const id = await req(db.transaction(META).objectStore(META).get(BOUND_KEY));
  return typeof id === "string" && id ? id : undefined;
}

export interface OriginMeta {
  range?: RangeMeta;
  remote?: RemoteMeta;
  urlBundle?: UrlBundleMeta;
  parent?: string;
  bound?: string;
}

/** Reads every origin-binding and bundle record in META in a single readonly transaction. */
export function readOriginMeta(db: IDBDatabase): Promise<OriginMeta> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META, "readonly");
    const store = tx.objectStore(META);
    const rangeReq = store.get(RANGE_KEY);
    const remoteReq = store.get(REMOTE_KEY);
    const urlReq = store.get(URL_BUNDLE_KEY);
    const parentReq = store.get(PARENT_KEY);
    const boundReq = store.get(BOUND_KEY);
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => {
      const m = rangeReq.result as RangeMeta | undefined;
      const r = remoteReq.result as RemoteMeta | undefined;
      const u = urlReq.result as UrlBundleMeta | undefined;
      const p = parentReq.result;
      const b = boundReq.result;
      resolve({
        range: m && typeof m.url === "string" && m.block instanceof Uint8Array && m.identity ? m : undefined,
        remote: r && typeof r.base === "string" && typeof r.start === "string" ? r : undefined,
        urlBundle: u && typeof u.url === "string" && typeof u.bundleHash === "string" ? u : undefined,
        parent: typeof p === "string" && p ? p : undefined,
        bound: typeof b === "string" && b ? b : undefined,
      });
    };
  });
}

export async function writeBound(db: IDBDatabase, id: string): Promise<void> {
  const tx = db.transaction(META, "readwrite");
  tx.objectStore(META).put(id, BOUND_KEY);
  return done(tx);
}

/**
 * On the keep origin (KEEP_LABEL in config.ts): a salt for each page that keeps one there, by that page's origin, in
 * case it loses its own copy. Under the old key, with no page named: the one salt kept before salts had owners, which
 * only a page that sends that same salt claims.
 */
const SALT_KEY = "salt";

export async function readKeptSalt(db: IDBDatabase, owner?: string): Promise<string | undefined> {
  const salt = await req(db.transaction(META).objectStore(META).get(owner === undefined ? SALT_KEY : `${SALT_KEY}:${owner}`));
  return typeof salt === "string" && salt ? salt : undefined;
}

/** Keeps `salt` for `owner`; claiming the ownerless one (`claimed`) drops it. */
export async function writeKeptSalt(db: IDBDatabase, owner: string, salt: string, claimed = false): Promise<void> {
  const tx = db.transaction(META, "readwrite");
  tx.objectStore(META).put(salt, `${SALT_KEY}:${owner}`);
  if (claimed) tx.objectStore(META).delete(SALT_KEY);
  return done(tx);
}

/** A slow publisher's answer must not replace a newer read or apply to a different build. */
function stillChecking(range: RangeMeta | undefined, checked: RangeMeta): range is RangeMeta {
  return !!range && range.hash === checked.hash && range.bundleHash === checked.bundleHash && range.identity.verifiedAt === checked.identity.verifiedAt;
}

/** Updates the stored identity (after a re-check), keeping the stored range head. */
export async function writeIdentity(db: IDBDatabase, checked: RangeMeta, identity: VerifiedIdentity): Promise<void> {
  const tx = db.transaction(META, "readwrite");
  const store = tx.objectStore(META);
  const range = (await req(store.get(RANGE_KEY))) as RangeMeta | undefined;
  if (stillChecking(range, checked)) store.put({ ...range, identity } satisfies RangeMeta, RANGE_KEY);
  return done(tx);
}

/**
 * Makes the stored signed bundle `hash` match no open (appos:open), so the next one asks the parent for the bundle
 * again (appos:need-bundle): for one installed whole whose files went from Cache Storage. The bundle sent again is
 * checked against the parent's records (boot.ts `trust`).
 */
export async function forgetRangeHash(db: IDBDatabase, hash: string): Promise<void> {
  const tx = db.transaction(META, "readwrite");
  const store = tx.objectStore(META);
  const range = (await req(store.get(RANGE_KEY))) as RangeMeta | undefined;
  if (range?.hash === hash) store.put({ ...range, hash: "" } satisfies RangeMeta, RANGE_KEY);
  return done(tx);
}

/**
 * Forgets the stored bundle, e.g. when its DID stops listing the key. The
 * builds it ran stay (HIGHEST_KEY), so a lower one can't come back. (Erasing takes the whole origin instead: erase.ts.)
 */
export async function clearBundle(db: IDBDatabase, checked?: RangeMeta): Promise<boolean> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  if (checked && !stillChecking(await req(tx.objectStore(META).get(RANGE_KEY)), checked)) return false;
  tx.objectStore(RESPONSES).clear();
  tx.objectStore(META).delete(META_KEY);
  tx.objectStore(META).delete(REMOTE_KEY);
  tx.objectStore(META).delete(URL_BUNDLE_KEY);
  tx.objectStore(META).delete(RANGE_KEY);
  tx.objectStore(BUNDLES).clear();
  await done(tx);
  return true;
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

  const meta = await readUrlBundle(db);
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
 * a range-loaded bundle's do (swbn/range.ts): code that reads a big file a piece at a time (the Code app's Linux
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
