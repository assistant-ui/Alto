import { type AiUsage, tokenCount, measured } from "./usage.ts";
import { costMicros } from "./pricing.ts";
import type { CallCost } from "./limits.ts";
import { tokensIn, promptTokens } from "./prompt.ts";
import { type OutputOptions, mayThink, holdsToolInput, askedTokens } from "./output.ts";

/** The most output tokens a second any Claude writes, with room above the fastest: what an unseen second is counted as. */
const FASTEST_TOKENS_PER_S = 250;

/**
 * One call's meter, for each path that meters calls. `costOf(model)` is what the call may cost (its prompt and tools,
 * and the output it may write, a thinking budget too), to hold against the app's limit while it runs, so calls
 * started at once can't all start under the limit. `cost(model)` is what it spent: its finish part's usage, or, for a call stopped or cut off before
 * that part, its prompt and what it streamed, estimated from their characters, plus what it may have written unseen
 * (`unseenMs`: while it may have been thinking, or its reader wasn't reading), at the fastest a model writes; and never
 * more than it held (`hold`, as fitted).
 * A stream cut off upstream still ends with a finish part, without counts: that call is cut off too. It is priced at
 * the model that answered once the stream named one, else at `model`, the one called: so what a limit is charged and
 * what the app is told (withCost) are one number. The model that answered is response-metadata's modelId, unless
 * Anthropic's server-side fallback took over (its `anthropic.fallback` part's to.model): a decline mid-answer has
 * already named the model that declined. A finish served by a fallback lists each attempt
 * (providerMetadata.anthropic.iterations), and is priced attempt by attempt, each at its own model: every attempt
 * that reports usage (the fallback's, and each declined or failed one before it), though the top-level usage leaves
 * the earlier ones out. Anthropic bills a decline before any output only in some refusal categories, which the SDK
 * doesn't pass on, so this counts every attempt: costUsd can be higher than the bill, never lower.
 */
export function callMeter(options: { prompt?: unknown; tools?: unknown } & OutputOptions) {
  // An estimate, for what a call is held for and for a call that ends with no usage; a finish's reported usage prices it.
  const input = promptTokens(options.prompt, options.tools);
  let output = 0;
  let usage: AiUsage | undefined;
  let held: number | undefined;
  // Time in which the model may have written what no part shows: `since`, while it runs; `unseenMs`, what is over.
  let since: number | undefined;
  let unseenMs = 0;
  let endedAt: number | undefined;
  const heldInput = holdsToolInput(options);
  const shows = () => {
    if (since !== undefined) unseenMs += Date.now() - since;
    since = undefined;
  };
  let answeredBy: string | undefined;
  let fallbackTo: string | undefined;
  let attempts: Attempt[] | undefined;
  /** The output of a call whose usage nobody said: what was streamed, and what may have been written unseen. */
  const estimated = () => {
    // Asked again (what the app is told, then what is charged), it is the same.
    endedAt ??= Date.now();
    return tokensIn(output) + Math.ceil(((unseenMs + (since !== undefined ? Math.max(0, endedAt - since) : 0)) / 1000) * FASTEST_TOKENS_PER_S);
  };
  const used = (model: string): AiUsage => (attempts ? attemptsUsage(attempts) : usage ?? { inputTokens: input(model), outputTokens: estimated() });
  return {
    /** What the call may cost at `model`, to fit it under a limit (fitCall); fitOutput then sets what it may write. */
    costOf(model: string): CallCost {
      const tokens = input(model);
      const prompt = costMicros(model, { inputTokens: tokens, outputTokens: 0 });
      return { input: prompt, perOutputToken: (costMicros(model, { inputTokens: tokens, outputTokens: 1_000_000 }) - prompt) / 1_000_000, asked: askedTokens(options, model) };
    },
    part(part: { type: string; usage?: unknown; delta?: unknown; modelId?: unknown; kind?: unknown; providerMetadata?: unknown }) {
      // A block of text is seen as it is written, and a tool's input unless the provider holds its values back until each
      // is whole (holdsToolInput); thinking may be summed up, or not sent at all.
      if (part.type === "text-start" || part.type === "text-delta" || part.type === (heldInput ? "tool-input-end" : "tool-input-start")) shows();
      else if (part.type === "reasoning-start" || part.type === "tool-input-start") since ??= Date.now();
      if (part.type === "response-metadata" && typeof part.modelId === "string" && part.modelId) answeredBy = part.modelId;
      else if (part.type === "custom" && part.kind === "anthropic.fallback") fallbackTo = anthropicOf(part.providerMetadata)?.to?.model ?? fallbackTo;
      else if (part.type === "finish") {
        if (measured(part.usage)) usage = part.usage;
        attempts = fallbackAttempts(part.providerMetadata) ?? attempts;
      } else if (typeof part.delta === "string") output += part.delta.length;
    },
    /** The call goes out to `model` now, holding `micros` against its limit (fitCall): the most it is charged when it ends with no usage. */
    hold(micros: number, model: string) {
      held = micros;
      if (mayThink(options, model)) since = Date.now();
    },
    /** `ms` in which nobody read the call's stream: what the model wrote then may never be seen. */
    unread(ms: number) {
      unseenMs += Math.max(0, ms);
    },
    cost(model: string) {
      const answered = fallbackTo ?? answeredBy ?? model;
      if (!attempts && !usage && held !== undefined) return Math.min(held, costMicros(answered, used(answered)));
      if (attempts) return attempts.reduce((sum, a) => sum + costMicros(a.model ?? (a.type === "fallback_message" ? answered : answeredBy ?? model), a.usage), 0);
      return costMicros(answered, used(answered));
    },
    /**
     * What the call used, in tokens, as cost prices it: its finish part's usage (a fallback's every attempt added up),
     * or for one stopped or cut off before that part, its prompt (at the model that answered, else `model`) and what it
     * streamed, estimated.
     */
    usage: (model: string): AiUsage => used(fallbackTo ?? answeredBy ?? model),
    /** The model that answered, once the stream named one. */
    answeredBy: () => fallbackTo ?? answeredBy,
  };
}

/** One attempt of a call Anthropic's server-side fallback served: its model when named, and what it used. */
type Attempt = { type: string; model?: string; usage: AiUsage };

const anthropicOf = (meta: unknown) =>
  (meta && typeof meta === "object" ? (meta as { anthropic?: unknown }).anthropic : undefined) as { to?: { model?: string }; iterations?: unknown } | undefined;

/**
 * The attempts a finish part's providerMetadata.anthropic.iterations lists, when a fallback served it (a
 * "fallback_message" among them): each one that reports any tokens. Else undefined.
 */
function fallbackAttempts(meta: unknown): Attempt[] | undefined {
  const list = anthropicOf(meta)?.iterations;
  if (!Array.isArray(list) || !list.some((i) => i && (i as { type?: unknown }).type === "fallback_message")) return undefined;
  const out: Attempt[] = [];
  for (const raw of list) {
    const i = raw as { type?: unknown; model?: unknown; inputTokens?: unknown; outputTokens?: unknown; cacheReadInputTokens?: unknown; cacheCreationInputTokens?: unknown };
    const type = String(i?.type);
    if (!(tokenCount(i.inputTokens) + tokenCount(i.outputTokens) + tokenCount(i.cacheReadInputTokens) + tokenCount(i.cacheCreationInputTokens) > 0)) continue;
    out.push({
      type,
      ...(typeof i.model === "string" && i.model ? { model: i.model } : {}),
      usage: { inputTokens: { noCache: tokenCount(i.inputTokens), cacheRead: tokenCount(i.cacheReadInputTokens), cacheWrite: tokenCount(i.cacheCreationInputTokens) }, outputTokens: tokenCount(i.outputTokens) } as AiUsage,
    });
  }
  return out;
}

/** A fallback call's attempts added up, as one usage. */
function attemptsUsage(attempts: Attempt[]): AiUsage {
  let noCache = 0, cacheRead = 0, cacheWrite = 0, out = 0;
  for (const { usage } of attempts) {
    const i = usage.inputTokens as { noCache: number; cacheRead: number; cacheWrite: number };
    noCache += i.noCache;
    cacheRead += i.cacheRead;
    cacheWrite += i.cacheWrite;
    out += usage.outputTokens as number;
  }
  return { inputTokens: { total: noCache + cacheRead + cacheWrite, noCache, cacheRead, cacheWrite }, outputTokens: { total: out } };
}

/**
 * A finish part with what the call cost, for the app (alto.LanguageModel's usage): providerMetadata.alto =
 * { model, costUsd }, the call's meter's cost, so the app is told what its limit is charged (a call cut off upstream
 * too, whose finish part has no counts). Run meter.part(part) first. `called` is the model called, else the app's hint,
 * which prices it until the stream names the one that answered; with neither it is priced as the dearest. Other parts
 * as they are.
 */
export function withCost<P extends { type: string; providerMetadata?: unknown }>(part: P, meter: ReturnType<typeof callMeter>, called: string | undefined): P {
  if (part.type !== "finish") return part;
  const model = meter.answeredBy() ?? called;
  const meta = (part.providerMetadata && typeof part.providerMetadata === "object" ? part.providerMetadata : {}) as Record<string, unknown>;
  const alto = { ...(model ? { model } : {}), costUsd: meter.cost(model ?? "") / 1e6 };
  return { ...part, providerMetadata: { ...meta, alto } };
}
