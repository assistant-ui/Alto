// The "ai" capability: language models for apps (appos.ai in appos-client).
//
// The app sends AI SDK language-model call options (LanguageModelV4:
// prompt, tools, maxOutputTokens, providerOptions…) over a MessagePort and
// gets the model's stream parts back. The shell picks the provider, adds the
// credentials and makes the call; the app never sees a key. Providers are a
// registry: today the user's own Anthropic key; a hosted gateway, a local
// model or (later) an app that serves "ai" register the same way.
import { CapabilityError } from "./errors";
import { loadAiSettings } from "./settings";

/** A model the shell can call: the AI SDK's LanguageModelV4, loosely typed. */
export interface ShellModel {
  doStream(options: Record<string, unknown>): PromiseLike<{ stream: ReadableStream<Record<string, unknown>> }>;
}

export interface AiProvider {
  id: string;
  label: string;
  /** Null when it can serve calls, else why not (shown to the app). */
  unavailable(): Promise<string | null>;
  /** `hint` is the model the app asked for; a provider may map it to its own. */
  model(hint: string | undefined): Promise<ShellModel>;
}

const DEFAULT_MODEL = "claude-haiku-5-5";

const anthropic: AiProvider = {
  id: "anthropic-key",
  label: "Anthropic (your key)",
  async unavailable() {
    return (await loadAiSettings()).anthropicKey ? null : "No Anthropic key is set.";
  },
  async model(hint) {
    const key = (await loadAiSettings()).anthropicKey;
    if (!key) throw new CapabilityError("not-configured", "Set up AI in appOS Settings.");
    const { createAnthropic } = await import("@ai-sdk/anthropic");
    const provider = createAnthropic({
      apiKey: key,
      // Calls go from the shell's page straight to Anthropic.
      headers: { "anthropic-dangerous-direct-browser-access": "true" },
    });
    return provider(hint && /^claude-[a-z0-9.-]{1,60}$/.test(hint) ? hint : DEFAULT_MODEL) as unknown as ShellModel;
  },
};

/** In order of preference; the first available one serves a call. */
export const AI_PROVIDERS: AiProvider[] = [anthropic];

async function pickProvider(): Promise<AiProvider> {
  for (const p of AI_PROVIDERS) if (!(await p.unavailable())) return p;
  throw new CapabilityError("not-configured", "Set up AI in appOS Settings.");
}

/** Call options an app may set. Headers and signals stay the shell's. */
const OPTION_KEYS = [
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

const MAX_REQUEST = 4 * 1024 * 1024;

function sanitize(options: unknown): Record<string, unknown> {
  if (!options || typeof options !== "object") throw new CapabilityError("bad-request", "ai needs call options.");
  const o = options as Record<string, unknown>;
  if (!Array.isArray(o.prompt)) throw new CapabilityError("bad-request", "ai needs a prompt.");
  if (JSON.stringify(o).length > MAX_REQUEST) throw new CapabilityError("too-large", "The AI request is over 4 MB.");
  const out: Record<string, unknown> = {};
  for (const k of OPTION_KEYS) if (o[k] !== undefined) out[k] = o[k];
  // Anthropic options an app may not set: where requests go, or what they cost beyond the prompt.
  const anth = (out.providerOptions as Record<string, Record<string, unknown>> | undefined)?.anthropic;
  if (anth) {
    delete anth.container;
    delete anth.mcpServers;
  }
  return out;
}

/** Errors as plain data: the AI SDK's carry functions and responses. */
function plainError(e: unknown): { code: string; message: string } {
  if (e instanceof CapabilityError) return { code: e.code, message: e.message };
  const err = e as { statusCode?: number; message?: string; name?: string };
  if (err?.statusCode === 401) return { code: "not-configured", message: "The AI provider refused the key. Check it in appOS Settings." };
  return { code: "provider", message: String(err?.message ?? e).slice(0, 2000) };
}

function plainPart(part: Record<string, unknown>): Record<string, unknown> | undefined {
  if (part.type === "raw") return undefined;
  if (part.type === "error") return { type: "error", error: plainError(part.error) };
  return part;
}

/**
 * Serves one call on `port`: { options, model? } in; { part } messages, then
 * { done } or { error }, out. { abort } from the app stops it. `allowed`
 * runs the permission check (and prompt) first.
 */
export function serveAi(port: MessagePort, allowed: () => Promise<boolean>): () => void {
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
      if (!(await allowed())) throw new CapabilityError("denied", "AI is turned off for this app. Turn it on in appOS Settings.");
      const options = sanitize(msg.options);
      const provider = await pickProvider();
      const model = await provider.model(typeof msg.model === "string" ? msg.model : undefined);
      const { stream } = await model.doStream({ ...options, abortSignal: abort.signal });
      const reader = stream.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const p = plainPart(value);
        if (p) send({ part: p });
      }
      send({ done: true });
    } catch (err) {
      send({ error: plainError(err) });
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
