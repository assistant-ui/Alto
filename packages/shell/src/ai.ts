// The "ai" service a host gives an embedded app. The app calls alto.LanguageModel exactly as inside Alto; each call
// reaches the host as one AiService invocation.
import { AiError, plainAiError, plainPart, portSender, sanitizeAiOptions, type AiErrorData, type AiStreamPart } from "../../protocol/src/ai-call.ts";
import { callMeter, withCost } from "../../ai/src/meter.ts";
import { DEFAULT_LIMIT, holdSpend, limitMicros, MAX_LIMIT, overLimitReason, parseLimit, utcDay, type CallCost, type SpendLimit } from "../../ai/src/limits.ts";
import { fitOutput } from "../../ai/src/output.ts";

export type { AiStreamPart };

export interface AiRequest {
  /** LanguageModelV4 call options, already filtered (sanitizeAiOptions). */
  options: Record<string, unknown>;
  /** The model the app asked for: a hint the host may ignore. */
  model?: string;
  /** Aborted when the app cancels the call or the frame goes away. */
  signal: AbortSignal;
}

/**
 * Serves one AI call: yields stream parts. Throw an AiError (or anything
 * with a string `code` and `message`) to fail it with a code the app sees.
 */
export type AiService = (request: AiRequest) => AsyncIterable<AiStreamPart> | ReadableStream<AiStreamPart>;

export interface AiGatewayOptions {
  /** The host's endpoint, e.g. "/api/ai". It receives { model?, options } as JSON and answers with ./server's aiResponse. */
  url: string;
  /** Extra request headers, e.g. a CSRF token. */
  headers?: Record<string, string>;
  /** Defaults to "same-origin". */
  credentials?: RequestCredentials;
}

/**
 * An AiService that streams through the host's own backend: POST { model?,
 * options } to `url`, read NDJSON lines ({ part } … then { done } or
 * { error }) back. A non-2xx answer fails the call with its { error } body,
 * so a 429 from the gateway reaches the app as code "rate-limited".
 */
export function aiGateway({ url, headers, credentials = "same-origin" }: AiGatewayOptions): AiService {
  return async function* ({ options, model, signal }) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ model, options }),
      credentials,
      signal,
    });
    if (!res.ok || !res.body) throw await httpError(res);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      buffer += value ?? "";
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as { part?: AiStreamPart; done?: true; error?: AiErrorData };
        if (msg.error) throw new AiError(msg.error.code, msg.error.message);
        if (msg.done) return;
        if (msg.part) yield revive(msg.part);
      }
      if (done) throw new AiError("provider", "The AI gateway closed the stream early.");
    }
  };
}

async function httpError(res: Response): Promise<AiError> {
  const body = (await res.json().catch(() => undefined)) as { error?: Partial<AiErrorData> } | undefined;
  const code = body?.error?.code ?? (res.status === 429 ? "rate-limited" : "provider");
  const message = body?.error?.message ?? `The AI gateway answered ${res.status}.`;
  return new AiError(code, message);
}

/** JSON turned the response timestamp into a string; the AI SDK wants a Date. */
function revive(part: AiStreamPart): AiStreamPart {
  if (part.type === "response-metadata" && typeof part.timestamp === "string") {
    return { ...part, timestamp: new Date(part.timestamp) };
  }
  return part;
}

async function* parts(source: AsyncIterable<AiStreamPart> | ReadableStream<AiStreamPart>, signal: AbortSignal): AsyncIterable<AiStreamPart> {
  // A ReadableStream is read with its reader even where it is async iterable too, so an abort can cancel it.
  if (!("getReader" in source)) {
    yield* source;
    return;
  }
  const reader = (source as ReadableStream<AiStreamPart>).getReader();
  // An abort cancels the stream at once, ending a read that waits on a quiet source, not only at its next part.
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    // An early stop (an abort, or the port closing) cancels the stream, so a service that doesn't watch its signal
    // still stops its model call. A stream that ended takes the cancel as a no-op.
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Where an embed keeps what each app spent today: one visitor's browser, per site. */
export interface SpendStore {
  get(): string | null;
  set(value: string): void;
}

const SPEND_KEY = "alto-host:ai-spend";
/** Its name before the Alto rename: read when the new one isn't there yet. */
const OLD_SPEND_KEY = "appos-host:ai-spend";

// One per page, shared by every store object: an embed that mounts again keeps today's spend.
let spendMemory: string | null = null;
/** The UTC day localStorage didn't take it (full, or refused): it counts that day, until a later write succeeds. */
let unstoredDay: string | undefined;

/** localStorage, or memory for this page load when it is full or the browser refuses it. */
export function browserSpendStore(): SpendStore {
  return {
    get() {
      // Before localStorage, which can still be read when it is full.
      if (unstoredDay === utcDay()) return spendMemory;
      try {
        return localStorage.getItem(SPEND_KEY) ?? localStorage.getItem(OLD_SPEND_KEY);
      } catch {
        return spendMemory;
      }
    },
    set(value) {
      spendMemory = value;
      try {
        localStorage.setItem(SPEND_KEY, value);
        unstoredDay = undefined;
      } catch {
        // Full storage, private mode or blocked storage: the limit holds for this page load.
        unstoredDay = utcDay();
      }
    },
  };
}

/**
 * One app's daily AI spend limit in an embed, metered like Alto's signed-out
 * shell: each call's token usage times the model's list
 * price, per UTC day. A call starts only while the app
 * is under its limit, counting what the calls still running hold.
 */
interface AiBudget {
  /**
   * Starts a call that may cost `cost`, its output cut to what the limit has left (fitCall): sets the output tokens it
   * may write with `fit`, or throws AiError("over-limit") when not enough is left today. Returns the call's end, which
   * charges what it cost.
   */
  start(cost: CallCost, fit: (maxOutputTokens: number) => void): (cost: number) => void;
}

/**
 * The page's `spendLimit`: $5 (DEFAULT_LIMIT) when missing, null for none, 0 for no AI spend at all. Anything else that
 * isn't a limit (negative, NaN, over MAX_LIMIT) throws: it never quietly becomes the default.
 */
export function pageSpendLimit(v: unknown): SpendLimit {
  if (v === undefined) return DEFAULT_LIMIT;
  // parseLimit is the shell's, where 0 isn't a limit anyone picks; here it is how a page says "none of my AI".
  if (v === 0) return 0;
  const l = parseLimit(v);
  if (l === undefined) throw new RangeError(`spendLimit is US dollars per UTC day: 0 (no AI spend), 0.01 to ${MAX_LIMIT}, or null (no limit). It was ${String(v)}.`);
  return l;
}

/** What an embedded app sees when its limit refuses a call. */
const embedOverLimitMessage = (limit: SpendLimit, spent: number) =>
  limit === 0 ? "This site doesn't let this app spend on AI." : overLimitReason(limit, spent, " on this site");

export function aiBudget(app: string, limit: () => SpendLimit, store: SpendStore): AiBudget {
  const read = (): { day: string; apps: Record<string, number> } => {
    try {
      const s = JSON.parse(store.get() ?? "null") as { day?: unknown; apps?: unknown } | null;
      if (s && s.day === utcDay() && s.apps && typeof s.apps === "object") return s as { day: string; apps: Record<string, number> };
    } catch {
      // A broken entry starts the day over.
    }
    return { day: utcDay(), apps: {} };
  };
  return {
    start(cost, fit) {
      const l = limit();
      const spent = read().apps[app] ?? 0;
      const held = holdSpend(app, spent, limitMicros(l), cost);
      if (!held) throw new AiError("over-limit", embedOverLimitMessage(l, spent));
      const { release } = held;
      fit(held.maxOutputTokens);
      let ended = false;
      return (cost) => {
        if (ended) return;
        ended = true;
        release();
        if (!(cost > 0)) return;
        const s = read();
        s.apps[app] = (s.apps[app] ?? 0) + cost;
        store.set(JSON.stringify(s));
      };
    },
  };
}

/**
 * Serves one call on the app's port, as Alto's shell does:
 * { op: "stream", options, model? } in;
 * { part } messages, then { done } or { error }, out. { op: "abort" } stops
 * it. `allowed` runs the permission check (and prompt) first, then `budget`
 * the app's spend limit. Returns a cleanup that aborts the call.
 */
export function serveAiPort(
  port: MessagePort,
  service: AiService | undefined,
  allowed: () => Promise<boolean>,
  budget?: AiBudget,
): () => void {
  const abort = new AbortController();
  const send = portSender(port);
  port.onmessage = async (e: MessageEvent) => {
    const msg = e.data as { op?: string; options?: unknown; model?: unknown };
    if (msg?.op === "abort") return abort.abort();
    if (msg?.op !== "stream") return;
    try {
      if (!service) throw new AiError("unavailable", "This site doesn't offer AI to its apps.");
      if (!(await allowed())) throw new AiError("denied", "AI is turned off for this app on this site.");
      // Stopped or closed while the check ran: no call, and nothing held or charged.
      abort.signal.throwIfAborted();
      const options = sanitizeAiOptions(msg.options);
      const model = typeof msg.model === "string" ? msg.model : undefined;
      // The model that answered (response-metadata, callMeter) prices the call; without one, the dearest. Never the
      // app's hint: the site's service picks the model.
      const meter = callMeter(options);
      // The site's service picks the model, and the hint may name a cheap one: the hold is priced as the dearest.
      const cost = meter.costOf("");
      // Always set, as Alto's shell does: a call that sets none is held for DEFAULT_OUTPUT_TOKENS, but the site's
      // service would write the provider's default (the model's most), many times what was held.
      let held = cost.input + cost.asked * cost.perOutputToken;
      const end = budget?.start(cost, (most) => {
        held = cost.input + most * cost.perOutputToken;
        fitOutput(options, "", most);
      });
      // Charged once the model answered, or the call was stopped after it went out: either may have been billed.
      let answered = false;
      // The site's service picks the model, so it may think: a call stopped before its counts is charged for that time too.
      meter.hold(Math.ceil(held), "");
      // A stop ends the hold at once, as charged; a service slow to see its signal (or an async iterable, which
      // can't be cancelled mid-read) doesn't keep the app over its limit meanwhile.
      const stopped = () => end?.(meter.cost(""));
      abort.signal.addEventListener("abort", stopped, { once: true });
      try {
        for await (const part of parts(service({ options, model, signal: abort.signal }), abort.signal)) {
          answered = true;
          meter.part(part);
          if (abort.signal.aborted) break;
          const p = plainPart(withCost(part, meter, undefined));
          if (p) send({ part: p });
        }
      } finally {
        abort.signal.removeEventListener("abort", stopped);
        end?.(answered || abort.signal.aborted ? meter.cost("") : 0);
      }
      send({ done: true });
    } catch (err) {
      if (!abort.signal.aborted) send({ error: plainAiError(err) });
    } finally {
      port.close();
    }
  };
  port.start();
  return () => {
    abort.abort();
    port.close();
  };
}
