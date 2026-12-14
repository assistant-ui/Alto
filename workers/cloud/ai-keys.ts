// Users' AI keys (workers/cloud/ai-account.ts), their connections' tokens, provider states and custom
// connections' keys and sign-ins (workers/cloud/connections-account.ts), and app servers' secrets
// (AppStore.secrets), at rest. AES-GCM with a key from the APPOS_AI_KEYS_SECRET cloud secret (named for its first
// use), bound by associated data to its owner (the user's id, or a string such as "custom:<id>:<user>" or
// "app-secrets:<store>"), so a ciphertext opens only where it was sealed.

import { b64 } from "./b64";

const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// Kept as the key once imported, never as a promise another request awaits (workers/cloud/worker.ts platformKeys, AUI-706).
let cryptoKey: { secret: string; key: CryptoKey } | undefined;

/** The AES-GCM key from the secret; throws if it is missing or malformed. */
export function keysKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new Error("APPOS_AI_KEYS_SECRET is not set");
  if (cryptoKey?.secret === secret) return Promise.resolve(cryptoKey.key);
  const raw = unb64(secret);
  if (raw.length !== 32) throw new Error("APPOS_AI_KEYS_SECRET is not 32 bytes");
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

