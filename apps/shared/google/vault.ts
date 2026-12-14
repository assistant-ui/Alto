// A Google sign-in's vault: what an app's file keeps that must not be readable at rest (the person's Google client secret,
// the OAuth tokens, what the app cached) sealed with AES-256-GCM. The key is derived (HKDF-SHA-256) from the app's own
// secret (its publisher's, `appos secrets`, never in the bundle: MAIL_VAULT_KEY, CALENDAR_VAULT_KEY) and the file's id, so
// a sealed value opens only in the file that sealed it. No key, no vault: the app then keeps nothing secret and says so.
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export class Vault {
  private constructor(private readonly key: CryptoKey) {}

  /** The vault for this file, or undefined when the app's publisher set no vault key. `salt` is the app's own ("appos-mail-vault-v1"). */
  static async open(secret: unknown, fileId: string, salt: string): Promise<Vault | undefined> {
    if (typeof secret !== "string" || secret.length < 32) return undefined;
    const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: enc.encode(salt), info: enc.encode(fileId) },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    return new Vault(key);
  }

  /** "v1.<iv>.<ciphertext>", bound to `purpose` (a value sealed for one use doesn't open as another). */
  async seal(purpose: string, value: string): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(purpose) }, this.key, enc.encode(value)));
    return `v1.${b64(iv)}.${b64(ct)}`;
  }

  /** The value, or undefined when it doesn't open (another file's, another key's, tampered). */
  async open(purpose: string, sealed: string): Promise<string | undefined> {
    const [v, iv, ct] = sealed.split(".");
    if (v !== "v1" || !iv || !ct) return undefined;
    try {
      return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: enc.encode(purpose) }, this.key, unb64(ct)));
    } catch {
      return undefined;
    }
  }
}
