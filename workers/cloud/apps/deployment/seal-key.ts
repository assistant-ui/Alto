// env.alto.sealKey(): the key an app's backend seals what it keeps with (a person's own OAuth client secret, tokens),
// on a host whose publisher set no key of its own. Derived, never stored: HKDF-SHA-256 over the host's master secret,
// with the app's DID and the file's owner as info, so each app (and each owner's files of it) gets its own, the same on
// every start, and no app can work out another's. The cloud's master is the first secret its
// other at-rest values were sealed with (ai-keys.ts firstSecret), and stays that when they are sealed with another: a
// new master would make every app's sealed values unreadable.
const SALT = "appos-app-seal-v1"; // from before the Alto rename: sealed values derive from it, so it stays

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** 32 bytes, base64url: the app's sealing key for `owner`'s files on the host whose master secret is `master`. */
export async function appSealKey(master: Uint8Array, app: string, owner: string): Promise<string> {
  if (master.length < 32) throw new Error("A sealing master secret is at least 32 bytes.");
  const base = await crypto.subtle.importKey("raw", master as Uint8Array<ArrayBuffer>, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode(SALT), info: new TextEncoder().encode(`${app}\n${owner}`) }, base, 256);
  return b64url(new Uint8Array(bits));
}

/**
 * The key the host seals a file's sign-ins with (identity/oauth/kept-sign-ins.ts): derived as appSealKey is, under a
 * salt of its own, so no app's sealing key opens them. It can't be exported, and nothing hands it out.
 */
export async function signInKey(master: Uint8Array, app: string, owner: string): Promise<CryptoKey> {
  if (master.length < 32) throw new Error("A sealing master secret is at least 32 bytes.");
  const base = await crypto.subtle.importKey("raw", master as Uint8Array<ArrayBuffer>, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("alto-sign-ins-v1"), info: new TextEncoder().encode(`${app}\n${owner}`) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
