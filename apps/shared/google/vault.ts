// A Google sign-in's vault: what an app's file keeps that must not be readable at rest (the person's Google client secret,
// the OAuth tokens, what the app cached) sealed with AES-256-GCM. The key is derived (HKDF-SHA-256) from a secret and the
// file's id, so a sealed value opens only in the file that sealed it. The secret is the app's publisher's when it set one
// (`appos secrets`, never in the bundle: MAIL_VAULT_KEY, CALENDAR_VAULT_KEY), else the host's sealing key for this app
// (env.appos.sealKey()). A value opens with either, so a file keeps what it sealed when the publisher sets or drops its
// key later; new values are sealed with the publisher's. No secret at all (a host from before sealKey, with no publisher
// key): no vault, and the app keeps nothing secret and says so.
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** What the vault reads of env.appos. */
type Host = { sealKey?: () => Promise<string | undefined> };

export class Vault {
  /** `keys[0]` seals; any opens. */
  private readonly keys: CryptoKey[];
  private constructor(keys: CryptoKey[]) {
    this.keys = keys;
  }

  /**
   * The vault for this file: sealed with `publisherKey` (the app's own secret, e.g. env.MAIL_VAULT_KEY) when set, else
   * with the host's sealing key (`appos`: env.appos); undefined when there is neither. `salt` is the app's own
   * ("appos-mail-vault-v1").
   */
  static async forApp(publisherKey: unknown, appos: Host | undefined, fileId: string, salt: string): Promise<Vault | undefined> {
    // Only a host with no sealKey, or one that answers none, gives no host key: a call that fails is an error, never
    // "no vault" (which would read every sealed value as missing).
    const hostKey = typeof appos?.sealKey === "function" ? await appos.sealKey() : undefined;
    return Vault.open([publisherKey, hostKey], fileId, salt);
  }

  /**
   * `open` once it gives a vault: the getter keeps that one, and a failed open or one with no vault is tried again on
   * the next call (a host that couldn't answer sealKey() then doesn't leave the file without its vault).
   */
  static kept(open: () => Promise<Vault | undefined>): () => Promise<Vault | undefined> {
    let kept: Promise<Vault | undefined> | undefined;
    return () => {
      if (kept) return kept;
      const opening = open();
      kept = opening;
      const forget = () => {
        if (kept === opening) kept = undefined;
      };
      opening.then((vault) => vault || forget(), forget);
      return opening;
    };
  }

  /** The vault over the usable secrets (strings of 32 or more), the first sealing; undefined when none is. */
  static async open(secrets: unknown[], fileId: string, salt: string): Promise<Vault | undefined> {
    const usable = secrets.filter((s): s is string => typeof s === "string" && s.length >= 32);
    if (!usable.length) return undefined;
    const keys = await Promise.all(
      usable.map(async (secret) => {
        const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
        return crypto.subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt: enc.encode(salt), info: enc.encode(fileId) },
          base,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        );
      }),
    );
    return new Vault(keys);
  }

  /** "v1.<iv>.<ciphertext>", bound to `purpose` (a value sealed for one use doesn't open as another). */
  async seal(purpose: string, value: string): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(purpose) }, this.keys[0]!, enc.encode(value)));
    return `v1.${b64(iv)}.${b64(ct)}`;
  }

  /** The value, or undefined when it doesn't open (another file's, another key's, tampered). */
  async open(purpose: string, sealed: string): Promise<string | undefined> {
    const [v, iv, ct] = sealed.split(".");
    if (v !== "v1" || !iv || !ct) return undefined;
    for (const key of this.keys) {
      try {
        return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: enc.encode(purpose) }, key, unb64(ct)));
      } catch {
        // Not this key's: try the next.
      }
    }
    return undefined;
  }
}
