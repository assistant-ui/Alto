// What `@ai-sdk/anthropic` and `@ai-sdk/openai` resolve to when the runner builds an extension: a model over
// VS Code's language model API, which in this app is Alto's AI (vendor "appos"), so an extension
// written for a provider and its API key runs here with neither. The model id is passed along as a hint; the host picks.
// The runner compiles this file's source into the extension, so it imports nothing but `vscode` (and types).
import type { LanguageModelV4, LanguageModelV4FinishReason, LanguageModelV4Prompt, LanguageModelV4StreamPart, LanguageModelV4Usage, SharedV4Warning } from "@ai-sdk/provider";
import * as vscode from "vscode";

const VENDOR = "appos"; // a VS Code id from before the Alto rename, as the page's language model keeps it

/** VS Code's response has no token counts. */
const USAGE: LanguageModelV4Usage = {
  inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: undefined, text: undefined, reasoning: undefined },
};

/** The codes of an answer that ended early (src/chat-request.ts), which are the AI SDK's own words for how. */
const EARLY = ["length", "interrupted", "content-filter", "other"] as const;

/**
 * The prompt's text as VS Code messages. The stable API has no system role, so system text goes first as a user
 * message. Files, reasoning and tool parts are left out, with a warning.
 */
function messagesOf(prompt: LanguageModelV4Prompt, warnings: SharedV4Warning[]): vscode.LanguageModelChatMessage[] {
  const messages: vscode.LanguageModelChatMessage[] = [];
  let dropped = false;
  for (const message of prompt) {
    if (message.role === "system") {
      messages.push(vscode.LanguageModelChatMessage.User(message.content));
      continue;
    }
    const content: readonly { type: string; text?: string }[] = message.content;
    if (content.some((part) => part.type !== "text")) dropped = true;
    const text = content.map((part) => (part.type === "text" ? part.text : "")).join("");
    if (!text) continue;
    messages.push(message.role === "assistant" ? vscode.LanguageModelChatMessage.Assistant(text) : vscode.LanguageModelChatMessage.User(text));
  }
  if (dropped) warnings.push({ type: "unsupported", feature: "non-text parts", details: "Only text reaches VS Code's language model here." });
  return messages;
}

function model(provider: string, modelId: string): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider,
    modelId,
    supportedUrls: {},
    async doStream(options) {
      const warnings: SharedV4Warning[] = options.tools?.length ? [{ type: "unsupported", feature: "tools" }] : [];
      const messages = messagesOf(options.prompt, warnings);
      const [chat] = await vscode.lm.selectChatModels({ vendor: VENDOR });
      if (!chat) throw new Error(`No "${VENDOR}" language model is available in this window.`);
      // An abort before now fires no event: stop here, as the real providers' fetch would.
      options.abortSignal?.throwIfAborted();
      const cancel = new vscode.CancellationTokenSource();
      options.abortSignal?.addEventListener("abort", () => cancel.cancel(), { once: true });
      const response = await chat.sendRequest(messages, { modelOptions: { model: modelId, maxOutputTokens: options.maxOutputTokens, finishReason: true } }, cancel.token);
      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          controller.enqueue({ type: "stream-start", warnings });
          controller.enqueue({ type: "text-start", id: "text" });
          const finish = (unified: "stop" | (typeof EARLY)[number]) => {
            controller.enqueue({ type: "text-end", id: "text" });
            controller.enqueue({ type: "finish", finishReason: { unified, raw: undefined }, usage: USAGE });
          };
          try {
            for await (const delta of response.text) controller.enqueue({ type: "text-delta", id: "text", delta });
            finish("stop");
          } catch (error) {
            const early = EARLY.find((code) => code === (error as { code?: unknown } | undefined)?.code);
            if (early) finish(early);
            else controller.enqueue({ type: "error", error });
          }
          controller.close();
        },
        cancel: () => cancel.cancel(),
      });
      return { stream };
    },
    async doGenerate(options) {
      const { stream } = await this.doStream(options);
      let text = "";
      let warnings: SharedV4Warning[] = [];
      let finishReason: LanguageModelV4FinishReason = { unified: "stop", raw: undefined };
      for await (const part of stream) {
        if (part.type === "stream-start") warnings = part.warnings;
        else if (part.type === "text-delta") text += part.delta;
        else if (part.type === "finish") finishReason = part.finishReason;
        else if (part.type === "error") throw part.error;
      }
      return { content: [{ type: "text", text }], finishReason, usage: USAGE, warnings };
    },
  };
}

/**
 * A provider shaped like the real packages': callable, and with their methods that make a text model. Their settings
 * (an API key, a base URL) mean nothing here, so the create functions take none.
 */
function provider<Method extends string>(name: string, methods: readonly Method[]) {
  const make = (modelId: string) => model(name, modelId);
  return Object.assign(make, Object.fromEntries(methods.map((method) => [method, make])) as Record<Method, typeof make>);
}

export const createAnthropic = () => provider("anthropic", ["languageModel", "chat", "messages"]);
export const createOpenAI = () => provider("openai", ["languageModel", "chat", "responses", "completion"]);
export const anthropic = createAnthropic();
export const openai = createOpenAI();
