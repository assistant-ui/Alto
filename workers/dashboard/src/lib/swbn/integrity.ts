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
//
// appOS bundles (sections.ts, AUI-846) are signed inside the .wbn instead: a SignedBundle of format "wbn". Until
// every published app is signed so, both are read.
import { equal, hex, sha512 } from "./digest.ts";
import { CborError, decodeCbor, encodeCbor, readCbor, type CborItem, type CborValue } from "./cbor.ts";
import { buildFileList, FILES_ATTRIBUTE } from "./range.ts";
import { formatKey, parseMultikey, toMultikey, type PublicKey } from "./keys.ts";
import { CHUNK_CUTOFF, CHUNKS_PREFIX } from "./chunks.ts";
import { decodeResponse, FormatError, isB2, parseAppBundle, sectionNames, signedText, withSignatures, writeAppBundle, type AppBundleHead, type DecodedResponse } from "./sections.ts";
import { sha256Sync } from "./sha256.ts";
import { bootManifestInfo, findManifestAt, type ManifestJson } from "./boot-manifest.ts";
import { pathOfUrl, readWbn, wbnText } from "./wbn.ts";

export { FormatError };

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

/** An appOS bundle's head as parseSignedBundle reads it: sections.ts's, and the files it read to find the manifest. */
export interface AppHead extends AppBundleHead {
  /** The responses read (the primary page, the manifest), each checked against its hash, by index position. */
  read: Map<number, DecodedResponse>;
  /** How many bytes from the start hold the head and those responses. */
  end: number;
  /** The path the app opens on. */
  primaryPath: string;
  manifest?: ManifestJson;
}

export interface SignedBundle {
  /** "swbn": Chrome's integrity block in front of a .wbn. "wbn": an appOS bundle, signed in its own sections. */
  format: "swbn" | "wbn";
  /** The DID it is signed as: a .swbn's webBundleId, an appOS bundle's manifest's appos.did. */
  webBundleId: string;
  signatures: BundleSignature[];
  /** The integrity block with an empty signature list: part of what's signed (.swbn). */
  stripped: Uint8Array;
  /** The .wbn after the integrity block, or an appOS bundle's own bytes (with a partial read, as much as was read). */
  bundle: Uint8Array;
  /** The integrity block's attributes: webBundleId, and apposFiles when signed with one (range.ts). */
  blockAttributes: Map<CborValue, CborValue>;
  /** The integrity block's length in bytes (0 for an appOS bundle). */
  blockLength: number;
  /** An appOS bundle's head. */
  app?: AppHead;
}

/** True if the bytes start with Chrome's integrity block magic (a .swbn). */
export function isSwbn(bytes: Uint8Array): boolean {
  // [ (0x84), bstr(8) (0x48), magic... ]
  return bytes.length > 10 && bytes[0] === 0x84 && bytes[1] === 0x48 && equal(bytes.subarray(2, 10), MAGIC);
}

/** True if the bytes are a signed bundle: a .swbn, or an appOS bundle with a signature section (from its first bytes). */
export function isSigned(bytes: Uint8Array): boolean {
  return isSwbn(bytes) || !!sectionNames(bytes)?.includes("signature");
}

/** True if the bytes look like an unsigned Web Bundle. */
export function isWebBundle(bytes: Uint8Array): boolean {
  // b2 bundles: [ (0x85) , bstr(8) (0x48), "🌐📦" ... ]
  return bytes.length > 10 && bytes[1] === 0x48 && equal(bytes.subarray(2, 10), WBN_MAGIC);
}

/**
 * An appOS bundle's head, and its manifest: read from the primary page and the manifest, each checked against its
 * hash. Throws a truncated FormatError (with `need`) when the bytes end before them.
 */
export function parseAppHead(bytes: Uint8Array): AppHead {
  const head = parseAppBundle(bytes);
  if (!head) throw new FormatError("it is an unsigned .wbn");
  const byPath = new Map<string, number>();
  head.index.forEach((e, i) => byPath.set(pathOfUrl(e.url), i));
  const read = new Map<number, DecodedResponse>();
  let end = head.base;
  const text = (path: string) => {
    const i = byPath.get(path);
    if (i === undefined) return undefined;
    const e = head.index[i]!;
    const start = head.base + e.offset;
    const stop = start + e.length;
    if (stop > bytes.length) throw new FormatError("the bytes end before the app's manifest", true, stop);
    const raw = bytes.subarray(start, stop);
    if (!equal(sha256Sync(raw), e.sha256)) throw new FormatError(`${path} doesn't match its hash`);
    const res = decodeResponse(raw);
    read.set(i, res);
    end = Math.max(end, stop);
    return res.status === 200 ? new TextDecoder().decode(res.body) : undefined;
  };
  const primaryPath = head.primary !== undefined ? pathOfUrl(head.primary) : byPath.has("/") ? "/" : "/index.html";
  const found = findManifestAt(text, primaryPath);
  return { ...head, read, end, primaryPath, ...(found ? { manifest: found.manifest } : {}) };
}

function parseAppSigned(bytes: Uint8Array): SignedBundle {
  const app = parseAppHead(bytes);
  if (!app.signatures.length) throw new FormatError("it is an unsigned .wbn");
  // A key type this reader doesn't know is skipped, and doesn't count as a signer.
  const signatures = app.signatures.flatMap(({ key, sig }) => {
    const k = parseMultikey(key);
    return k ? [{ key: k, signature: sig, attributes: new Uint8Array() }] : [];
  });
  if (!signatures.length) throw new FormatError("no signature appOS can check");
  const did = bootManifestInfo(app.manifest).did;
  if (!did) throw new FormatError("its manifest names no appos.did");
  return { format: "wbn", webBundleId: did, signatures, stripped: new Uint8Array(), bundle: bytes, blockAttributes: new Map(), blockLength: 0, app };
}

/** Parses the integrity block, or an appOS bundle's head. Does not check any signature. */
export function parseSignedBundle(bytes: Uint8Array): SignedBundle {
  if (isB2(bytes)) return parseAppSigned(bytes);
  if (!isSwbn(bytes)) {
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
    format: "swbn",
    webBundleId: id,
    signatures: out,
    stripped,
    bundle: bytes.subarray(block.end),
    blockAttributes: attributes.value,
    blockLength: block.end,
  };
}

/** A bundle's hash as bytesHash writes it: 64 hex digits (an appOS bundle's build hash) or 128 (a .swbn's SHA-512). */
export const BUNDLE_HASH = /^(?:[0-9a-f]{64}){1,2}$/;

/**
 * A bundle's hash, hex (verify.ts bundleHash): a signed appOS bundle's build hash, a .swbn's SHA-512 of its inner
 * .wbn, and any other bundle's SHA-512.
 */
export async function bytesHash(bytes: Uint8Array): Promise<string> {
  if (isSwbn(bytes)) return hex(await sha512(parseSignedBundle(bytes).bundle));
  if (isSigned(bytes)) return hex(parseAppBundle(bytes)!.buildHash);
  return hex(await sha512(bytes));
}

/** The .wbn inside a .swbn, an appOS bundle without its signatures, or the bytes as they are if unsigned. */
export function innerBundle(bytes: Uint8Array): Uint8Array {
  if (isSwbn(bytes)) return parseSignedBundle(bytes).bundle;
  return sectionNames(bytes)?.includes("signature") ? withSignatures(bytes, []) : bytes;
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
  if (signed.app) {
    // An appOS bundle's signatures sign its build hash.
    const data = signedText(signed.app.buildHash);
    const keys: string[] = [];
    for (const sig of signed.signatures) {
      if (!(await verifyOne(sig.key, sig.signature, data))) {
        throw new Error("The bundle's signature does not match its contents. It may have been changed after signing.");
      }
      keys.push(formatKey(sig.key));
    }
    return keys;
  }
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
 * `bytes` as an unsigned appOS bundle: one already (its signatures dropped), or a .wbn (or a .swbn's) written again
 * with the same files, in the same order, and an integrity section. Big files' chunk tables (/__appos/chunks/) stay
 * out: an appOS bundle checks each file whole.
 */
export function toAppBundle(bytes: Uint8Array): Uint8Array {
  const wbn = innerBundle(bytes);
  if (!isB2(wbn)) throw new Error("Not a Web Bundle");
  return parseAppBundle(wbn) ? wbn : rewritten(wbn);
}

/** A b2 bundle written again as an appOS bundle, its files in the same order, `body` changing some. */
function rewritten(wbn: Uint8Array, body: (path: string, bytes: Uint8Array) => Uint8Array = (_, b) => b): Uint8Array {
  const exchanges = [...readWbn(wbn).responses]
    .filter((r) => !r.path.startsWith(`${CHUNKS_PREFIX}/`))
    .sort((a, b) => a.offset - b.offset)
    .map((r) => ({ url: r.url, status: r.status, headers: r.headers, body: body(r.path, r.body) }));
  return writeAppBundle(exchanges, sectionPrimary(wbn));
}

/** A b2 bundle's primary URL as written, if it has one. */
function sectionPrimary(wbn: Uint8Array): string | undefined {
  const top = readCbor(wbn);
  const names = top.items?.[2]?.value instanceof Uint8Array ? decodeCbor(top.items[2].value) : [];
  const i = Array.isArray(names) ? names.indexOf("primary") : -1;
  const v = i >= 0 && i % 2 === 0 ? top.items?.[3]?.items?.[i / 2]?.value : undefined;
  return typeof v === "string" ? v : undefined;
}

/**
 * Signs `bytes` (an appOS bundle, a .wbn, or a signed bundle's contents) as an appOS bundle signed by `signers`, as
 * `did`: the bundle names who it is in its manifest's appos.did, so a manifest without one gets it here (its file
 * written again), and one naming another DID is refused. One with no manifest is signed as a .swbn, as before.
 *
 * A build with a file of CHUNK_CUTOFF bytes or more is signed as a .swbn instead, as `did` (its webBundleId), its
 * chunk tables in its signed list: appOS bundles have no ranges section yet, and such a file streams by chunk.
 */
export async function signBundle(bytes: Uint8Array, did: string, signers: Signer[]): Promise<Uint8Array> {
  if (signers.length === 0) throw new Error("No signing key");
  if (hasBigFile(innerBundle(bytes))) return signSwbn(bytes, did, signers);
  let unsigned = toAppBundle(bytes);
  let app = parseAppHead(unsigned);
  const named = bootManifestInfo(app.manifest).did;
  if (named !== undefined && named !== did) throw new Error(`The bundle's manifest says it is ${named}, not ${did}.`);
  if (named === undefined) {
    const found = findManifestAt(wbnText(readWbn(unsigned)), app.primaryPath);
    // No manifest to name the app in: signed as a .swbn, which names it in its integrity block.
    if (!found) return signSwbn(bytes, did, signers);
    const appos = found.manifest.appos && typeof found.manifest.appos === "object" ? found.manifest.appos : {};
    const json = new TextEncoder().encode(`${JSON.stringify({ ...found.manifest, appos: { ...appos, did } }, null, 2)}\n`);
    unsigned = rewritten(unsigned, (path, b) => (path === found.path ? json : b));
    app = parseAppHead(unsigned);
  }
  const data = signedText(app.buildHash);
  const pairs: [string, Uint8Array][] = [];
  for (const signer of signers) pairs.push([toMultikey(signer.key), await signer.sign(data)]);
  return withSignatures(unsigned, pairs);
}

/** Whether a b2 bundle has a file of CHUNK_CUTOFF bytes or more: one signed as a .swbn (signBundle). */
export function hasBigFile(wbn: Uint8Array): boolean {
  return readWbn(wbn).responses.some((r) => r.length >= CHUNK_CUTOFF);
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
 * also be loaded from a static host by range reads, a big file by its chunk table.
 */
export async function signSwbn(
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
