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

/** The output tokens a call that doesn't say may return: the Anthropic provider asks for the model's most, 128K now. */
const MAX_OUTPUT_TOKENS_UNSET = 128_000;

/** Usage with both totals: a finished call's. A stream that closes early ends with a finish part without them. */
function measured(usage: unknown): usage is AiUsage {
  const total = (t: unknown) => typeof t === "number" || typeof (t as { total?: unknown } | null | undefined)?.total === "number";
  const u = usage as AiUsage | undefined;
  return !!u && total(u.inputTokens) && total(u.outputTokens);
}

export interface CallMeter {
  /** Each stream part as it arrives (a generate result as its finish part). */
  see(part: { type: string; kind?: unknown; usage?: unknown; providerMetadata?: unknown }): void;
  /** The provider failed the call, and not because its caller cancelled it: if nothing streamed, nothing was used. */
  providerFailed(): void;
  /** What the call has cost so far, in micro-dollars, priced as `model`. */
  cost(model: string): number;
}

/**
 * Meters one call while it runs, so a call that ends early still counts. Until something is measured it counts its
 * bound: the request's size in bytes as input tokens at the cache-write rate (no token is shorter than a byte of
 * text) and its most output tokens. Anthropic reports the input as the message starts, before any output (the
 * provider's anthropic.message_start part), and the output only at the end, so a call that ends without a measured
 * finish counts its input and its most output: cancelling never costs less than finishing.
 */
export function callMeter(options: Record<string, unknown>): CallMeter {
  const asked = Number(options.maxOutputTokens);
  const outputTokens = Number.isFinite(asked) && asked > 0 ? asked : MAX_OUTPUT_TOKENS_UNSET;
  let usage: AiUsage | undefined = { inputTokens: { cacheWrite: new TextEncoder().encode(JSON.stringify(options)).length }, outputTokens };
  let seen = false;
  let finished = false;
  return {
    see(part) {
      seen = true;
      if (part.type === "finish" && measured(part.usage)) {
        usage = part.usage;
        finished = true;
      } else if (!finished && part.type === "custom" && part.kind === "anthropic.message_start") {
        const u = (part.providerMetadata as { anthropic?: { usage?: Record<string, unknown> } } | undefined)?.anthropic?.usage;
        if (typeof u?.input_tokens === "number") {
          const inputTokens = { noCache: u.input_tokens, cacheRead: n(u.cache_read_input_tokens), cacheWrite: n(u.cache_creation_input_tokens) };
          usage = { inputTokens, outputTokens };
        }
      }
    },
    providerFailed() {
      if (!seen) usage = undefined;
    },
    cost: (model) => costMicros(model, usage),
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
