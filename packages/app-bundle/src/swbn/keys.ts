// Public keys as Alto writes them: "p384:<base64url>" (49-byte compressed SEC1 point) or "ed25519:<base64url>"
// (32-byte raw key), unpadded. Publishers' keys come from their DID documents (Multikey or JWK) and are written so.
// P-256 and other 256-bit NIST curves are rejected. New keys are P-384; Ed25519 is read and verified so the apps
// and did:keys made with it keep opening (identity.ts parseDid).

export type KeyType = "p384" | "ed25519";

export interface PublicKey {
  type: KeyType;
  /** P-384: 49-byte compressed SEC1 point (0x02/0x03 || x). Ed25519: 32-byte raw public key. */
  raw: Uint8Array;
}

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** RFC 4648 base32, lowercase, no padding. */
export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decodes base64 or base64url, padded or not. Throws on anything else. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.trim();
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) throw new Error("not base64");
  const std = clean.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (std.length % 4 === 1) throw new Error("not base64");
  const binary = atob(std + "=".repeat((4 - (std.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

// --- NIST P-384 (secp384r1) SEC1 point compression / decompression (WebCrypto importKey("raw") requires 97B uncompressed)

const P384_P = (1n << 384n) - (1n << 128n) - (1n << 96n) + (1n << 32n) - 1n;
const P384_B = 0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aefn;
const P384_SQRT_EXP = (P384_P + 1n) >> 2n;

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  return n;
}

function bigIntToBytes(n: bigint, len: number): Uint8Array {
  const out = new Uint8Array(len);
  let v = n;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function isOnP384(x: bigint, y: bigint): boolean {
  if (x >= P384_P || y >= P384_P) return false;
  const lhs = (y * y) % P384_P;
  const rhs = (modPow(x, 3n, P384_P) - ((3n * x) % P384_P) + P384_P + P384_B) % P384_P;
  return lhs === rhs;
}

/** Compresses a 97-byte uncompressed SEC1 P-384 point (0x04 || x || y) to its 49-byte canonical form. */
export function compressP384(uncompressed: Uint8Array): Uint8Array {
  if (uncompressed.length !== 97 || uncompressed[0] !== 0x04) throw new Error("Not an uncompressed P-384 public key.");
  const x = bytesToBigInt(uncompressed.subarray(1, 49));
  const y = bytesToBigInt(uncompressed.subarray(49, 97));
  if (!isOnP384(x, y)) throw new Error("Point is not on P-384.");
  const out = new Uint8Array(49);
  out[0] = (uncompressed[96] & 1) === 1 ? 0x03 : 0x02;
  out.set(uncompressed.subarray(1, 49), 1);
  return out;
}

/** Decompresses a 49-byte compressed SEC1 P-384 point to 97-byte uncompressed form, or undefined if invalid/off-curve. */
export function decompressP384(compressed: Uint8Array): Uint8Array | undefined {
  if (compressed.length !== 49 || (compressed[0] !== 0x02 && compressed[0] !== 0x03)) return undefined;
  const x = bytesToBigInt(compressed.subarray(1));
  if (x >= P384_P) return undefined;
  const rhs = (modPow(x, 3n, P384_P) - ((3n * x) % P384_P) + P384_P + P384_B) % P384_P;
  let y = modPow(rhs, P384_SQRT_EXP, P384_P);
  if ((y * y) % P384_P !== rhs) return undefined;
  if (((y & 1n) === 1n) !== (compressed[0] === 0x03)) y = P384_P - y;
  const out = new Uint8Array(97);
  out[0] = 0x04;
  out.set(compressed.subarray(1), 1);
  out.set(bigIntToBytes(y, 48), 49);
  return out;
}

/** Verifies `signature` over `data` using `key` via WebCrypto (ECDSA P-384/SHA-384 or Ed25519). */
export async function verifySignature(key: PublicKey, signature: Uint8Array, data: Uint8Array): Promise<boolean> {
  try {
    if (key.type === "p384") {
      if (signature.length !== 96) return false;
      const uncompressed = decompressP384(key.raw);
      if (!uncompressed) return false;
      const k = await crypto.subtle.importKey("raw", uncompressed as BufferSource, { name: "ECDSA", namedCurve: "P-384" }, false, ["verify"]);
      return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-384" }, k, signature as BufferSource, data as BufferSource);
    }
    const k = await crypto.subtle.importKey("raw", key.raw as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, k, signature as BufferSource, data as BufferSource);
  } catch {
    return false;
  }
}

export function formatKey(key: PublicKey): string {
  return `${key.type}:${toBase64Url(key.raw)}`;
}

/** Parses a key as formatKey writes it. Returns undefined for anything else. */
export function parseKey(text: unknown): PublicKey | undefined {
  if (typeof text !== "string") return undefined;
  const m = /^(p384|ed25519):([A-Za-z0-9_-]+)$/.exec(text);
  if (!m) return undefined;
  let raw: Uint8Array;
  try {
    raw = fromBase64(m[2]);
  } catch {
    return undefined;
  }
  if (m[1] === "p384") return decompressP384(raw) ? { type: "p384", raw } : undefined;
  return raw.length === 32 ? { type: "ed25519", raw } : undefined;
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_INDEX = new Map([...B58].map((c, i) => [c, BigInt(i)]));

function base58btc(bytes: Uint8Array): string {
  let n = bytes.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

function fromBase58btc(text: string): Uint8Array | undefined {
  if (text.length === 0 || text.length > 200) return undefined;
  let n = 0n;
  for (const c of text) {
    const v = B58_INDEX.get(c);
    if (v === undefined) return undefined;
    n = n * 58n + v;
  }
  const out: number[] = [];
  while (n > 0n) {
    out.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of text) {
    if (c !== "1") break;
    out.unshift(0);
  }
  return Uint8Array.from(out);
}

/** Multicodec varint prefixes for public keys in Multikey / did:key form. */
const P384_PUB = [0x81, 0x24]; // 0x1201 (p384-pub)
const ED25519_PUB = [0xed, 0x01]; // 0xed (ed25519-pub)

/** "z82L…" (P-384) or "z6Mk…" (Ed25519) multibase to a key. */
export function parseMultikey(text: unknown): PublicKey | undefined {
  if (typeof text !== "string" || !text.startsWith("z")) return undefined;
  const bytes = fromBase58btc(text.slice(1));
  if (!bytes) return undefined;
  const has = (p: number[]) => p.every((x, i) => bytes[i] === x);
  if (has(P384_PUB) && bytes.length === 51) {
    const raw = bytes.slice(2);
    return decompressP384(raw) ? { type: "p384", raw } : undefined;
  }
  if (has(ED25519_PUB) && bytes.length === 34) return { type: "ed25519", raw: bytes.slice(2) };
  return undefined;
}

export function toMultikey(key: PublicKey): string {
  const prefix = key.type === "p384" ? P384_PUB : ED25519_PUB;
  return `z${base58btc(Uint8Array.from([...prefix, ...key.raw]))}`;
}

/** A JWK (EC/P-384 or OKP/Ed25519) to a key. */
export function parseJwk(jwk: unknown): PublicKey | undefined {
  const j = jwk as { kty?: string; crv?: string; x?: string; y?: string } | null;
  if (!j || typeof j !== "object") return undefined;
  try {
    if (j.kty === "EC" && j.crv === "P-384" && typeof j.x === "string" && typeof j.y === "string") {
      const x = fromBase64(j.x);
      const y = fromBase64(j.y);
      if (x.length !== 48 || y.length !== 48) return undefined;
      const uncompressed = new Uint8Array(97);
      uncompressed[0] = 0x04;
      uncompressed.set(x, 1);
      uncompressed.set(y, 49);
      return { type: "p384", raw: compressP384(uncompressed) };
    }
    if (j.kty === "OKP" && j.crv === "Ed25519" && typeof j.x === "string") {
      const raw = fromBase64(j.x);
      return raw.length === 32 ? { type: "ed25519", raw } : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
