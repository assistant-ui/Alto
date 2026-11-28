/**
 * Signed CLI releases (AUI-465). A Board build serves the CLI packed beside it, and a CLI installed with npm installs a
 * newer one from its boards by itself (self-update.ts). So a release's package is signed where it is built, with a
 * release key that never leaves the machine that publishes releases, and a CLI installs only a package one of the keys
 * below signed: a board, or the host it runs on, can serve the CLI but not change it.
 *   - What is signed: one line of JSON, `["board-cli-release/2", name, version, stamp, build, sha256]`: the package's
 *     name, version and build stamp (null when it has none), the release's build number (the Board build it was
 *     published with: one per release, counting up) and the SHA-256 of the .tgz's exact bytes. Ed25519.
 *   - Only a release is signed: scripts/pack.mjs signs when apps/board/scripts/publish.mjs builds (BOARD_CLI_RELEASE=1,
 *     BOARD_BUILD), from a clean checkout whose HEAD is on GitHub's main, with only the files git tracks, and the key at
 *     BOARD_CLI_RELEASE_KEY, else ~/.config/appos/keys/board-cli-release.pem (readable by whoever builds on that
 *     machine: accepted, the threat being a board or its host). Every other build's package is unsigned, and no CLI of
 *     this version updates itself to it.
 *   - Where: the Board serves the signature and the build beside the package, `cli.signature` and `cli.build` of GET
 *     api/board/cli-install (apps/board/src/actor/cli.ts).
 *   - A new key: add it here, ship a CLI with both, then sign with the new one. A key is dropped only once no CLI that
 *     still needs it is out.
 */
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

/**
 * The release keys this CLI trusts: Ed25519 public keys, base64 of their SPKI DER (`openssl pkey -pubout -outform DER
 * | base64`). Each one's fingerprint, the SHA-256 of those bytes, is beside it.
 */
export const RELEASE_KEYS: readonly string[] = [
  // board-cli-release (Nov 27, 2026): sha256 98a12dfad6273e940a53485835de9c31c0e7293d36249eb0c628973e3029689b
  "MCowBQYDK2VwAyEAVHoD8lcFWOIDBO2TYZMT5HX8B4NZvrI9m8QyR/0JNYA=",
];

/** Which release a package is, as its signature names it. */
export type Release = { name: string; version: string; stamp?: number; build: number };

/** The SHA-256 of a package's bytes, hex. */
export const sha256Of = (tgz: Uint8Array) => createHash("sha256").update(tgz).digest("hex");

/** The bytes a release signature signs (above). */
export function releaseMessage(tgz: Uint8Array, release: Release): Buffer {
  return Buffer.from(JSON.stringify(["board-cli-release/2", release.name, release.version, release.stamp ?? null, release.build, sha256Of(tgz)]));
}

/** The release signature of a package (base64), with the release key's private half (PEM, or a key object). */
export function signRelease(tgz: Uint8Array, release: Release, privateKey: string | KeyObject): string {
  if (!Number.isInteger(release.build) || release.build <= 0) throw new Error(`A release needs its build number (a whole number above 0), not ${String(release.build)}.`);
  return sign(null, releaseMessage(tgz, release), privateKey).toString("base64");
}

/** A key's fingerprint: the SHA-256 of its SPKI DER, hex. */
export const fingerprint = (key: string) => createHash("sha256").update(Buffer.from(key, "base64")).digest("hex");

/** A public key in RELEASE_KEYS' form (base64 SPKI DER), from a public or private key object. */
export const releaseKeyOf = (key: KeyObject): string => createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64");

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
