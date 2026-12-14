// A stand-in language model that runs in the page: it streams the last thing the user said back, word by word, and
// reports token usage the way a real model does. The host serves the "ai" capability with it so the example runs
// without an API key; a real site sends calls to its backend with aiGateway (the "AI through your backend" example).
import type { LanguageModelV4Prompt } from "@ai-sdk/provider";
import type { AiService, AiStreamPart } from "@assistant-ui/appos-host";

const tokens = (text: string) => Math.ceil(text.length / 4);

function lastUserText(prompt: LanguageModelV4Prompt): string {
  const message = prompt.findLast((m) => m.role === "user");
  if (!message) return "";
  return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

// The parts are the AI SDK's LanguageModelV4StreamPart.
export const echoModel: AiService = async function* ({ options, signal }): AsyncGenerator<AiStreamPart> {
  // The app's call options (AI SDK LanguageModelV4CallOptions), already filtered by the embed.
  const prompt = options.prompt as LanguageModelV4Prompt;
  const said = lastUserText(prompt);
  const reply = said ? `You said: “${said}”` : "Say something and I'll repeat it.";

  yield { type: "stream-start", warnings: [] };
  yield { type: "response-metadata", modelId: "echo" };
  yield { type: "text-start", id: "reply" };
  for (const word of reply.split(/(?<= )/)) {
    await wait(40, signal);
    yield { type: "text-delta", id: "reply", delta: word };
  }
  yield { type: "text-end", id: "reply" };
  yield {
    type: "finish",
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: { total: tokens(JSON.stringify(prompt)), noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: tokens(reply), text: undefined, reasoning: undefined },
    },
  };
};
