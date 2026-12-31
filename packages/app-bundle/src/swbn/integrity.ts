// Signing and reading signed Alto bundles (AUI-846): a .wbn whose signature section
// signs its build hash. Verification uses only WebCrypto, so the sandbox runs it in the browser.
import { equal, hex, sha512 } from "./digest.ts";
import { compressP384, formatKey, parseMultikey, toMultikey, verifySignature, type PublicKey } from "./keys.ts";
import { decodeResponse, FormatError, isB2, parseAppBundle, sectionNames, SIGNED_LINES, signedText, withSignatures, writeAppBundle, type AppBundleHead, type DecodedResponse, type Exchange } from "./sections.ts";
import { sha256Sync } from "./sha256.ts";
import { bootManifestInfo, findManifestAt, linkManifest, pageTitle, type ManifestJson } from "./boot-manifest.ts";
import { pathOfUrl, readWbn, wbnText } from "./wbn.ts";
import { platformFields, withPlatformFields } from "./platform-key.ts";
import { decodeCbor, readCbor } from "./cbor.ts";
import { VerifyError } from "./verify-error.ts";

export { FormatError };

/** Web Bundle magic: CBOR array header then "🌐📦" as a byte string. */
const WBN_MAGIC = Uint8Array.from([0xf0, 0x9f, 0x8c, 0x90, 0xf0, 0x9f, 0x93, 0xa6]);

interface BundleSignature {
  key: PublicKey;
  signature: Uint8Array;
}

/** An Alto bundle's head as parseSignedBundle reads it: AppBundleHead, and the files it read to find the manifest. */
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
  /** The DID it is signed as: its manifest's alto.did. */
  did: string;
  /** The signatures whose key type this reader knows. */
  signatures: BundleSignature[];
  /** The bundle's bytes (with a partial read, as much as was read). */
  bundle: Uint8Array;
  app: AppHead;
}

/** True if the bytes are a signed Alto bundle: one with a signature section (from its first bytes). */
export function isSigned(bytes: Uint8Array): boolean {
  return !!sectionNames(bytes)?.includes("signature");
}

/** True if the bytes look like a Web Bundle, signed or not. */
export function isWebBundle(bytes: Uint8Array): boolean {
  // b2 bundles: [ (0x85) , bstr(8) (0x48), "🌐📦" ... ]
  return bytes.length > 10 && bytes[1] === 0x48 && equal(bytes.subarray(2, 10), WBN_MAGIC);
}

/**
 * An Alto bundle's head, and its manifest: read from the primary page and the manifest, each checked against its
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

/** Parses a signed bundle's head. Does not check any signature. */
export function parseSignedBundle(bytes: Uint8Array): SignedBundle {
  if (!isB2(bytes)) throw new FormatError(isWebBundle(bytes) ? "only version b2 Web Bundles are read" : "it isn't a Web Bundle");
  const app = parseAppHead(bytes);
  if (!app.signatures.length) throw new FormatError("it is an unsigned .wbn");
  // A key type this reader doesn't know is skipped, and doesn't count as a signer.
  const signatures = app.signatures.flatMap(({ key, sig }) => {
    const k = parseMultikey(key);
    return k ? [{ key: k, signature: sig }] : [];
  });
  if (!signatures.length) throw new FormatError("no signature Alto can check");
  const did = bootManifestInfo(app.manifest).did;
  if (!did) throw new FormatError("its manifest names no alto.did");
  return { did, signatures, bundle: bytes, app };
}

/** A signed bundle's hash as bytesHash writes it: its build hash, 64 hex digits. */
export const BUNDLE_HASH = /^[0-9a-f]{64}$/;

/**
 * A bundle's hash, hex: what feeds, the cloud, hosts and share links call a build. Its one definition; everything else
 * names it. A signed bundle's is its build hash, the SHA-256 of its integrity section, so signing it again
 * keeps it. Any other bundle's is the SHA-512 of the whole file.
 */
export async function bytesHash(bytes: Uint8Array): Promise<string> {
  if (isSigned(bytes)) return hex(parseAppBundle(bytes)!.buildHash);
  return hex(await sha512(bytes));
}

/** A signed bundle without its signatures, or the bytes as they are if unsigned. */
export function innerBundle(bytes: Uint8Array): Uint8Array {
  return isSigned(bytes) ? withSignatures(bytes, []) : bytes;
}

/** Whether `signature` is `key`'s valid signature over `data` (ECDSA P-384/SHA-384 or Ed25519). */
export function verifyOne(key: PublicKey, signature: Uint8Array, data: Uint8Array): Promise<boolean> {
  return verifySignature(key, signature, data);
}

/**
 * Checks every signature against the bundle's build hash. Throws a VerifyError unless all of them are valid. Returns the signing
 * keys as "<type>:<base64url>" strings. Says nothing about whether the keys may sign for the bundle's id.
 */
export async function verifySignatures(signed: SignedBundle): Promise<string[]> {
  const data = SIGNED_LINES.map((line) => signedText(signed.app.buildHash, line));
  const keys: string[] = [];
  for (const sig of signed.signatures) {
    let ok = false;
    for (const d of data) if (!ok && (await verifyOne(sig.key, sig.signature, d))) ok = true;
    if (!ok) {
      throw new VerifyError("The bundle's signature does not match its contents. It may have been changed after signing.");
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

/** Wraps an ECDSA P-384 or Ed25519 WebCrypto private key (extractable or not). */
export function webCryptoSigner(privateKey: CryptoKey, publicRaw: Uint8Array): Signer {
  if (privateKey.algorithm.name === "ECDSA") {
    const raw = publicRaw.length === 97 ? compressP384(publicRaw) : publicRaw;
    return {
      key: { type: "p384", raw },
      sign: async (data) =>
        new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-384" }, privateKey, data as BufferSource)),
    };
  }
  return {
    key: { type: "ed25519", raw: publicRaw },
    sign: async (data) =>
      new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, privateKey, data as BufferSource)),
  };
}

/**
 * `bytes` as an unsigned Alto bundle: one already (its signatures dropped), or any other b2 .wbn written again with
 * the same files, in the same order, and an integrity section.
 */
export function toAppBundle(bytes: Uint8Array): Uint8Array {
  const wbn = innerBundle(bytes);
  if (!isB2(wbn)) throw new Error("Not a Web Bundle");
  return parseAppBundle(wbn) ? wbn : rewritten(wbn);
}

/** A b2 bundle written again as an Alto bundle, its files in the same order, `body` changing some, `added` after them. */
function rewritten(wbn: Uint8Array, body: (path: string, bytes: Uint8Array) => Uint8Array = (_, b) => b, added: Exchange[] = []): Uint8Array {
  const exchanges = [...readWbn(wbn).responses]
    .sort((a, b) => a.offset - b.offset)
    .map((r) => ({ url: r.url, status: r.status, headers: r.headers, body: body(r.path, r.body) }));
  return writeAppBundle([...exchanges, ...added], sectionPrimary(wbn));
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
 * An unsigned Alto bundle that names `did` in its manifest's alto.did: its manifest file written again, or, for a
 * bundle with none (a .wbn from another tool), a manifest added, named for the page's <title>, and linked from its
 * primary page, as the web finds a manifest. An Alto bundle names its app nowhere else.
 */
function namedAs(unsigned: Uint8Array, primaryPath: string, did: string): Uint8Array {
  const read = readWbn(unsigned);
  const text = wbnText(read);
  const found = findManifestAt(text, primaryPath);
  const encode = (m: Record<string, unknown>) => new TextEncoder().encode(`${JSON.stringify(withPlatformFields(m, { ...platformFields(m), did }), null, 2)}\n`);
  if (found) {
    const json = encode(found.manifest);
    return rewritten(unsigned, (path, b) => (path === found.path ? json : b));
  }
  const page = read.byPath.get(primaryPath) ?? read.byPath.get("/index.html");
  const html = page?.status === 200 ? text(page.path) : undefined;
  if (html === undefined) throw new Error(`The bundle has no page at ${primaryPath} to name the app in.`);
  const path = read.byPath.has("/manifest.webmanifest") ? "/alto.webmanifest" : "/manifest.webmanifest";
  if (read.byPath.has(path)) throw new Error("The bundle has no manifest, and its manifest's usual paths are taken.");
  const title = pageTitle(html)?.replace(/\s+/g, " ").trim();
  const linked = new TextEncoder().encode(linkManifest(html, path));
  // The page, and every copy of it (packFiles serves /index.html at / too).
  const original = page!.body;
  const pages = new Set([page!.path, ...read.responses.filter((r) => r.status === 200 && equal(r.body, original)).map((r) => r.path)]);
  const manifest: Exchange = { url: path, status: 200, headers: { "content-type": "application/manifest+json" }, body: encode({ name: title || "App", start_url: "/" }) };
  return rewritten(unsigned, (p, b) => (pages.has(p) ? linked : b), [manifest]);
}

/** `bytes` as an unsigned Alto bundle with its manifest's Alto fields as `edit` makes them; one with no manifest as it is. */
export function withFields(bytes: Uint8Array, edit: (fields: Record<string, unknown>) => Record<string, unknown>): Uint8Array {
  const unsigned = toAppBundle(bytes);
  const found = findManifestAt(wbnText(readWbn(unsigned)), parseAppHead(unsigned).primaryPath);
  if (!found) return unsigned;
  const json = new TextEncoder().encode(`${JSON.stringify(withPlatformFields(found.manifest, edit({ ...platformFields(found.manifest) })), null, 2)}\n`);
  return rewritten(unsigned, (path, b) => (path === found.path ? json : b));
}

/** `bytes` as an unsigned Alto bundle whose manifest names `did` (alto.did), whatever it named before. */
export function namedBundle(bytes: Uint8Array, did: string): Uint8Array {
  const unsigned = toAppBundle(bytes);
  return namedAs(unsigned, parseAppHead(unsigned).primaryPath, did);
}

/**
 * Signs `bytes` (an Alto bundle, a .wbn, or a signed bundle's contents) as an Alto bundle signed by `signers`, as
 * `did`: the bundle names who it is in its manifest's alto.did, so a manifest without one gets it here (namedAs), and
 * one naming another DID is refused. `line`: as signatures takes it. A file of any size is hashed whole; a reader downloads it whole.
 */
export async function signBundle(bytes: Uint8Array, did: string, signers: Signer[], line?: (typeof SIGNED_LINES)[number]): Promise<Uint8Array> {
  if (signers.length === 0) throw new Error("No signing key");
  let unsigned = toAppBundle(bytes);
  let app = parseAppHead(unsigned);
  const named = bootManifestInfo(app.manifest).did;
  if (named !== undefined && named !== did) throw new Error(`The bundle's manifest says it is ${named}, not ${did}.`);
  if (named === undefined) {
    unsigned = namedAs(unsigned, app.primaryPath, did);
    app = parseAppHead(unsigned);
  }
  return withSignatures(unsigned, await signatures(app.buildHash, signers, line));
}

/** The signature section's pairs for a build: each signer's multikey and its signature over `line` (one of SIGNED_LINES) and the build hash. */
export async function signatures(buildHash: Uint8Array, signers: Signer[], line?: (typeof SIGNED_LINES)[number]): Promise<[string, Uint8Array][]> {
  const data = signedText(buildHash, line);
  const pairs: [string, Uint8Array][] = [];
  for (const signer of signers) pairs.push([toMultikey(signer.key), await signer.sign(data)]);
  return pairs;
}
