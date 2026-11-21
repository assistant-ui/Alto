import { type AiStreamPart } from "./ai-call";
import { type SpendLimit } from "../../../src/lib/ai-spend";
export type { AiStreamPart };
export interface AiRequest {
    /** LanguageModelV4 call options, already filtered (sanitizeAiOptions). */
    options: Record<string, unknown>;
    /** The model the app asked for: a hint the host may ignore. */
    model?: string;
    /** Aborted when the app cancels the call or the frame goes away. */
    signal: AbortSignal;
}
/**
 * Serves one AI call: yields stream parts. Throw an AiError (or anything
 * with a string `code` and `message`) to fail it with a code the app sees.
 */
export type AiService = (request: AiRequest) => AsyncIterable<AiStreamPart> | ReadableStream<AiStreamPart>;
export interface AiGatewayOptions {
    /** The host's endpoint, e.g. "/api/ai". It receives { model?, options } as JSON and answers with ./server's aiResponse. */
    url: string;
    /** Extra request headers, e.g. a CSRF token. */
    headers?: Record<string, string>;
    /** Defaults to "same-origin". */
    credentials?: RequestCredentials;
}
/**
 * An AiService that streams through the host's own backend: POST { model?,
 * options } to `url`, read NDJSON lines ({ part } … then { done } or
 * { error }) back. A non-2xx answer fails the call with its { error } body,
 * so a 429 from the gateway reaches the app as code "rate-limited".
 */
export declare function aiGateway({ url, headers, credentials }: AiGatewayOptions): AiService;
/** Where an embed keeps what each app spent today: one visitor's browser, per site. */
export interface SpendStore {
    get(): string | null;
    set(value: string): void;
}
/** localStorage, or memory for this page load when the browser refuses it. */
export declare function browserSpendStore(): SpendStore;
/**
 * One app's daily AI spend limit in an embed, metered like appOS's signed-out
 * shell (src/lib/ai-budget.ts): each call's token usage times the model's list
 * price (src/lib/ai-spend.ts), per UTC day. A call starts only while the app
 * is under its limit.
 */
export interface AiBudget {
    /** Throws AiError("over-limit") once the app spent its limit today. */
    check(): void;
    /** Meters one stream part (a finish part's usage); `model` prices it. */
    meter(part: AiStreamPart, model: string | undefined): void;
}
/** What an embedded app sees over its limit. */
export declare const embedOverLimitMessage: (limit: SpendLimit) => string;
export declare function aiBudget(app: string, limit: () => SpendLimit, store: SpendStore): AiBudget;
/**
 * Serves one call on the app's port, as appOS's shell does
 * (src/lib/capabilities/ai.ts): { op: "stream", options, model? } in;
 * { part } messages, then { done } or { error }, out. { op: "abort" } stops
 * it. `allowed` runs the permission check (and prompt) first, then `budget`
 * the app's spend limit. Returns a cleanup that aborts the call.
 */
export declare function serveAiPort(port: MessagePort, service: AiService | undefined, allowed: () => Promise<boolean>, budget?: AiBudget): () => void;
