// What an embedding page keeps of each app it embeds, in its localStorage: one record per URL (or per DID, for URLs of
// one build), written by the loader as it reads a bundle and by stageBundle as an update is applied.
import { parseDid } from "../../../workers/dashboard/src/lib/swbn/identity.ts";
import type { CachedBundleMeta } from "../../../workers/dashboard/src/lib/read-hosted.ts";
import type { ManifestInfo } from "../../../workers/dashboard/src/lib/swbn/manifest.ts";
import type { Release } from "../../../workers/dashboard/src/lib/swbn/release.ts";
import { BUNDLE_HASH } from "../../../workers/dashboard/src/lib/swbn/integrity.ts";

export const EMBED_CACHE_PREFIX = "appos:embed:v1:";

export interface EmbedCacheEntry extends CachedBundleMeta {
  /** Primary document path once the sandbox has stored this build: lets repeat visits open directly and offline. */
  primaryPath?: string;
  /** SHA-256 of the bytes, hex, for a bundle this page sent whole: the sandbox stores it under it (appos:open). */
  stored?: string;
}

/** The manifest a record keeps for a bundle the page read whole: its permissions and release. */
export function manifestKept(permissions: ManifestInfo["permissions"] | undefined, release: Release | undefined): ManifestInfo {
  return { ...(permissions && { permissions }), ...(release && { version: release.version, ...(release.build !== undefined && { build: release.build }) }) } as ManifestInfo;
}

export function readEmbedCache(key: string): EmbedCacheEntry | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return undefined;
    const c = JSON.parse(raw) as Partial<EmbedCacheEntry>;
    if (typeof c.did !== "string" || typeof c.hash !== "string" || !BUNDLE_HASH.test(c.hash) || !parseDid(c.did)) return undefined;
    return {
      did: c.did,
      hash: c.hash,
      manifest: c.manifest && typeof c.manifest === "object" ? c.manifest : {},
      name: typeof c.name === "string" ? c.name : undefined,
      icon: typeof c.icon === "string" ? c.icon : undefined,
      primaryPath: typeof c.primaryPath === "string" && c.primaryPath.startsWith("/") ? c.primaryPath : undefined,
      stored: typeof c.stored === "string" && /^[0-9a-f]{64}$/.test(c.stored) ? c.stored : undefined,
    };
  } catch {
    return undefined;
  }
}

export function writeEmbedRecord(key: string, entry: EmbedCacheEntry) {
  localStorage.setItem(key, JSON.stringify(entry));
}

/** The keys of this page's records. */
export function embedRecordKeys(): string[] {
  return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => !!k?.startsWith(EMBED_CACHE_PREFIX));
}
