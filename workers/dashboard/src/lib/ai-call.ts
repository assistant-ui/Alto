// The "ai" capability's call, as an app sends it: AI SDK LanguageModelV4
// call options. Shared by Alto's own shell (workers/dashboard/src/runtime/capabilities/ai.ts) and
// @alto-os/shell (the embed's port and the gateway helper in ./server), so every
// shell lets through the same options. No imports: Node runs this file as is.

/** Call options an app may set. Headers and signals stay the shell's. */
const AI_OPTION_KEYS = [
  "prompt",
  "maxOutputTokens",
  "temperature",
  "stopSequences",
  "topP",
  "topK",
  "presencePenalty",
  "frequencyPenalty",
  "responseFormat",
  "seed",
  "tools",
  "toolChoice",
  "reasoning",
  "providerOptions",
] as const;

/** Bigger calls are refused. */
export const MAX_AI_REQUEST = 4 * 1024 * 1024;

/** Stable codes an app sees on a failed AI call. */
export type AiErrorCode =
  | "not-configured"
  | "denied"
  | "unavailable"
  | "bad-request"
  | "too-large"
  | "rate-limited"
  | "over-limit"
  | "provider";

/** An AI call error with a stable code, as plain data on the wire. */
export interface AiErrorData {
  code: AiErrorCode | (string & {});
  message: string;
}

export class AiError extends Error {
  readonly code: AiErrorData["code"];
  constructor(code: AiErrorData["code"], message: string) {
    super(message);
    this.name = "AiError";
    this.code = code;
  }
}

/**
 * The Anthropic options an app may set: how the model thinks, caches and answers. Nothing that changes where requests
 * go, which model or tier serves them, or what they cost beyond the tokens a shell meters (speed, serviceTier,
 * anthropicBeta, container, mcpServers, a fallback the app picks).
 */
const ANTHROPIC_OPTION_KEYS = ["thinking", "effort", "cacheControl", "sendReasoning", "structuredOutputMode", "disableParallelToolUse", "toolStreaming", "contextManagement"];

/**
 * The Anthropic options a prompt's messages and parts may carry: caching, and what replays the model's own earlier
 * output (thinking signatures, citations, compaction). Not toolChanges, which adds tools the provider runs, nor a
 * container upload, a code-execution caller or an MCP server.
 */
const PROMPT_OPTION_KEYS = ["cacheControl", "cache_control", "signature", "redactedData", "citations", "title", "context", "effort", "clearAt", "toolsetName"];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function promptOptions(v: unknown): Record<string, unknown> | undefined {
  const a = isObject(v) ? v.anthropic : undefined;
  if (!isObject(a)) return undefined;
  const kept: Record<string, unknown> = {};
  for (const k of PROMPT_OPTION_KEYS) if (a[k] !== undefined) kept[k] = a[k];
  if (a.type === "compaction") kept.type = a.type;
  return Object.keys(kept).length ? { anthropic: kept } : undefined;
}

/** A message, part or tool output item with only promptOptions' providerOptions. */
function withPromptOptions(v: Record<string, unknown>): Record<string, unknown> {
  const { providerOptions, ...rest } = v;
  const kept = promptOptions(providerOptions);
  return kept ? { ...rest, providerOptions: kept } : rest;
}

/**
 * A file inline only: a URL or provider reference has the provider fetch it, from the network or the user's account. Its
 * bytes may come as the base64 alone, as alto.LanguageModel sent a picture before SDK 0.0.6, whose bundles are still
 * installed: they are given the shape the provider reads. (Text that isn't base64, an address say, is refused.)
 */
function inlineFile(v: Record<string, unknown>) {
  if (typeof v.data === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(v.data)) v.data = { type: "data", data: v.data };
  const t = isObject(v.data) ? v.data.type : undefined;
  if (t !== "data" && t !== "text") throw new AiError("bad-request", "ai takes files inline (data or text), not by URL or provider reference.");
}

/**
 * The prompt as the provider may read it: every message, part and tool output item with promptOptions only; files
 * inline only; no provider-specific (custom) parts, such as a server-side fallback to another model.
 */
function sanitizePrompt(prompt: unknown[]): unknown[] {
  return prompt.map((m) => {
    if (!isObject(m)) throw new AiError("bad-request", "ai's prompt is a list of messages.");
    const message = withPromptOptions(m);
    if (!Array.isArray(message.content)) return message;
    message.content = message.content
      .filter((p) => !(isObject(p) && p.type === "custom"))
      .map((p) => {
        if (!isObject(p)) throw new AiError("bad-request", "A message's content is a list of parts.");
        const part = withPromptOptions(p);
        if (part.type === "file") inlineFile(part);
        // Any part's output, whatever its type: a tool result's today, a new part type's tomorrow.
        const output = part.output;
        if (isObject(output) && output.type === "content" && Array.isArray(output.value)) {
          part.output = {
            ...output,
            value: output.value.map((item) => {
              if (!isObject(item)) return item;
              if (item.type === "file") inlineFile(item);
              return withPromptOptions(item);
            }),
          };
        }
        return part;
      });
    return message;
  });
}

/**
 * The options a shell passes on to its model: only AI_OPTION_KEYS; tools the app runs itself (type "function"), never
 * ones the provider runs, which are billed apart from tokens and reach the network; providerOptions only for
 * Anthropic, only ANTHROPIC_OPTION_KEYS and the provider's default fallbacks; and the prompt as sanitizePrompt leaves it.
 * Throws AiError ("bad-request", "too-large").
 */
export function sanitizeAiOptions(options: unknown): Record<string, unknown> {
  if (!options || typeof options !== "object") throw new AiError("bad-request", "ai needs call options.");
  const o = options as Record<string, unknown>;
  if (!Array.isArray(o.prompt)) throw new AiError("bad-request", "ai needs a prompt.");
  if (JSON.stringify(o).length > MAX_AI_REQUEST) throw new AiError("too-large", "The AI request is over 4 MB.");
  const out: Record<string, unknown> = {};
  for (const k of AI_OPTION_KEYS) if (o[k] !== undefined) out[k] = o[k];
  out.prompt = sanitizePrompt(o.prompt as unknown[]);
  if (out.tools !== undefined) {
    if (!Array.isArray(out.tools)) throw new AiError("bad-request", "ai's tools are a list.");
    out.tools = out.tools.filter((t) => (t as { type?: unknown } | null)?.type === "function");
  }
  const anthropic = (out.providerOptions as { anthropic?: unknown } | undefined)?.anthropic as Record<string, unknown> | undefined;
  delete out.providerOptions;
  const kept: Record<string, unknown> = {};
  if (anthropic && typeof anthropic === "object") {
    for (const k of ANTHROPIC_OPTION_KEYS) if (anthropic[k] !== undefined) kept[k] = anthropic[k];
    if (anthropic.fallbacks === "default") kept.fallbacks = "default";
  }
  // Every call is cached (Anthropic's automatic prompt caching), unless the app placed its own breakpoints: a
  // conversation sent whole each turn then reads what it sent before from the cache.
  if (kept.cacheControl === undefined && !/"cache_?[cC]ontrol"/.test(JSON.stringify([out.prompt, out.tools]))) {
    kept.cacheControl = { type: "ephemeral" };
  }
  out.providerOptions = { anthropic: kept };
  return out;
}

/**
 * Alto's own shells call Anthropic with its server-side refusal fallback on the models that have one (all but Haiku):
 * a refused call is answered by the fallback model instead. An app's own choice stays.
 */
export function withRefusalFallback(options: Record<string, unknown>, modelId: string): Record<string, unknown> {
  const anthropic = ((options.providerOptions as { anthropic?: Record<string, unknown> } | undefined)?.anthropic ?? {}) as Record<string, unknown>;
  if (anthropic.fallbacks === undefined && !/haiku/.test(modelId)) options.providerOptions = { ...(options.providerOptions as object), anthropic: { ...anthropic, fallbacks: "default" } };
  return options;
}

/** Any error as { code, message }: its own string code (an AiError, or one off the wire), else "provider". */
export function plainAiError(e: unknown): AiErrorData {
  const err = e as { code?: unknown; message?: unknown } | undefined;
  if (typeof err?.code === "string" && typeof err.message === "string") {
    return { code: err.code, message: err.message.slice(0, 2000) };
  }
  return { code: "provider", message: String(err?.message ?? e).slice(0, 2000) };
}

/** An AI SDK LanguageModelV4 stream part, loosely typed (no AI SDK import). */
export type AiStreamPart = { type: string; [key: string]: unknown };

/** A part as plain data: no raw chunks, errors as { code, message } (`plainError`: a shell's own codes). */
export function plainPart(part: AiStreamPart, plainError: (e: unknown) => AiErrorData = plainAiError): AiStreamPart | undefined {
  if (part.type === "raw") return undefined;
  if (part.type === "error") return { type: "error", error: plainError(part.error) };
  return part;
}

/** Posts on an app's AI port; a message the port can't clone (a part carrying a class) goes as its JSON copy. */
export function portSender(port: MessagePort): (m: unknown) => void {
  return (m) => {
    try {
      port.postMessage(m);
    } catch {
      port.postMessage(JSON.parse(JSON.stringify(m)));
    }
  };
}
