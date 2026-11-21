import type { LanguageModelV4 } from "@ai-sdk/provider";
/**
 * A language model the shell serves. The id is a hint: the shell's provider
 * decides. Errors carry a stable `code` ("not-configured", "denied",
 * "rate-limited", "unavailable", …).
 */
export declare function apposModel(modelId?: string): LanguageModelV4;
