/// <reference lib="webworker" />
import { sha256Hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { ASSETS_PREFIX, BOOT_CACHE, BOOT_PATH, COMPANION_CACHE, FONTS_PREFIX } from "../config";

// The boot page (self-contained: its script and style are inline) and alto-ui's fonts are served cache-first, then
// the page is refreshed in the background, so opening an app never waits on the network for them.

/** Fetches boot.html and drops anything else the cache holds but the fonts. */
export async function refreshBoot(): Promise<void> {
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

export async function serveBootFile(event: FetchEvent, path: string) {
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

/** The sandbox's page (the server's "no app here" page, which runs companion.ts on a companion origin). */
export const COMPANION_PAGE = "/index.html";

/**
 * On a companion origin, companion.ts's page and its scripts: from the network, and offline from the copy kept here,
 * only while it is still what this sandbox build shipped (cachedBootFile; this origin's code can write the cache). So
 * an app opened offline (its own origin serves it from what it keeps) still gets its companion pages.
 */
export async function companionPage(event: FetchEvent, path: string): Promise<Response> {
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
export async function keepCompanionPages(): Promise<void> {
  const cache = await caches.open(COMPANION_CACHE);
  const paths = new Set([COMPANION_PAGE, ...Object.keys(BOOT_DIGESTS).filter((p) => p.startsWith(ASSETS_PREFIX))]);
  await Promise.all([...paths].map(async (path) => keepCompanionCopy(cache, path, await fetch(path, { cache: "no-cache" }))));
  for (const path of paths) if (!(await cache.match(path))) return;
  for (const request of await cache.keys()) if (!paths.has(new URL(request.url).pathname)) await cache.delete(request);
}
