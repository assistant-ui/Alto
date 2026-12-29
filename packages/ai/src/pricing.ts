import { type AiUsage, tokenCount } from "./usage.ts";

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
  // Mythos 5.1 and 5.2, 0.05x on Opus and Sonnet 5.5 and 5.6), 5-minute writes at 1.25x.
  cacheRead,
  cacheWrite: input * 1.25,
});

/**
 * Anthropic's list prices (platform.claude.com/docs/en/about-claude/pricing, read December 24, 2026). A
 * model id matches the longest key it starts with, so dated or suffixed ids
 * price as their family. A model in LONG_PROMPT_PRICES costs more once a prompt (all its input tokens, cache reads
 * and writes too) passes the threshold.
 */
const AI_PRICES: Record<string, ModelPrice> = {
  "claude-fable-5-2": price(8, 40, 0.2),
  "claude-fable-5-1": price(10, 50, 0.25),
  "claude-fable-5": price(10, 50),
  "claude-mythos-5-2": price(8, 40, 0.2),
  "claude-mythos-5-1": price(10, 50, 0.25),
  "claude-mythos-5": price(10, 50),
  "claude-opus-5-6": price(4, 20, 0.2),
  "claude-opus-5-5": price(4, 20, 0.2),
  "claude-opus-5": price(5, 25),
  "claude-opus-4": price(5, 25),
  // Opus 4 and 4.1 (claude-opus-4-0, claude-opus-4-20250514, claude-opus-4-1-…): $15 / $75, not the later 4.x's $5 / $25.
  "claude-opus-4-0": price(15, 75),
  "claude-opus-4-1": price(15, 75),
  "claude-opus-4-2025": price(15, 75),
  "claude-sonnet-5-6": price(2, 10, 0.1),
  "claude-sonnet-5-5": price(2, 10, 0.1),
  "claude-sonnet-5": price(2, 10),
  "claude-sonnet-4-6": price(3, 15),
  "claude-sonnet-4": price(3, 15),
  "claude-haiku-5-5": price(0.1, 0.5),
  "claude-haiku-4": price(1, 5),
};

/**
 * A model the table doesn't know (a new one, or an id in another form, like Bedrock's anthropic.claude-…) costs the
 * dearest known rate on every field, so a limit never under-counts.
 */
const UNKNOWN_MODEL_PRICE: ModelPrice = (() => {
  const all = Object.values(AI_PRICES);
  const max = (field: keyof ModelPrice) => Math.max(...all.map((p) => p[field]));
  return { input: max("input"), output: max("output"), cacheRead: max("cacheRead"), cacheWrite: max("cacheWrite") };
})();

/** Haiku 5.5: a request whose prompt is over 100,000 tokens is priced at $0.50 / $2.50, every field 5x. */
const LONG_PROMPT_PRICES: Record<string, { above: number; price: ModelPrice }> = {
  "claude-haiku-5-5": { above: 100_000, price: price(0.5, 2.5) },
};

function priceOf(model: string, promptTokens = 0): ModelPrice {
  let best: string | undefined;
  for (const k of Object.keys(AI_PRICES)) if (model.startsWith(k) && (!best || k.length > best.length)) best = k;
  if (!best) return UNKNOWN_MODEL_PRICE;
  const long = LONG_PROMPT_PRICES[best];
  return long && promptTokens > long.above ? long.price : AI_PRICES[best];
}

/** A call's cost in micro-dollars (millionths of a dollar), rounded up. */
export function costMicros(model: string, usage: AiUsage | undefined): number {
  if (!usage) return 0;
  const input = usage.inputTokens;
  const output = usage.outputTokens;
  let fresh: number, read: number, write: number;
  if (typeof input === "object" && input) {
    read = tokenCount(input.cacheRead);
    write = tokenCount(input.cacheWrite);
    fresh = input.noCache !== undefined ? tokenCount(input.noCache) : Math.max(0, tokenCount(input.total) - read - write);
  } else {
    fresh = tokenCount(input);
    read = write = 0;
  }
  const out = typeof output === "object" && output ? tokenCount(output.total) : tokenCount(output);
  const p = priceOf(model, fresh + read + write);
  // $/1M tokens times tokens is micro-dollars.
  return Math.ceil(fresh * p.input + read * p.cacheRead + write * p.cacheWrite + out * p.output);
}
