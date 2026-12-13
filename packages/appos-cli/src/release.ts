/**
 * Signed CLI releases. The appOS site serves the CLI (`/appos-cli.tgz`) and
 * which release it is (`/appos-cli.json`), and an installed CLI updates itself from there (self-update.ts). The site
 * can serve the CLI but not change it: a release is signed where it is built, by the release workflow (the Deploy
 * workflow's "Sign the CLI" step, with the APPOS_CLI_RELEASE_KEY secret), and a CLI installs only a package one of the
 * keys below signed.
 *   - What is signed: one line of JSON, `["appos-cli-release/1", name, version, stamp, build, sha256]`: the package's
 *     name, version and build stamp (null when it has none), the release's build number (its commit's time, as the deploy
 *     runner or Deploy workflow that made it sets it: one per release, counting up) and the SHA-256 of the .tgz's exact bytes. Ed25519.
 *   - A new key: add it here, ship a CLI with both, then sign with the new one. A key is dropped only once no CLI that
 *     still needs it is out.
 */
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

/**
 * The release keys this CLI trusts: Ed25519 public keys, base64 of their SPKI DER (`openssl pkey -pubout -outform DER
 * | base64`). Each one's fingerprint, the SHA-256 of those bytes, is beside it.
 *
 * A CLI from before a key was pinned here trusts none, so it never updates itself (`appos update` says why): it is
 * installed again with the site's install line.
 */
export const RELEASE_KEYS: readonly string[] = [
  // The Deploy workflow's APPOS_CLI_RELEASE_KEY, made Nov 28, 2026.
  // Fingerprint e231d773a7da9e4741dace4793c4fb4ac7c4474891e6d36040b41df806df09a3.
  "MCowBQYDK2VwAyEAukeRa/6cE7UwdLIupxwQHpZsg6okn9Pu2NbcqYKDscM=",
];

/** The domain of a release signature: never a Board CLI release's (`board-cli-release/2`), nor anything else signed. */
export const RELEASE_DOMAIN = "appos-cli-release/1";

/** Which release a package is, as its signature names it. */
export type Release = { name: string; version: string; stamp?: number; build: number };

/** The SHA-256 of a package's bytes, hex. */
export const sha256Of = (tgz: Uint8Array) => createHash("sha256").update(tgz).digest("hex");

/** The bytes a release signature signs (above): the same for a package's bytes or its SHA-256. */
export function releaseMessage(tgz: Uint8Array | { sha256: string }, release: Release): Buffer {
  const sha256 = tgz instanceof Uint8Array ? sha256Of(tgz) : tgz.sha256;
  return Buffer.from(JSON.stringify([RELEASE_DOMAIN, release.name, release.version, release.stamp ?? null, release.build, sha256]));
}

/** The release signature of a package (base64), with the release key's private half (PEM, or a key object). */
export function signRelease(tgz: Uint8Array | { sha256: string }, release: Release, privateKey: string | KeyObject): string {
  if (!Number.isInteger(release.build) || release.build <= 0) throw new Error(`A release needs its build number (a whole number above 0), not ${String(release.build)}.`);
  return sign(null, releaseMessage(tgz, release), privateKey).toString("base64");
}

/** A key's fingerprint: the SHA-256 of its SPKI DER, hex. */
export const fingerprint = (key: string) => createHash("sha256").update(Buffer.from(key, "base64")).digest("hex");

/** A public key in RELEASE_KEYS' form (base64 SPKI DER), from a public or private key object. */
export const releaseKeyOf = (key: KeyObject): string => (key.type === "public" ? key : createPublicKey(key)).export({ type: "spki", format: "der" }).toString("base64");

/** Whether `signature` is a release signature of these exact bytes, as this release, by one of `keys`. */
export function verifyRelease(tgz: Uint8Array, release: Release, signature: unknown, keys: readonly string[] = RELEASE_KEYS): boolean {
  // An Ed25519 signature is 64 bytes: 88 characters of base64.
  if (typeof signature !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return false;
  if (!Number.isInteger(release.build) || release.build <= 0) return false;
  const message = releaseMessage(tgz, release);
  const bytes = Buffer.from(signature, "base64");
  return keys.some((key) => {
    try {
      const pub = createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
      return pub.asymmetricKeyType === "ed25519" && verify(null, message, pub, bytes);
    } catch {
      return false;
    }
  });
}
