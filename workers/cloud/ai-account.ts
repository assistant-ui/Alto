// One AiAccount Durable Object per signed-in user: their AI key, encrypted,
// and what each app may spend of it (workers/dashboard/src/lib/ai-spend.ts). The cloud's AI
// gateway (workers/cloud/ai.ts) serves a user's calls with their key, never a shared
// one, and only within the app's daily limit.
//
// The key is AES-GCM encrypted with APPOS_AI_KEYS_SECRET (a cloud secret,
// never stored), bound to the user's id. It leaves this object only as the
// apiKey of a model call; no route returns it and nothing logs it.
import { DurableObject } from "cloudflare:workers";
import { keyHint, keysKey, openKey, sealKey } from "./ai-keys";
import { DEFAULT_LIMIT, limitMicros, parseLimit, utcDay, type SpendLimit } from "../dashboard/src/lib/ai-spend";

export interface AiKeyEnv {
  /** Secret: 32 random bytes, base64. Without it no key can be saved or used. */
  APPOS_AI_KEYS_SECRET?: string;
}

/** What a user decided for one app: allowed or not, and its daily limit. */
export interface AppPolicy {
  allowed: boolean;
  limit: SpendLimit;
}

export type AiRefusal = "ask" | "denied" | "no-key" | "over-limit";

interface StoredKey {
  iv: string;
  ct: string;
  hint: string;
  at: number;
}

/** What a running call holds of its app's limit (micro-dollars, ai-spend.ts callMeter's held) until it settles. */
interface Hold {
  did: string;
  micros: number;
  at: number;
}

/**
 * A hold older than this is a call that never settled (its worker went away), and it counts as spent. Cloud calls
 * ask for at most 4,096 output tokens (workers/cloud/ai.ts): minutes, not this long.
 */
const HOLD_MS = 15 * 60_000;

export interface AiSummary {
  key: { saved: boolean; hint?: string };
  /** Per app DID: the policy (null: never asked) and today's spend in micro-dollars. */
  apps: Record<string, { policy: AppPolicy | null; spent: number }>;
}

export class AiAccount extends DurableObject<AiKeyEnv> {
  #user(): string {
    const u = this.ctx.storage.kv.get<string>("user");
    if (!u) throw new Error("AiAccount has no user yet");
    return u;
  }

  /** The object's user id (its name), recorded on first use: it binds the ciphertext. */
  #bind(user: string) {
    const kv = this.ctx.storage.kv;
    const had = kv.get<string>("user");
    if (had && had !== user) throw new Error("AiAccount user mismatch");
    if (!had) kv.put("user", user);
  }

  async setKey(user: string, plain: string): Promise<{ hint: string }> {
    this.#bind(user);
    const sealed = await sealKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), user, plain);
    const stored: StoredKey = { ...sealed, hint: keyHint(plain), at: Date.now() };
    this.ctx.storage.kv.put("key", stored);
    return { hint: stored.hint };
  }

  clearKey() {
    this.ctx.storage.kv.delete("key");
  }

  #policies(): Record<string, AppPolicy> {
    return this.ctx.storage.kv.get<Record<string, AppPolicy>>("policies") ?? {};
  }

  /** Sets (or with null, forgets: ask again) each app's policy. */
  setPolicies(user: string, patch: Record<string, AppPolicy | null>) {
    this.#bind(user);
    const all = this.#policies();
    for (const [did, p] of Object.entries(patch)) {
      if (p) all[did] = p;
      else delete all[did];
    }
    this.ctx.storage.kv.put("policies", all);
  }

  /** Today's spend per app (micro-dollars); a new UTC day starts empty. */
  #spend(): Record<string, number> {
    const s = this.ctx.storage.kv.get<{ day: string; apps: Record<string, number> }>("spend");
    return s?.day === utcDay() ? s.apps : {};
  }

  /** Adds a finished call's cost (micro-dollars) to the app's spend today. */
  addSpend(did: string, micros: number) {
    if (!(micros > 0)) return;
    const apps = this.#spend();
    apps[did] = (apps[did] ?? 0) + micros;
    this.ctx.storage.kv.put("spend", { day: utcDay(), apps });
  }

  /** Running calls' holds by id. One that never settled (HOLD_MS) leaves them and counts as spent. */
  #holds(): Record<string, Hold> {
    const holds = this.ctx.storage.kv.get<Record<string, Hold>>("holds") ?? {};
    const stale = Object.entries(holds).filter(([, h]) => Date.now() - h.at > HOLD_MS);
    for (const [id, h] of stale) {
      delete holds[id];
      this.addSpend(h.did, h.micros);
    }
    if (stale.length) this.ctx.storage.kv.put("holds", holds);
    return holds;
  }

  /**
   * Before one of `did`'s calls: the key to call with and the call's hold, or why not. A call starts only while the
   * app's spend today and what its running calls hold are under its limit, and it holds `hold` (micro-dollars) until
   * settle. A refusal is remembered, so the request that caused it can tell the shell.
   */
  async begin(did: string, hold: number): Promise<{ apiKey: string; hold: string } | { refused: AiRefusal; limit?: SpendLimit }> {
    const refuse = (refused: AiRefusal, limit?: SpendLimit) => {
      this.ctx.storage.kv.put(`refused:${did}`, { refused, at: Date.now() });
      return { refused, ...(limit !== undefined ? { limit } : {}) };
    };
    const policy = this.#policies()[did];
    if (!policy) return refuse("ask");
    if (!policy.allowed) return refuse("denied");
    const stored = this.ctx.storage.kv.get<StoredKey>("key");
    if (!stored) return refuse("no-key");
    const apiKey = await openKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), this.#user(), stored);
    // Nothing awaits from here to the put, so calls that start together each count the others' holds.
    const holds = this.#holds();
    let held = this.#spend()[did] ?? 0;
    for (const h of Object.values(holds)) if (h.did === did) held += h.micros;
    if (held >= limitMicros(policy.limit)) return refuse("over-limit", policy.limit);
    const id = crypto.randomUUID();
    holds[id] = { did, micros: hold > 0 ? hold : 0, at: Date.now() };
    this.ctx.storage.kv.put("holds", holds);
    return { apiKey, hold: id };
  }

  /** A call ended: its hold goes, and what it cost counts. A hold that already counted as spent (HOLD_MS) stays so. */
  settle(id: string, micros: number) {
    const holds = this.#holds();
    const h = holds[id];
    if (!h) return;
    delete holds[id];
    this.ctx.storage.kv.put("holds", holds);
    this.addSpend(h.did, micros);
  }

  /** The app's last refusal, if it came at or after `since` (ms). */
  refusedSince(did: string, since: number): AiRefusal | null {
    const r = this.ctx.storage.kv.get<{ refused: AiRefusal; at: number }>(`refused:${did}`);
    return r && r.at >= since ? r.refused : null;
  }

  summary(): AiSummary {
    const stored = this.ctx.storage.kv.get<StoredKey>("key");
    const policies = this.#policies();
    const spend = this.#spend();
    const apps: AiSummary["apps"] = {};
    for (const did of new Set([...Object.keys(policies), ...Object.keys(spend)])) {
      apps[did] = { policy: policies[did] ?? null, spent: spend[did] ?? 0 };
    }
    return { key: stored ? { saved: true, hint: stored.hint } : { saved: false }, apps };
  }
}

/** A policy as the shell sends it, or undefined. */
export function parsePolicy(v: unknown): AppPolicy | null | undefined {
  if (v === null) return null;
  const p = v as { allowed?: unknown; limit?: unknown } | undefined;
  if (typeof p?.allowed !== "boolean") return undefined;
  const limit = p.limit === undefined ? DEFAULT_LIMIT : parseLimit(p.limit);
  return limit === undefined ? undefined : { allowed: p.allowed, limit };
}
