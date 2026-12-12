// Where the cloud's builds are public (AUI-868): the appos-bundles R2 bucket, on its custom domain. The cloud's AppStore
// writes a build there once it has verified it; anyone reads it there, by range, with no Worker in the way.

// *.auiusercontent.com is on the Public Suffix List, so apps.auiusercontent.com and cdn.auiusercontent.com are public
// suffixes of their own, and each hostname under one is a site of its own: bundles.cdn.auiusercontent.com is the CDN's.
export const BUNDLES_ORIGIN = "https://bundles.cdn.auiusercontent.com";

/**
 * A build's object in the bucket: under its app's DID, because the hash alone doesn't name the app (appos.did is
 * optional in a manifest, so the same .wbn can be signed as two DIDs). So one app's publish or prune never reaches
 * another's copy.
 */
export const bundleObject = (did: string, hash: string) => `${did}/${hash}`;

/** A build's public address: its object's key, the DID as one path segment. */
export const bundleUrl = (did: string, hash: string) => `${BUNDLES_ORIGIN}/${encodeURIComponent(did)}/${hash}`;
