// One AiAccount Durable Object per signed-in user: their AI key, encrypted,
// and what each app may spend of it (packages/ai/src/limits.ts). The cloud's AI
// gateway (workers/cloud/ai/gateway.ts) serves a user's calls with their key, never a shared
// one, and only within the app's daily limit.
//
// The key is AES-GCM encrypted with ALTO_AI_KEYS_SECRET (a cloud secret,
// never stored), bound to the user's id. It leaves this object only as the
// apiKey of a model call; no route returns it and nothing logs it. Which key it is (keyId, a hash) the person's own page
// hears, to drop a copy of it on their device (workers/dashboard/src/lib/ai-account.ts dropKeyCopy).
import { DurableObject } from "cloudflare:workers";
import { loggedAlarm } from "../alarm-error";
import { keyHint, openKey, sealKey, tallySealed, type Sealed, type SealedPlace, type SealedTally, type SealingEnv } from "../ai-keys";
import { decide, forget, stricterGrant, wakeBy, type By, type Ledger } from "../decided";
import { keyId } from "../../dashboard/src/lib/key-id";
import { DEFAULT_LIMIT, fitCall, limitMicros, parseLimit, utcDay, type AiDecision, type AiSummary, type AppPolicy, type CallCost, type SpendLimit } from "../../../packages/ai/src/limits";
import type { InsteadAnswers } from "../../../packages/ai/src/providers";

/** The longest a call's hold counts without its end(): past any call the gateway serves. */
const HOLD_MS = 30 * 60_000;

/** How long a refusal is remembered: past the request that caused it, which asks for it (refusedSince). */
const REFUSAL_MS = 24 * 3600_000;

type AiRefusal = "ask" | "denied" | "no-key" | "over-limit" | "other-provider";

/** Whether another provider may answer an app whose own the AI gateway app has no key for: the person's answers, and the one a refused call asked for. */
interface Instead {
  answers: InsteadAnswers;
  asked?: string;
}

interface StoredKey extends Sealed {
  hint: string;
}

export class AiAccount extends DurableObject<SealingEnv> {
  /** Deletes all of it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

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

  /** Where the key is, for sealing it again. */
  #place: SealedPlace = {
    read: () => this.ctx.storage.kv.get<StoredKey>("key"),
    write: (sealed) => this.ctx.storage.kv.put("key", { ...sealed, hint: this.ctx.storage.kv.get<StoredKey>("key")!.hint } satisfies StoredKey),
  };

  /** What is sealed here, by secret; `move`: sealed again first (operator.ts). */
  sealed(move: boolean): Promise<SealedTally> {
    return tallySealed(this.env, this.#place.read() ? [[this.#user(), this.#place]] : [], move);
  }

  async setKey(user: string, plain: string): Promise<{ hint: string }> {
    this.#bind(user);
    const sealed = await sealKey(this.env, user, plain);
    const stored: StoredKey = { ...sealed, hint: keyHint(plain) };
    this.ctx.storage.kv.put("key", stored);
    return { hint: stored.hint };
  }

  clearKey() {
    this.ctx.storage.kv.delete("key");
  }

  #policies(): Record<string, AppPolicy> {
    const all = this.ctx.storage.kv.get<Record<string, AppPolicy>>("policies") ?? {};
    // A no without a limit, taken by the version that expected one (Dec 22, 2026), was kept without.
    for (const p of Object.values(all)) if (p.limit === undefined) p.limit = DEFAULT_LIMIT;
    return all;
  }

  /** Who decided what when: each app's grant, and its limit, which has decisions of its own. */
  #ledger(of: "decided" | "limit-decided"): Ledger {
    const kv = this.ctx.storage.kv;
    return { at: kv.get<Record<string, number>>(of) ?? {}, by: kv.get<Record<string, By>>(`${of}-by`) ?? {} };
  }
  /**
   * Who set each limit when. A limit had no time of its own before Dec 22, 2026: it came with its grant, or dated it,
   * so the grant's time is its time. Read so before anything newer moves the grant's.
   */
  #limits(all: Record<string, AppPolicy>, decided: Ledger): Ledger {
    const limits = this.#ledger("limit-decided");
    for (const did of Object.keys(all)) {
      const at = decided.at[did];
      if (limits.at[did] !== undefined || at === undefined) continue;
      limits.at[did] = at;
      if (decided.by[did]) limits.by[did] = decided.by[did];
    }
    return limits;
  }
  #setLedger(of: "decided" | "limit-decided", ledger: Ledger) {
    this.ctx.storage.kv.put(of, ledger.at);
    this.ctx.storage.kv.put(`${of}-by`, ledger.by);
  }

  /**
   * Sets (or with null, forgets: ask again) each app's policy, as the person decided it at `at` on the device `by`:
   * only where it stands over the decision held (decided.ts), so the latest click wins whichever device sends last.
   * Answers each app's decision as it stands after, applied or not. A no or a yes without a limit keeps the app's own.
   * A limit that comes with a grant is decided apart from it, as one sent alone (setLimits): of two made too close to
   * tell, the lower stands, whichever request came first.
   */
  setPolicies(user: string, patch: Record<string, AiDecision | null>, at: number, by?: By): Record<string, AppPolicy | null> {
    this.#bind(user);
    const all = this.#policies();
    const decided = this.#ledger("decided");
    const limits = this.#limits(all, decided);
    const out: Record<string, AppPolicy | null> = {};
    for (const [did, p] of Object.entries(patch)) {
      if (decide(decided, did, { at, by }, stricterGrant(p, all[did]))) {
        if (!p) this.#forgetApp(did, all, limits);
        else {
          const had = all[did];
          all[did] = { allowed: p.allowed, limit: had ? had.limit : DEFAULT_LIMIT };
        }
      }
      if (p?.limit !== undefined) this.#decideLimit(all, limits, did, p.limit, { at, by });
      out[did] = all[did] ?? null;
    }
    this.ctx.storage.kv.put("policies", all);
    this.#setLedger("decided", decided);
    this.#setLedger("limit-decided", limits);
    this.ctx.waitUntil(this.tidy());
    return out;
  }

  /** Everything decided for the app's AI goes, so all of it is asked again: its grant, its limit, and who else may answer it. */
  #forgetApp(did: string, all: Record<string, AppPolicy>, limits: Ledger) {
    delete all[did];
    delete limits.at[did];
    delete limits.by[did];
    this.ctx.storage.kv.delete(`instead:${did}`);
  }

  /** Drops what is past its use: when and where decisions were made (decided.ts forget), refusals, and another day's spend. */
  async tidy(): Promise<void> {
    const kv = this.ctx.storage.kv;
    const now = Date.now();
    const all = this.#policies();
    const decided = this.#ledger("decided");
    const limits = this.#limits(all, decided);
    const next = [forget(decided, now), forget(limits, now)];
    // Its own from here on, never the grant's (#limits).
    for (const did of Object.keys(all)) limits.at[did] ??= 0;
    if (kv.get("policies")) {
      this.#setLedger("decided", decided);
      this.#setLedger("limit-decided", limits);
    }
    for (const [key, r] of [...kv.list<{ at: number }>({ prefix: "refused:" })]) {
      if (now >= r.at + REFUSAL_MS) kv.delete(key);
      else next.push(r.at + REFUSAL_MS);
    }
    for (const [key, holds] of [...kv.list<{ until: number }[]>({ prefix: "holds:" })]) {
      const left = Math.max(...holds.map((h) => h.until));
      if (left > now) next.push(left);
      else kv.delete(key);
    }
    if (kv.get<{ day: string }>("spend")?.day === utcDay()) next.push(tomorrow(now));
    else kv.delete("spend");
    await this.#tidyBy(Math.min(...next.map((t) => t ?? Infinity)));
  }
  #tidyBy(at: number): Promise<void> {
    return wakeBy(this.ctx.storage, Number.isFinite(at) ? at : undefined);
  }
  alarm(): Promise<void> {
    return loggedAlarm("AiAccount", () => this.tidy());
  }

  /** Gives the app `limit` where it stands over the one it has; an app without a policy has none to set. */
  #decideLimit(all: Record<string, AppPolicy>, limits: Ledger, did: string, limit: SpendLimit, next: { at: number; by?: By }) {
    const had = all[did];
    if (had && decide(limits, did, next, stricterLimit(limit, had.limit))) all[did] = { ...had, limit };
  }

  /** Sets each app's limit alone, as setPolicies does its grant; an app without a grant has none to set. */
  setLimits(user: string, patch: Record<string, SpendLimit>, at: number, by?: By): Record<string, AppPolicy | null> {
    this.#bind(user);
    const all = this.#policies();
    const limits = this.#limits(all, this.#ledger("decided"));
    const out: Record<string, AppPolicy | null> = {};
    for (const [did, limit] of Object.entries(patch)) {
      this.#decideLimit(all, limits, did, limit, { at, by });
      out[did] = all[did] ?? null;
    }
    this.ctx.storage.kv.put("policies", all);
    this.#setLedger("limit-decided", limits);
    this.ctx.waitUntil(this.tidy());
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
    if (!Object.keys(apps).length) this.ctx.waitUntil(this.#tidyBy(tomorrow(Date.now())));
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
  async begin(did: string, cost: CallCost): Promise<{ apiKey: string; maxOutputTokens: number; held: number } | { refused: AiRefusal; limit?: SpendLimit; spent?: number }> {
    const refuse = (refused: AiRefusal, over?: { limit: SpendLimit; spent: number }) => {
      this.#refused(did, refused);
      return { refused, ...over };
    };
    const policy = this.#policies()[did];
    if (!policy) return refuse("ask");
    if (!policy.allowed) return refuse("denied");
    const stored = this.ctx.storage.kv.get<StoredKey>("key");
    if (!stored) return refuse("no-key");
    const spent = this.#spend()[did] ?? 0;
    const fit = fitCall(cost, limitMicros(policy.limit) - spent - this.#held(did));
    if (!fit) return refuse("over-limit", { limit: policy.limit, spent });
    const { held, maxOutputTokens } = fit;
    // Held before anything awaits, so a call let in next counts it.
    this.#setHolds(did, [...this.#holds(did), { held, until: Date.now() + HOLD_MS }]);
    try {
      return { apiKey: await openKey(this.env, this.#user(), stored, this.#place), maxOutputTokens, held };
    } catch (e) {
      this.end(did, held, 0);
      throw e;
    }
  }

  /**
   * For a call the person's AI gateway app serves (workers/cloud/roles.ts): only whether they allowed `did` AI, as
   * begin() decides it before the key; the key, the limit and the spend are the gateway app's. A refusal is remembered
   * as begin()'s is, so the shell asks. `instead`: what they said to another provider answering it.
   */
  grant(did: string): { ok: true; instead: InsteadAnswers } | { refused: "ask" | "denied" } {
    const policy = this.#policies()[did];
    const refused = !policy ? "ask" : !policy.allowed ? "denied" : undefined;
    if (!refused) return { ok: true, instead: this.instead(did).answers };
    this.#refused(did, refused);
    return { refused };
  }

  instead(did: string): Instead {
    return this.ctx.storage.kv.get<Instead>(`instead:${did}`) ?? { answers: {} };
  }

  /** The gateway app refused `did`'s call for the provider `asked`: kept until the person answers, however long that is. */
  refusedProvider(did: string, asked: string) {
    this.ctx.storage.kv.put(`instead:${did}`, { ...this.instead(did), asked });
    this.#refused(did, "other-provider");
  }

  /** The person's answer to `use` taking `did`'s calls; an app without AI has none to set, as with a limit. */
  setInstead(user: string, did: string, use: string, answer: { ok: boolean; name: string }) {
    this.#bind(user);
    if (!this.#policies()[did]) return;
    this.ctx.storage.kv.put(`instead:${did}`, { answers: { ...this.instead(did).answers, [use]: answer } } satisfies Instead);
  }

  #refused(did: string, refused: AiRefusal) {
    this.ctx.storage.kv.put(`refused:${did}`, { refused, at: Date.now() });
    this.ctx.waitUntil(this.#tidyBy(Date.now() + REFUSAL_MS));
  }

  /** The app's last refusal, if it came at or after `since` (ms). */
  refusedSince(did: string, since: number): AiRefusal | null {
    const r = this.ctx.storage.kv.get<{ refused: AiRefusal; at: number }>(`refused:${did}`);
    return r && r.at >= since ? r.refused : null;
  }

  async summary(): Promise<AiSummary> {
    const stored = this.ctx.storage.kv.get<StoredKey>("key");
    const policies = this.#policies();
    const spend = this.#spend();
    const apps: AiSummary["apps"] = {};
    for (const did of new Set([...Object.keys(policies), ...Object.keys(spend)])) {
      const { answers } = this.instead(did);
      apps[did] = { policy: policies[did] ?? null, spent: spend[did] ?? 0, ...(Object.keys(answers).length ? { instead: answers } : {}) };
    }
    if (!stored) return { key: { saved: false }, apps };
    let is: string | undefined;
    try {
      is = await keyId(this.#user(), await openKey(this.env, this.#user(), stored, this.#place));
    } catch {
      // It can't be opened: still the saved one, which begin() says more of.
    }
    return { key: { saved: true, hint: stored.hint, ...(is ? { is } : {}) }, apps };
  }
}

/** When the UTC day `now` is in ends. */
const tomorrow = (now: number) => (Math.floor(now / 86_400_000) + 1) * 86_400_000;

/** How much stricter a limit is than the one held: the lower one; null is none at all. */
const stricterLimit = (next: SpendLimit, held: SpendLimit): number => {
  const [n, h] = [next ?? Infinity, held ?? Infinity];
  return n === h ? 0 : n < h ? 1 : -1;
};

/** A limit alone, as the shell sends one ({ limit }), or undefined. */
export function parseLimitAlone(v: unknown): SpendLimit | undefined {
  const p = v as { allowed?: unknown; limit?: unknown } | null | undefined;
  return p && p.allowed === undefined && p.limit !== undefined ? parseLimit(p.limit) : undefined;
}

/** A policy as the shell sends it, or undefined. */
export function parsePolicy(v: unknown): AiDecision | null | undefined {
  if (v === null) return null;
  const p = v as { allowed?: unknown; limit?: unknown } | undefined;
  if (typeof p?.allowed !== "boolean") return undefined;
  if (p.limit === undefined) return { allowed: p.allowed };
  const limit = parseLimit(p.limit);
  return limit === undefined ? undefined : { allowed: p.allowed, limit };
}
