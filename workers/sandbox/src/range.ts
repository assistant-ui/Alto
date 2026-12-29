// The sandbox's side of range-loaded bundles (packages/app-bundle/src/swbn/range.ts): where
// checked bytes are kept, and which bundle URLs the sandbox may read.
import { checkUpdateUrl, devUpdateOrigins } from "../../../packages/app-bundle/src/swbn/updates";
import { batchRead, cacheKeys, fileKey, type BatchRead, type ByteCache, type FileEntry, type RangeHead } from "../../../packages/app-bundle/src/swbn/range";
import { equal, hex } from "../../../packages/app-bundle/src/swbn/digest";
import { bundleFilesUrl } from "../../dashboard/src/lib/bundle-url";

/**
 * Checked bytes, one cache for the origin's app, keyed by their hash (range.ts fileKey): a new build reads only the
 * files this device hasn't kept from the builds before it.
 */
const FILES_CACHE = "appos-files"; // stored under its name from before the Alto rename, so it stays
/** Where keepOnly last left the cache: the build it kept. */
const KEPT_KEY = "kept";
/** Put in first, to see whether the cache keeps what it is given (cacheStorageBytes keeping). */
const PROBE_KEY = "probe";

const cacheUrl = (key: string) => `${location.origin}/__alto/range-cache/${key}`;

/** Checked bytes in Cache Storage (FILES_CACHE). */
export function cacheStorageBytes(): ByteCache {
  const name = FILES_CACHE;
  let opened: Promise<Cache> | undefined;
  // Only "it exists" is kept: the boot page or a reinstall can create the cache after a miss (AUI-900).
  let present: Promise<boolean> | true | undefined;
  let keeps: Promise<void> | undefined;
  const open = () =>
    (opened ??= caches.open(name).then(
      (c) => {
        present = true;
        return c;
      },
      (error) => {
        opened = undefined;
        throw error;
      },
    ));
  /**
   * WebKit, where a window keeps its data in memory (a private one): once no page of this origin has been open for some
   * seconds and its service worker has ended, a cache made before still opens, but is empty and drops what is put in it,
   * with no error. One that doesn't give a first file back, and holds none, is made anew: that one keeps them.
   */
  const keeping = async () => {
    const url = cacheUrl(PROBE_KEY);
    const drops = async () => {
      const cache = await open();
      await cache.put(url, new Response(""));
      return !(await cache.match(url));
    };
    if (!(await drops())) return;
    // By its name again: the boot page and the service worker, or two frames, may do this at once, and one that was made
    // anew meanwhile holds files.
    opened = undefined;
    if ((await (await open()).keys()).length) return;
    await caches.delete(name);
    opened = undefined;
  };
  return {
    async get(key) {
      if (!opened && present !== true) {
        present ??= caches.has(name).then(
          (yes) => {
            if (yes) present = true;
            else if (present !== true) present = undefined;
            return yes;
          },
          () => {
            if (present !== true) present = undefined;
            return false;
          },
        );
        if (!(await present)) return undefined;
      }
      const hit = await (await open()).match(cacheUrl(key));
      return hit ? new Uint8Array(await hit.arrayBuffer()) : undefined;
    },
    async put(key, bytes) {
      await (keeps ??= keeping().catch(() => {}));
      await (await open()).put(cacheUrl(key), new Response(bytes as BodyInit));
    },
  };
}

/**
 * Before Dec 13, 2026: one cache per build, "appos-range-" and the first 32 hex digits of its .wbn's SHA-512, its
 * files keyed by where they sit in it. No build signed since can use them; remove this and migrateRangeCache after
 * Feb 1, 2027.
 */
const OLD_PREFIX = "appos-range-";

/** Drops every old cache (OLD_PREFIX): this origin's builds now keep their files in FILES_CACHE. */
export async function migrateRangeCache(): Promise<void> {
  for (const name of (await caches.keys()).filter((n) => n.startsWith(OLD_PREFIX))) await caches.delete(name);
}

/**
 * The app's scripts as this origin's own responses, by URL (AUI-913): Chromium keeps a script's compiled code with a
 * Cache Storage entry whose response URL is the script's, and an answer of this origin's service worker is one. So the
 * boot page puts each script in with cache.addAll (primeScripts), which the service worker answers from the checked
 * bytes it keeps, with no request out; the service worker then answers the script with that very entry (cachedScript),
 * once its bytes are checked again. A script a new build didn't change keeps its entry, and its compiled code.
 */
const SCRIPTS_CACHE = "appos-scripts"; // stored under its name from before the Alto rename, so it stays

/** A file the page runs as script: JavaScript. Until it is read (its headers are in the file), by its name. */
export function isScript(e: FileEntry): boolean {
  const type = Object.entries(e.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  if (!type) return /\.[cm]?js$/i.test(e.path);
  return e.status === 200 && /^\s*(?:text|application)\/(?:javascript|ecmascript)\b/i.test(type);
}

/**
 * Puts the build's scripts this origin has checked bytes of (FILES_CACHE) in SCRIPTS_CACHE, those that aren't there
 * already with the same bytes. Only from a page this origin's service worker controls: its answer is the entry.
 */
export async function primeScripts(head: RangeHead): Promise<void> {
  if (!navigator.serviceWorker?.controller) return;
  const scripts = await caches.open(SCRIPTS_CACHE);
  const files = cacheStorageBytes();
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const [path, e] of head.list.files) {
    if (!isScript(e) || seen.has(path)) continue;
    seen.add(path);
    const url = new URL(path, location.origin).href;
    const hit = await scripts.match(url);
    // A file's hash covers its headers and body: its entry is checked when it is used (cachedScript).
    if (hit) continue;
    if (await files.get(fileKey(e))) urls.push(url);
  }
  if (urls.length) await scripts.addAll(urls);
}

/**
 * The SCRIPTS_CACHE entry for `url`, if its bytes are `body`, `e`'s checked bytes: checked on a copy, so the entry
 * itself is answered.
 */
export async function cachedScript(url: string, e: FileEntry, body?: Uint8Array): Promise<Response | undefined> {
  if (!(await caches.has(SCRIPTS_CACHE))) return undefined;
  const hit = await (await caches.open(SCRIPTS_CACHE)).match(url);
  if (!hit || hit.status !== 200 || hit.url !== url) return undefined;
  const type = Object.entries(e.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1];
  if (hit.headers.get("content-type") !== type) return undefined;
  const bytes = new Uint8Array(await hit.clone().arrayBuffer());
  return body && equal(bytes, body) ? hit : undefined;
}

/** The store's BatchRead for a bundle at `url` (bundle-url.ts bundleFilesUrl), or a local feed's, at <url>/files. */
export function bundleBatch(url: string): BatchRead | undefined {
  const files = bundleFilesUrl(url) ?? (DEV_ORIGINS.includes(new URL(url).origin) ? `${url}/files` : undefined);
  return files ? batchRead(files) : undefined;
}

/**
 * Keeps only the files of the build this origin runs: what another build kept and this one doesn't share goes. Once
 * per build (KEPT_KEY), so a worker waking up again doesn't list the cache.
 */
export async function keepOnly(head: RangeHead): Promise<void> {
  if (!(await caches.has(FILES_CACHE))) return;
  const cache = await caches.open(FILES_CACHE);
  const build = hex(head.list.hash);
  const kept = await cache.match(cacheUrl(KEPT_KEY));
  if (kept && (await kept.text()) === build) return;
  const exact = cacheKeys(head);
  const root = cacheUrl("");
  for (const request of await cache.keys()) {
    const key = request.url.startsWith(root) ? request.url.slice(root.length) : "";
    if (key === KEPT_KEY || key === PROBE_KEY || exact.has(key)) continue;
    await cache.delete(request);
  }
  if (await caches.has(SCRIPTS_CACHE)) {
    const scripts = await caches.open(SCRIPTS_CACHE);
    const paths = new Set([...head.list.files].filter(([, e]) => isScript(e)).map(([p]) => p));
    for (const request of await scripts.keys()) if (!paths.has(new URL(request.url).pathname)) await scripts.delete(request);
  }
  await cache.put(cacheUrl(KEPT_KEY), new Response(build));
}

/** Local feeds and servers a bundle or an app from a URL may come from, on a local sandbox only (*.localhost). */
export const DEV_ORIGINS: readonly string[] = self.location.hostname.endsWith(".localhost")
  ? devUpdateOrigins(import.meta.env?.VITE_ALTO_DEV_UPDATE_ORIGINS as string | undefined)
  : [];

/**
 * A bundle URL the sandbox may read, checked: https on the default port and a public host, as for update feeds
 * (swbn/updates.ts), or one of DEV_ORIGINS.
 */
export function checkedBundleUrl(raw: unknown): string {
  const url = checkUpdateUrl(raw, DEV_ORIGINS);
  if (typeof url === "string") throw new Error(`Can't load a bundle from ${String(raw)}: ${url}.`);
  return url.href;
}
