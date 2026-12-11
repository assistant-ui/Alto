// appos-client/ai-sdk: the "ai" capability as an AI SDK language model.
//
//   import { streamText } from "ai";
//   import { apposModel } from "@assistant-ui/appos/ai-sdk";
//   const result = streamText({ model: apposModel("claude-haiku-5-5"), prompt: "Hi" });
//
// The shell that runs the app (appOS, or a site embedding it with
// @assistant-ui/appos) serves the call: it picks the provider, holds the key and
// makes the request. The app never sees a key. Its own subpath so the core
// SDK needs no AI SDK; @ai-sdk/provider is an optional peer, for types only.
import type { LanguageModelV4, LanguageModelV4Content, LanguageModelV4GenerateResult, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { CloudError, aiCall } from "./index.ts";

/**
 * A language model the shell serves. The id is a hint: the shell's provider
 * decides. Errors carry a stable `code` ("not-configured", "denied",
 * "rate-limited", "unavailable", …).
 */
export function apposModel(modelId = "default"): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: "appos",
    modelId,
    supportedUrls: {},
    async doGenerate(options) {
      // The shell streams; generateText gets the stream collected.
      const { stream } = await this.doStream(options);
      return collect(stream);
    },
    async doStream(options) {
      // Signals and headers stay on this side; the rest is the call.
      const { abortSignal, headers: _headers, includeRawChunks: _raw, ...call } = options;
      const stream = aiCall(call as Record<string, unknown>, modelId === "default" ? undefined : modelId, abortSignal);
      return { stream: stream as unknown as ReadableStream<LanguageModelV4StreamPart> };
    },
  };
}

/** Collects stream parts into one generate result. */
async function collect(stream: ReadableStream<LanguageModelV4StreamPart>): Promise<LanguageModelV4GenerateResult> {
  const content: LanguageModelV4Content[] = [];
  const open = new Map<string, { type: "text" | "reasoning"; text: string }>();
  let finish: Extract<LanguageModelV4StreamPart, { type: "finish" }> | undefined;
  let warnings: LanguageModelV4GenerateResult["warnings"] = [];
  const reader = stream.getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    const p = r.value;
    if (p.type === "text-start" || p.type === "reasoning-start") {
      const part = { type: p.type === "text-start" ? ("text" as const) : ("reasoning" as const), text: "" };
      open.set(p.type + p.id, part);
      content.push(part);
    } else if (p.type === "text-delta" || p.type === "reasoning-delta") {
      const key = (p.type === "text-delta" ? "text-start" : "reasoning-start") + p.id;
      let part = open.get(key);
      if (!part) {
        part = { type: p.type === "text-delta" ? "text" : "reasoning", text: "" };
        open.set(key, part);
        content.push(part);
      }
      part.text += p.delta;
    } else if (p.type === "stream-start") warnings = p.warnings;
    else if (p.type === "finish") finish = p;
    else if (p.type === "error") throw p.error;
    else if (p.type === "tool-call" || p.type === "tool-result" || p.type === "file" || p.type === "source") content.push(p as LanguageModelV4Content);
  }
  if (!finish) throw new CloudError("unavailable", "The model stream ended without finishing.");
  return { content, finishReason: finish.finishReason, usage: finish.usage, providerMetadata: finish.providerMetadata, warnings };
}
