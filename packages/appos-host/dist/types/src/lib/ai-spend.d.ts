/** US dollars per million tokens. */
export interface ModelPrice {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
}
/**
 * Anthropic's list prices (platform.claude.com pricing, November 2026). A
 * model id matches the longest key it starts with, so dated or suffixed ids
 * price as their family. Haiku 5.5 prompts over 100K tokens cost 5x; calls
 * here are capped well below that in practice, so it is not modeled.
 */
export declare const AI_PRICES: Record<string, ModelPrice>;
/** A model the table doesn't know costs as much as the dearest one, so a limit never under-counts. */
export declare const UNKNOWN_MODEL_PRICE: ModelPrice;
export declare function priceOf(model: string): ModelPrice;
/** The AI SDK's LanguageModelV4 usage (a finish part's, or a generate result's), loosely. */
export interface AiUsage {
    inputTokens?: {
        total?: number;
        noCache?: number;
        cacheRead?: number;
        cacheWrite?: number;
    } | number;
    outputTokens?: {
        total?: number;
    } | number;
}
/** A call's cost in micro-dollars (millionths of a dollar), rounded up. */
export declare function costMicros(model: string, usage: AiUsage | undefined): number;
/** Dollars per day; null is no limit. */
export type SpendLimit = number | null;
export declare const LIMIT_PRESETS: readonly [1, 5, 20];
/** What the permission prompt picks, and what an app with no limit set gets. */
export declare const DEFAULT_LIMIT: SpendLimit;
/** A custom limit is a whole number of cents, up to this. */
export declare const MAX_LIMIT = 10000;
/** A limit as sent or stored, or undefined if it isn't one. */
export declare function parseLimit(v: unknown): SpendLimit | undefined;
export declare const limitMicros: (limit: SpendLimit) => number;
/** "$5", "$2.50", "$0.004". */
export declare function formatUsd(dollars: number): string;
export declare const formatMicros: (micros: number) => string;
export declare function formatLimit(limit: SpendLimit): string;
/** Limits are per UTC day, on every path. */
export declare const utcDay: (now?: number) => string;
/** What an app sees when it is over its limit. */
export declare function overLimitMessage(limit: SpendLimit): string;
/** What an app sees when the user has no AI key. */
export declare const NO_KEY_MESSAGE = "Add your AI key in appOS Settings.";
