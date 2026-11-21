/** Call options an app may set. Headers and signals stay the shell's. */
export declare const AI_OPTION_KEYS: readonly ["prompt", "maxOutputTokens", "temperature", "stopSequences", "topP", "topK", "presencePenalty", "frequencyPenalty", "responseFormat", "seed", "tools", "toolChoice", "reasoning", "providerOptions"];
/** Bigger calls are refused. */
export declare const MAX_AI_REQUEST: number;
/** Stable codes an app sees on a failed AI call. */
export type AiErrorCode = "not-configured" | "denied" | "unavailable" | "bad-request" | "too-large" | "rate-limited" | "over-limit" | "provider";
/** An AI call error with a stable code, as plain data on the wire. */
export interface AiErrorData {
    code: AiErrorCode | (string & {});
    message: string;
}
export declare class AiError extends Error {
    readonly code: AiErrorData["code"];
    constructor(code: AiErrorData["code"], message: string);
}
/**
 * The options a shell passes on to its model: only AI_OPTION_KEYS, and no
 * Anthropic options that change where requests go or what they cost beyond
 * the prompt (container, mcpServers). Throws AiError ("bad-request",
 * "too-large").
 */
export declare function sanitizeAiOptions(options: unknown): Record<string, unknown>;
/** Any error as { code, message }: its own string code (an AiError, or one off the wire), else "provider". */
export declare function plainAiError(e: unknown): AiErrorData;
/** An AI SDK LanguageModelV4 stream part, loosely typed (no AI SDK import). */
export type AiStreamPart = {
    type: string;
    [key: string]: unknown;
};
/** A part as plain data: no raw chunks, errors as { code, message }. */
export declare function plainPart(part: AiStreamPart): AiStreamPart | undefined;
