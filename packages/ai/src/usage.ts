/** The AI SDK's LanguageModelV4 usage (a finish part's, or a generate result's), loosely. */
export interface AiUsage {
  inputTokens?: { total?: number; noCache?: number; cacheRead?: number; cacheWrite?: number } | number;
  outputTokens?: { total?: number } | number;
}

export const tokenCount = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** A token count, plain or as the AI SDK's { total }. */
const total = (v: unknown) => (typeof v === "object" && v ? (v as { total?: unknown }).total : v);
/** Usage with the provider's input and output counts. */
export const measured = (u: unknown): u is AiUsage =>
  !!u && typeof u === "object" && typeof total((u as AiUsage).inputTokens) === "number" && typeof total((u as AiUsage).outputTokens) === "number";
