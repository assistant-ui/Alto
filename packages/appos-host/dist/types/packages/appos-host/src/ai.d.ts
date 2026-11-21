import { type AiStreamPart } from "./ai-call";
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
/**
 * Serves one call on the app's port, as appOS's shell does
 * (src/lib/capabilities/ai.ts): { op: "stream", options, model? } in;
 * { part } messages, then { done } or { error }, out. { op: "abort" } stops
 * it. `allowed` runs the permission check (and prompt) first. Returns a
 * cleanup that aborts the call.
 */
export declare function serveAiPort(port: MessagePort, service: AiService | undefined, allowed: () => Promise<boolean>): () => void;
