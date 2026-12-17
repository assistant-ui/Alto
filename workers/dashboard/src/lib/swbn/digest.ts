// Hashes, hex and byte equality, with WebCrypto only: one copy for the dashboard, the sandbox, the cloud and the host
// kit (which exports sha512Hex). verify.ts adds a bundle's hash, bundleHash.

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
}

export async function sha512(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-512", bytes as Uint8Array<ArrayBuffer>));
}

const HEX = Array.from({ length: 256 }, (_, b) => b.toString(16).padStart(2, "0"));

export function hex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += HEX[bytes[i]];
  return out;
}

export async function sha512Hex(bytes: Uint8Array): Promise<string> {
  return hex(await sha512(bytes));
}

export async function sha256Hex(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  return hex(await sha256(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)));
}

/**
 * Whether `a` and `b` hold the same bytes. Long ones (a whole bundle: pack.ts) go four bytes at a time when both start on
 * a 4-byte boundary; for a hash, making the two word views costs more than it saves.
 */
export function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let i = 0;
  if (a.length >= 1024 && a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0) {
    const words = a.length >>> 2;
    const a32 = new Uint32Array(a.buffer, a.byteOffset, words);
    const b32 = new Uint32Array(b.buffer, b.byteOffset, words);
    for (; i < words; i++) if (a32[i] !== b32[i]) return false;
    i *= 4;
  }
  for (; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
