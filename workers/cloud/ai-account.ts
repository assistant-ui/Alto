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
import { DEFAULT_LIMIT, fitCall, limitMicros, parseLimit, utcDay, type AiSummary, type AppPolicy, type CallCost, type SpendLimit } from "../dashboard/src/lib/ai-spend";

interface AiKeyEnv {
  /** Secret: 32 random bytes, base64. Without it no key can be saved or used. */
  APPOS_AI_KEYS_SECRET?: string;
}


/** The longest a call's hold counts without its end(): past any call the gateway serves. */
const HOLD_MS = 30 * 60_000;

type AiRefusal = "ask" | "denied" | "no-key" | "over-limit";

interface StoredKey {
  iv: string;
  ct: string;
  hint: string;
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
    const stored: StoredKey = { ...sealed, hint: keyHint(plain) };
    this.ctx.storage.kv.put("key", stored);
    return { hint: stored.hint };
  }

  clearKey() {
    this.ctx.storage.kv.delete("key");
  }

  #policies(): Record<string, AppPolicy> {
    return this.ctx.storage.kv.get<Record<string, AppPolicy>>("policies") ?? {};
  }

  /**
   * Sets (or with null, forgets: ask again) each app's policy, as the person decided it at `at`: only where that is
   * later than the decision held (decidedAt), so the latest decision wins whichever device sends last. Answers each
   * app's decision as it stands after, applied or not.
   */
  setPolicies(user: string, patch: Record<string, AppPolicy | null>, at: number): Record<string, AppPolicy | null> {
    this.#bind(user);
    const all = this.#policies();
    const decided = this.ctx.storage.kv.get<Record<string, number>>("decided") ?? {};
    const out: Record<string, AppPolicy | null> = {};
    for (const [did, p] of Object.entries(patch)) {
      const applied = at > (decided[did] ?? 0);
      if (applied) {
        if (p) all[did] = p;
        else delete all[did];
        decided[did] = at;
      }
      out[did] = all[did] ?? null;
    }
    this.ctx.storage.kv.put("policies", all);
    this.ctx.storage.kv.put("decided", decided);
    return out;
  }

  /** Today's spend per app (micro-dollars); a new UTC day starts empty. */
  #spend(): Record<string, number> {
    const s = this.ctx.storage.kv.get<{ day: string; apps: Record<string, number> }>("spend");
    return s?.day === utcDay() ? s.apps : {};
  }

  /**
   * What `did`'s running calls hold against its limit (callMeter's costOf, as fitted), till they end, or at most
   * HOLD_MS: a call whose end() never came (its Worker died mid-stream, the end() call failed) stops counting then.
   * Stored, so a restart of this object keeps them.
   */
  #holds(did: string): { held: number; until: number }[] {
    const now = Date.now();
    return (this.ctx.storage.kv.get<{ held: number; until: number }[]>(`holds:${did}`) ?? []).filter((h) => h.until > now);
  }

  #setHolds(did: string, holds: { held: number; until: number }[]) {
    if (holds.length) this.ctx.storage.kv.put(`holds:${did}`, holds);
    else this.ctx.storage.kv.delete(`holds:${did}`);
  }

  /** What `did`'s running calls hold now. */
  #held(did: string): number {
    return this.#holds(did).reduce((n, h) => n + h.held, 0);
  }

  /** An authorized call ended: its hold goes, and what it cost (micro-dollars) is added to the app's spend today. */
  end(did: string, held: number, micros: number) {
    const holds = this.#holds(did);
    const i = holds.findIndex((h) => h.held === (held > 0 ? held : 0));
    if (i >= 0) holds.splice(i, 1);
    this.#setHolds(did, holds);
    if (!(micros > 0)) return;
    const apps = this.#spend();
    apps[did] = (apps[did] ?? 0) + micros;
    this.ctx.storage.kv.put("spend", { day: utcDay(), apps });
  }

  /**
   * Before one of `did`'s calls, which may cost `cost`: the key to call with, the output tokens the call may write and
   * what it holds while it runs, or why not. A call starts only when it fits (fitCall) in what the app's limit has left
   * after its spend today and its running calls' holds, its output cut to fit, so calls started at once can't all pass
   * and none passes the limit; end() releases the hold. A refusal is remembered, so the request that caused it can tell the
   * shell.
   */
  async begin(did: string, cost: CallCost): Promise<{ apiKey: string; maxOutputTokens: number; held: number } | { refused: AiRefusal; limit?: SpendLimit }> {
    const refuse = (refused: AiRefusal, limit?: SpendLimit) => {
      this.ctx.storage.kv.put(`refused:${did}`, { refused, at: Date.now() });
      return { refused, ...(limit !== undefined ? { limit } : {}) };
    };
    const policy = this.#policies()[did];
    if (!policy) return refuse("ask");
    if (!policy.allowed) return refuse("denied");
    const stored = this.ctx.storage.kv.get<StoredKey>("key");
    if (!stored) return refuse("no-key");
    const fit = fitCall(cost, limitMicros(policy.limit) - (this.#spend()[did] ?? 0) - this.#held(did));
    if (!fit) return refuse("over-limit", policy.limit);
    const { held, maxOutputTokens } = fit;
    // Held before anything awaits, so a call let in next counts it.
    this.#setHolds(did, [...this.#holds(did), { held, until: Date.now() + HOLD_MS }]);
    try {
      return { apiKey: await openKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), this.#user(), stored), maxOutputTokens, held };
    } catch (e) {
      this.end(did, held, 0);
      throw e;
    }
  }

  /**
   * For a call the person's AI gateway app serves (workers/cloud/roles.ts): only whether they allowed `did` AI, as
   * begin() decides it before the key; the key, the limit and the spend are the gateway app's. A refusal is remembered
   * as begin()'s is, so the shell asks.
   */
  grant(did: string): { ok: true } | { refused: "ask" | "denied" } {
    const policy = this.#policies()[did];
    const refused = !policy ? "ask" : !policy.allowed ? "denied" : undefined;
    if (!refused) return { ok: true };
    this.ctx.storage.kv.put(`refused:${did}`, { refused, at: Date.now() });
    return { refused };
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
