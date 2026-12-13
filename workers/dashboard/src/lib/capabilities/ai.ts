// The "ai" capability: language models for apps (appos.LanguageModel and apposModel in appos-client).
//
// The app sends AI SDK language-model call options (LanguageModelV4:
// prompt, tools, maxOutputTokens, providerOptions…) over a MessagePort and
// gets the model's stream parts back. The shell picks the provider, adds the
// credentials and makes the call; the app never sees a key. Providers are a
// registry: today the user's own Anthropic key; a hosted gateway, a local
// model or (later) an app that serves "ai" register the same way.
//
// Signed in, the account serves every call (src/lib/ai-account.ts): the
// cloud holds the key, enforces each app's daily spend limit and meters it.
// Signed out, the shell calls with the key on this device and meters here
// (src/lib/ai-budget.ts), against the same limits and prices.
import { CapabilityError } from "./errors";
import { loadAiSettings } from "./settings";
import { loadAccount } from "../cloud";
import { cloudModel } from "../ai-account";
import { addLocalSpend, limitOf, localSpent } from "../ai-budget";
import { callMeter, holdSpend, limitMicros, overLimitMessage, withCost } from "../ai-spend";
// The same option rules as every @assistant-ui/appos-host shell.
import { AiError, sanitizeAiOptions } from "../../../../../packages/appos-host/src/ai-call";

/** A model the shell can call: the AI SDK's LanguageModelV4, loosely typed. */
export interface ShellModel {
  /** The provider's model id, for pricing. */
  modelId?: string;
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

/** Errors as plain data: the AI SDK's carry functions and responses. */
function plainError(e: unknown): { code: string; message: string } {
  if (e instanceof CapabilityError || e instanceof AiError) return { code: e.code, message: e.message };
  const err = e as { statusCode?: number; message?: string; name?: string };
  if (err?.statusCode === 401) return { code: "not-configured", message: "The AI provider refused the key. Check it in appOS Settings." };
  return { code: "provider", message: String(err?.message ?? e).slice(0, 2000) };
}

function plainPart(part: Record<string, unknown>): Record<string, unknown> | undefined {
  if (part.type === "raw") return undefined;
  if (part.type === "error") return { type: "error", error: plainError(part.error) };
  return part;
}

export interface AiHooks {
  /** The permission check (and prompt). */
  allowed: () => Promise<boolean>;
  /** No key: the shell offers Settings. */
  onNotConfigured?: () => void;
  /** Over the app's limit: the shell offers to raise it. */
  onOverLimit?: () => void;
  /** Keeps the calling tab awake while a stream is running. */
  hold?: () => () => void;
}

/**
 * A model for this app's call: the account's when signed in, else this device's key, with the call's end, which
 * charges what it cost (`answered`: the provider may have billed it): the meter's cost, at the model that answered
 * (a fallback's too) once the stream named one, as the app is told (withCost). Signed out, a call starts only while the app is
 * under its limit, counting what its running calls hold.
 */
async function modelFor(
  did: string,
  hint: string | undefined,
  meter: ReturnType<typeof callMeter>,
): Promise<{ model: ShellModel; end?: (answered: boolean) => void }> {
  if ((await loadAccount()).status === "signed-in") return { model: cloudModel(did, hint) };
  const limit = await limitOf(did);
  const model = await (await pickProvider()).model(hint);
  const id = model.modelId ?? DEFAULT_MODEL;
  const spent = await localSpent(did);
  // From the read to the hold, nothing awaits: two calls can't both pass on the same total. The hold is priced at the
  // model the shell calls (id), whatever the app hinted.
  const release = holdSpend(did, spent, limitMicros(limit), meter.held(id));
  if (!release) throw new CapabilityError("over-limit", overLimitMessage(limit));
  let ended = false;
  return {
    model,
    end: (answered) => {
      if (ended) return;
      ended = true;
      // The hold goes once the spend is written, so a call starting between sees one or the other.
      if (answered) void addLocalSpend(did, meter.cost(id)).then(release, release);
      else release();
    },
  };
}

/**
 * Serves one call on `port`: { options, model? } in; { part } messages, then
 * { done } or { error }, out. { abort } from the app stops it. `allowed`
 * runs the permission check (and prompt) first.
 */
export function serveAi(port: MessagePort, did: string, { allowed, onNotConfigured, onOverLimit, hold }: AiHooks): () => void {
  const abort = new AbortController();
  let releaseHold: (() => void) | undefined;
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
    const doneHold = (releaseHold = hold?.());
    try {
      if (!(await allowed())) throw new CapabilityError("denied", "AI is turned off for this app. Turn it on in appOS Settings.");
      const options = sanitizeAiOptions(msg.options);
      const meter = callMeter(options);
      const { model, end } = await modelFor(did, typeof msg.model === "string" ? msg.model : undefined, meter);
      // Charged once the model answered, or the call was stopped after it went out: either may have been billed.
      let answered = false;
      // The model called, else the app's: what prices the call for the app until the stream names the one that
      // answered (callMeter).
      const called = model.modelId ?? (typeof msg.model === "string" ? msg.model : undefined);
      try {
        const { stream } = await model.doStream({ ...options, abortSignal: abort.signal });
        answered = true;
        const reader = stream.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          meter.part(value as { type: string });
          const p = plainPart(withCost(value as { type: string }, meter, called));
          if (p) send({ part: p });
        }
      } finally {
        end?.(answered || abort.signal.aborted);
      }
      send({ done: true });
    } catch (err) {
      const error = plainError(err);
      // The shell offers Settings itself; the app only sees the code.
      if (error.code === "not-configured") onNotConfigured?.();
      if (error.code === "over-limit") onOverLimit?.();
      send({ error });
    } finally {
      doneHold?.();
      if (releaseHold === doneHold) releaseHold = undefined;
      port.close();
    }
  };
  port.start();
  return () => {
    releaseHold?.();
    releaseHold = undefined;
    abort.abort();
    port.close();
  };
}
