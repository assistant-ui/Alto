// Hashes, hex and byte equality, with WebCrypto only: one copy for the dashboard, the sandbox, the cloud and the host
// kit (which exports sha512Hex). verify.ts adds a bundle's hash, bundleHash.

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

export async function sha512(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-512", bytes as BufferSource));
}

export function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha512Hex(bytes: Uint8Array): Promise<string> {
  return hex(await sha512(bytes));
}

export async function sha256Hex(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  return hex(await sha256(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)));
}

export function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
