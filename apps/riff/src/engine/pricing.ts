import type { LanguageModelCallUsage } from "@assistant-ui/appos";
import type { ModelCall } from "@shared/protocol.ts";

/** One model call's usage as the run log keeps it, priced by the shell (appOS's one price table, ai-spend.ts). */
export function modelCall(asked: string, usage: LanguageModelCallUsage): ModelCall {
  return {
    model: usage.model ?? asked,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    costUsd: usage.costUsd,
  };
}
