// Signed Web Bundles (.swbn): an integrity block in front of a .wbn, per
// https://github.com/WICG/webpackage/blob/main/explainers/integrity-signature.md
//
//   integrity-block = [
//     magic:      h'F0 9F 96 8B F0 9F 93 A6',   ; "🖋📦"
//     version:    h'32 62 00 00',               ; "2b\0\0", as Chrome and wbn-sign write
//     attributes: { "webBundleId": tstr },
//     signatures: [ [ { "ed25519PublicKey": bstr .size 32 }, signature: bstr ] ]
//
// The format also allows ecdsaP256SHA256PublicKey; appOS takes only Ed25519.
//   ]
//
// Each signature covers, each prefixed with its 64-bit big-endian length:
// the SHA-512 of the .wbn, the integrity block with an empty signature list,
// and that signature's attributes map.
//
// Verification uses only WebCrypto, so the sandbox runs it in the browser.
import { equal, sha512 } from "./digest.ts";
import { CborError, encodeCbor, readCbor, type CborItem, type CborValue } from "./cbor.ts";
import { formatKey, type PublicKey } from "./keys.ts";
import { buildFileList, FILES_ATTRIBUTE } from "./range.ts";

const MAGIC = Uint8Array.from([0xf0, 0x9f, 0x96, 0x8b, 0xf0, 0x9f, 0x93, 0xa6]);
/**
 * "2b\0\0", what Chrome and wbn-sign 0.3.x write and read. (The explainer's
 * text says "2\0\0\0"; implementations use 2b.) The only version accepted.
 */
const VERSION = Uint8Array.from([0x32, 0x62, 0x00, 0x00]);

const MAX_SIGNATURES = 8;
/** Web Bundle magic: CBOR array header then "🌐📦" as a byte string. */
const WBN_MAGIC = Uint8Array.from([0xf0, 0x9f, 0x8c, 0x90, 0xf0, 0x9f, 0x93, 0xa6]);

interface BundleSignature {
  key: PublicKey;
  signature: Uint8Array;
  /** The signature's attributes map, as raw CBOR. */
  attributes: Uint8Array;
}

export interface SignedBundle {
  webBundleId: string;
  signatures: BundleSignature[];
  /** The integrity block with an empty signature list: part of what's signed. */
  stripped: Uint8Array;
  /** The .wbn after the integrity block (with a partial read, as much of it as was read). */
  bundle: Uint8Array;
  /** The integrity block's attributes: webBundleId, and apposFiles when signed with one (range.ts). */
  blockAttributes: Map<CborValue, CborValue>;
  /** The integrity block's length in bytes. */
  blockLength: number;
}

/** True if the bytes start with the integrity block magic. */
export function isSigned(bytes: Uint8Array): boolean {
  // [ (0x84), bstr(8) (0x48), magic... ]
  return bytes.length > 10 && bytes[0] === 0x84 && bytes[1] === 0x48 && equal(bytes.subarray(2, 10), MAGIC);
}

/** True if the bytes look like an unsigned Web Bundle. */
export function isWebBundle(bytes: Uint8Array): boolean {
  // b2 bundles: [ (0x85) , bstr(8) (0x48), "🌐📦" ... ]
  return bytes.length > 10 && bytes[1] === 0x48 && equal(bytes.subarray(2, 10), WBN_MAGIC);
}

export class FormatError extends Error {
  /** The bytes stopped short of the integrity block's end (CborError.truncated). */
  readonly truncated: boolean;
  constructor(message: string, truncated = false) {
    super(`Not a valid signed bundle: ${message}`);
    this.truncated = truncated;
  }
}

/** Parses the integrity block. Does not check any signature. */
export function parseSignedBundle(bytes: Uint8Array): SignedBundle {
  if (!isSigned(bytes)) {
    throw new FormatError(isWebBundle(bytes) ? "it is an unsigned .wbn" : "no integrity block");
  }
  let block: CborItem;
  try {
    block = readCbor(bytes);
  } catch (e) {
    throw e instanceof CborError ? new FormatError(e.message, e.truncated) : new FormatError(String(e));
  }
  const [magic, version, attributes, signatures] = block.items ?? [];
  if (!Array.isArray(block.value) || block.items!.length !== 4) throw new FormatError("integrity block must have 4 parts");
  if (!(magic.value instanceof Uint8Array) || !equal(magic.value, MAGIC)) throw new FormatError("bad magic");
  if (!(version.value instanceof Uint8Array) || !equal(version.value, VERSION)) {
    throw new FormatError("unsupported integrity block version");
  }
  if (!(attributes.value instanceof Map)) throw new FormatError("attributes must be a map");
  const id = attributes.value.get("webBundleId");
  if (typeof id !== "string" || id === "") throw new FormatError("webBundleId missing");
  if (!Array.isArray(signatures.value)) throw new FormatError("signatures must be a list");
  const list = signatures.items!;
  if (list.length === 0) throw new FormatError("no signatures");
  if (list.length > MAX_SIGNATURES) throw new FormatError("too many signatures");

  const out: BundleSignature[] = list.map((sig) => {
    const [attrs, value] = sig.items ?? [];
    if (!Array.isArray(sig.value) || sig.items!.length !== 2) throw new FormatError("signature must be [attributes, signature]");
    if (!(attrs.value instanceof Map)) throw new FormatError("signature attributes must be a map");
    if (!(value.value instanceof Uint8Array)) throw new FormatError("signature must be bytes");
    // Exactly one attribute, a known public key type. Anything else is refused.
    const entries = [...attrs.value];
    if (entries.length !== 1 || entries[0][0] !== "ed25519PublicKey") {
      throw new FormatError("each signature needs exactly one ed25519PublicKey");
    }
    const raw = entries[0][1];
    if (!(raw instanceof Uint8Array) || raw.length !== 32) throw new FormatError("bad ed25519PublicKey");
    return {
      key: { type: "ed25519", raw },
      signature: value.value,
      attributes: bytes.slice(attrs.start, attrs.end),
    };
  });

  // The signed form: same bytes, signature list replaced by an empty one.
  const stripped = new Uint8Array(signatures.start + 1);
  stripped.set(bytes.subarray(0, signatures.start));
  stripped[signatures.start] = 0x80;
  return {
    webBundleId: id,
    signatures: out,
    stripped,
    bundle: bytes.subarray(block.end),
    blockAttributes: attributes.value,
    blockLength: block.end,
  };
}

/** The .wbn inside a signed bundle, or the bytes as they are if unsigned. */
export function innerBundle(bytes: Uint8Array): Uint8Array {
  return isSigned(bytes) ? parseSignedBundle(bytes).bundle : bytes;
}

function u64(n: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(n));
  return out;
}

/** The bytes a signature covers. */
function dataToBeSigned(
  bundleHash: Uint8Array,
  stripped: Uint8Array,
  attributes: Uint8Array,
): Uint8Array {
  const parts = [bundleHash, stripped, attributes];
  const out = new Uint8Array(parts.reduce((n, p) => n + 8 + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(u64(p.length), at);
    out.set(p, at + 8);
    at += 8 + p.length;
  }
  return out;
}

/** Whether `signature` is `key`'s Ed25519 signature over `data`. */
export async function verifyOne(key: PublicKey, signature: Uint8Array, data: Uint8Array): Promise<boolean> {
  try {
    const k = await crypto.subtle.importKey("raw", key.raw as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, k, signature as BufferSource, data as BufferSource);
  } catch {
    return false;
  }
}

/**
 * Checks every signature against the bundle. Throws unless all of them are
 * valid. Returns the signing keys as "ed25519:<base64url>" strings. Says
 * nothing about whether the keys may sign for the bundle's id.
 *
 * `wbnHash` is the .wbn's SHA-512 when the caller has it: computed already
 * (verifyBundle hashes the .wbn once), or taken from the signed file list by a
 * range-loaded bundle (range.ts), which checks each file it reads against that
 * list instead.
 */
export async function verifySignatures(signed: SignedBundle, wbnHash?: Uint8Array): Promise<string[]> {
  const hash = wbnHash ?? (await sha512(signed.bundle));
  const keys: string[] = [];
  for (const sig of signed.signatures) {
    const data = dataToBeSigned(hash, signed.stripped, sig.attributes);
    if (!(await verifyOne(sig.key, sig.signature, data))) {
      throw new Error("The bundle's signature does not match its contents. It may have been changed after signing.");
    }
    keys.push(formatKey(sig.key));
  }
  return keys;
}

/** Something that can sign: a WebCrypto key pair, or a Node key in the CLI. */
export interface Signer {
  key: PublicKey;
  sign(data: Uint8Array): Promise<Uint8Array>;
}

/** Wraps an Ed25519 WebCrypto private key (extractable or not). */
export function webCryptoSigner(privateKey: CryptoKey, publicRaw: Uint8Array): Signer {
  return {
    key: { type: "ed25519", raw: publicRaw },
    sign: async (data) =>
      new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, privateKey, data as BufferSource)),
  };
}

/**
 * The integrity block alone, for a .wbn whose SHA-512 is `wbnHash` and whose signed file list (range.ts
 * buildFileList) is `list`: what goes before the .wbn's bytes to make the .swbn. For a signer that never holds the
 * .wbn whole (Mint's signing in parts, workers/cloud/mint.ts).
 */
export async function signHead(list: Map<string, CborValue>, wbnHash: Uint8Array, webBundleId: string, signers: Signer[]): Promise<Uint8Array> {
  if (signers.length === 0) throw new Error("No signing key");
  const attributes = new Map<string, CborValue>([["webBundleId", webBundleId], [FILES_ATTRIBUTE, list]]);
  const stripped = encodeCbor([MAGIC, VERSION, attributes, []]);
  const sigs = [];
  for (const signer of signers) {
    const attrs = new Map([["ed25519PublicKey", signer.key.raw]]);
    const signature = await signer.sign(dataToBeSigned(wbnHash, stripped, encodeCbor(attrs)));
    sigs.push([attrs, signature]);
  }
  return encodeCbor([MAGIC, VERSION, attributes, sigs]);
}

/**
 * Signs a .wbn (or re-signs a .swbn's inner bundle) into a .swbn. The
 * integrity block carries the signed file list (range.ts) so the bundle can
 * also be loaded from a static host by range reads.
 */
export async function signBundle(
  bytes: Uint8Array,
  webBundleId: string,
  signers: Signer[],
): Promise<Uint8Array> {
  if (signers.length === 0) throw new Error("No signing key");
  const bundle = innerBundle(bytes);
  if (!isWebBundle(bundle)) throw new Error("Not a Web Bundle");
  // One SHA-512 of the .wbn: the list carries it, and the signatures sign it.
  const hash = await sha512(bundle);
  const block = await signHead(await buildFileList(bundle, hash), hash, webBundleId, signers);
  const out = new Uint8Array(block.length + bundle.length);
  out.set(block);
  out.set(bundle, block.length);
  return out;
}
