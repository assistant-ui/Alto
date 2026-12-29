// Forking an app: the bundle part. A fork is the same build under a new identity: its manifest loses what tied it to
// its publisher (alto.did, alto.update, alto.channels) and gains one alto.heritage entry naming the app it was
// forked from; every other file stays as it was. Signed with a new key made on this device (src/apps/fork/fork.ts), it is a
// new did:key app on a new origin, so nothing kept under the original's DID (its origin's storage, its tokens on
// hosts, its sign-ins, what it sealed) is the fork's.
import { manifestRewriter } from "../../../../../packages/app-bundle/src/pack.ts";
import { MAX_HERITAGE, parseHeritage, type Heritage } from "../../../../../packages/app-bundle/src/swbn/manifest.ts";
import { platformFields, withPlatformFields } from "../../../../../packages/app-bundle/src/swbn/platform-key.ts";

/** The app a fork is made from, as its heritage entry says it. */
export interface ForkedFrom {
  did: string;
  name?: string;
  version?: string;
  build?: number;
}

/** `manifest` as the fork's: no alto.did, alto.update or alto.channels, and `from` added to alto.heritage (oldest first). */
export function forkedManifest(manifest: Record<string, unknown>, from: ForkedFrom, forked: string): Record<string, unknown> {
  const { did: _did, update: _update, channels: _channels, heritage, ...alto } = platformFields(manifest) ?? {};
  const entry: Heritage = {
    did: from.did,
    ...(from.name ? { name: from.name.slice(0, 200) } : {}),
    ...(from.version ? { version: from.version.slice(0, 100) } : {}),
    ...(from.build ? { build: from.build } : {}),
    forked,
  };
  return withPlatformFields(manifest, { ...alto, heritage: [...(parseHeritage(heritage) ?? []), entry].slice(-MAX_HERITAGE) });
}

/**
 * What a fork of the app `name` is called: "My Canvas", or "My Canvas 2" when that is `taken`. A fork of one of those
 * counts on from it, never "My My Canvas": `from`, the names of the apps it was forked from (its heritage), tell a
 * number given here from one in the app's own name ("Route 66").
 */
export function forkName(name: string, from: readonly (string | undefined)[], taken: readonly string[]): string {
  const mine = (n: string) => (/^my /i.test(n) ? n : `My ${n}`);
  const counted = /^(.+) \d+$/.exec(name)?.[1];
  const base = counted && from.some((f) => f && mine(f) === counted) ? counted : mine(name);
  const used = new Set(taken.map((t) => t.toLowerCase()));
  for (let n = 1; ; n++) {
    const next = n === 1 ? base : `${base} ${n}`;
    if (!used.has(next.toLowerCase())) return next;
  }
}

/**
 * The unsigned .wbn of a fork of the app whose .wbn is `wbn`, called `name` when given. Undefined for a bundle Alto's packer didn't write, or
 * one without a manifest: those can't be forked yet.
 */
export function forkWbn(wbn: Uint8Array, from: ForkedFrom, name?: string): Uint8Array | undefined {
  return manifestRewriter(wbn)?.((manifest) => ({ ...forkedManifest(manifest, from, new Date().toISOString().slice(0, 10)), ...(name ? { name, short_name: name } : {}) }));
}
