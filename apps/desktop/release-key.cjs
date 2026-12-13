// Signed Desktop releases, as the CLI's are (packages/appos-cli/src/release.ts): the feed's host can serve a release
// but not change one. sign-feed.cjs signs each latest.json where the release is built (release.cjs builds it first), with the private half of a key
// below (APPOS_DESKTOP_RELEASE_KEY, in nomOS's secret store), and the updater (update.cjs) installs only a build whose feed
// one of these keys signed.
//   - What is signed: one line of JSON, `["appos-desktop-release/1", version, build, url, sha256, notes]`, the feed's
//     own fields as it carries them (url as written, relative or not). Ed25519, base64, as the feed's `signature`.
//   - A new key: add it here, release a build with both, then sign with the new one.
const crypto = require("node:crypto");

/**
 * The keys this build trusts: Ed25519 public keys, base64 of their SPKI DER (`openssl pkey -pubout -outform DER |
 * base64`). Empty, a build installs no update, and sign-feed.cjs refuses to sign one.
 */
const RELEASE_KEYS = [
  // APPOS_DESKTOP_RELEASE_KEY in nomOS's secret store, made Dec 13, 2026.
  // Fingerprint cb3511ff024c118e6a1bf6a9d567c6a7b1188381531a2ebd48d56fe920b5952d.
  "MCowBQYDK2VwAyEA+xf7cEOQ+QT4d/DBCp0OdJYd/hO6QICcGogplckNM1E=",
];

const DOMAIN = "appos-desktop-release/1";

/** The bytes a feed's signature signs. */
const releaseMessage = (feed) => Buffer.from(JSON.stringify([DOMAIN, feed.version, feed.build, feed.url, feed.sha256, feed.notes ?? ""]));

/** The feed's signature (base64) with a private key (PEM or key object). */
const signFeed = (feed, privateKey) => crypto.sign(null, releaseMessage(feed), privateKey).toString("base64");

/** Whether `feed.signature` signs this feed, by one of RELEASE_KEYS. */
function verifyFeed(feed) {
  const signature = feed.signature;
  // An Ed25519 signature is 64 bytes: 88 characters of base64.
  if (typeof signature !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return false;
  const message = releaseMessage(feed);
  const bytes = Buffer.from(signature, "base64");
  return RELEASE_KEYS.some((key) => {
    try {
      const pub = crypto.createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
      return pub.asymmetricKeyType === "ed25519" && crypto.verify(null, message, pub, bytes);
    } catch {
      return false;
    }
  });
}

module.exports = { RELEASE_KEYS, signFeed, verifyFeed };
