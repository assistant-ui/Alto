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

interface AiKeyEnv {
  /** Secret: 32 random bytes, base64. Without it no key can be saved or used. */
  APPOS_AI_KEYS_SECRET?: string;
}

/** What a user decided for one app: allowed or not, and its daily limit. */
export interface AppPolicy {
  allowed: boolean;
  limit: SpendLimit;
}

/** The longest a call's hold counts without its end(): past any call the gateway serves. */
const HOLD_MS = 30 * 60_000;

type AiRefusal = "ask" | "denied" | "no-key" | "over-limit";

interface StoredKey {
  iv: string;
  ct: string;
  hint: string;
  at: number;
}

interface AiSummary {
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

  /**
   * What each app's running calls hold against its limit (callMeter's held), till they end, or at most HOLD_MS: a call
   * whose end() never came (its Worker died mid-stream, the end() call failed) stops counting then.
   */
  #holds = new Map<string, { held: number; until: number }[]>();

  /** What `did`'s running calls hold now, the lapsed ones dropped. */
  #held(did: string): number {
    const now = Date.now();
    const live = (this.#holds.get(did) ?? []).filter((h) => h.until > now);
    if (live.length) this.#holds.set(did, live);
    else this.#holds.delete(did);
    return live.reduce((n, h) => n + h.held, 0);
  }

  /** An authorized call ended: its hold goes, and what it cost (micro-dollars) is added to the app's spend today. */
  end(did: string, held: number, micros: number) {
    const holds = this.#holds.get(did) ?? [];
    const i = holds.findIndex((h) => h.held === (held > 0 ? held : 0));
    if (i >= 0) holds.splice(i, 1);
    if (!(micros > 0)) return;
    const apps = this.#spend();
    apps[did] = (apps[did] ?? 0) + micros;
    this.ctx.storage.kv.put("spend", { day: utcDay(), apps });
  }

  /**
   * Before one of `did`'s calls, which holds `held` micro-dollars while it runs: the key to call with, or why not. A
   * call starts only while the app's spend today and its running calls' holds are under its limit, so calls started at
   * once can't all pass; end() releases the hold. A refusal is remembered, so the request that caused it can tell the
   * shell.
   */
  async begin(did: string, held: number): Promise<{ apiKey: string } | { refused: AiRefusal; limit?: SpendLimit }> {
    const refuse = (refused: AiRefusal, limit?: SpendLimit) => {
      this.ctx.storage.kv.put(`refused:${did}`, { refused, at: Date.now() });
      return { refused, ...(limit !== undefined ? { limit } : {}) };
    };
    const policy = this.#policies()[did];
    if (!policy) return refuse("ask");
    if (!policy.allowed) return refuse("denied");
    const stored = this.ctx.storage.kv.get<StoredKey>("key");
    if (!stored) return refuse("no-key");
    if ((this.#spend()[did] ?? 0) + this.#held(did) >= limitMicros(policy.limit)) return refuse("over-limit", policy.limit);
    // Held before anything awaits, so a call let in next counts it.
    this.#holds.set(did, [...(this.#holds.get(did) ?? []), { held: held > 0 ? held : 0, until: Date.now() + HOLD_MS }]);
    try {
      return { apiKey: await openKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), this.#user(), stored) };
    } catch (e) {
      this.end(did, held, 0);
      throw e;
    }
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
