// Public keys as appOS writes them: "ed25519:<base64url>", unpadded. Publishers'
// keys come from their DID documents (Multikey or JWK) and are written so. Only
// Ed25519 signs bundles: a P-256 key in a document is skipped.

export type KeyType = "ed25519";

export interface PublicKey {
  type: KeyType;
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
export function fromBase64(text: string): Uint8Array {
  const clean = text.trim();
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) throw new Error("not base64");
  const std = clean.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (std.length % 4 === 1) throw new Error("not base64");
  const binary = atob(std + "=".repeat((4 - (std.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function formatKey(key: PublicKey): string {
  return `${key.type}:${toBase64Url(key.raw)}`;
}

/** Parses a key as formatKey writes it. Returns undefined for anything else. */
export function parseKey(text: unknown): PublicKey | undefined {
  if (typeof text !== "string") return undefined;
  const m = /^ed25519:([A-Za-z0-9_-]+)$/.exec(text);
  if (!m) return undefined;
  let raw: Uint8Array;
  try {
    raw = fromBase64(m[1]);
  } catch {
    return undefined;
  }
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

/** Multicodec prefixes for public keys in Multikey / did:key form. */
const ED25519_PUB = [0xed, 0x01];

/** "z6Mk…" (Ed25519) multibase to a key. */
export function parseMultikey(text: unknown): PublicKey | undefined {
  if (typeof text !== "string" || !text.startsWith("z")) return undefined;
  const bytes = fromBase58btc(text.slice(1));
  if (!bytes) return undefined;
  const has = (p: number[]) => p.every((x, i) => bytes[i] === x);
  return has(ED25519_PUB) && bytes.length === 34 ? { type: "ed25519", raw: bytes.slice(2) } : undefined;
}

export function toMultikey(key: PublicKey): string {
  return `z${base58btc(Uint8Array.from([...ED25519_PUB, ...key.raw]))}`;
}

/** A JWK (OKP/Ed25519) to a key. */
export function parseJwk(jwk: unknown): PublicKey | undefined {
  const j = jwk as { kty?: string; crv?: string; x?: string } | null;
  if (!j || typeof j !== "object") return undefined;
  try {
    if (j.kty === "OKP" && j.crv === "Ed25519" && typeof j.x === "string") {
      const raw = fromBase64(j.x);
      return raw.length === 32 ? { type: "ed25519", raw } : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
