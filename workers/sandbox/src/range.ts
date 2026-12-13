// The sandbox's side of range-loaded bundles (workers/dashboard/src/lib/swbn/range.ts): where
// checked bytes are kept, and which bundle URLs the sandbox may read.
import { checkUpdateUrl } from "../../dashboard/src/lib/swbn/updates";
import { type ByteCache } from "../../dashboard/src/lib/swbn/range";

/** Caches of checked bytes are named for one bundle: this, then its hash. */
const RANGE_CACHE_PREFIX = "appos-range-";

/** Checked bytes in Cache Storage, one cache per bundle (keyed by its hash), so a new version starts clean. */
export function cacheStorageBytes(bundleKey: string): ByteCache {
  const name = RANGE_CACHE_PREFIX + bundleKey;
  const url = (key: string) => `${location.origin}/__appos/range-cache/${key}`;
  let opened: Promise<Cache> | undefined;
  // Only "it exists" is kept: the boot page or a reinstall can create the cache after a miss (AUI-900).
  let present: Promise<boolean> | true | undefined;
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
      const hit = await (await open()).match(url(key));
      return hit ? new Uint8Array(await hit.arrayBuffer()) : undefined;
    },
    async put(key, bytes) {
      await (await open()).put(url(key), new Response(bytes as BodyInit));
    },
  };
}

/** Drops the caches of every bundle but this one. */
export async function pruneRangeCaches(keep: string): Promise<void> {
  for (const name of await caches.keys()) {
    if (name.startsWith(RANGE_CACHE_PREFIX) && name !== RANGE_CACHE_PREFIX + keep) await caches.delete(name);
  }
}

/**
 * A bundle URL the sandbox may read: https on the default port and a public
 * host, as for update feeds (swbn/updates.ts), or one of the local test
 * origins a dev build allows.
 */
export function bundleUrl(raw: unknown, devOrigins: readonly string[]): string {
  const url = checkUpdateUrl(raw, devOrigins);
  if (typeof url === "string") throw new Error(`Can't load a bundle from ${String(raw)}: ${url}.`);
  return url.href;
}
