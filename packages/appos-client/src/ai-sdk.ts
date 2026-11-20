// appos-client/ai-sdk: the "ai" capability as an AI SDK language model.
//
//   import { streamText } from "ai";
//   import { apposModel } from "appos-client/ai-sdk";
//   const result = streamText({ model: apposModel("claude-haiku-5-5"), prompt: "Hi" });
//
// The shell that runs the app (appOS, or a site embedding it with
// appos-host) serves the call: it picks the provider, holds the key and
// makes the request. The app never sees a key. Its own subpath so the core
// SDK needs no AI SDK; @ai-sdk/provider is an optional peer, for types only.
import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { CloudError, aiCall } from "./index";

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
    async doGenerate() {
      throw new CloudError("unsupported", "appOS models stream: use streamText.");
    },
    async doStream(options) {
      // Signals and headers stay on this side; the rest is the call.
      const { abortSignal, headers: _headers, includeRawChunks: _raw, ...call } = options;
      const stream = aiCall(call as Record<string, unknown>, modelId === "default" ? undefined : modelId, abortSignal);
      return { stream: stream as unknown as ReadableStream<LanguageModelV4StreamPart> };
    },
  };
}
