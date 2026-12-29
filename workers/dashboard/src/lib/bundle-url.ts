// Where the cloud's builds are public (AUI-868): the appos-bundles R2 bucket, on its custom domain. The cloud's AppStore
// writes a build there once it has verified it; anyone reads it there, by range, with no Worker in the way.

// *.auiusercontent.com is on the Public Suffix List, so apps.auiusercontent.com and cdn.auiusercontent.com are public
// suffixes of their own, and each hostname under one is a site of its own: bundles.cdn.auiusercontent.com is the CDN's.
export const BUNDLES_ORIGIN = "https://bundles.cdn.auiusercontent.com";

/**
 * A build's object in the bucket: under its app's DID, because the hash alone doesn't name the app (alto.did is
 * optional in a manifest, so the same .wbn can be signed as two DIDs). So one app's publish or prune never reaches
 * another's copy.
 */
export const bundleObject = (did: string, hash: string) => `${did}/${hash}`;

/** A build's public address: its object's key, the DID as one path segment. */
export const bundleUrl = (did: string, hash: string) => `${BUNDLES_ORIGIN}/${encodeURIComponent(did)}/${hash}`;

/**
 * A build's old address on the dashboard, /api/cloud/bundles/<DID>/<hash>: it redirects to bundleUrl. Remove on
 * Jan 12, 2027, with keptBundle's second pattern (workers/cloud/apps/store/bundles.ts): installs from before AUI-868 may store it.
 */
export const BUNDLE_BY_HASH = /^\/api\/cloud\/bundles\/([^/]+)\/((?:[0-9a-f]{64}){1,2})$/;

/**
 * Files of a build in one request, /api/cloud/bundles/<DID>/<hash>/files?at=<offset>,… on the store (AUI-913,
 * swbn/range.ts BatchRead): what a sandbox lacks of a build it updates to.
 */
export const BUNDLE_FILES = /^\/api\/cloud\/bundles\/([^/]+)\/((?:[0-9a-f]{64}){1,2})\/files$/;

/** The store whose Worker answers BUNDLE_FILES for the builds BUNDLES_ORIGIN serves. */
export const STORE_ORIGIN = "https://appos.assistant-ui.workers.dev";

/** Where a build at `url` answers BUNDLE_FILES: for a build BUNDLES_ORIGIN serves, its path on STORE_ORIGIN. */
export function bundleFilesUrl(url: string): string | undefined {
  const u = new URL(url);
  const m = u.origin === BUNDLES_ORIGIN ? /^\/([^/]+)\/((?:[0-9a-f]{64}){1,2})$/.exec(u.pathname) : null;
  return m ? `${STORE_ORIGIN}/api/cloud/bundles/${m[1]}/${m[2]}/files` : undefined;
}
