// Public keys as appOS writes them: "ed25519:<base64url>" or
// "ecdsa-p256:<base64url>" (33-byte compressed point). Publishers may write
// standard base64 too; everything is normalized to unpadded base64url.

export type KeyType = "ed25519" | "ecdsa-p256";

export interface PublicKey {
  type: KeyType;
  raw: Uint8Array;
}

const RAW_LENGTH: Record<KeyType, number> = { ed25519: 32, "ecdsa-p256": 33 };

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
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export function formatKey(key: PublicKey): string {
  return `${key.type}:${toBase64Url(key.raw)}`;
}

/** Parses "ed25519:<base64>" (or "ecdsa-p256:…"). Returns undefined if invalid. */
export function parseKey(text: unknown): PublicKey | undefined {
  if (typeof text !== "string") return undefined;
  const m = /^(ed25519|ecdsa-p256):(.+)$/i.exec(text.trim());
  if (!m) return undefined;
  const type = m[1].toLowerCase() as KeyType;
  let raw: Uint8Array;
  try {
    raw = fromBase64(m[2]);
  } catch {
    return undefined;
  }
  if (raw.length !== RAW_LENGTH[type]) return undefined;
  if (type === "ecdsa-p256" && raw[0] !== 2 && raw[0] !== 3) return undefined;
  return { type, raw };
}

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_INDEX = new Map([...B58].map((c, i) => [c, BigInt(i)]));

export function base58btc(bytes: Uint8Array): string {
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

export function fromBase58btc(text: string): Uint8Array | undefined {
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
const P256_PUB = [0x80, 0x24];

/** "z6Mk…" (Ed25519) or "zDn…" (P-256, compressed) multibase to a key. */
export function parseMultikey(text: unknown): PublicKey | undefined {
  if (typeof text !== "string" || !text.startsWith("z")) return undefined;
  const bytes = fromBase58btc(text.slice(1));
  if (!bytes) return undefined;
  const has = (p: number[]) => p.every((x, i) => bytes[i] === x);
  if (has(ED25519_PUB) && bytes.length === 34) return { type: "ed25519", raw: bytes.slice(2) };
  if (has(P256_PUB) && bytes.length === 35 && (bytes[2] === 2 || bytes[2] === 3)) {
    return { type: "ecdsa-p256", raw: bytes.slice(2) };
  }
  return undefined;
}

export function toMultikey(key: PublicKey): string {
  const prefix = key.type === "ed25519" ? ED25519_PUB : P256_PUB;
  return `z${base58btc(Uint8Array.from([...prefix, ...key.raw]))}`;
}

/** A JWK (OKP/Ed25519 or EC/P-256) to a key. */
export function parseJwk(jwk: unknown): PublicKey | undefined {
  const j = jwk as { kty?: string; crv?: string; x?: string; y?: string } | null;
  if (!j || typeof j !== "object") return undefined;
  try {
    if (j.kty === "OKP" && j.crv === "Ed25519" && typeof j.x === "string") {
      const raw = fromBase64(j.x);
      return raw.length === 32 ? { type: "ed25519", raw } : undefined;
    }
    if (j.kty === "EC" && j.crv === "P-256" && typeof j.x === "string" && typeof j.y === "string") {
      const x = fromBase64(j.x);
      const y = fromBase64(j.y);
      if (x.length !== 32 || y.length !== 32) return undefined;
      return { type: "ecdsa-p256", raw: Uint8Array.from([2 + (y[31] & 1), ...x]) };
    }
  } catch {
    return undefined;
  }
  return undefined;
}
