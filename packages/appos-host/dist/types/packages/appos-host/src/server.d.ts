import { AiError, type AiErrorData } from "./ai-call";
export { AiError, type AiErrorData };
/** An AI SDK LanguageModelV4 (e.g. anthropic("claude-haiku-5-5")), loosely typed. */
export interface StreamingModel {
    doStream(options: never): PromiseLike<{
        stream: ReadableStream<unknown>;
    }>;
}
export interface AiResponseOptions {
    /** The model for this call; `hint` is the id the app asked for. */
    model: (hint: string | undefined) => StreamingModel | Promise<StreamingModel>;
    /** The request's signal: a closed connection stops the model call. */
    signal?: AbortSignal;
    /** Extra headers for the streaming response, e.g. rate-limit counters. */
    headers?: HeadersInit;
}
/** A failed call as the embed reads it: { error: { code, message } }. */
export declare function aiErrorResponse(status: number, code: AiErrorData["code"], message: string, headers?: HeadersInit): Response;
/**
 * Runs one AI call and streams it: NDJSON lines { part } …, then { done }
 * or { error }. A body that isn't a valid call answers 400 (or 413).
 */
export declare function aiResponse(body: unknown, { model, signal, headers }: AiResponseOptions): Promise<Response>;
