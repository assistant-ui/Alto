// The sandbox's side of range-loaded bundles (packages/app-bundle/src/swbn/range.ts): where
// checked bytes are kept, and which bundle URLs the sandbox may read.
import { checkUpdateUrl, devUpdateOrigins } from "../../../packages/app-bundle/src/swbn/updates";
import { batchRead, cacheKeys, fileKey, type BatchRead, type ByteCache, type FileEntry, type RangeHead } from "../../../packages/app-bundle/src/swbn/range";
import { equal, hex } from "../../../packages/app-bundle/src/swbn/digest";
import { bundleFilesUrl } from "../../../packages/protocol/src/bundle-url";
import { FILES_CACHE, SCRIPTS_CACHE } from "./config.ts";

/** Where keepOnly last left the cache: the build it kept. */
const KEPT_KEY = "kept";
/** Put in first, to see whether the cache keeps what it is given (cacheStorageBytes keeping). */
const PROBE_KEY = "probe";

const cacheUrl = (key: string) => `${location.origin}/__alto/range-cache/${key}`;

/**
 * Checked bytes, one cache for the origin's app, keyed by their hash (range.ts fileKey): a new build reads only the
 * files this device hasn't kept from the builds before it.
 */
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
   * WebKit, where a window keeps its data in memory (a private one): once nothing has a cache open any more (the
   * service worker ends some seconds after this origin's last page), all it held is out of reach for good. It still
   * opens, and still knows each address it held: a put there is dropped, with no error, while one at a new address is
   * kept. So only an address it held can tell, and PROBE_KEY goes into every cache before the first file, one made
   * anew here too.
   */
  const keeping = async () => {
    const url = cacheUrl(PROBE_KEY);
    const drops = async () => {
      const cache = await open();
      await cache.put(url, new Response(""));
      return !(await cache.match(url));
    };
    if (!(await drops())) return;
    // One at a time, and by its name again: the boot page and the service worker, or two frames, may do this at once,
    // and one that was made anew meanwhile holds files.
    await navigator.locks.request("alto:files", async () => {
      opened = undefined;
      if (!(await drops())) return;
      await caches.delete(name);
      opened = undefined;
      await (await open()).put(url, new Response(""));
    });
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

/** Cache.keys() exposes the signed file key without reading the script or changing its response URL. */
const SCRIPT_KEY = "X-Alto-File-Key";

/** A file the page runs as script: JavaScript. Until it is read (its headers are in the file), by its name. */
export function isScript(e: FileEntry): boolean {
  const type = Object.entries(e.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  if (!type) return /\.[cm]?js$/i.test(e.path);
  return e.status === 200 && /^\s*(?:text|application)\/(?:javascript|ecmascript)\b/i.test(type);
}

/**
 * Puts the build's locally available scripts in SCRIPTS_CACHE. Chromium keeps compiled code with a Cache Storage
 * entry whose response URL is the script's (AUI-913). So only a boot page the worker controls calls cache.addAll.
 * The worker answers from the checked bytes it keeps, with no request out. A script a new build didn't change keeps
 * its entry and its compiled code. The worker checks the bytes again on use (cachedScript).
 */
export async function primeScripts(head: RangeHead): Promise<void> {
  if (!navigator.serviceWorker?.controller || !(await caches.has(FILES_CACHE))) return;
  const scripts = await caches.open(SCRIPTS_CACHE);
  const present = new Map((await scripts.keys()).map((request) => [request.url, request.headers.get(SCRIPT_KEY)]));
  let files: Set<string> | undefined;
  const requests = new Map<string, Request>();
  for (const [path, e] of head.list.files) {
    if (!isScript(e)) continue;
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin || requests.has(url.href)) continue;
    const key = fileKey(e);
    if (present.get(url.href) === key) continue;
    files ??= new Set((await (await caches.open(FILES_CACHE)).keys()).map((request) => request.url));
    if (files.has(cacheUrl(key))) requests.set(url.href, new Request(url, { headers: { [SCRIPT_KEY]: key } }));
  }
  if (requests.size) await scripts.addAll([...requests.values()]);
}

/**
 * The SCRIPTS_CACHE entry for `url`, if its bytes are `body`, `e`'s checked bytes: checked on a copy, so the entry
 * itself is answered.
 */
export async function cachedScript(url: string, e: FileEntry, body?: Uint8Array): Promise<Response | undefined> {
  if (!(await caches.has(SCRIPTS_CACHE))) return undefined;
  // Not match(): for a script with kept compiled code, Chrome drops that answer when this worker collects garbage while
  // the page reads it (ERR_ABORTED), and the app never runs. matchAll()'s arrives.
  const [hit] = await (await caches.open(SCRIPTS_CACHE)).matchAll(url);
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
