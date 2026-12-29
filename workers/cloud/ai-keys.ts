// What the cloud keeps sealed: users' AI keys (workers/cloud/ai/account.ts), their connections' tokens, provider states
// and custom connections' keys and sign-ins (workers/cloud/integrations/connections/account.ts), app servers' secrets
// (AppStore.secrets), the keys Mint holds (MintStore) and the Recovery Log's (recovery-log.ts). AES-GCM with a key from the
// ALTO_AI_KEYS_SECRET cloud secret (named for its first use; aiKeysSecret), bound by associated data to its owner (the
// user's id, or a string such as "custom:<id>:<user>" or "app-secrets:<store>"), so a ciphertext opens only where it was
// sealed. Each names the secret that sealed it, so the secret can be replaced: SECRETS.md says how. Two things come from
// the first secret whatever seals now (firstSecret): apps' own sealing keys (seal-key.ts), and the hashes that keep
// deleted accounts' handles from anyone else (handles.ts #hashOf).

import { b64 } from "./b64";
import { hex } from "../../packages/app-bundle/src/swbn/digest";

const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** A value at rest: AES-GCM's iv and ciphertext. */
export interface Sealed {
  iv: string;
  ct: string;
  /** Which secret sealed it (keyId); none on one from before this was kept. */
  k?: string;
  /** Only on one sealed again: markOf the one before. */
  m?: string;
}

/** Tells a value from the one written after it; sealing the same value again keeps it. */
export const markOf = (sealed: Sealed): string => sealed.m ?? sealed.iv;

/** The secrets that seal and open, each 32 random bytes, base64. Replacing one: SECRETS.md. */
export interface SealingEnv {
  /** Seals, and opens what it sealed. */
  ALTO_AI_KEYS_SECRET?: string;
  /**
   * The first secret, under its name before the Alto rename: seals while ALTO_AI_KEYS_SECRET isn't set, opens always.
   * Never changed or deleted (firstSecret).
   */
  APPOS_AI_KEYS_SECRET?: string;
  /** The next one, then the previous one: opens, never seals. Set before ALTO_AI_KEYS_SECRET is another than the first, and from then on (sealingKeys). */
  ALTO_AI_KEYS_SECRET_OTHER?: string;
}

/** The secret that seals. */
export const aiKeysSecret = (env: SealingEnv): string | undefined => env.ALTO_AI_KEYS_SECRET || env.APPOS_AI_KEYS_SECRET;

/** platform/log.ts log's shape: this file imports nothing of the Worker's. */
const note = (event: string, fields: Record<string, unknown>) => console.log(JSON.stringify({ src: "alto-cloud", event, ...fields }));

interface SealingKey {
  id: string;
  key: CryptoKey;
}

// Kept as the keys once imported, never as a promise another request awaits (workers/cloud/identity/keys.ts platformKeys, AUI-706).
const imported = new Map<string, SealingKey>();

/** Names a secret without telling anything of it: the first 8 hex digits of a hash over its 32 random bytes. */
async function keyId(raw: Uint8Array): Promise<string> {
  const label = new TextEncoder().encode("alto-sealing-key-id\n");
  const all = new Uint8Array(label.length + raw.length);
  all.set(label);
  all.set(raw, label.length);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", all))).slice(0, 8);
}

async function sealingKey(name: string, secret: string): Promise<SealingKey> {
  const had = imported.get(secret);
  if (had) return had;
  const raw = unb64(secret);
  if (raw.length !== 32) throw new Error(`${name} is not 32 bytes`);
  const made = { id: await keyId(raw), key: await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]) };
  imported.set(secret, made);
  return made;
}

/**
 * The secrets as they are set: the one that seals (`current`) and the first. Two different ones without
 * ALTO_AI_KEYS_SECRET_OTHER are no replacement but a mistake, and throw: what is sealed, or made from the first, with a
 * wrong one no longer opens once it is put right.
 */
function secretsOf(env: SealingEnv): { current?: string; first?: string; other?: string } {
  const { ALTO_AI_KEYS_SECRET: now, APPOS_AI_KEYS_SECRET: first, ALTO_AI_KEYS_SECRET_OTHER: other } = env;
  if (now && first && now !== first && !other) {
    note("secret-error", { code: "ai-keys-mismatch" });
    throw new Error("ALTO_AI_KEYS_SECRET and APPOS_AI_KEYS_SECRET differ, and ALTO_AI_KEYS_SECRET_OTHER is not set: SECRETS.md says how to replace a secret");
  }
  return { current: aiKeysSecret(env), first, other };
}

/**
 * Every key this cloud has, the one that seals first; throws if that one's secret is missing or malformed. Another
 * malformed one is reported and left out, so setting it wrong stops nothing that worked.
 */
async function sealingKeys(env: SealingEnv): Promise<[SealingKey, ...SealingKey[]]> {
  const { current } = secretsOf(env);
  if (!current) throw new Error("ALTO_AI_KEYS_SECRET is not set");
  const keys: SealingKey[] = [];
  for (const name of ["ALTO_AI_KEYS_SECRET", "APPOS_AI_KEYS_SECRET", "ALTO_AI_KEYS_SECRET_OTHER"] as const) {
    const secret = env[name];
    if (!secret) continue;
    try {
      const key = await sealingKey(name, secret);
      if (!keys.includes(key)) keys.push(key);
    } catch (e) {
      if (secret === current) throw e;
      note("secret-error", { code: "ai-keys-malformed", name });
    }
  }
  return keys as [SealingKey, ...SealingKey[]];
}

/** Seals `plain`, bound to `bound`, with the current secret. */
export async function sealKey(env: SealingEnv, bound: string, plain: string): Promise<Sealed> {
  const [{ id, key }] = await sealingKeys(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(bound) }, key, new TextEncoder().encode(plain));
  return { iv: b64(iv), ct: b64(new Uint8Array(ct)), k: id };
}

/**
 * Where a sealed value is kept, for openKey to seal it again: `read` gives what is there now, `write` puts the new one in
 * its place. Both run in one turn, so what someone else wrote or removed while the value was opened stays.
 */
export interface SealedPlace {
  read(): Sealed | undefined;
  write(sealed: Sealed): void;
}

/**
 * Opens what sealKey made, with the secret it names, or with each in turn for one that names none. One that another
 * secret than the current one sealed is sealed again with that at `place`; failing at that fails nothing (the next read
 * tries again).
 */
export async function openKey(env: SealingEnv, bound: string, sealed: Sealed, place?: SealedPlace): Promise<string> {
  const keys = await sealingKeys(env);
  const { k } = sealed;
  const fits = k === undefined ? keys : keys.filter((key) => key.id === k);
  if (!fits.length) {
    note("secret-error", { code: "ai-keys-unknown", key: k });
    throw new Error(`Sealed with secret ${k}, which this cloud doesn't have: set it as ALTO_AI_KEYS_SECRET_OTHER`);
  }
  let failed: unknown;
  for (const { id, key } of fits) {
    let plain: string;
    try {
      const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(sealed.iv), additionalData: new TextEncoder().encode(bound) }, key, unb64(sealed.ct));
      plain = new TextDecoder().decode(data);
    } catch (e) {
      failed ??= e;
      continue;
    }
    if (place && id !== keys[0].id) await reseal(env, bound, plain, sealed, place);
    return plain;
  }
  throw failed;
}

async function reseal(env: SealingEnv, bound: string, plain: string, was: Sealed, place: SealedPlace): Promise<void> {
  try {
    const fresh = await sealKey(env, bound, plain);
    const there = place.read();
    if (there?.iv !== was.iv || there.ct !== was.ct) return;
    place.write({ ...fresh, m: markOf(was) });
    note("resealed", { from: was.k ?? "none", to: fresh.k });
  } catch (e) {
    note("reseal-error", { error: e instanceof Error ? e.name : "unknown" });
  }
}

/** What an object keeps sealed: how many values name each secret ("none": they name none), and how many didn't open. */
export interface SealedTally {
  by: Record<string, number>;
  failed: number;
}

/**
 * Counts what is kept at `places` (what each is bound to, and where it is), for the operator (operator.ts "sealed").
 * With `move`, first seals again each that doesn't name the current secret; one that doesn't open stays as it is.
 */
export async function tallySealed(env: SealingEnv, places: readonly (readonly [bound: string, place: SealedPlace])[], move: boolean): Promise<SealedTally> {
  const tally: SealedTally = { by: {}, failed: 0 };
  const current = move ? await currentKeyId(env) : undefined;
  for (const [bound, place] of places) {
    const was = place.read();
    if (move && was && was.k !== current) {
      try {
        // openKey seals again what another secret sealed; what the current one sealed and doesn't name it, this does.
        const plain = await openKey(env, bound, was, place);
        if (place.read()?.iv === was.iv) await reseal(env, bound, plain, was, place);
      } catch {
        tally.failed++;
      }
    }
    const now = place.read();
    if (now) tally.by[now.k ?? "none"] = (tally.by[now.k ?? "none"] ?? 0) + 1;
  }
  return tally;
}

/** The id of the secret that seals. */
export const currentKeyId = async (env: SealingEnv): Promise<string> => (await sealingKeys(env))[0].id;

/**
 * The first secret, whatever seals now: what is made from it can't be made again under another (an app seals with its key
 * where the cloud can't seal again, and of a deleted account's handle only the hash is left). With another secret set and
 * not the first one, it throws: which one was first can't be told.
 */
export function firstSecret(env: SealingEnv): string | undefined {
  const { current, first, other } = secretsOf(env);
  if (!first && other) {
    note("secret-error", { code: "first-secret-unset" });
    throw new Error("ALTO_AI_KEYS_SECRET is being replaced, and APPOS_AI_KEYS_SECRET, which holds the first one, is not set");
  }
  return first || current;
}

/** "…a1b2": enough to recognize a key in Settings, never enough to use it. */
export const keyHint = (key: string) => `…${key.slice(-4)}`;

/** A key as Settings sends it: an Anthropic key's shape, no whitespace. */
export const isAiKey = (v: unknown): v is string => typeof v === "string" && /^sk-ant-[A-Za-z0-9_-]{16,300}$/.test(v);

