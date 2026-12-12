// The sandbox's side of range-loaded bundles (src/lib/swbn/range.ts): where
// checked bytes are kept, and how the boot page reads a bundle's URL.
//
// Only the service worker fetches the bundle's host: the boot page's CSP
// allows connect-src 'self' alone, so it asks the worker over a
// MessageChannel (appos:range-read). The worker hands back raw bytes; the
// boot page checks them, as the worker checks everything it serves.
import { checkUpdateUrl } from "../../src/lib/swbn/updates";
import { BundleRangeError, type ByteCache, type RangeSource } from "../../src/lib/swbn/range";

/** Caches of checked bytes are named for one bundle: this, then its hash. */
export const RANGE_CACHE_PREFIX = "appos-range-";

/** Checked bytes in Cache Storage, one cache per bundle (keyed by its hash), so a new version starts clean. */
export function cacheStorageBytes(bundleKey: string): ByteCache {
  const name = RANGE_CACHE_PREFIX + bundleKey;
  const url = (key: string) => `${location.origin}/__appos/range-cache/${key}`;
  return {
    async get(key) {
      const hit = await (await caches.open(name)).match(url(key));
      return hit ? new Uint8Array(await hit.arrayBuffer()) : undefined;
    },
    async put(key, bytes) {
      await (await caches.open(name)).put(url(key), new Response(bytes as BodyInit));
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

/** Reads through the service worker. The first read asks for a fresh copy (the head: is there a new version?). */
export class WorkerSource implements RangeSource {
  #fresh = true;

  constructor(
    readonly url: string,
    private readonly worker: ServiceWorker,
  ) {}

  read(start: number, end: number): Promise<Uint8Array> {
    const fresh = this.#fresh;
    this.#fresh = false;
    const { port1, port2 } = new MessageChannel();
    return new Promise((resolve, reject) => {
      port1.onmessage = (e) => {
        port1.close();
        const { bytes, error, code } = e.data as { bytes?: ArrayBuffer; error?: string; code?: string };
        if (bytes instanceof ArrayBuffer) resolve(new Uint8Array(bytes));
        // A build its host no longer has fails the open (boot.ts), so the shell moves the app on; anything else may be offline.
        else if (code === "gone") reject(new BundleRangeError(error ?? "The bundle is gone.", "gone"));
        else reject(new Error(error ?? "The sandbox could not read the bundle."));
      };
      this.worker.postMessage({ type: "appos:range-read", url: this.url, start, end, fresh }, [port2]);
    });
  }
}
