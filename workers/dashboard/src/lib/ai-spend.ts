// AI spend: what a call costs, from its token usage and the model's price,
// and the per-app daily limits users set. The one price table: the shell
// (src/lib/ai-budget.ts) and the cloud (workers/cloud/ai-account.ts) both meter
// with it. No imports, so the cloud worker and the page share it as is.

/** US dollars per million tokens. */
interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const price = (input: number, output: number, cacheRead = input / 10): ModelPrice => ({
  input,
  output,
  // Anthropic's cache rates: reads at a tenth of input unless the model's own rate is given (0.025x on Fable and
  // Mythos 5.1 and 5.2, 0.05x on Opus and Sonnet 5.5), 5-minute writes at 1.25x.
  cacheRead,
  cacheWrite: input * 1.25,
});

/**
 * Anthropic's list prices (platform.claude.com/docs/en/about-claude/pricing, read December 13, 2026). A
 * model id matches the longest key it starts with, so dated or suffixed ids
 * price as their family. Haiku 5.5 prompts over 100K tokens cost 5x; calls
 * here are capped well below that in practice, so it is not modeled.
 */
export const AI_PRICES: Record<string, ModelPrice> = {
  "claude-fable-5-2": price(8, 40, 0.2),
  "claude-fable-5-1": price(10, 50, 0.25),
  "claude-fable-5": price(10, 50),
  "claude-mythos-5-2": price(8, 40, 0.2),
  "claude-mythos-5-1": price(10, 50, 0.25),
  "claude-mythos-5": price(10, 50),
  "claude-opus-5-5": price(4, 20, 0.2),
  "claude-opus-5": price(5, 25),
  "claude-opus-4": price(5, 25),
  // Opus 4 and 4.1 (claude-opus-4-20250514, claude-opus-4-1-…): $15 / $75, not the later 4.x's $5 / $25.
  "claude-opus-4-1": price(15, 75),
  "claude-opus-4-2025": price(15, 75),
  "claude-sonnet-5-5": price(2, 10, 0.1),
  "claude-sonnet-5": price(2, 10),
  "claude-sonnet-4-6": price(3, 15),
  "claude-sonnet-4": price(3, 15),
  "claude-haiku-5-5": price(0.1, 0.5),
  "claude-haiku-4": price(1, 5),
};

/** A model the table doesn't know costs as much as the dearest one, so a limit never under-counts. */
const UNKNOWN_MODEL_PRICE: ModelPrice = price(10, 50);

function priceOf(model: string): ModelPrice {
  let best: string | undefined;
  for (const k of Object.keys(AI_PRICES)) if (model.startsWith(k) && (!best || k.length > best.length)) best = k;
  return best ? AI_PRICES[best] : UNKNOWN_MODEL_PRICE;
}

/** The AI SDK's LanguageModelV4 usage (a finish part's, or a generate result's), loosely. */
export interface AiUsage {
  inputTokens?: { total?: number; noCache?: number; cacheRead?: number; cacheWrite?: number } | number;
  outputTokens?: { total?: number } | number;
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** A call's cost in micro-dollars (millionths of a dollar), rounded up. */
export function costMicros(model: string, usage: AiUsage | undefined): number {
  if (!usage) return 0;
  const p = priceOf(model);
  const input = usage.inputTokens;
  const output = usage.outputTokens;
  let fresh: number, read: number, write: number;
  if (typeof input === "object" && input) {
    read = n(input.cacheRead);
    write = n(input.cacheWrite);
    fresh = input.noCache !== undefined ? n(input.noCache) : Math.max(0, n(input.total) - read - write);
  } else {
    fresh = n(input);
    read = write = 0;
  }
  const out = typeof output === "object" && output ? n(output.total) : n(output);
  // $/1M tokens times tokens is micro-dollars.
  return Math.ceil(fresh * p.input + read * p.cacheRead + write * p.cacheWrite + out * p.output);
}

/** Output tokens a running call is held for when it sets no maxOutputTokens. */
const HELD_OUTPUT_TOKENS = 4096;
/** Text as tokens, a token per 3 characters: more than most text has, so an estimate rarely under-counts. */
const tokensIn = (chars: number) => Math.ceil(chars / 3);
/** A token count, plain or as the AI SDK's { total }. */
const total = (v: unknown) => (typeof v === "object" && v ? (v as { total?: unknown }).total : v);
/** Usage with the provider's input and output counts. */
const measured = (u: unknown): u is AiUsage =>
  !!u && typeof u === "object" && typeof total((u as AiUsage).inputTokens) === "number" && typeof total((u as AiUsage).outputTokens) === "number";

/**
 * One call's meter, for each path that meters calls. `held(model)` is what the call counts against the app's
 * limit while it runs (its prompt and tools, and the output it may write), so calls started at once can't all start
 * under the limit. `cost(model)` is what it spent: its finish part's usage, or, for a call stopped or cut off before
 * that part, its prompt and what it streamed, counted from their characters (the provider bills those either way).
 * A stream cut off upstream still ends with a finish part, without counts: that call is cut off too. It is priced at
 * the model that answered once the stream named one, else at `model`, the one called: so what a limit is charged and
 * what the app is told (withCost) are one number. The model that answered is response-metadata's modelId, unless
 * Anthropic's server-side fallback took over (its `anthropic.fallback` part's to.model): a decline mid-answer has
 * already named the model that declined. A finish served by a fallback lists each attempt
 * (providerMetadata.anthropic.iterations), and is priced attempt by attempt, each at its own model: every attempt
 * that reports usage (the fallback's, and each declined or failed one before it), which Anthropic bills though the
 * top-level usage leaves the earlier ones out.
 */
export function callMeter(options: { prompt?: unknown; tools?: unknown; maxOutputTokens?: unknown }) {
  const input = tokensIn(JSON.stringify([options.prompt ?? null, options.tools ?? null]).length);
  let output = 0;
  let usage: AiUsage | undefined;
  let answeredBy: string | undefined;
  let fallbackTo: string | undefined;
  let attempts: Attempt[] | undefined;
  return {
    held: (model: string) => costMicros(model, { inputTokens: input, outputTokens: n(options.maxOutputTokens) || HELD_OUTPUT_TOKENS }),
    part(part: { type: string; usage?: unknown; delta?: unknown; modelId?: unknown; kind?: unknown; providerMetadata?: unknown }) {
      if (part.type === "response-metadata" && typeof part.modelId === "string" && part.modelId) answeredBy = part.modelId;
      else if (part.type === "custom" && part.kind === "anthropic.fallback") fallbackTo = anthropicOf(part.providerMetadata)?.to?.model ?? fallbackTo;
      else if (part.type === "finish") {
        if (measured(part.usage)) usage = part.usage;
        attempts = fallbackAttempts(part.providerMetadata) ?? attempts;
      } else if (typeof part.delta === "string") output += part.delta.length;
    },
    cost(model: string) {
      const answered = fallbackTo ?? answeredBy ?? model;
      if (attempts) return attempts.reduce((sum, a) => sum + costMicros(a.model ?? (a.type === "fallback_message" ? answered : answeredBy ?? model), a.usage), 0);
      return costMicros(answered, usage ?? { inputTokens: input, outputTokens: tokensIn(output) });
    },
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
    if (!(n(i.inputTokens) + n(i.outputTokens) + n(i.cacheReadInputTokens) + n(i.cacheCreationInputTokens) > 0)) continue;
    out.push({
      type,
      ...(typeof i.model === "string" && i.model ? { model: i.model } : {}),
      usage: { inputTokens: { noCache: n(i.inputTokens), cacheRead: n(i.cacheReadInputTokens), cacheWrite: n(i.cacheCreationInputTokens) }, outputTokens: n(i.outputTokens) } as AiUsage,
    });
  }
  return out;
}

/** What each app's running calls hold against its limit, on this page (callMeter's held). */
const holds = new Map<string, number>();

/**
 * Starts a call of `app` that holds `held` micro-dollars while it runs, if what the app spent today (`spent`) and what
 * its running calls hold is still under `limit` (micro-dollars); else undefined. Returns the release, which runs once.
 */
export function holdSpend(app: string, spent: number, limit: number, held: number): (() => void) | undefined {
  const running = holds.get(app) ?? 0;
  if (spent + running >= limit) return undefined;
  holds.set(app, running + held);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds.set(app, (holds.get(app) ?? 0) - held);
  };
}

/** Dollars per day; null is no limit. */
export type SpendLimit = number | null;

export const LIMIT_PRESETS = [1, 5, 20] as const;
/** What the permission prompt picks, and what an app with no limit set gets. */
export const DEFAULT_LIMIT: SpendLimit = 5;
/** A custom limit is a whole number of cents, up to this. */
export const MAX_LIMIT = 10_000;

/** A limit as sent or stored, or undefined if it isn't one. */
export function parseLimit(v: unknown): SpendLimit | undefined {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  const cents = Math.round(v * 100) / 100;
  return cents > 0 && cents <= MAX_LIMIT ? cents : undefined;
}

export const limitMicros = (limit: SpendLimit) => (limit === null ? Infinity : Math.round(limit * 1_000_000));

/** "$5", "$2.50", "$0.004". */
function formatUsd(dollars: number): string {
  if (dollars === 0) return "$0";
  if (dollars < 0.01) return `$${dollars.toFixed(3)}`;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

export const formatMicros = (micros: number) => formatUsd(micros / 1_000_000);

export function formatLimit(limit: SpendLimit): string {
  return limit === null ? "No limit" : `${formatUsd(limit)}/day`;
}

/** Limits are per UTC day, on every path. */
export const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** What an app sees when it is over its limit. */
export function overLimitMessage(limit: SpendLimit): string {
  return `This app reached its AI spend limit for today (${formatLimit(limit)}). The user can raise it in appOS.`;
}

/** What an app sees when the user has no AI key. */
export const NO_KEY_MESSAGE = "Add your AI key in appOS Settings.";

/**
 * A finish part with what the call cost, for the app (appos.LanguageModel's usage): providerMetadata.appos =
 * { model, costUsd }, the call's meter's cost, so the app is told what its limit is charged (a call cut off upstream
 * too, whose finish part has no counts). Run meter.part(part) first. `called` is the model called, else the app's hint,
 * which prices it until the stream names the one that answered; with neither it is priced as the dearest. Other parts
 * as they are.
 */
export function withCost<P extends { type: string; providerMetadata?: unknown }>(part: P, meter: ReturnType<typeof callMeter>, called: string | undefined): P {
  if (part.type !== "finish") return part;
  const model = meter.answeredBy() ?? called;
  const meta = (part.providerMetadata && typeof part.providerMetadata === "object" ? part.providerMetadata : {}) as Record<string, unknown>;
  const appos = { ...(model ? { model } : {}), costUsd: meter.cost(model ?? "") / 1e6 };
  return { ...part, providerMetadata: { ...meta, appos } };
}
