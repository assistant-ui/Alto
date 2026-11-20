// The "ai" service a host gives an embedded app. The app calls appos.ai (or
// apposModel() from appos-client/ai-sdk) exactly as inside appOS; each call
// reaches the host as one AiService invocation.
import { AiError, plainAiError, plainPart, sanitizeAiOptions, type AiErrorData, type AiStreamPart } from "./ai-call";

export type { AiStreamPart };

export interface AiRequest {
  /** LanguageModelV4 call options, already filtered (sanitizeAiOptions). */
  options: Record<string, unknown>;
  /** The model the app asked for: a hint the host may ignore. */
  model?: string;
  /** Aborted when the app cancels the call or the frame goes away. */
  signal: AbortSignal;
}

/**
 * Serves one AI call: yields stream parts. Throw an AiError (or anything
 * with a string `code` and `message`) to fail it with a code the app sees.
 */
export type AiService = (request: AiRequest) => AsyncIterable<AiStreamPart> | ReadableStream<AiStreamPart>;

export interface AiGatewayOptions {
  /** The host's endpoint, e.g. "/api/ai". It receives { model?, options } as JSON and answers with ./server's aiResponse. */
  url: string;
  /** Extra request headers, e.g. a CSRF token. */
  headers?: Record<string, string>;
  /** Defaults to "same-origin". */
  credentials?: RequestCredentials;
}

/**
 * An AiService that streams through the host's own backend: POST { model?,
 * options } to `url`, read NDJSON lines ({ part } … then { done } or
 * { error }) back. A non-2xx answer fails the call with its { error } body,
 * so a 429 from the gateway reaches the app as code "rate-limited".
 */
export function aiGateway({ url, headers, credentials = "same-origin" }: AiGatewayOptions): AiService {
  return async function* ({ options, model, signal }) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ model, options }),
      credentials,
      signal,
    });
    if (!res.ok || !res.body) throw await httpError(res);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      buffer += value ?? "";
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as { part?: AiStreamPart; done?: true; error?: AiErrorData };
        if (msg.error) throw new AiError(msg.error.code, msg.error.message);
        if (msg.done) return;
        if (msg.part) yield revive(msg.part);
      }
      if (done) throw new AiError("provider", "The AI gateway closed the stream early.");
    }
  };
}

async function httpError(res: Response): Promise<AiError> {
  const body = (await res.json().catch(() => undefined)) as { error?: Partial<AiErrorData> } | undefined;
  const code = body?.error?.code ?? (res.status === 429 ? "rate-limited" : "provider");
  const message = body?.error?.message ?? `The AI gateway answered ${res.status}.`;
  return new AiError(code, message);
}

/** JSON turned the response timestamp into a string; the AI SDK wants a Date. */
function revive(part: AiStreamPart): AiStreamPart {
  if (part.type === "response-metadata" && typeof part.timestamp === "string") {
    return { ...part, timestamp: new Date(part.timestamp) };
  }
  return part;
}

async function* parts(source: AsyncIterable<AiStreamPart> | ReadableStream<AiStreamPart>): AsyncIterable<AiStreamPart> {
  if (Symbol.asyncIterator in source) {
    yield* source as AsyncIterable<AiStreamPart>;
    return;
  }
  const reader = (source as ReadableStream<AiStreamPart>).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Serves one call on the app's port, as appOS's shell does
 * (src/lib/capabilities/ai.ts): { op: "stream", options, model? } in;
 * { part } messages, then { done } or { error }, out. { op: "abort" } stops
 * it. `allowed` runs the permission check (and prompt) first. Returns a
 * cleanup that aborts the call.
 */
export function serveAiPort(
  port: MessagePort,
  service: AiService | undefined,
  allowed: () => Promise<boolean>,
): () => void {
  const abort = new AbortController();
  const send = (m: unknown) => {
    try {
      port.postMessage(m);
    } catch {
      port.postMessage(JSON.parse(JSON.stringify(m)));
    }
  };
  port.onmessage = async (e: MessageEvent) => {
    const msg = e.data as { op?: string; options?: unknown; model?: unknown };
    if (msg?.op === "abort") return abort.abort();
    if (msg?.op !== "stream") return;
    try {
      if (!service) throw new AiError("unavailable", "This site doesn't offer AI to its apps.");
      if (!(await allowed())) throw new AiError("denied", "AI is turned off for this app on this site.");
      const options = sanitizeAiOptions(msg.options);
      const model = typeof msg.model === "string" ? msg.model : undefined;
      for await (const part of parts(service({ options, model, signal: abort.signal }))) {
        if (abort.signal.aborted) break;
        const p = plainPart(part);
        if (p) send({ part: p });
      }
      send({ done: true });
    } catch (err) {
      if (!abort.signal.aborted) send({ error: plainAiError(err) });
    } finally {
      port.close();
    }
  };
  port.start();
  return () => {
    abort.abort();
    port.close();
  };
}
