// appOS's AI Gateway: the Vercel AI Gateway's wire protocol, served with
// the calling user's own AI key (workers/cloud/ai-account.ts) and budgets. An app's server code keeps the AI
// SDK's stock gateway provider (`streamText({ model: "openai/gpt-5" })`, as
// on Vercel); its runtime sets AI_GATEWAY_API_KEY to APPOS_GATEWAY_KEY, and
// the app's outbound gateway (worker.ts, Gateway) answers requests to the
// Vercel gateway host that carry it here.
//
// What @ai-sdk/gateway (4.x) sends, and what this answers:
//   POST <base>/language-model   ai-language-model-id: <provider/model>
//                                ai-language-model-streaming: true | false
//                                body: LanguageModelV4 call options (JSON)
//   streaming: text/event-stream, one `data: <stream part>` per part
//   not streaming: the generate result as JSON
//   errors: { error: { message, type } }, type as the gateway names them
// Embedding, image and the other model kinds answer not_found.
import { createAnthropic } from "@ai-sdk/anthropic";
import { sanitizeAiOptions } from "../../packages/appos-host/src/ai-call";
import { callMeter } from "../dashboard/src/lib/ai-spend";
import { readRequestCapped } from "./bodies";

/** The host @ai-sdk/gateway calls by default (https://ai-gateway.vercel.sh/v4/ai). */
const VERCEL_GATEWAY_HOST = "ai-gateway.vercel.sh";
/**
 * The AI_GATEWAY_API_KEY appOS gives an app's server. It names no account:
 * the gateway binding already knows the app, so it is not a secret.
 */
export const APPOS_GATEWAY_KEY = "appos";
const DEFAULT_MODEL = "claude-haiku-5-5";
const MAX_OUTPUT_TOKENS = 4096;
const MAX_BODY = 4 * 1024 * 1024;

/** "anthropic/claude-…" picks that Claude model (dots as dashes); any other id is a hint for the default. */
function modelFor(id: string | null): string {
  const m = /^anthropic\/(claude-[a-z0-9.-]{1,60})$/.exec(id ?? "");
  return m ? m[1].replace(/\./g, "-") : DEFAULT_MODEL;
}

/** A request for appOS's gateway: the Vercel gateway host with appOS's key. */
export function isApposGatewayCall(request: Request): boolean {
  const url = new URL(request.url);
  return url.hostname === VERCEL_GATEWAY_HOST && request.headers.get("authorization") === `Bearer ${APPOS_GATEWAY_KEY}`;
}

type ErrorType =
  | "invalid_request_error"
  | "rate_limit_exceeded"
  | "not_found"
  | "internal_server_error"
  | "failed_dependency";

export function gatewayError(status: number, type: ErrorType, message: string): Response {
  return Response.json({ error: { message, type } }, { status, headers: { "cache-control": "no-store" } });
}

function plain(e: unknown): { message: string; status?: number } {
  const err = e as { message?: unknown; statusCode?: unknown } | undefined;
  return {
    message: String(err?.message ?? e).slice(0, 2000),
    status: typeof err?.statusCode === "number" ? err.statusCode : undefined,
  };
}

/** Why a call is refused, as the gateway answers it. `code` is appOS's (the shell reads it). */
export interface Refusal {
  status: number;
  type: ErrorType;
  code: string;
  message: string;
}

export interface CallBudget {
  /**
   * Runs once the request parses: the provider key to call with, the call holding `held` micro-dollars against the
   * app's limit till it ends (callMeter's held), or why not.
   */
  authorize(held: number): Promise<{ apiKey: string } | Refusal>;
  /** Once an authorized call ends, however it ends: what it cost in micro-dollars (workers/dashboard/src/lib/ai-spend.ts). */
  end(micros: number): Promise<void>;
}

const refusalResponse = (r: Refusal) =>
  Response.json({ error: { message: r.message, type: r.type, code: r.code } }, { status: r.status, headers: { "cache-control": "no-store" } });

/** Answers one request to the gateway protocol. */
export async function gatewayResponse(request: Request, opts: CallBudget): Promise<Response> {
  const url = new URL(request.url);
  if (!/^\/v\d+\/ai\/language-model$/.test(url.pathname)) {
    return gatewayError(404, "not_found", `appOS's AI gateway serves language models only, not ${url.pathname}.`);
  }
  if (request.method !== "POST") return gatewayError(404, "not_found", "POST a language model call.");
  // Read only up to the cap, declared length or not.
  const bytes = await readRequestCapped(request, MAX_BODY);
  if (!bytes) return gatewayError(413, "invalid_request_error", "The AI request is over 4 MB.");
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) {
    return gatewayError(400, "invalid_request_error", plain(e).message);
  }
  return modelCall(
    { modelId: request.headers.get("ai-language-model-id"), streaming: request.headers.get("ai-language-model-streaming") === "true", options: raw, signal: request.signal },
    opts,
  );
}

/**
 * One model call in the gateway's wire format: SSE stream parts, or the
 * generate result as JSON. The shell's own AI calls (ShellEntry /ai/call)
 * use it too, streaming.
 */
export async function modelCall(
  call: { modelId: string | null; streaming: boolean; options: unknown; signal?: AbortSignal },
  budget: CallBudget,
): Promise<Response> {
  let options: Record<string, unknown>;
  try {
    options = sanitizeAiOptions(call.options);
  } catch (e) {
    return gatewayError(400, "invalid_request_error", plain(e).message);
  }
  const modelId = modelFor(call.modelId);
  const asked = Number(options.maxOutputTokens);
  options.maxOutputTokens = Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_OUTPUT_TOKENS) : MAX_OUTPUT_TOKENS;
  const meter = callMeter(options);
  const auth = await budget.authorize(meter.held(modelId));
  if (!("apiKey" in auth)) return refusalResponse(auth);
  // Charged once, however the call ends: its usage, or for one stopped or cut off, what it sent and streamed (the
  // provider bills those either way). Nothing for a call the provider refused before answering.
  let ended = false;
  const end = (micros: number) => {
    if (ended) return;
    ended = true;
    return budget.end(micros).catch(() => {});
  };

  const model = createAnthropic({ apiKey: auth.apiKey })(modelId);
  const opts = { ...options, abortSignal: call.signal } as Parameters<typeof model.doStream>[0];
  try {
    if (!call.streaming) {
      const { content, finishReason, usage, providerMetadata, warnings, response } = await model.doGenerate(opts);
      // Priced by the meter as a stream is: at the model that answered, a fallback's attempt by attempt.
      if (response?.modelId) meter.part({ type: "response-metadata", modelId: response.modelId });
      for (const part of content) if (part.type === "custom") meter.part(part);
      meter.part({ type: "finish", usage, providerMetadata });
      await end(meter.cost(modelId));
      return Response.json({ content, finishReason, usage, providerMetadata, warnings }, { headers: { "cache-control": "no-store" } });
    }
    const { stream } = await model.doStream(opts);
    const enc = new TextEncoder();
    const reader = stream.getReader();
    // Pulled by hand, not piped: a reader that goes away cancels this stream, and the call is still charged.
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        for (;;) {
          let next: ReadableStreamReadResult<{ type: string; error?: unknown; usage?: unknown }>;
          try {
            next = await reader.read();
          } catch (e) {
            await end(meter.cost(modelId));
            controller.error(e);
            return;
          }
          if (next.done) {
            await end(meter.cost(modelId));
            controller.close();
            return;
          }
          const part = next.value;
          meter.part(part);
          if (part.type === "raw") continue;
          const out = part.type === "error" ? { type: "error", error: plain(part.error).message } : part;
          controller.enqueue(enc.encode(`data: ${JSON.stringify(out)}\n\n`));
          return;
        }
      },
      async cancel(reason) {
        await end(meter.cost(modelId));
        await reader.cancel(reason).catch(() => {});
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  } catch (e) {
    // Stopped after it went out: the provider may have billed it.
    await end(call.signal?.aborted ? meter.cost(modelId) : 0);
    const { message, status } = plain(e);
    if (status === 401) return refusalResponse({ status: 403, type: "invalid_request_error", code: "bad-key", message: "Anthropic refused the AI key saved in appOS Settings." });
    if (status === 429) return gatewayError(429, "rate_limit_exceeded", message);
    if (status === 400) return gatewayError(400, "invalid_request_error", message);
    return gatewayError(502, "internal_server_error", message);
  }
}
