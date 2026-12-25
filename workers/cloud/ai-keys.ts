// Users' AI keys (workers/cloud/ai-account.ts), their connections' tokens, provider states and custom
// connections' keys and sign-ins (workers/cloud/connections-account.ts), and app servers' secrets
// (AppStore.secrets), at rest. AES-GCM with a key from the ALTO_AI_KEYS_SECRET cloud secret (named for its first
// use; aiKeysSecret), bound by associated data to its owner (the user's id, or a string such as "custom:<id>:<user>" or
// "app-secrets:<store>"), so a ciphertext opens only where it was sealed.
// It is also in the hashes that keep deleted accounts' handles from anyone else (handles.ts #hashOf): under another secret
// those names are free again.

import { b64 } from "./b64";

const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// Kept as the key once imported, never as a promise another request awaits (workers/cloud/worker.ts platformKeys, AUI-706).
let cryptoKey: { secret: string; key: CryptoKey } | undefined;

/**
 * The secret under its Alto name, else under APPOS_AI_KEYS_SECRET, its name before the Alto rename, while the same value
 * moves to the new name. Both set to different values throws: everything is sealed under the old one, so taking the
 * new would leave it unreadable and seal new values under another key.
 */
export function aiKeysSecret(env: { ALTO_AI_KEYS_SECRET?: string; APPOS_AI_KEYS_SECRET?: string }): string | undefined {
  const { ALTO_AI_KEYS_SECRET: now, APPOS_AI_KEYS_SECRET: old } = env;
  if (now && old && now !== old) {
    // Its own code in the logs (worker.ts log's shape: this file imports nothing of the Worker's), not only the throw's message.
    console.log(JSON.stringify({ src: "alto-cloud", event: "secret-error", code: "ai-keys-mismatch" }));
    throw new Error("ALTO_AI_KEYS_SECRET and APPOS_AI_KEYS_SECRET differ: set ALTO_AI_KEYS_SECRET to the same value");
  }
  return now || old;
}

/** The AES-GCM key from the secret; throws if it is missing or malformed. */
export function keysKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new Error("ALTO_AI_KEYS_SECRET is not set");
  if (cryptoKey?.secret === secret) return Promise.resolve(cryptoKey.key);
  const raw = unb64(secret);
  if (raw.length !== 32) throw new Error("ALTO_AI_KEYS_SECRET is not 32 bytes");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]).then((key) => {
    cryptoKey = { secret, key };
    return key;
  });
}

export async function sealKey(key: CryptoKey, user: string, plain: string): Promise<{ iv: string; ct: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(user) }, key, new TextEncoder().encode(plain));
  return { iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

export async function openKey(key: CryptoKey, user: string, sealed: { iv: string; ct: string }): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(sealed.iv), additionalData: new TextEncoder().encode(user) },
    key,
    unb64(sealed.ct),
  );
  return new TextDecoder().decode(plain);
}

/** "…a1b2": enough to recognize a key in Settings, never enough to use it. */
export const keyHint = (key: string) => `…${key.slice(-4)}`;

/** A key as Settings sends it: an Anthropic key's shape, no whitespace. */
export const isAiKey = (v: unknown): v is string => typeof v === "string" && /^sk-ant-[A-Za-z0-9_-]{16,300}$/.test(v);

