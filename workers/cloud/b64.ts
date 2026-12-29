import { toBase64Url } from "../../packages/app-bundle/src/swbn/keys.ts";

/** Base64 of `bytes`, in chunks: spreading a large array into one call passes the engine's argument limit. */
export function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** `bytes` random bytes, as base64url: ids, keys and secrets. */
export const randomId = (bytes: number) => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));

/** String equality that takes as long wherever the first difference is: for comparing secrets and their hashes. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
