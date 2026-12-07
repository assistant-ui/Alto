// A chat request to the workbench's language model service as an appOS AI call (the AI SDK's LanguageModelV4 call
// options, which appos-client's aiCall sends the shell), and the call's stream parts and errors back as the
// workbench's. The workbench hands its own shapes to the page (patches/embedder-language-model.patch): IChatMessage
// and IChatResponsePart in Code-OSS's contrib/chat/common/languageModels.ts. Free of the workbench at runtime so the
// unit tests run it.
import type {
  LanguageModelV4CallOptions,
  LanguageModelV4FunctionTool,
  LanguageModelV4Message,
  LanguageModelV4StreamPart,
  LanguageModelV4TextPart,
  LanguageModelV4ToolCallPart,
} from "@ai-sdk/provider";

/** The call as the shell takes it: signals and headers stay on this side. */
export type CallOptions = Omit<LanguageModelV4CallOptions, "abortSignal" | "headers" | "includeRawChunks">;

/** A part of a workbench chat message (IChatMessagePart), as far as this reads it. */
export type MessagePart =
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
  /** The extension's own options; `model` is a hint for the shell (the runner's AI SDK shim sends its model id). */
  modelOptions?: { model?: unknown };
  tools?: { name: string; description: string; inputSchema?: object }[];
  toolMode?: number;
}

/** A part of the workbench's response (IChatResponsePart). */
export type ResponsePart = { type: "text"; value: string } | { type: "tool_use"; toolCallId: string; name: string; parameters: object };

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
  if (!tools.length) return { prompt };
  return { prompt, tools, toolChoice: { type: options.toolMode === TOOL_MODE_REQUIRED ? "required" : "auto" } };
}

/** What a stream part adds to the workbench's response: text, a tool call, or nothing (the stream's own bookkeeping). */
export function fromStreamPart(part: LanguageModelV4StreamPart): ResponsePart | undefined {
  if (part.type === "text-delta") return { type: "text", value: part.delta };
  // The AI SDK streams a tool call's input as JSON text.
  if (part.type === "tool-call") return { type: "tool_use", toolCallId: part.toolCallId, name: part.toolName, parameters: part.input ? (JSON.parse(part.input) as object) : {} };
  return undefined;
}

/** vscode.LanguageModelError's codes; "" is none. */
export type LanguageModelErrorKind = "NotFound" | "NoPermissions" | "Blocked" | "";

const ERRORS: Record<string, [LanguageModelErrorKind, string?]> = {
  "not-configured": ["NotFound", "Set up AI in appOS Settings."],
  denied: ["NoPermissions", "appOS AI isn't allowed for this app."],
  // In appOS's words, which say when to try again, or what the spend limit is and where to change it.
  "rate-limited": ["Blocked"],
  "over-limit": ["Blocked"],
  unavailable: ["", "appOS AI isn't available here."],
  // Outside appOS and outside an embedding site: a tab of its own.
  "no-shell": ["", "appOS AI isn't available here."],
};

/** An appOS error code and message as a LanguageModelError: which kind, with a short message. */
export function languageModelError(error: { code: string; message: string }): { kind: LanguageModelErrorKind; message: string } {
  const [kind, message] = ERRORS[error.code] ?? [""];
  return { kind, message: message ?? error.message };
}

/** About four characters a token: VS Code asks to fit a prompt in the model's window, and the shell's model decides. */
export function estimateTokens(text: string | Message): number {
  const chars = typeof text === "string" ? text.length : textParts(text.content as { type: string; value?: unknown }[]).join("").length;
  return Math.ceil(chars / 4);
}
