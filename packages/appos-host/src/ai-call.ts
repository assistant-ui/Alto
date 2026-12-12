// The "ai" capability's call, as an app sends it: AI SDK LanguageModelV4
// call options. Shared by appOS's own shell (src/lib/capabilities/ai.ts) and
// @assistant-ui/appos (the embed's port and the gateway helper in ./server), so every
// shell lets through the same options. No imports: Node runs this file as is.

/** Call options an app may set. Headers and signals stay the shell's. */
export const AI_OPTION_KEYS = [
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
 * The options a shell passes on to its model: only AI_OPTION_KEYS, and no
 * Anthropic options that change where requests go or what they cost beyond
 * the prompt (container, mcpServers). Throws AiError ("bad-request",
 * "too-large").
 */
export function sanitizeAiOptions(options: unknown): Record<string, unknown> {
  if (!options || typeof options !== "object") throw new AiError("bad-request", "ai needs call options.");
  const o = options as Record<string, unknown>;
  if (!Array.isArray(o.prompt)) throw new AiError("bad-request", "ai needs a prompt.");
  if (JSON.stringify(o).length > MAX_AI_REQUEST) throw new AiError("too-large", "The AI request is over 4 MB.");
  const out: Record<string, unknown> = {};
  for (const k of AI_OPTION_KEYS) if (o[k] !== undefined) out[k] = o[k];
  const provider = out.providerOptions as Record<string, Record<string, unknown>> | undefined;
  if (provider?.anthropic) {
    const { container: _c, mcpServers: _m, ...rest } = provider.anthropic;
    out.providerOptions = { ...provider, anthropic: rest };
  }
  return out;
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

/** A part as plain data: no raw chunks, errors as { code, message }. */
export function plainPart(part: AiStreamPart): AiStreamPart | undefined {
  if (part.type === "raw") return undefined;
  if (part.type === "error") return { type: "error", error: plainAiError(part.error) };
  return part;
}
