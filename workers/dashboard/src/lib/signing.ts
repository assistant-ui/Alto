// Local signing for apps made on this device. Each app gets its own Ed25519
// key, generated with WebCrypto and stored non-extractable in IndexedDB. The
// app's identity is that key's did:key, so re-signing with the same key
// keeps its origin and its data.
import { KEYS, req, store } from "./db";
import { didKeyFor } from "./swbn/identity";
import { ownBuild, withBuild } from "./pack";
import { signBundle, webCryptoSigner, type Signer } from "./swbn/integrity";
import { MAX_BUILD } from "./swbn/release";

interface StoredKey {
  did: string;
  privateKey: CryptoKey;
  publicRaw: Uint8Array;
  createdAt: number;
  /** The last build signed with it (signBuild). */
  build?: number;
}

/**
 * A new Ed25519 key pair. Playwright's WebKit on Linux (the CI's iPhone tests) fails about one generateKey in 130 with
 * an OperationError (3 of 400 in a probe), so an unsigned app dropped there sometimes didn't install: "The operation
 * failed for an operation-specific reason". Nothing holds a key that wasn't made, so another try is as good.
 */
export async function newEd25519Pair(
  generate = () => crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]),
): Promise<CryptoKeyPair> {
  for (let tries = 1; ; tries++) {
    try {
      return (await generate()) as CryptoKeyPair;
    } catch (error) {
      if (tries >= 5 || (error as { name?: unknown } | null)?.name !== "OperationError") throw error;
    }
  }
}

/** Makes a new signing key. Returns its did:key. */
export async function createSigningKey(): Promise<string> {
  const pair = await newEd25519Pair();
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const did = didKeyFor(publicRaw);
  const record: StoredKey = { did, privateKey: pair.privateKey, publicRaw, createdAt: Date.now() };
  await req((await store("readwrite", KEYS)).put(record));
  return did;
}

export async function getSigner(did: string): Promise<Signer | undefined> {
  const record = (await req((await store("readonly", KEYS)).get(did))) as StoredKey | undefined;
  return record && webCryptoSigner(record.privateKey, record.publicRaw);
}

/** True if this device holds the private key of a did:key. */
export async function hasKey(did: string): Promise<boolean> {
  return (await req((await store("readonly", KEYS)).count(did))) > 0;
}

/** Signs a .wbn (or re-signs a .swbn's contents) as the key's did:key. */
export async function signWithKey(bytes: Uint8Array, did: string): Promise<Uint8Array> {
  const signer = await getSigner(did);
  if (!signer) throw new Error("The signing key for this app is not on this device.");
  return signBundle(bytes, did, [signer]);
}

/** Signs an unsigned bundle with a brand-new key. */
export async function signWithNewKey(bytes: Uint8Array): Promise<{ bundle: Uint8Array; did: string }> {
  const did = await createSigningKey();
  return { bundle: await signWithKey(bytes, did), did };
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
  await req(keys.put({ ...record, build }));
  return build;
}

/**
 * Signs a .wbn as the key's did:key with the next build (nextBuild) in its manifest's appos.build, as `appos dev`
 * does: each bundle signed here is its own build, since a copy refuses a second bundle under a build it ran. A bundle
 * this can't rewrite (no manifest, or not packed by appOS's packer) is signed as it is.
 */
export async function signBuild(bytes: Uint8Array, did: string): Promise<Uint8Array> {
  if (!withBuild(bytes, 1)) return signWithKey(bytes, did);
  return signWithKey(withBuild(bytes, await nextBuild(did, ownBuild(bytes)))!, did);
}
