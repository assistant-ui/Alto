import type { VerifiedIdentity } from "../../dashboard/src/lib/swbn/identity";
import { bundlePaths, rangeAnswer } from "../../dashboard/src/lib/swbn/range";
import { sha256Hex } from "../../dashboard/src/lib/swbn/digest";
import { asRanBuilds, type RanBuilds } from "../../dashboard/src/lib/swbn/release";
import { primaryPath, readWbn } from "../../dashboard/src/lib/swbn/wbn";

/** One HTTP response from an unsigned bundle, keyed by its URL path. */
export interface StoredResponse {
  path: string;
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

interface ParsedBundle {
  primaryPath: string;
  records: StoredResponse[];
}

const DB_NAME = "appos-sandbox";
const RESPONSES = "responses";
const META = "meta";
/** Stored unsigned .wbn bytes keyed by their SHA-512. */
const BUNDLES = "bundles";
/**
 * The builds this copy ran (release.ts RanBuilds). Only goes up; erasing the origin takes it (boot.ts checkRan). A record from before, when this key held the highest release, reads as none.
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
  identity: VerifiedIdentity;
}

export async function readRange(db: IDBDatabase): Promise<RangeMeta | undefined> {
  const m = (await req(db.transaction(META).objectStore(META).get(RANGE_KEY))) as RangeMeta | undefined;
  return m && typeof m.url === "string" && m.block instanceof Uint8Array && m.identity ? m : undefined;
}

export interface OriginBinding {
  parent?: string;
  bound?: string;
  /** On a salted origin (labelInChain, identity.ts), the chain `bound` runs on: what the app shows to prove it (sw.ts PROOF_PATH). */
  chain?: string;
}

function putBinding(metaStore: IDBObjectStore, binding?: OriginBinding) {
  if (binding?.parent) metaStore.put(binding.parent, PARENT_KEY);
  if (binding?.bound) metaStore.put(binding.bound, BOUND_KEY);
  if (binding?.chain) metaStore.put(binding.chain, CHAIN_KEY);
}

/**
 * Makes this origin a range-loaded bundle: whatever it held goes, a whole bundle kept for one signed without a file
 * list included (installed before those were refused; the read of one still stored stays). `ran`: the builds the copy ran, this one included (release.ts ranAfter), kept in the same write.
 */
export async function writeRange(
  db: IDBDatabase,
  meta: RangeMeta,
  ran?: RanBuilds,
  binding?: OriginBinding,
): Promise<void> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  tx.objectStore(RESPONSES).clear();
  tx.objectStore(BUNDLES).clear();
  const metaStore = tx.objectStore(META);
  metaStore.delete(URL_BUNDLE_KEY);
  metaStore.delete(REMOTE_KEY);
  if (ran) metaStore.put(ran, HIGHEST_KEY);
  metaStore.put(meta, RANGE_KEY);
  putBinding(metaStore, binding);
  return done(tx);
}

interface UrlBundleMeta {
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
export async function writeUrlBundle(
  db: IDBDatabase,
  parsed: ParsedBundle,
  meta: UrlBundleMeta,
  wbn: Uint8Array,
  binding?: OriginBinding,
): Promise<void> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  const responses = tx.objectStore(RESPONSES);
  responses.clear();
  for (const record of parsed.records) responses.put(record);
  tx.objectStore(BUNDLES).clear();
  tx.objectStore(BUNDLES).put(wbn, meta.bundleHash);
  const metaStore = tx.objectStore(META);
  metaStore.delete(REMOTE_KEY);
  metaStore.delete(RANGE_KEY);
  metaStore.put(meta, URL_BUNDLE_KEY);
  putBinding(metaStore, binding);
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
export async function writeRemote(db: IDBDatabase, remote: RemoteMeta, binding?: OriginBinding): Promise<void> {
  const tx = db.transaction([RESPONSES, META, BUNDLES], "readwrite");
  tx.objectStore(RESPONSES).clear();
  tx.objectStore(BUNDLES).clear();
  const metaStore = tx.objectStore(META);
  metaStore.delete(URL_BUNDLE_KEY);
  metaStore.delete(RANGE_KEY);
  metaStore.put(remote, REMOTE_KEY);
  putBinding(metaStore, binding);
  return done(tx);
}

export function parseBundle(bytes: Uint8Array): ParsedBundle {
  const read = readWbn(bytes);
  const { responses } = read;
  const records: StoredResponse[] = responses.map((res) => ({
    path: res.path,
    status: res.status,
    headers: { ...res.headers },
    // Copy out of the whole bundle buffer so IndexedDB doesn't retain the full buffer per response.
    body: res.body.slice(),
  }));
  return { primaryPath: primaryPath(read), records };
}

/**
 * What a response must be to be served: its status, its headers and the
 * SHA-256 of its body. Equal only for the same response.
 */
async function recordDigest(record: Pick<StoredResponse, "status" | "headers" | "body">): Promise<string> {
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
 * This origin's store: RESPONSES (an unsigned bundle's files), BUNDLES (an unsigned .wbn, or a signed .swbn kept whole)
 * and META (the bundle, URL bundle or app from a URL it holds, the parent, the bound app, the builds it ran and, on the
 * keep origin, kept salts). Version 2: no origin in use holds a version 1 one (AUI-856 made every label new).
 */
export function openStore(): Promise<IDBDatabase> {
  const open = indexedDB.open(DB_NAME, 2);
  open.onupgradeneeded = () => {
    open.result.createObjectStore(RESPONSES, { keyPath: "path" });
    open.result.createObjectStore(META);
    open.result.createObjectStore(BUNDLES);
  };
  return req(open);
}

/** The stored unsigned .wbn for the current URL bundle, or the .swbn of a signed one kept whole (writeRange). */
export async function readBundleBytes(db: IDBDatabase, bundleHash: string): Promise<Uint8Array | undefined> {
  const value = await req(db.transaction(BUNDLES).objectStore(BUNDLES).get(bundleHash));
  return value instanceof Uint8Array ? value : undefined;
}

/**
 * The origin of the page that opened the app here (frame-policy.ts), recorded by the boot page as it opens it. On an
 * origin labelIn(the app's id, parent), a changed record only makes the app's files unservable (sw.ts); on a salted one
 * the service worker serves the app the boot page bound it to (BOUND_KEY), and the record only says which page may open
 * the app's pages directly (inject.ts). The app learns nothing from it: every message its parent sends carries the same
 * origin. Kept under its old name, from when only nested origins had one.
 */
const PARENT_KEY = "nested";

/**
 * On a salted origin (labelInSalted, identity.ts), the app id the boot page checked this origin's label against with
 * the app's key in its fragment. The salt itself never reaches an app's origin, where the app could read it: the
 * service worker serves the stored app only when its id is this one (sw.ts). An app that changes the record only
 * changes what its own origin serves.
 */
const BOUND_KEY = "bound";

/** On a salted origin, the chain the boot page checked this origin's label with (labelInChain): the app's proof. */
const CHAIN_KEY = "chain";

export interface OriginMeta {
  range?: RangeMeta;
  remote?: RemoteMeta;
  urlBundle?: UrlBundleMeta;
  parent?: string;
  bound?: string;
  chain?: string;
  ran?: RanBuilds;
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
    const chainReq = store.get(CHAIN_KEY);
    const ranReq = store.get(HIGHEST_KEY);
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
        chain: typeof chainReq.result === "string" && chainReq.result ? chainReq.result : undefined,
        ran: asRanBuilds(ranReq.result),
      });
    };
  });
}

/** Writes `parent` and/or `bound` in a single META readwrite transaction. */
export async function writeBinding(db: IDBDatabase, binding: OriginBinding): Promise<void> {
  if (!binding.parent && !binding.bound && !binding.chain) return;
  const tx = db.transaction(META, "readwrite");
  putBinding(tx.objectStore(META), binding);
  return done(tx);
}

/**
 * On the keep origin (KEEP_LABEL in config.ts): a salt for each page that keeps one there, by that page's origin, in
 * case it loses its own copy.
 */
const saltKey = (owner: string) => `salt:${owner}`;

export async function readKeptSalt(db: IDBDatabase, owner: string): Promise<string | undefined> {
  const salt = await req(db.transaction(META).objectStore(META).get(saltKey(owner)));
  return typeof salt === "string" && salt ? salt : undefined;
}

/** Keeps `salt` for `owner`. */
export async function writeKeptSalt(db: IDBDatabase, owner: string, salt: string): Promise<void> {
  const tx = db.transaction(META, "readwrite");
  tx.objectStore(META).put(salt, saltKey(owner));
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
  tx.objectStore(META).delete(REMOTE_KEY);
  tx.objectStore(META).delete(URL_BUNDLE_KEY);
  tx.objectStore(META).delete(RANGE_KEY);
  tx.objectStore(BUNDLES).clear();
  await done(tx);
  return true;
}

/** Finds the stored response for a path, as a signed bundle's (swbn/range.ts bundlePaths). */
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

  const primary = opts.navigate ? (await readUrlBundle(db))?.primaryPath : undefined;
  for (const p of bundlePaths(path, opts.navigate, primary)) {
    const hit = await get(p);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * A stored response as the page gets it. With a request's Range header, a 200 answers with just those bytes (206), as
 * a range-loaded bundle's do (swbn/range.ts): code that reads a big file a piece at a time (the Code app's Linux
 * disk image) needs it from either kind of bundle.
 */
export function toResponse(record: StoredResponse, range: string | null = null): Response {
  const headers = new Headers(record.headers);
  const answer = rangeAnswer(range, record.status, record.body.length, headers);
  const { range: part } = answer;
  const body = answer.body ? ((part ? record.body.slice(part.start, part.end) : record.body) as BodyInit) : null;
  return new Response(body, { status: answer.status, headers });
}
