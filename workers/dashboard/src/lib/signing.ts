// Local signing for apps made on this device. Each app gets its own ECDSA P-384
// key, generated with WebCrypto and stored non-extractable in IndexedDB. The
// app's identity is that key's did:key, so re-signing with the same key
// keeps its origin and its data.
import { KEYS, committed, req, store } from "./db";
import { didKeyFor } from "../../../../packages/app-bundle/src/swbn/identity";
import { signBundle, webCryptoSigner, type Signer } from "../../../../packages/app-bundle/src/swbn/integrity";
import { compressP384 } from "../../../../packages/app-bundle/src/swbn/keys";
import { MAX_BUILD } from "../../../../packages/app-bundle/src/swbn/release";

export interface StoredKey {
  did: string;
  privateKey: CryptoKey;
  publicRaw: Uint8Array;
  /** The last build signed with it (signBuild). */
  build?: number;
}

/** A new P-384 signing key, not kept yet. */
export async function newSigningKey(): Promise<StoredKey> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-384" }, false, ["sign", "verify"])) as CryptoKeyPair;
  const publicRaw = compressP384(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const did = didKeyFor({ type: "p384", raw: publicRaw });
  return { did, privateKey: pair.privateKey, publicRaw };
}

/** Makes a new P-384 signing key and keeps it. Returns its did:key (z82L…). */
export async function createSigningKey(): Promise<string> {
  const record = await newSigningKey();
  await committed((await store("readwrite", KEYS)).put(record));
  return record.did;
}

export const signerOf = (record: StoredKey): Signer => webCryptoSigner(record.privateKey, record.publicRaw);

/** The signer of a did:key whose key this device holds, else undefined. */
export async function getSigner(did: string): Promise<Signer | undefined> {
  const record = (await req((await store("readonly", KEYS)).get(did))) as StoredKey | undefined;
  return record && signerOf(record);
}

/** Deletes the key of `did` and its build counter: an app made with it is gone, and nothing signs as it again. */
export async function deleteKey(did: string): Promise<void> {
  await committed((await store("readwrite", KEYS)).delete(did));
}

/** True if this device holds the private key of a did:key. */
export async function hasKey(did: string): Promise<boolean> {
  return (await req((await store("readonly", KEYS)).count(did))) > 0;
}

/** Signs a .wbn (or re-signs a signed one's contents) as the key's did:key. */
async function signWithKey(bytes: Uint8Array, did: string): Promise<Uint8Array> {
  const signer = await getSigner(did);
  if (!signer) throw new Error("The signing key for this app is not on this device.");
  return signBundle(bytes, did, [signer]);
}

/**
 * The next build for the key `did`, kept beside it: above the last one signed with it, and at least `own`, the
 * manifest's. (None yet: above `own`, which a bundle signed before may have had.)
 */
async function nextBuild(did: string, own: number | undefined): Promise<number> {
  const keys = await store("readwrite", KEYS);
  const record = (await req(keys.get(did))) as StoredKey | undefined;
  if (!record) throw new Error("The signing key for this app is not on this device.");
  const build = Math.max((record.build ?? own ?? 0) + 1, own ?? 1);
  if (build > MAX_BUILD) throw new Error(`This app's next build would be ${build}, above ${MAX_BUILD}.`);
  await committed(keys.put({ ...record, build }));
  return build;
}

/**
 * Signs a .wbn as the key's did:key with the next build (nextBuild) in its manifest's alto.build, as `alto dev`
 * does: each bundle signed here is its own build, since a copy refuses a second bundle under a build it ran. A bundle
 * this can't rewrite (no manifest, or not packed by Alto's packer) is signed as it is.
 */
export async function signBuild(bytes: Uint8Array, did: string): Promise<Uint8Array> {
  const { buildRewriter, ownBuild } = await import("../../../../packages/app-bundle/src/pack");
  const rewrite = buildRewriter(bytes);
  if (!rewrite) return signWithKey(bytes, did);
  return signWithKey(rewrite(await nextBuild(did, ownBuild(bytes))), did);
}
