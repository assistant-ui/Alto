import type { LanguageModelUsage } from "ai";
import type { ModelCall } from "@shared/protocol.ts";

/** US dollars per million tokens. Cache writes use the 5-minute rate. */
type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

const price = (input: number, output: number, cacheRead = input / 10): Price => ({
  input,
  output,
  cacheRead,
  cacheWrite: input * 1.25,
});

/** Anthropic first-party API rates (platform.claude.com/docs/en/about-claude/pricing, read December 13, 2026), longest id first so a prefix match finds the most specific model. */
const PRICES: [prefix: string, standard: Price, longContext?: { above: number; price: Price }][] = [
  ["claude-fable-5-2", price(8, 40, 0.2)],
  ["claude-fable-5-1", price(10, 50, 0.25)],
  ["claude-fable-5", price(10, 50)],
  ["claude-opus-5-5", price(4, 20, 0.2)],
  ["claude-opus-5", price(5, 25)],
  ["claude-opus-4-8", price(5, 25)],
  ["claude-opus-4-7", price(5, 25)],
  ["claude-opus-4-6", price(5, 25)],
  ["claude-sonnet-5-5", price(2, 10, 0.1)],
  ["claude-sonnet-5", price(2, 10)],
  ["claude-sonnet-4-6", price(3, 15)],
  // Haiku 5.5 charges more once a prompt passes 100K tokens.
  ["claude-haiku-5-5", price(0.1, 0.5), { above: 100_000, price: price(0.5, 2.5) }],
  ["claude-haiku-4-5", price(1, 5)],
];

/** Turns one request's usage into a priced call record. */
export function modelCall(model: string, usage: LanguageModelUsage): ModelCall {
  const cacheReadTokens = usage.inputTokenDetails.cacheReadTokens ?? 0;
  const cacheWriteTokens = usage.inputTokenDetails.cacheWriteTokens ?? 0;
  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  const call: ModelCall = { model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens };

  const entry = PRICES.find(([prefix]) => model.startsWith(prefix));
  if (!entry) return call;
  const [, standard, longContext] = entry;
  const p = longContext && inputTokens > longContext.above ? longContext.price : standard;
  // inputTokens counts cached tokens too; only the rest is billed at the full input rate.
  const uncached = usage.inputTokenDetails.noCacheTokens ?? Math.max(0, inputTokens - cacheReadTokens - cacheWriteTokens);
  call.costUsd =
    (uncached * p.input + cacheReadTokens * p.cacheRead + cacheWriteTokens * p.cacheWrite + outputTokens * p.output) / 1e6;
  return call;
}
