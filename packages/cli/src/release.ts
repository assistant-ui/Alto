/**
 * Signed CLI releases. The Alto site serves the CLI (`/alto-cli.tgz`, and `/appos-cli.tgz` for CLIs from before the
 * Alto rename) and which release it is (`/alto-cli.json`, `/appos-cli.json`), and an installed CLI updates itself from there (self-update.ts). The site
 * can serve the CLI but not change it: a release is signed where it is built, by the deploy (scripts/deploy.mjs's
 * sign step, with the ALTO_CLI_RELEASE_KEY secret), and a CLI installs only a package one of the
 * keys below signed.
 *   - What is signed: one line of JSON, `["appos-cli-release/1", name, version, stamp, build, sha256]`: the package's
 *     name, version and build stamp (null when it has none), the release's build number (its commit's time, as the deploy
 *     runner that made it sets it: one per release, counting up) and the SHA-256 of the .tgz's exact bytes. Ed25519.
 *   - One key is pinned so far: the one the deploy signs with. There is room for a backup, kept offline, that signs
 *     nothing until the first is lost or leaked: an installed CLI takes a release either one signed, so it can still be
 *     moved to a CLI with other keys. Making it, and replacing the first key with it: docs/release-keys.md.
 */
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

/**
 * The key the deploy signs with (ALTO_CLI_RELEASE_KEY), made Nov 28, 2026: an Ed25519 public key, base64 of its SPKI DER.
 * Fingerprint, the SHA-256 of those bytes: e231d773a7da9e4741dace4793c4fb4ac7c4474891e6d36040b41df806df09a3.
 */
const FIRST_KEY = "MCowBQYDK2VwAyEAukeRa/6cE7UwdLIupxwQHpZsg6okn9Pu2NbcqYKDscM=";

/**
 * The backup key's public half, in the same form, with its fingerprint in this comment. Its private half is offline, in
 * 1Password. Not made yet: undefined, never a stand-in, since a stand-in is a key somebody may be able to sign for.
 */
const BACKUP_KEY: string | undefined = undefined;

/** What every key here begins with: SPKI DER's 12 bytes that say Ed25519, before the key's own 32. */
const ED25519_SPKI = "302a300506032b6570032100";

/** The keys among `keys`, or why they aren't what this CLI may pin: each is an Ed25519 public key, written exactly as releaseKeyOf writes it, once. */
export function pinned(...keys: (string | undefined)[]): string[] {
  const set = keys.filter((k) => k !== undefined);
  for (const key of set) {
    const der = Buffer.from(key, "base64");
    if (der.length !== 44 || !der.toString("hex").startsWith(ED25519_SPKI) || der.toString("base64") !== key) throw new Error(`Not an Ed25519 public key as release.ts pins one: ${JSON.stringify(key.slice(0, 80))}`);
  }
  if (new Set(set).size !== set.length) throw new Error("The same release key is pinned twice: the backup must be a key of its own.");
  return set;
}

/**
 * The release keys this CLI trusts. A CLI from before a key was pinned here trusts none, so it never updates itself
 * (`alto update` says why): it is installed again with the site's install line.
 */
export const RELEASE_KEYS: readonly string[] = [FIRST_KEY, BACKUP_KEY].filter((k) => k !== undefined);

/** The domain of a release signature: never a Board CLI release's (`board-cli-release/2`), nor anything else signed. */
const RELEASE_DOMAIN = "appos-cli-release/1";

/** Which release a package is, as its signature names it. */
export type Release = { name: string; version: string; stamp?: number; build: number };

/** The SHA-256 of a package's bytes, hex. */
export const sha256Of = (tgz: Uint8Array) => createHash("sha256").update(tgz).digest("hex");

/** The bytes a release signature signs (above). */
function releaseMessage(tgz: Uint8Array, release: Release): Buffer {
  return Buffer.from(JSON.stringify([RELEASE_DOMAIN, release.name, release.version, release.stamp ?? null, release.build, sha256Of(tgz)]));
}

/** The release signature of a package (base64), with the release key's private half. */
export function signRelease(tgz: Uint8Array, release: Release, privateKey: KeyObject): string {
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
