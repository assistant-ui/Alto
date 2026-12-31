import type { CloudExports } from "../../platform/rpc";
import { fetchDidDocument } from "../../../../packages/app-bundle/src/swbn/did-fetch";
import { ownTownFile } from "../../town";
import type { Env } from "../../platform/config";

/**
 * The DID resolver the shared verification code uses (/__alto/did?id=…). alto.town's own DID documents
 * (ownTownFile) are read from their store here, not over the internet: the same document its Worker serves.
 */
export function didFetcher(exports: CloudExports) {
  const fetcher = async (url: string, init?: RequestInit) => (await ownTownFile(exports, url)) ?? fetch(url, init);
  return (u: string) => fetchDidDocument(new URL(u, "https://cloud.invalid"), fetcher);
}

/** The page Mint's links open. */
export function mintOrigin(env: Pick<Env, "ALTO_SHELL_ORIGINS">): string {
  return new URL(env.ALTO_SHELL_ORIGINS.split(/\s+/).filter(Boolean)[0]!).origin;
}

export const storeName = (slug: string) => `s:${slug}`;

/** A public file (/mint/<store>/…): a DID document, a feed or the catalog, as JSON; null for none. */
export async function mintPublic(exports: CloudExports, store: string, app: string | undefined, file: string): Promise<unknown | null> {
  return exports.MintStore.getByName(storeName(store)).publicFile(app ?? null, file);
}
