// The "ai" capability: language models for apps (alto.LanguageModel in @alto-os/sdk).
//
// The app sends AI SDK language-model call options (LanguageModelV4:
// prompt, tools, maxOutputTokens, providerOptions…) over a MessagePort and
// gets the model's stream parts back. The shell picks the model, adds the
// credentials and makes the call; the app never sees a key.
//
// Signed in, the account serves every call: the
// cloud holds the key, enforces each app's daily spend limit and meters it.
// Signed out, the shell calls with the key on this device and meters here,
// against the same limits and prices.
import { CapabilityError, OtherProviderError } from "./errors";
import { loadAiSettings } from "./settings";
import { isUnread, loadAccount } from "../../account/session";
import { cloudModel } from "./ai-account";
import { addLocalSpend, UNREACHABLE, limitOf, localSpent } from "./ai-budget";
import { callMeter, withCost } from "../../../../../packages/ai/src/meter";
import { claudeModel, DEFAULT_MODEL, onlyClaude, otherThanClaude } from "../../../../../packages/ai/src/providers";
import { fitOutput } from "../../../../../packages/ai/src/output";
import { holdSpend, limitMicros, overLimitMessage } from "../../../../../packages/ai/src/limits";
// The same option rules as every page that runs apps with @alto-os/shell.
import { plainAiError, plainPart, portSender, sanitizeAiOptions, withRefusalFallback } from "../../../../../packages/protocol/src/ai-call";

/** A model the shell can call: the AI SDK's LanguageModelV4, loosely typed. */
export interface ShellModel {
  /** The provider's model id, for pricing. */
  modelId?: string;
  doStream(options: Record<string, unknown>): PromiseLike<{ stream: ReadableStream<Record<string, unknown>> }>;
}

/** The model for a call signed out: Anthropic's, with the key on this device. */
async function keyModel(hint: string | undefined): Promise<ShellModel> {
  // Only the account keeps who else may answer an app: signed out, none may.
  const other = otherThanClaude(hint);
  if (other) throw new OtherProviderError(onlyClaude(other).message);
  const key = (await loadAiSettings()).anthropicKey;
  if (!key) throw new CapabilityError("not-configured", "Set up AI in Alto Settings.");
  const { createAnthropic } = await import("@ai-sdk/anthropic");
  const provider = createAnthropic({
    apiKey: key,
    // Calls go from the shell's page straight to Anthropic.
    headers: { "anthropic-dangerous-direct-browser-access": "true" },
  });
  return provider(claudeModel(hint)) as unknown as ShellModel;
}

/** Errors as plain data: the AI SDK's carry functions and responses. Anthropic's 401, 429 and 400 by their codes. */
function plainError(e: unknown): { code: string; message: string } {
  const status = (e as { statusCode?: unknown } | undefined)?.statusCode;
  if (status === 401) return { code: "not-configured", message: "The AI provider refused the key. Check it in Alto Settings." };
  const { code, message } = plainAiError(e);
  return { code: status === 429 ? "rate-limited" : status === 400 ? "bad-request" : code, message };
}

export interface AiHooks {
  /** The permission check (and prompt). */
  allowed: () => Promise<boolean>;
  /** No key: the shell offers Settings. */
  onNotConfigured?: () => void;
  /** Only another provider can answer: the shell asks. Whether to send the call again. */
  onOtherProvider?: () => Promise<boolean>;
  /** Over the app's limit: the shell offers to raise it. */
  onOverLimit?: () => void;
  /** Keeps the calling tab awake while a stream is running. */
  hold?: () => () => void;
  /** The call is over (answered, failed or aborted). */
  ended?: () => void;
}

/**
 * A model for this app's call: the account's when signed in, else this device's key, with the call's end, which
 * charges what it cost (`answered`: the provider may have billed it): the meter's cost, at the model that answered
 * (a fallback's too) once the stream named one, as the app is told (withCost). Signed out, a call starts only while the app is
 * under its limit, counting what its running calls hold.
 */
async function modelFor(
  did: string,
  hint: string | undefined,
  meter: ReturnType<typeof callMeter>,
  options: Record<string, unknown>,
  signal: AbortSignal,
): Promise<{ model: ShellModel; end?: (answered: boolean) => void }> {
  const account = await loadAccount();
  if (account.status === "signed-in") return { model: cloudModel(did, hint) };
  // The key may well be the account's, which can't be read just now: no reason to ask for one.
  if (isUnread(account) && !(await loadAiSettings()).anthropicKey) throw new CapabilityError("unavailable", UNREACHABLE);
  const limit = await limitOf(did);
  if (limit === "unread") throw new CapabilityError("unavailable", UNREACHABLE);
  const model = await keyModel(hint);
  const id = model.modelId ?? DEFAULT_MODEL;
  const spent = await localSpent(did);
  signal.throwIfAborted();
  // From the read to the hold, nothing awaits: two calls can't both pass on the same total. The hold is what the call
  // may cost at the model the shell calls (id), whatever the app hinted, its output cut to what the limit has left.
  const held = holdSpend(did, spent, limitMicros(limit), meter.costOf(id));
  if (!held) throw new CapabilityError("over-limit", overLimitMessage(limit, spent));
  const { release } = held;
  fitOutput(options, id, held.maxOutputTokens);
  withRefusalFallback(options, id);
  // Last: from here the call goes out.
  meter.hold(held.held, id);
  let ended = false;
  return {
    model,
    end: (answered) => {
      if (ended) return;
      ended = true;
      // Counted before the hold goes, so a call starting now sees one of them; what the device couldn't keep counts on this page.
      if (answered) void addLocalSpend(did, meter.cost(id)).catch(() => {});
      release();
    },
  };
}

/** How many answers stream to each app's page now, and who waits for one to end. */
const answering = new Map<string, number>();
const waiting = new Set<() => void>();
const count = (did: string, by: 1 | -1) => {
  answering.set(did, (answering.get(did) ?? 0) + by);
  if (by > 0) return;
  waiting.forEach((end) => end());
  waiting.clear();
};
/** Resolves once no answer streams to the app's page: a question about its AI waits for that. */
export async function answersEnd(did: string): Promise<void> {
  while (answering.get(did)) await new Promise<void>((end) => waiting.add(end));
}

/**
 * Serves one call on `port`: { options, model? } in; { part } messages, then
 * { done } or { error }, out. { abort } from the app stops it. `allowed`
 * runs the permission check (and prompt) first.
 */
export function serveAi(port: MessagePort, did: string, { allowed, onNotConfigured, onOtherProvider, onOverLimit, hold, ended }: AiHooks): () => void {
  const abort = new AbortController();
  let releaseHold: (() => void) | undefined;
  const send = portSender(port);
  port.onmessage = async (e: MessageEvent) => {
    const msg = e.data as { op?: string; options?: unknown; model?: unknown };
    if (msg?.op === "abort") return abort.abort();
    if (msg?.op !== "stream") return;
    const doneHold = (releaseHold = hold?.());
    try {
      if (!(await allowed())) throw new CapabilityError("denied", "AI is turned off for this app. Turn it on in Alto Settings.");
      const options = sanitizeAiOptions(msg.options);
      const meter = callMeter(options);
      const { model, end } = await modelFor(did, typeof msg.model === "string" ? msg.model : undefined, meter, options, abort.signal);
      // Charged once the model answered, or the call was stopped after it went out: either may have been billed.
      let answered = false;
      // The model called, else the app's: what prices the call for the app until the stream names the one that
      // answered (callMeter).
      const called = model.modelId ?? (typeof msg.model === "string" ? msg.model : undefined);
      try {
        const call = () => model.doStream({ ...options, abortSignal: abort.signal });
        const { stream } = await Promise.resolve(call()).catch(async (e: unknown) => {
          if (!(e instanceof OtherProviderError) || !(await onOtherProvider?.())) throw e;
          return call();
        });
        answered = true;
        count(did, 1);
        try {
          const reader = stream.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            meter.part(value as { type: string });
            const p = plainPart(withCost(value as { type: string }, meter, called), plainError);
            if (p) send({ part: p });
          }
        } finally {
          count(did, -1);
        }
      } finally {
        end?.(answered || abort.signal.aborted);
      }
      send({ done: true });
    } catch (err) {
      const error = plainError(err);
      // A stopped call still gets its error, but nobody needs to change settings for it.
      if (!abort.signal.aborted) {
        if (error.code === "not-configured" && !(err instanceof OtherProviderError)) onNotConfigured?.();
        if (error.code === "over-limit") onOverLimit?.();
      }
      send({ error });
    } finally {
      doneHold?.();
      if (releaseHold === doneHold) releaseHold = undefined;
      port.close();
      ended?.();
    }
  };
  port.start();
  return () => {
    releaseHold?.();
    releaseHold = undefined;
    abort.abort();
    port.close();
  };
}
