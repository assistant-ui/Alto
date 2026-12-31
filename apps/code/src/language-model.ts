// Alto's AI as the workbench's language model: vendor "appos", one model, "Alto" (id "appos"), so any extension gets
// it with vscode.lm.selectChatModels({ vendor: "appos" }). The workbench serves it from this page
// (patches/embedder-language-model.patch, `languageModelProvider` in the workbench's options) and asks before each
// extension's first request. Nothing of it enters the extension host, where every extension shares one realm.
// "appos" in these VS Code ids is the name from before the Alto rename: extensions select the vendor by it, so it stays.
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { aiCall } from "@alto-os/sdk";
import { MAX_OUTPUT_TOKENS } from "../../../packages/ai/src/output";
import { EXTENSION_ID } from "./options/store-port";
import { type CallOptions, endedEarly, estimateTokens, fromStreamPart, languageModelError, type Message, type RequestOptions, toCallOptions } from "./chat-request";

/**
 * An Alto AI call's stream parts. An Alto error ends it, thrown with its code. `model` is the extension's hint
 * (`modelOptions.model`, "claude-opus-5-5"), which the shell's provider takes when it serves that model.
 */
export type Call = (options: CallOptions, signal: AbortSignal, model?: string) => AsyncIterable<LanguageModelV4StreamPart>;

/** The shell's AI, from this page (@alto-os/sdk's aiCall). Aborting, or leaving early, cancels the call. */
export const shellCall: Call = async function* (options, signal, model) {
  if (signal.aborted) return;
  const reader = aiCall(options as unknown as Record<string, unknown>, model).getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      if (r.value.type === "error") throw r.value.error;
      yield r.value as unknown as LanguageModelV4StreamPart;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
};

const MODEL = {
  id: "appos",
  name: "Alto",
  family: "appos",
  version: "1",
  // The shell's provider picks the model; these are what its default (a Claude model) takes, and the most the cloud lets
  // a call ask for.
  maxInputTokens: 200_000,
  maxOutputTokens: MAX_OUTPUT_TOKENS,
  toolCalling: true,
};

/** An Alto error as the error the extension host turns into a vscode.LanguageModelError. */
function toLanguageModelError(error: unknown): Error {
  const code = (error as { code?: unknown })?.code;
  const { kind, message } = languageModelError({ code: typeof code === "string" ? code : "error", message: error instanceof Error ? error.message : String(error) });
  return Object.assign(new Error(message), { name: "LanguageModelError", code: kind });
}

/** The workbench's `languageModelProvider`, which makes each request with `call`. */
export function languageModelProvider(call: Call) {
  return {
    vendor: "appos",
    extensionId: EXTENSION_ID,
    label: "Alto",
    models: [MODEL],
    async sendChatRequest(_modelId: string, messages: readonly unknown[], options: unknown, signal: AbortSignal) {
      const request = (options ?? {}) as RequestOptions;
      const model = request.modelOptions?.model;
      const parts = call(toCallOptions(messages as Message[], request), signal, typeof model === "string" ? model : undefined);
      let settle!: { resolve(): void; reject(error: unknown): void };
      const result = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
      // The workbench hears the error from the stream as well.
      result.catch(() => {});
      async function* stream() {
        const ends = request.modelOptions?.finishReason === true;
        let finished = false;
        try {
          for await (const part of parts) {
            finished ||= part.type === "finish";
            const response = fromStreamPart(part, ends);
            if (response) yield response;
          }
          if (ends && !finished && !signal.aborted) throw endedEarly("interrupted");
          settle.resolve();
        } catch (error) {
          const failure = toLanguageModelError(error);
          settle.reject(failure);
          throw failure;
        }
      }
      return { stream: stream(), result };
    },
    provideTokenCount: async (_modelId: string, message: unknown) => estimateTokens(message as string | Message),
  };
}
