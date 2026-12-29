// How a provider's several keys serve its calls. Calls stay on one key, the current one, as a provider's prompt cache is
// never shared between organizations: a conversation that changed key each turn would pay for its whole prompt each time.
// A key the provider refuses or limits (keyFault) rests, and the call goes on to the next one it hasn't tried. The key
// that answers it is the current one from then on, also once the other is back. A key that only lacks the call's model
// (modelFault) sits out that model's calls instead, and stays the current one for the others. A call is tried once per
// key at most, and only before its answer starts, so no answer is ever sent twice.
// No imports: the backend's SQLite holds the keys, and this decides.

/** Why a key rests: the provider refused it, or limited it (rate, quota or credit). */
export type Rest = "refused" | "limited";

/** The most keys a provider holds, and the most tries a call gets. */
export const MAX_KEYS = 20;

const REFUSED_REST = 30 * 60_000;
const LIMITED_REST = 60_000;
const MAX_REST = 60 * 60_000;

export interface KeyState {
  id: number;
  /** A sequence: the key calls moved to last has the largest, 0 for one they never moved to. */
  used: number;
  /** When it may serve again (ms); 0 or past, it serves now. */
  restUntil: number;
  /** Until when it sits out the call's model, which it was refused (ms); 0 or past, it doesn't. */
  lacksUntil: number;
}

/** The order calls prefer keys in: the one they moved to last, then the one added first. The first is the current key. */
export const byUse = (a: Pick<KeyState, "id" | "used">, b: Pick<KeyState, "id" | "used">) => b.used - a.used || a.id - b.id;

/**
 * The key a call tries next: the first ready one by byUse, not tried yet. With none ready on its first try, the one that
 * rests least, and of those that only lack the model the one refused it longest ago. So a model no key has costs one try
 * a call, and a key given access to it is found.
 */
export function nextKey<K extends KeyState>(keys: readonly K[], tried: ReadonlySet<number>, now: number): K | undefined {
  const ready = keys.filter((k) => k.restUntil <= now && k.lacksUntil <= now && !tried.has(k.id)).sort(byUse);
  if (ready[0]) return ready[0];
  if (tried.size) return undefined;
  const rest = (k: K) => Math.max(k.restUntil, now);
  return [...keys].sort((a, b) => rest(a) - rest(b) || a.lacksUntil - b.lacksUntil || byUse(a, b))[0];
}

/**
 * Whether a failed call says something about its key, so the next one may answer it. A bad key (Google) or spent credit
 * (Anthropic) can come as a 400 too, and a limit inside an accepted answer (OpenAI) as a 400 or 200, told apart by the
 * message or the codes of the `body`'s error (JSON, or read already).
 */
export function keyFault(status: number | undefined, message: string, body?: unknown): Rest | undefined {
  if (status === 401 || status === 403 || modelFault(status, message, body)) return "refused";
  if (status === 429 || status === 402) return "limited";
  if (status !== 400 && status !== 200) return undefined;
  const codes = errorCodes(body);
  if (/^API key (not valid|expired)/i.test(message) || codes.some((c) => c === "API_KEY_INVALID" || c === "invalid_api_key")) return "refused";
  if (/^Your credit balance is too low|^You have reached your specified .*usage limits/i.test(message)) return "limited";
  if (codes.some((c) => c === "billing_error" || c === "insufficient_quota" || c === "rate_limit_exceeded")) return "limited";
  return undefined;
}

/**
 * Whether a 403 or 404 refuses the key only this call's model: another key may have it, and this one still serves other
 * models, so it doesn't rest. The code (OpenAI) or the message says so: Google's "models/x is no longer available to new
 * users", Anthropic's "model: x" and its 403's "specified resource". A 404 is the same for a model that doesn't exist; one
 * for a wrong URL names no model.
 */
export function modelFault(status: number | undefined, message: string, body?: unknown): boolean {
  if (status !== 403 && status !== 404) return false;
  return errorCodes(body).includes("model_not_found") || /\bmodels?\b|\bspecified resource\b/i.test(message);
}

/** The codes of a provider's own error object, and of nothing else in its answer: a model may write the same words. */
function errorCodes(body: unknown): unknown[] {
  type Failure = { code?: unknown; type?: unknown; details?: unknown };
  let read = body as (Failure & { error?: Failure | null; response?: { error?: Failure | null } }) | null | undefined;
  if (typeof body === "string")
    try {
      read = JSON.parse(body);
    } catch {
      return [];
    }
  const error = read?.error ?? read?.response?.error ?? read;
  const details = Array.isArray(error?.details) ? error.details : [];
  return [error?.code, error?.type, ...details.map((d) => d?.reason)];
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
 * Runs `call` with one key after another until one answers. When `blame` says a failure is the key's,
 * the next one is tried; any other failure, or one after the caller left, ends it at once. With no key left, the last
 * failure stands.
 */
export async function withKeys<K extends { id: number }, T>(o: {
  next(tried: ReadonlySet<number>): K | undefined;
  call(key: K): Promise<T>;
  blame(key: K, e: unknown): boolean;
  signal?: AbortSignal;
}): Promise<T> {
  const tried = new Set<number>();
  let last: unknown = new Error("No key to call with.");
  while (tried.size < MAX_KEYS) {
    o.signal?.throwIfAborted();
    const key = o.next(tried);
    if (!key || tried.has(key.id)) break;
    tried.add(key.id);
    try {
      return await o.call(key);
    } catch (e) {
      if (o.signal?.aborted || !o.blame(key, e)) throw e;
      last = e;
    }
  }
  throw last;
}

/**
 * Reads a stream up to its answer's first part, and returns what it read. A provider may accept a call and refuse its
 * key in the stream; `fault` finds that in an error part, which is thrown, as nothing has reached the app yet.
 */
export async function untilAnswer<P extends { type: string; error?: unknown }>(reader: ReadableStreamDefaultReader<P>, fault: (e: unknown) => unknown): Promise<P[]> {
  const read: P[] = [];
  for (;;) {
    const next = await reader.read();
    if (next.done) return read;
    if (next.value.type === "error" && fault(next.value.error)) {
      void reader.cancel().catch(() => {});
      throw next.value.error;
    }
    read.push(next.value);
    if (!["stream-start", "response-metadata", "raw"].includes(next.value.type)) return read;
  }
}
