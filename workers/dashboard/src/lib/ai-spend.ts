// AI spend: what a call costs, from its token usage and the model's price,
// and the per-app daily limits users set. The one price table: the shell
// (src/lib/ai-budget.ts) and the cloud (workers/cloud/ai-account.ts) both meter
// with it. No imports, so the cloud worker and the page share it as is.

/** US dollars per million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const price = (input: number, output: number): ModelPrice => ({
  input,
  output,
  // Anthropic's cache rates: reads at a tenth of input, 5-minute writes at 1.25x.
  cacheRead: input / 10,
  cacheWrite: input * 1.25,
});

/**
 * Anthropic's list prices (platform.claude.com pricing, November 2026). A
 * model id matches the longest key it starts with, so dated or suffixed ids
 * price as their family. Haiku 5.5 prompts over 100K tokens cost 5x; calls
 * here are capped well below that in practice, so it is not modeled.
 */
export const AI_PRICES: Record<string, ModelPrice> = {
  "claude-fable-5-2": price(8, 40),
  "claude-fable-5-1": price(10, 50),
  "claude-fable-5": price(10, 50),
  "claude-mythos-5-2": price(8, 40),
  "claude-mythos-5-1": price(10, 50),
  "claude-opus-5-5": price(4, 20),
  "claude-opus-5": price(5, 25),
  "claude-opus-4": price(5, 25),
  "claude-sonnet-5-5": price(2, 10),
  "claude-sonnet-5": price(2, 10),
  "claude-sonnet-4-6": price(3, 15),
  "claude-sonnet-4": price(3, 15),
  "claude-haiku-5-5": price(0.1, 0.5),
  "claude-haiku-4": price(1, 5),
};

/** A model the table doesn't know costs as much as the dearest one, so a limit never under-counts. */
export const UNKNOWN_MODEL_PRICE: ModelPrice = price(10, 50);

export function priceOf(model: string): ModelPrice {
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
 * A stream cut off upstream still ends with a finish part, without counts: that call is cut off too.
 */
export function callMeter(options: { prompt?: unknown; tools?: unknown; maxOutputTokens?: unknown }) {
  const input = tokensIn(JSON.stringify([options.prompt ?? null, options.tools ?? null]).length);
  let output = 0;
  let usage: AiUsage | undefined;
  return {
    held: (model: string) => costMicros(model, { inputTokens: input, outputTokens: n(options.maxOutputTokens) || HELD_OUTPUT_TOKENS }),
    part(part: { type: string; usage?: unknown; delta?: unknown }) {
      if (part.type === "finish" && measured(part.usage)) usage = part.usage;
      else if (typeof part.delta === "string") output += part.delta.length;
    },
    cost: (model: string) => costMicros(model, usage ?? { inputTokens: input, outputTokens: tokensIn(output) }),
  };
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
export function formatUsd(dollars: number): string {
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
 * { model, costUsd }, priced as the shell meters it. `model` is the one that answered, else the app's hint; with
 * neither it is priced as the dearest. Other parts as they are.
 */
export function withCost<P extends { type: string; usage?: unknown; providerMetadata?: unknown }>(part: P, model: string | undefined): P {
  if (part.type !== "finish") return part;
  const meta = (part.providerMetadata && typeof part.providerMetadata === "object" ? part.providerMetadata : {}) as Record<string, unknown>;
  const appos = { ...(model ? { model } : {}), costUsd: costMicros(model ?? "", part.usage as AiUsage | undefined) / 1e6 };
  return { ...part, providerMetadata: { ...meta, appos } };
}
