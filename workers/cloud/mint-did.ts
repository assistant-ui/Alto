// A Mint app's DID: did:web:<the host that runs Mint>:mint:<store>:<app>. No imports, so the shell reads one with
// what wrote it (mint-core.ts mintUrls, the dashboard's publisher line).

/** A store or app name: 1 to 32 lowercase letters, digits or hyphens, starting with a letter and not ending in a hyphen. */
export const SLUG = /^[a-z][a-z0-9-]{0,30}[a-z0-9]$|^[a-z]$/;

/** The DID of `store`'s `app` on Mint at `host`. */
export const mintDid = (host: string, store: string, app: string) => `did:web:${host}:mint:${store}:${app}`;

/**
 * The store and app a Mint DID names, when `did` is one on `mintHost`. Any other did:web, a /mint/ path on another
 * host included, is undefined: only Mint's own host names a store.
 */
export function readMintDid(did: string, mintHost: string): { store: string; app: string } | undefined {
  const parts = did.split(":");
  if (parts.length !== 6 || parts[0] !== "did" || parts[1] !== "web" || parts[3] !== "mint") return undefined;
  if (!mintHost || parts[2] !== mintHost.toLowerCase()) return undefined;
  const [store, app] = [parts[4]!, parts[5]!];
  return SLUG.test(store) && SLUG.test(app) ? { store, app } : undefined;
}
