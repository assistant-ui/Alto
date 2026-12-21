// How a provider's several keys take turns. A call goes to the key used longest ago that isn't resting; a key the
// provider refuses (401, 403; Google's 400 for a bad key) or limits (429, 402; Anthropic's 400 for spent credit) rests,
// and the call goes on to the next one it hasn't tried. A call is tried once per key at most, and only before its answer
// starts, so no answer is ever sent twice.
// No imports: the backend's SQLite holds the keys, and this decides.
import type { Provider } from "./providers";

/** Why a key rests: the provider refused it, or limited it (rate, quota or credit). */
export type Rest = "refused" | "limited";

/** The most keys a provider holds, which bounds a call's tries. */
export const MAX_KEYS = 20;

const REFUSED_REST = 30 * 60_000;
const LIMITED_REST = 60_000;
const MAX_REST = 60 * 60_000;

export interface Turn {
  id: number;
  /** A sequence: the key used longest ago has the smallest. */
  used: number;
  /** When it may serve again (ms); 0 or past, it serves now. */
  restUntil: number;
}

/** The key a call tries next: the ready one used longest ago, not tried yet. With none ready on its first try, the one that rests least. */
export function nextKey(keys: readonly Turn[], tried: ReadonlySet<number>, now: number): Turn | undefined {
  const ready = keys.filter((k) => k.restUntil <= now && !tried.has(k.id)).sort((a, b) => a.used - b.used || a.id - b.id);
  if (ready[0]) return ready[0];
  if (tried.size) return undefined;
  return [...keys].sort((a, b) => a.restUntil - b.restUntil || a.used - b.used || a.id - b.id)[0];
}

/** Whether a failed call says something about its key, so the next one may answer it. */
export function keyFault(provider: Provider, status: number | undefined, message: string): Rest | undefined {
  if (status === 401 || status === 403) return "refused";
  if (status === 429 || status === 402) return "limited";
  if (provider === "anthropic" && status === 400 && /credit balance is too low|reached your specified .*usage limits/i.test(message)) return "limited";
  if (provider === "google" && status === 400 && /API[ _]KEY[ _](NOT[ _]VALID|INVALID)/i.test(message)) return "refused";
  return undefined;
}

/** Until when a key rests: a limited one as long as the provider's retry-after says (60s without one), at most an hour. */
export function restUntil(rest: Rest, retryAfter: string | undefined, now: number): number {
  if (rest === "refused") return now + REFUSED_REST;
  const seconds = Number(retryAfter);
  let ms = retryAfter && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter ?? "") - now;
  if (!(ms > 0)) ms = LIMITED_REST;
  return now + Math.min(ms, MAX_REST);
}

/**
 * Runs `call` with one key after another until one answers. A key `fault` blames rests (`rest`), and the next one is
 * tried; any other failure, or one after the caller left, ends it at once. With no key left, the last failure stands.
 */
export async function withKeys<K extends { id: number }, T>(o: {
  next(tried: ReadonlySet<number>): K | undefined;
  call(key: K): Promise<T>;
  fault(e: unknown): Rest | undefined;
  rest(key: K, rest: Rest, e: unknown): void;
  signal?: AbortSignal;
}): Promise<T> {
  const tried = new Set<number>();
  let last: unknown = new Error("No key to call with.");
  for (let key = o.next(tried); key && !tried.has(key.id); key = o.next(tried)) {
    tried.add(key.id);
    try {
      return await o.call(key);
    } catch (e) {
      const fault = o.fault(e);
      if (!fault || o.signal?.aborted) throw e;
      o.rest(key, fault, e);
      last = e;
    }
  }
  throw last;
}
