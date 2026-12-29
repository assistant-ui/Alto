import type { CloudExports } from "../../platform/rpc";
import { fetchDidDocument } from "../../../../packages/app-bundle/src/swbn/did-fetch";
import { parseMintPath } from "../../apps/publishing/mint-core";
import { ownTownFile } from "../../town";
import type { Env } from "../../platform/config";

/**
 * The DID resolver the shared verification code uses (/__alto/did?id=…). Mint's own DID documents (MintStore,
 * and alto.town's, ownTownFile) are read from their store here, not over the internet: the same document the public route serves.
 */
export function didFetcher(env: Pick<Env, "ALTO_SHELL_ORIGINS">, exports: CloudExports) {
  const origin = mintOrigin(env);
  const fetcher = async (url: string, init?: RequestInit) => {
    const town = await ownTownFile(exports, url);
    if (town) return town;
    const u = new URL(url);
    const m = u.origin === origin ? parseMintPath(u.pathname) : undefined;
    if (!m || m.file !== "did.json") return fetch(url, init);
    const doc = await mintPublic(exports, m.store, m.app, m.file);
    return doc ? new Response(JSON.stringify(doc), { headers: { "content-type": "application/did+json" } }) : new Response("Not found", { status: 404 });
  };
  return (u: string) => fetchDidDocument(new URL(u, "https://cloud.invalid"), fetcher);
}

export const storeName = (slug: string) => `s:${slug}`;

/** Mint's origin: its public files, its DIDs' host and the page its links open. */
export function mintOrigin(env: Pick<Env, "ALTO_SHELL_ORIGINS">): string {
  return new URL(env.ALTO_SHELL_ORIGINS.split(/\s+/).filter(Boolean)[0]!).origin;
}

/** A public file (/mint/<store>/…): a DID document, a feed or the catalog, as JSON; null for none. */
export async function mintPublic(exports: CloudExports, store: string, app: string | undefined, file: string): Promise<unknown | null> {
  return exports.MintStore.getByName(storeName(store)).publicFile(app ?? null, file);
}
