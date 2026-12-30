import { tokenCount, isRecord } from "./usage.ts";

/** What one AI call writes when it sets no maxOutputTokens, and what a running call is then held for. */
const DEFAULT_OUTPUT_TOKENS = 4096;

/** The most output tokens a call may ask for: Claude's largest (128,000). The provider caps each model at its own. */
export const MAX_OUTPUT_TOKENS = 128_000;

/** Claude models that think adaptively only: thinking counts within max_tokens, and the AI SDK sends a named budget as adaptive. */
const ADAPTIVE_ONLY = /^claude-(?:(?:opus|sonnet|haiku|fable|mythos)-5|opus-4-[78])(?!\d)/;
/** Claude models that think adaptively too: the AI SDK sends `reasoning` there as adaptive thinking and an effort. */
const ADAPTIVE = /^claude-(?:(?:opus|sonnet|haiku|fable|mythos)-5|opus-4-[678]|sonnet-4-6)(?!\d)/;
/** Claude models that always think, and that the AI SDK takes for ones that needn't: it sends them the thinking "enabled" and "disabled" they refuse. */
const ALWAYS_THINKS = /^claude-mythos-5(?!\d)/;
/** The share of a model's most output the AI SDK gives `reasoning` as a thinking budget (mapReasoningToProviderBudget). */
const REASONING_SHARE = new Map([["minimal", 0.02], ["low", 0.1], ["medium", 0.3], ["high", 0.6], ["xhigh", 0.9], ["max", 0.95]]);
/** Anthropic's smallest thinking budget, and what the AI SDK gives thinking "enabled" without one. */
const MIN_THINKING_BUDGET = 1024;

/**
 * The most a model writes, as the AI SDK caps it, for the older Claude models that think by budget only (at or under
 * the SDK's own numbers); any other id, MAX_OUTPUT_TOKENS.
 */
function mostOutput(model: string): number {
  if (/^claude-3-/.test(model)) return 4096;
  if (/^claude-opus-4-(?:0|1|2025)/.test(model)) return 32_000;
  if (/^claude-(?:opus|sonnet|haiku)-4-(?:0|5|2025)/.test(model)) return 64_000;
  return MAX_OUTPUT_TOKENS;
}

export type OutputOptions = { maxOutputTokens?: unknown; reasoning?: unknown; providerOptions?: unknown };

const anthropicOptionsOf = (options: OutputOptions) => (isRecord(options.providerOptions) && isRecord(options.providerOptions.anthropic) ? options.providerOptions.anthropic : undefined);

/**
 * The thinking budget the provider may add on top of maxOutputTokens at `model`: a named one (thinking "enabled"), or
 * the one the AI SDK gives `reasoning` there, unless the model thinks adaptively. An id this doesn't know (a new
 * model, or none: the dearest) counts as one that thinks by budget, so nothing is added that isn't held.
 */
function thinkingBudget(options: OutputOptions, model: string): { tokens: number; named: boolean } {
  const none = { tokens: 0, named: false };
  if (ADAPTIVE_ONLY.test(model)) return none;
  const thinking = anthropicOptionsOf(options)?.thinking;
  if (thinking !== undefined) {
    if (!isRecord(thinking) || thinking.type !== "enabled") return none;
    return { tokens: Math.min(Math.floor(tokenCount(thinking.budgetTokens ?? MIN_THINKING_BUDGET)), MAX_OUTPUT_TOKENS), named: true };
  }
  const share = typeof options.reasoning === "string" ? REASONING_SHARE.get(options.reasoning) : undefined;
  return share === undefined || ADAPTIVE.test(model) ? none : { tokens: Math.round(mostOutput(model) * share), named: false };
}

/**
 * Whether a call may think at `model`: always where thinking can't be turned off, or for an id this doesn't know; else
 * only when the call asks for it.
 */
export function mayThink(options: OutputOptions, model: string): boolean {
  if (ADAPTIVE_ONLY.test(model) || !/^claude-(?:3|(?:opus|sonnet|haiku)-4)/.test(model)) return true;
  const thinking = anthropicOptionsOf(options)?.thinking;
  if (thinking !== undefined) return !isRecord(thinking) || thinking.type !== "disabled";
  return typeof options.reasoning === "string" && options.reasoning !== "none";
}

/**
 * Whether a tool's input may come only once it is whole: Anthropic sends it as it is written for a tool that asks for
 * that, as the AI SDK does for every one unless the call (toolStreaming) or the tool (eagerInputStreaming) says not to.
 */
export function holdsToolInput(options: OutputOptions & { tools?: unknown }): boolean {
  if (anthropicOptionsOf(options)?.toolStreaming === false) return true;
  return Array.isArray(options.tools) && options.tools.some((t) => isRecord(t) && anthropicOptionsOf(t)?.eagerInputStreaming === false);
}

/** A call's answer in whole tokens: maxOutputTokens as asked, up to MAX_OUTPUT_TOKENS; unset or not a count, the default. */
export const answerTokens = (options: OutputOptions) => Math.floor(Math.min(tokenCount(Number(options.maxOutputTokens)), MAX_OUTPUT_TOKENS)) || DEFAULT_OUTPUT_TOKENS;

/** What a call may write at `model`: its answer (answerTokens) and any thinking budget on top. */
export function askedTokens(options: OutputOptions, model: string): number {
  const answer = answerTokens(options);
  const budget = thinkingBudget(options, model).tokens;
  return budget ? Math.min(answer + budget, mostOutput(model)) : answer;
}

/**
 * Asks a model that always thinks (ALWAYS_THINKS) only for what it takes, as the AI SDK does for the ones it knows, like
 * Fable 5. A budget that isn't a number stays, for the SDK to refuse.
 */
export function keepThinking(options: OutputOptions, model: string): void {
  if (!ALWAYS_THINKS.test(model)) return;
  const { thinking, ...anthropic } = anthropicOptionsOf(options) ?? {};
  const { type, budgetTokens = 0 } = isRecord(thinking) ? thinking : {};
  if (type === "disabled") delete options.reasoning;
  else if (thinking !== undefined) anthropic.thinking = type === "enabled" && Number.isFinite(budgetTokens) ? { type: "adaptive" } : thinking;
  if (options.reasoning === "none") {
    delete options.reasoning;
    if (anthropic.effort === undefined) anthropic.effort = "low";
  }
  options.providerOptions = { ...(isRecord(options.providerOptions) ? options.providerOptions : {}), anthropic };
}

/**
 * Sets a call's output to `total` tokens at `model` (fitCall's maxOutputTokens, of costOf's asked): its answer, and
 * any thinking budget the provider adds on top, both cut in proportion, so what the provider is sent as max_tokens is
 * at most `total`. A budget cut under Anthropic's least is dropped (thinking "disabled"), the answer getting it all.
 * Uncut, a `reasoning` budget is left to the AI SDK, which gives it no more than askedTokens counted.
 */
export function fitOutput(options: OutputOptions, model: string, total: number): void {
  keepThinking(options, model);
  const budget = thinkingBudget(options, model);
  const answer = answerTokens(options);
  if (!budget.tokens) {
    options.maxOutputTokens = total;
    return;
  }
  if (!budget.named && total >= askedTokens(options, model)) {
    options.maxOutputTokens = answer;
    return;
  }
  const whole = answer + budget.tokens;
  const thinking = total >= whole ? budget.tokens : Math.floor((budget.tokens * total) / whole);
  const anthropic = { ...anthropicOptionsOf(options) };
  if (thinking < MIN_THINKING_BUDGET || thinking >= total) {
    anthropic.thinking = { type: "disabled" };
    options.maxOutputTokens = total;
  } else {
    anthropic.thinking = { type: "enabled", budgetTokens: thinking };
    options.maxOutputTokens = total - thinking;
  }
  options.providerOptions = { ...(isRecord(options.providerOptions) ? options.providerOptions : {}), anthropic };
}
