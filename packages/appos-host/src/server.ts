// @assistant-ui/appos-host/server: the host backend's end of aiGateway(), and readErrorReports for the end of the embed's
// forwardErrors. aiResponse takes the JSON
// body the embed posts ({ model?, options }), calls the host's model and
// streams NDJSON back. Web Request/Response types, so it runs in Node,
// Workers, Deno or Bun; rate limiting and auth stay the host's.
//
//   import { aiResponse, aiErrorResponse } from "@assistant-ui/appos-host/server";
//   import { createAnthropic } from "@ai-sdk/anthropic";
//   const anthropic = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
//   return aiResponse(await request.json(), { model: () => anthropic("claude-haiku-5-5"), signal: request.signal });
//
// Imports carry .ts so Node can run this file with type stripping.
import { AiError, plainAiError, plainPart, sanitizeAiOptions, type AiErrorData, type AiStreamPart } from "../../../workers/dashboard/src/lib/ai-call.ts";

export { AiError, type AiErrorData };
/**
 * The `reports` of a body `forwardErrors` sent (embed.ts), checked: undefined unless it holds at most 20; of those,
 * only the well-formed ones. The body's `app` is the app's id (its DID, or an unsigned bundle's URL).
 */
export { readErrorReports, type ErrorReport } from "../../../workers/dashboard/src/lib/error-reports.ts";

/** An AI SDK LanguageModelV4 (e.g. anthropic("claude-haiku-5-5")), loosely typed. */
export interface StreamingModel {
  doStream(options: never): PromiseLike<{ stream: ReadableStream<unknown> }>;
}

export interface AiResponseOptions {
  /** The model for this call; `hint` is the id the app asked for. */
  model: (hint: string | undefined) => StreamingModel | Promise<StreamingModel>;
  /** The request's signal: a closed connection stops the model call. */
  signal?: AbortSignal;
  /** Extra headers for the streaming response, e.g. rate-limit counters. */
  headers?: HeadersInit;
}

/** A failed call as the embed reads it: { error: { code, message } }. */
export function aiErrorResponse(status: number, code: AiErrorData["code"], message: string, headers?: HeadersInit): Response {
  const h = new Headers(headers);
  h.set("content-type", "application/json");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify({ error: { code, message } }), { status, headers: h });
}

/**
 * Runs one AI call and streams it: NDJSON lines { part } …, then { done }
 * or { error }. A body that isn't a valid call answers 400 (or 413).
 */
export async function aiResponse(body: unknown, { model, signal, headers }: AiResponseOptions): Promise<Response> {
  const b = body as { model?: unknown; options?: unknown } | undefined;
  let options: Record<string, unknown>;
  try {
    options = sanitizeAiOptions(b?.options);
  } catch (e) {
    const err = plainAiError(e);
    return aiErrorResponse(err.code === "too-large" ? 413 : 400, err.code, err.message);
  }
  const hint = typeof b?.model === "string" ? b.model : undefined;
  const encoder = new TextEncoder();
  const line = (m: unknown) => encoder.encode(`${JSON.stringify(m)}\n`);
  const abort = new AbortController();
  if (signal?.aborted) abort.abort();
  else signal?.addEventListener("abort", () => abort.abort(), { once: true });
  let reader: ReadableStreamDefaultReader<unknown> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!reader) {
          const m = await model(hint);
          const { stream: parts } = await m.doStream({ ...options, abortSignal: abort.signal } as never);
          reader = parts.getReader();
        }
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            controller.enqueue(line({ done: true }));
            controller.close();
            return;
          }
          const p = plainPart(value as AiStreamPart);
          if (p) {
            controller.enqueue(line({ part: p }));
            return;
          }
        }
      } catch (e) {
        controller.enqueue(line({ error: plainAiError(e) }));
        controller.close();
      }
    },
    cancel() {
      abort.abort();
      void reader?.cancel().catch(() => {});
    },
  });
  const h = new Headers(headers);
  h.set("content-type", "application/x-ndjson; charset=utf-8");
  h.set("cache-control", "no-store");
  h.set("x-content-type-options", "nosniff");
  return new Response(stream, { status: 200, headers: h });
}
