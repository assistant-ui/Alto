// Forking an app: the bundle part. A fork is the same build under a new identity: its manifest loses what tied it to
// its publisher (appos.did, appos.update, appos.channels) and gains one appos.heritage entry naming the app it was
// forked from; every other file stays as it was. Signed with a new key made on this device (src/lib/fork.ts), it is a
// new did:key app on a new origin, so nothing kept under the original's DID (its origin's storage, its tokens on
// hosts, its sign-ins, what it sealed) is the fork's. Spec: apps/examples/gallery/docs/01-spec/02-signing.md, "Forks".
import { manifestRewriter } from "./pack.ts";
import { MAX_HERITAGE, parseHeritage, type Heritage } from "./swbn/manifest.ts";

/** The app a fork is made from, as its heritage entry says it. */
export interface ForkedFrom {
  did: string;
  name?: string;
  version?: string;
  build?: number;
}

/** `manifest` as the fork's: no appos.did, appos.update or appos.channels, and `from` added to appos.heritage (oldest first). */
export function forkedManifest(manifest: Record<string, unknown>, from: ForkedFrom, forked: string): Record<string, unknown> {
  const { did: _did, update: _update, channels: _channels, heritage, ...appos } =
    manifest.appos && typeof manifest.appos === "object" ? (manifest.appos as Record<string, unknown>) : {};
  const entry: Heritage = {
    did: from.did,
    ...(from.name ? { name: from.name.slice(0, 200) } : {}),
    ...(from.version ? { version: from.version.slice(0, 100) } : {}),
    ...(from.build ? { build: from.build } : {}),
    forked,
  };
  return { ...manifest, appos: { ...appos, heritage: [...(parseHeritage(heritage) ?? []), entry].slice(-MAX_HERITAGE) } };
}

/**
 * The unsigned .wbn of a fork of the app whose .wbn is `wbn`. Undefined for a bundle appOS's packer didn't write, or
 * one without a manifest: those can't be forked yet.
 */
export function forkWbn(wbn: Uint8Array, from: ForkedFrom, now = new Date()): Uint8Array | undefined {
  return manifestRewriter(wbn)?.((manifest) => forkedManifest(manifest, from, now.toISOString().slice(0, 10)));
}
