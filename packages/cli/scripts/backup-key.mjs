#!/usr/bin/env node
// The backup release key (docs/release-keys.md), which never touches a disk here:
//   node scripts/backup-key.mjs make    a new Ed25519 key: its private half (PEM) into a pipe, and nowhere else; its
//                                       public half and fingerprint, for src/release.ts, to the terminal
//   node scripts/backup-key.mjs check   reads the private half from a pipe, and says whether src/release.ts pins it
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { isatty } from "node:tty";
import { RELEASE_KEYS, fingerprint, releaseKeyOf, signRelease, verifyRelease } from "../src/release.ts";

const said = (key) => `Public half:  ${releaseKeyOf(key)}\nFingerprint:  ${fingerprint(releaseKeyOf(key))}`;
const stop = (why) => {
  console.error(why);
  process.exit(1);
};
const mode = process.argv[2];
if (mode === "make") {
  if (process.stdout.isTTY) stop("This prints a private key: pipe it into 1Password (docs/release-keys.md), not to the terminal.");
  const { privateKey } = generateKeyPairSync("ed25519");
  process.stdout.write(privateKey.export({ type: "pkcs8", format: "pem" }));
  console.error(said(privateKey));
} else if (mode === "check") {
  // Never process.stdin: touching it makes the pipe non-blocking, and reading a key still on its way (op asks first) fails.
  if (isatty(0)) stop("Pipe the private half in (docs/release-keys.md).");
  const pem = readFileSync(0);
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    stop("That isn't a private key.");
  }
  if (key.asymmetricKeyType !== "ed25519") stop("That isn't an Ed25519 key.");
  console.error(said(key));
  // A signature it makes, checked with the keys this CLI pins, as an installed CLI checks a release.
  const release = { name: "alto-cli", version: "0.0.0", build: 1 };
  const bytes = Buffer.from("a release");
  if (!verifyRelease(bytes, release, signRelease(bytes, release, key))) stop("src/release.ts does NOT pin this key: no installed CLI takes a release it signs.");
  console.error("src/release.ts pins this key.");
} else stop("Usage: node scripts/backup-key.mjs make | check");
