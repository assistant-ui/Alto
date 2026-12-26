// AI spend: what a call costs, from its token usage and the model's price,
// and the per-app daily limits users set. The one price table: the shell
// (src/lib/ai-budget.ts) and the cloud (workers/cloud/ai-account.ts) both meter
// with it. No imports, so the cloud worker and the page share it as is.

/** What a user decided for one app: allowed or not, and its daily limit (the account's, workers/cloud/ai-account.ts). */
export interface AppPolicy {
  allowed: boolean;
  limit: SpendLimit;
}

/** A decision as the shell sends it: without a limit, the account keeps the app's own (or gives it DEFAULT_LIMIT). */
export type AiDecision = Omit<AppPolicy, "limit"> & { limit?: SpendLimit };

/** The account's AI as it answers the shell. */
export interface AiSummary {
  key: { saved: boolean; hint?: string };
  /** Per app DID: the policy (null: never asked) and today's spend in micro-dollars. */
  apps: Record<string, { policy: AppPolicy | null; spent: number }>;
}

/** The model a call gets when the app names none, or one that isn't a Claude model id. */
export const DEFAULT_MODEL = "claude-haiku-5-5";

/** The Claude model an app named ("claude-haiku-5.5" or "claude-haiku-5-5": dots as dashes), else DEFAULT_MODEL. */
export function claudeModel(id: string | null | undefined): string {
  return id && /^claude-[a-z0-9.-]{1,60}$/.test(id) ? id.replace(/\./g, "-") : DEFAULT_MODEL;
}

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

/** The AI SDK's LanguageModelV4 usage (a finish part's, or a generate result's), loosely. */
export interface AiUsage {
  inputTokens?: { total?: number; noCache?: number; cacheRead?: number; cacheWrite?: number } | number;
  outputTokens?: { total?: number } | number;
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** A call's cost in micro-dollars (millionths of a dollar), rounded up. */
export function costMicros(model: string, usage: AiUsage | undefined): number {
  if (!usage) return 0;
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
  const p = priceOf(model, fresh + read + write);
  // $/1M tokens times tokens is micro-dollars.
  return Math.ceil(fresh * p.input + read * p.cacheRead + write * p.cacheWrite + out * p.output);
}

/** What one AI call writes when it sets no maxOutputTokens, and what a running call is then held for. */
export const DEFAULT_OUTPUT_TOKENS = 4096;
/** The fewest output tokens a call starts with: with less room under the app's limit than that, it is refused. */
export const MIN_OUTPUT_TOKENS = 256;

/**
 * What a starting call may cost, in micro-dollars, to fit under a limit (fitCall): its prompt (estimated) and each
 * output token, and the output tokens it asks for. Plain data, so the cloud's account can fit a call it is sent.
 */
export interface CallCost {
  input: number;
  perOutputToken: number;
  asked: number;
}

/**
 * The call as it fits in `room` micro-dollars (what the app's limit has left, its running calls counted): the output
 * tokens it may write, up to what it asked, and what it holds while it runs. Undefined when fewer than
 * MIN_OUTPUT_TOKENS (or what it asked, if less) fit.
 */
export function fitCall(cost: CallCost, room: number): { maxOutputTokens: number; held: number } | undefined {
  const fits = Number.isFinite(room) ? Math.floor((room - cost.input) / cost.perOutputToken) : cost.asked;
  if (fits < Math.min(MIN_OUTPUT_TOKENS, cost.asked)) return undefined;
  const maxOutputTokens = Math.min(cost.asked, fits);
  return { maxOutputTokens, held: Math.ceil(cost.input + maxOutputTokens * cost.perOutputToken) };
}

/** The most output tokens Alto's cloud lets a call ask for: Claude's largest (128,000). The provider caps each model at its own. */
export const MAX_OUTPUT_TOKENS = 128_000;
/** Text as tokens, a token per 3 characters: more than most text has, so an estimate rarely under-counts. */
const tokensIn = (chars: number) => Math.ceil(chars / 3);
/**
 * Anthropic's image limits by resolution tier (platform.claude.com/docs/en/build-with-claude/vision, "Resolution and
 * token cost", read December 13, 2026): the long edge and the visual tokens an image is downscaled to fit. Claude 4.7
 * and later are high-resolution; every other model is standard.
 */
const IMAGE_TIERS = { high: { maxEdge: 2576, maxTokens: 4784 }, standard: { maxEdge: 1568, maxTokens: 1568 } };

/**
 * A model's image tier. An id that isn't a known Claude (or none, as a hold priced at the dearest) is high-resolution,
 * the tier that counts an image as more tokens or the same.
 */
function imageTier(model: string) {
  const m = /^claude-(?:(opus|sonnet|haiku)-(\d+)(?:-(\d)(?!\d))?|\d)/.exec(model);
  if (!m) return IMAGE_TIERS.high; // claude-fable-…, claude-mythos-…, and ids that aren't Claude's
  if (!m[1]) return IMAGE_TIERS.standard; // claude-3-5-sonnet and the like
  const major = Number(m[2]);
  return major > 4 || (major === 4 && Number(m[3] ?? 0) >= 7) ? IMAGE_TIERS.high : IMAGE_TIERS.standard;
}

/** Visual tokens: one per 28x28-pixel patch. */
const patches = (width: number, height: number) => Math.ceil(width / 28) * Math.ceil(height / 28);

/** Round half to even, as the API resolves .5 ties (the vision-coordinates page's reference implementation). */
function roundTiesToEven(v: number): number {
  const floor = Math.floor(v);
  return v - floor !== 0.5 ? Math.round(v) : floor % 2 === 0 ? floor : floor + 1;
}

/**
 * The size Claude downscales an image to, as the vision-coordinates page's reference resizedSize: the largest
 * aspect-preserving size whose padded edges fit maxEdge and whose patches fit maxTokens.
 */
function resizedSize(width: number, height: number, maxEdge: number, maxTokens: number): [number, number] {
  const fits = (w: number, h: number) => Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge && patches(w, h) <= maxTokens;
  if (fits(width, height)) return [width, height];
  if (height > width) {
    const [h, w] = resizedSize(height, width, maxEdge, maxTokens);
    return [w, h];
  }
  const aspect = width / height;
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid, Math.max(roundTiesToEven(mid / aspect), 1))) lo = mid;
    else hi = mid;
  }
  return [lo, Math.max(roundTiesToEven(lo / aspect), 1)];
}

/** An image's visual tokens on a model: its patches once downscaled to the model's tier. */
function imageTokensOn(model: string, size: { width: number; height: number }): number {
  const tier = imageTier(model);
  const [w, h] = resizedSize(size.width, size.height, tier.maxEdge, tier.maxTokens);
  return patches(w, h);
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** An inline file's bytes: a Uint8Array, or base64 (as sanitizeAiOptions lets through: data.type "data"). */
function bytesOf(data: unknown): Uint8Array | undefined {
  if (data instanceof Uint8Array) return data;
  if (typeof data !== "string") return undefined;
  try {
    const bin = atob(data.replace(/^data:[^,]*,/, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return undefined;
  }
}

/** A PNG, JPEG, GIF or WebP's width and height from its header (the formats Anthropic reads), else nothing. */
function imageSize(b: Uint8Array): { width: number; height: number } | undefined {
  const be16 = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const le16 = (i: number) => b[i]! | (b[i + 1]! << 8);
  const be32 = (i: number) => be16(i) * 65536 + be16(i + 2);
  const le24 = (i: number) => le16(i) | (b[i + 2]! << 16);
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : undefined);
  if (b.length >= 24 && be32(0) === 0x89504e47 && be32(4) === 0x0d0a1a0a && ascii(12, 4) === "IHDR") return size(be32(16), be32(20));
  if (b.length >= 10 && ascii(0, 4) === "GIF8") return size(le16(6), le16(8));
  if (b.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const chunk = ascii(12, 4);
    if (chunk === "VP8X") return size(le24(24) + 1, le24(27) + 1);
    if (chunk === "VP8 ") return size(le16(26) & 0x3fff, le16(28) & 0x3fff);
    if (chunk === "VP8L" && b[20] === 0x2f) {
      const bits = le16(21) + le16(23) * 65536;
      return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    return undefined;
  }
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  // JPEG: walk the markers to the first start of frame (SOF0 to SOF15 but DHT, JPG and DAC), which holds the size.
  let i = 2;
  while (i + 9 <= b.length) {
    if (b[i] !== 0xff) return undefined;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return size(be16(i + 7), be16(i + 5));
    if (marker === 0xd9 || marker === 0xda) return undefined;
    i += marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) ? 2 : 2 + be16(i + 2);
  }
  return undefined;
}

/**
 * An image file part's width and height, read from its header. Nothing when it isn't an inline image whose header
 * gives one: then it counts by its length, as text does.
 */
function imageOf(part: Record<string, unknown>): { width: number; height: number } | undefined {
  if (part.type !== "file" || typeof part.mediaType !== "string" || !/^image(\/|$)/.test(part.mediaType)) return undefined;
  if (!isRecord(part.data) || part.data.type !== "data") return undefined;
  const bytes = bytesOf(part.data.data);
  return bytes && imageSize(bytes);
}

/**
 * A prompt and its tools as tokens on a model: text by its characters (tokensIn), and each image where the provider
 * reads one (a file part of a message, or a file item of a tool result's content output) by imageTokensOn, not by
 * its base64, which would count a photo as a long prompt. Anything else that looks like an image (an app's own JSON
 * with type "image", a file whose bytes aren't an image) counts by its length.
 */
function promptTokens(prompt: unknown, tools: unknown): (model: string) => number {
  const images: { width: number; height: number }[] = [];
  const counted = (part: unknown) => {
    const size = isRecord(part) ? imageOf(part) : undefined;
    if (!size) return part;
    images.push(size);
    return null;
  };
  const messages = Array.isArray(prompt)
    ? prompt.map((m) => {
        if (!isRecord(m) || !Array.isArray(m.content)) return m;
        const content = m.content.map((p) => {
          if (isRecord(p) && p.type === "tool-result" && isRecord(p.output) && p.output.type === "content" && Array.isArray(p.output.value))
            return { ...p, output: { ...p.output, value: p.output.value.map(counted) } };
          return counted(p);
        });
        return { ...m, content };
      })
    : prompt;
  const text = tokensIn(JSON.stringify([messages ?? null, tools ?? null]).length);
  return (model) => images.reduce((sum, size) => sum + imageTokensOn(model, size), text);
}
/** A token count, plain or as the AI SDK's { total }. */
const total = (v: unknown) => (typeof v === "object" && v ? (v as { total?: unknown }).total : v);
/** Usage with the provider's input and output counts. */
const measured = (u: unknown): u is AiUsage =>
  !!u && typeof u === "object" && typeof total((u as AiUsage).inputTokens) === "number" && typeof total((u as AiUsage).outputTokens) === "number";

/** Claude models that think adaptively only: thinking counts within max_tokens, and the AI SDK sends a named budget as adaptive. */
const ADAPTIVE_ONLY = /^claude-(?:(?:opus|sonnet|haiku)-5|fable-5|opus-4-[78])(?!\d)/;
/** Claude models that think adaptively too: the AI SDK sends `reasoning` there as adaptive thinking and an effort. */
const ADAPTIVE = /^claude-(?:(?:opus|sonnet|haiku)-5|fable-5|opus-4-[678]|sonnet-4-6)(?!\d)/;
/** The share of a model's most output the AI SDK gives `reasoning` as a thinking budget (mapReasoningToProviderBudget). */
const REASONING_SHARE = new Map([["minimal", 0.02], ["low", 0.1], ["medium", 0.3], ["high", 0.6], ["xhigh", 0.9], ["max", 0.95]]);
/** Anthropic's smallest thinking budget. */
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

type OutputOptions = { maxOutputTokens?: unknown; reasoning?: unknown; providerOptions?: unknown };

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
    return isRecord(thinking) && thinking.type === "enabled" ? { tokens: Math.min(Math.floor(n(thinking.budgetTokens)), MAX_OUTPUT_TOKENS), named: true } : none;
  }
  const share = typeof options.reasoning === "string" ? REASONING_SHARE.get(options.reasoning) : undefined;
  return share === undefined || ADAPTIVE.test(model) ? none : { tokens: Math.round(mostOutput(model) * share), named: false };
}

/** The most output tokens a second any Claude writes, with room above the fastest: what an unseen second is counted as. */
const FASTEST_TOKENS_PER_S = 250;

/**
 * Whether a call may think at `model`: always where thinking can't be turned off, or for an id this doesn't know; else
 * only when the call asks for it.
 */
function mayThink(options: OutputOptions, model: string): boolean {
  if (ADAPTIVE_ONLY.test(model) || !/^claude-(?:3|(?:opus|sonnet|haiku)-4)/.test(model)) return true;
  const thinking = anthropicOptionsOf(options)?.thinking;
  if (thinking !== undefined) return !isRecord(thinking) || thinking.type !== "disabled";
  return typeof options.reasoning === "string" && options.reasoning !== "none";
}

/**
 * Whether a tool's input may come only once it is whole: Anthropic sends it as it is written for a tool that asks for
 * that, as the AI SDK does for every one unless the call (toolStreaming) or the tool (eagerInputStreaming) says not to.
 */
function holdsToolInput(options: OutputOptions & { tools?: unknown }): boolean {
  if (anthropicOptionsOf(options)?.toolStreaming === false) return true;
  return Array.isArray(options.tools) && options.tools.some((t) => isRecord(t) && anthropicOptionsOf(t)?.eagerInputStreaming === false);
}

/** What a call may write at `model`: its answer (maxOutputTokens, else the default) and any thinking budget on top. */
function askedTokens(options: OutputOptions, model: string): number {
  const answer = n(options.maxOutputTokens) || DEFAULT_OUTPUT_TOKENS;
  const budget = thinkingBudget(options, model).tokens;
  return budget ? Math.min(answer + budget, mostOutput(model)) : answer;
}

/**
 * Sets a call's output to `total` tokens at `model` (fitCall's maxOutputTokens, of costOf's asked): its answer, and
 * any thinking budget the provider adds on top, both cut in proportion, so what the provider is sent as max_tokens is
 * at most `total`. A budget cut under Anthropic's least is dropped (thinking "disabled"), the answer getting it all.
 * Uncut, a `reasoning` budget is left to the AI SDK, which gives it no more than askedTokens counted.
 */
export function fitOutput(options: OutputOptions, model: string, total: number): void {
  const budget = thinkingBudget(options, model);
  const answer = n(options.maxOutputTokens) || DEFAULT_OUTPUT_TOKENS;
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
    if (!(n(i.inputTokens) + n(i.outputTokens) + n(i.cacheReadInputTokens) + n(i.cacheCreationInputTokens) > 0)) continue;
    out.push({
      type,
      ...(typeof i.model === "string" && i.model ? { model: i.model } : {}),
      usage: { inputTokens: { noCache: n(i.inputTokens), cacheRead: n(i.cacheReadInputTokens), cacheWrite: n(i.cacheCreationInputTokens) }, outputTokens: n(i.outputTokens) } as AiUsage,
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

/** What each app's running calls hold against its limit, on this page (callMeter's held). */
const holds = new Map<string, number>();

/**
 * Starts a call of `app` that may cost `cost`, if it fits (fitCall) in what `limit` (micro-dollars) has left after what
 * the app spent today (`spent`) and what its running calls hold; else undefined. The call then holds what it may cost
 * while it runs. Returns the output tokens it may write, what it holds and the release, which runs once.
 */
export function holdSpend(app: string, spent: number, limit: number, cost: CallCost): { maxOutputTokens: number; held: number; release: () => void } | undefined {
  const running = holds.get(app) ?? 0;
  const fit = fitCall(cost, limit - spent - running);
  if (!fit) return undefined;
  holds.set(app, running + fit.held);
  let released = false;
  return {
    ...fit,
    release: () => {
      if (released) return;
      released = true;
      holds.set(app, (holds.get(app) ?? 0) - fit.held);
    },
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
export const utcDay = () => new Date().toISOString().slice(0, 10);

/** What an app sees when it is over its limit. */
export function overLimitMessage(limit: SpendLimit): string {
  return `This app reached its AI spend limit for today (${formatLimit(limit)}). The user can raise it in Alto.`;
}

/** What an app sees when the user has no AI key. */
export const NO_KEY_MESSAGE = "Add your AI key in Alto Settings.";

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
