import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { didKeyFor, parseDid } from "../../app-bundle/src/swbn/identity.ts";
import { isWebBundle, signBundle as signApp } from "../../app-bundle/src/swbn/integrity.ts";
import { compressP384, toMultikey } from "../../app-bundle/src/swbn/keys.ts";
import { configDir } from "../src/config.ts";
import { shellWord } from "../src/shell.ts";
import { die, pathArg, typedIn } from "./arguments.mjs";

// --- Signing keys and app DIDs

/** Extracts Alto's PublicKey ({ type: "p384" | "ed25519", raw }) from a Node private key. */
export function publicKeyOf(privateKey) {
  if (privateKey.asymmetricKeyType === "ec") {
    const jwk = crypto.createPublicKey(privateKey).export({ format: "jwk" });
    if (jwk.crv !== "P-384") die(`Unsupported EC curve "${jwk.crv}"; use P-384.`);
    const uncompressed = new Uint8Array(97);
    uncompressed[0] = 0x04;
    uncompressed.set(Buffer.from(jwk.x, "base64url"), 1);
    uncompressed.set(Buffer.from(jwk.y, "base64url"), 49);
    return { type: "p384", raw: compressP384(uncompressed) };
  }
  if (privateKey.asymmetricKeyType === "ed25519") {
    return { type: "ed25519", raw: new Uint8Array(Buffer.from(crypto.createPublicKey(privateKey).export({ format: "jwk" }).x, "base64url")) };
  }
  die(`Unsupported key type "${privateKey.asymmetricKeyType}"; use a P-384 private key.`);
}

export const multikey = (pub) => toMultikey(pub);

export function readKey(file) {
  if (!existsSync(file)) die(`No key file at ${file}. Make one with: alto keygen ${shellWord(file)}`);
  const key = crypto.createPrivateKey(readFileSync(file));
  publicKeyOf(key);
  return key;
}

function writeKey(file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600, flag: "wx" });
  return privateKey;
}

/**
 * Signs a .wbn as `id` with the app's signBundle (imported as signApp). It hashes each file in the
 * bundle so it loads by range from any static host that answers Range requests.
 */
export async function signBundle(wbn, privateKey, id) {
  if (!isWebBundle(wbn)) die("Not a Web Bundle (.wbn).");
  const key = publicKeyOf(privateKey);
  const signer = {
    key,
    sign: async (data) =>
      key.type === "p384"
        ? new Uint8Array(crypto.sign("sha384", data, { key: privateKey, dsaEncoding: "ieee-p1363" }))
        : new Uint8Array(crypto.sign(null, data, privateKey)),
  };
  try {
    return Buffer.from(await signApp(wbn, id, [signer]));
  } catch (error) {
    die(error instanceof Error ? error.message : String(error));
  }
}

/** --did, else the manifest's alto.did, else the key's own did:key. */
export function resolveDid(flag, privateKey, declared) {
  const pub = publicKeyOf(privateKey);
  const own = didKeyFor(pub);
  if (flag && declared && flag !== declared) {
    die(`The manifest's alto.did is ${declared} but --did is ${flag}; Alto refuses bundles where they differ.`);
  }
  const did = flag ?? declared ?? own;
  if (!parseDid(did)) die(`"${did}" is not a supported DID. Use did:web:<host>[:path], did:plc:…, or leave --did off for ${own}.`);
  if (did.startsWith("did:key:") && did !== own) die(`${did} is a different key; this key signs as ${own}.`);
  return did;
}

/** Where push and dev keep the keys they make, and their build counters: ~/.config/alto/keys. */
export function keysDir() {
  return join(configDir(), "keys");
}

/**
 * The stable dev key for a folder or file: ~/.config/alto/keys/<name>-<hash>.pem.
 * `alto dev` uses its own (<name>-dev-<hash>.pem), so the dev slot is a
 * separate app, with its own origin and data, from what `alto push` installs.
 */
export function devKeyFile(path, variant = "") {
  const dir = keysDir();
  const tag = crypto.createHash("sha256").update(resolve(path)).digest("hex").slice(0, 12);
  const name = basename(path).replace(/\.wbn$/i, "").replace(/[^\w.-]+/g, "_").slice(0, 40) || "app";
  return join(dir, `${name}${variant}-${tag}.pem`);
}

export function devKey(path, variant) {
  const file = devKeyFile(path, variant);
  // An Ed25519 key made before Dec 19, 2026 stays: it is the app's did:key, so a new key would be another app, with
  // none of its data. New keys are P-384 (writeKey).
  if (existsSync(file)) return readKey(file);
  console.error(`New signing key for ${basename(path)}: ${file}`);
  return writeKey(file);
}

export function keygen(target, opts) {
  const file = pathArg(target ?? "alto-signing.key");
  if (existsSync(file)) die(`${file} exists; not overwriting it.`);
  const did = opts.did ?? "did:web:example.com";
  const web = parseDid(did);
  if (web?.method !== "web") die(`"${did}" is not a did:web like did:web:example.com:apps:todo.`);
  const key = writeKey(file);
  const pub = publicKeyOf(key);
  console.log(`Private key: ${file} (mode 600). Keep it secret.`);
  console.log(`did:key:     ${didKeyFor(pub)}`);
  console.log(`Multikey:    ${multikey(pub)}`);
  console.log(`\nSigned as its did:key (the default), the app needs nothing published.`);
  console.log(`To publish it as ${did}, serve this at ${web.url}`);
  console.log(`(HTTPS, no redirects to other hosts):\n`);
  const vm = `${did}#alto`;
  console.log(
    JSON.stringify(
      {
        "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
        id: did,
        verificationMethod: [{ id: vm, type: "Multikey", controller: did, publicKeyMultibase: multikey(pub) }],
        assertionMethod: [vm],
      },
      null,
      2,
    ),
  );
  console.log(`\nThen: alto sign <dir> --key ${shellWord(relative(typedIn, file) || file)} --did ${shellWord(did)}`);
}
