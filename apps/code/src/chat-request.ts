// A chat request to the workbench's language model service as an Alto AI call (the AI SDK's LanguageModelV4 call
// options, which @alto-os/sdk's aiCall sends the shell), and the call's stream parts and errors back as the
// workbench's. The workbench hands its own shapes to the page (patches/embedder-language-model.patch): IChatMessage
// and IChatResponsePart in Code-OSS's contrib/chat/common/languageModels.ts.
import type {
  LanguageModelV4CallOptions,
  LanguageModelV4FinishReason,
  LanguageModelV4FunctionTool,
  LanguageModelV4Message,
  LanguageModelV4StreamPart,
  LanguageModelV4TextPart,
  LanguageModelV4ToolCallPart,
} from "@ai-sdk/provider";

/** The call as the shell takes it: signals and headers stay on this side. */
export type CallOptions = Omit<LanguageModelV4CallOptions, "abortSignal" | "headers" | "includeRawChunks">;

/** A part of a workbench chat message (IChatMessagePart), as far as this reads it. */
type MessagePart =
  | { type: "text"; value: string }
  | { type: "tool_use"; toolCallId: string; name: string; parameters: unknown }
  | { type: "tool_result"; toolCallId: string; value: { type: string; value?: unknown }[]; isError?: boolean }
  | { type: "image_url" | "data" | "thinking" };

/** A workbench chat message (IChatMessage). */
export interface Message {
  role: number;
  content: MessagePart[];
}

/** The request options the extension host passes through (vscode.LanguageModelChatRequestOptions). */
export interface RequestOptions {
  /**
   * The extension's own options; `model` is a hint for the shell (the runner's AI SDK shim sends its model id), and
   * `maxOutputTokens` the most it asks the answer to be. `finishReason`: the shim's, which hears of an answer that ended early (fromStreamPart).
   */
  modelOptions?: { model?: unknown; maxOutputTokens?: unknown; finishReason?: unknown };
  tools?: { name: string; description: string; inputSchema?: object }[];
  toolMode?: number;
}

/** A part of the workbench's response (IChatResponsePart). */
type ResponsePart = { type: "text"; value: string } | { type: "tool_use"; toolCallId: string; name: string; parameters: object };

/** ChatMessageRole's values. */
const SYSTEM = 0;
const ASSISTANT = 2;
/** vscode.LanguageModelChatToolMode.Required. */
const TOOL_MODE_REQUIRED = 2;

/** A text part's text; a prompt-tsx part's value as JSON. */
const textOf = (part: { value?: unknown }) => (typeof part.value === "string" ? part.value : JSON.stringify(part.value));
const textParts = (parts: readonly { type: string; value?: unknown }[]) => parts.filter((p) => p.type === "text" || p.type === "prompt_tsx").map(textOf);

/**
 * The workbench's messages and options as the call. Text and tool calls keep their place; tool results, which VS Code
 * puts in a user message, become the tool message the AI SDK expects before it, named after their call. Images, data
 * and thinking are left out: the model takes text only.
 */
export function toCallOptions(messages: readonly Message[], options: RequestOptions): CallOptions {
  const toolNames = new Map<string, string>();
  const prompt: LanguageModelV4Message[] = [];
  for (const { role, content } of messages) {
    if (role === SYSTEM) {
      prompt.push({ role: "system", content: textParts(content).join("") });
      continue;
    }
    if (role === ASSISTANT) {
      prompt.push({
        role: "assistant",
        content: content.flatMap((part): (LanguageModelV4TextPart | LanguageModelV4ToolCallPart)[] => {
          if (part.type === "tool_use") {
            toolNames.set(part.toolCallId, part.name);
            return [{ type: "tool-call", toolCallId: part.toolCallId, toolName: part.name, input: part.parameters }];
          }
          return part.type === "text" ? [{ type: "text", text: part.value }] : [];
        }),
      });
      continue;
    }
    const results = content.flatMap((part) =>
      part.type === "tool_result"
        ? [{ type: "tool-result" as const, toolCallId: part.toolCallId, toolName: toolNames.get(part.toolCallId) ?? "", output: { type: "text" as const, value: textParts(part.value).join("") } }]
        : [],
    );
    if (results.length) prompt.push({ role: "tool", content: results });
    const text = content.flatMap((part) => (part.type === "text" ? [{ type: "text" as const, text: part.value }] : []));
    if (text.length) prompt.push({ role: "user", content: text });
  }
  const tools = (options.tools ?? []).map(
    (tool): LanguageModelV4FunctionTool => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      inputSchema: (tool.inputSchema ?? { type: "object", properties: {} }) as LanguageModelV4FunctionTool["inputSchema"],
    }),
  );
  const most = options.modelOptions?.maxOutputTokens;
  const call = { prompt, ...(typeof most === "number" && { maxOutputTokens: most }) };
  if (!tools.length) return call;
  return { ...call, tools, toolChoice: { type: options.toolMode === TOOL_MODE_REQUIRED ? "required" : "auto" } };
}

/** The error an answer ends with where it ended early, for a call that asks: its code is the AI SDK's word for how. */
export const endedEarly = (code: LanguageModelV4FinishReason["unified"]) => Object.assign(new Error("The answer ended before it was whole."), { code });

/**
 * What a stream part adds to the workbench's response: text, a tool call, or nothing (the stream's own bookkeeping).
 * VS Code's response can't say that the answer ended before it was whole but by an error, which `ends` asks for.
 */
export function fromStreamPart(part: LanguageModelV4StreamPart, ends = false): ResponsePart | undefined {
  if (part.type === "text-delta") return { type: "text", value: part.delta };
  // The AI SDK streams a tool call's input as JSON text.
  if (part.type === "tool-call") return { type: "tool_use", toolCallId: part.toolCallId, name: part.toolName, parameters: part.input ? (JSON.parse(part.input) as object) : {} };
  if (ends && part.type === "finish" && part.finishReason.unified !== "stop" && part.finishReason.unified !== "tool-calls") throw endedEarly(part.finishReason.unified);
  return undefined;
}

/** vscode.LanguageModelError's codes, and the AI SDK's for an answer that ended early (endedEarly), but for its "error", which stays one; "" is none. */
type LanguageModelErrorKind = "NotFound" | "NoPermissions" | "Blocked" | "length" | "interrupted" | "content-filter" | "other" | "";

const ERRORS: Record<string, [LanguageModelErrorKind, string?]> = {
  "not-configured": ["NotFound", "Set up AI in Alto Settings."],
  // In Alto's words, which say where to turn AI on, when to try again, or what the spend limit is and where to change it.
  denied: ["NoPermissions"],
  "rate-limited": ["Blocked"],
  "over-limit": ["Blocked"],
  length: ["length"],
  interrupted: ["interrupted"],
  "content-filter": ["content-filter"],
  other: ["other"],
  unavailable: ["", "Alto AI isn't available here."],
  // Outside Alto and outside an embedding site: a tab of its own.
  "no-shell": ["", "Alto AI isn't available here."],
};

/** An Alto error code and message as a LanguageModelError: which kind, with a short message. */
export function languageModelError(error: { code: string; message: string }): { kind: LanguageModelErrorKind; message: string } {
  const [kind, message] = ERRORS[error.code] ?? [""];
  return { kind, message: message ?? error.message };
}

/** About four characters a token: VS Code asks to fit a prompt in the model's window, and the shell's model decides. */
export function estimateTokens(text: string | Message): number {
  const chars = typeof text === "string" ? text.length : textParts(text.content as { type: string; value?: unknown }[]).join("").length;
  return Math.ceil(chars / 4);
}
