// appos.LanguageModel: the "ai" capability in the shape of the browser's Prompt API (Chrome's `LanguageModel`,
// github.com/webmachinelearning/prompt-api), served by the shell's model instead of one in the browser.
//
//   const session = await appos.LanguageModel.create({ initialPrompts: [{ role: "system", content: "Be brief." }] });
//   await session.prompt("What is appOS?");                        // the whole answer
//   for await (const t of session.promptStreaming("And why?")) …   // each piece of it
//
// The standard names mean what they mean there: availability(), create(), params(); a session's prompt(),
// promptStreaming() (a ReadableStream of text deltas), append(), clone(), destroy(), measureContextUsage(),
// contextUsage and contextWindow (and the older measureInputUsage(), inputUsage, inputQuota); initialPrompts,
// expectedInputs/expectedOutputs, responseConstraint (a JSON schema: the answer is JSON text), thinkingEffort,
// signal, and tools ({ name, description, inputSchema, execute }), whose calls the session runs itself, feeding each
// result back until the model answers. Prompts run one at a time, in order. The conversation is kept here, in the app:
// each prompt sends it whole over the shell's "appos:ai" port, the call apposModel() (appos-client/ai-sdk) makes.
//
// appOS's additions, which change none of the standard fields: `model` on create(), a hint the shell's provider maps
// or ignores; `usage` on a session, what it has used so far (tokens and cost), and its "usage" event after each model
// call; its "reasoning" event with the model's thinking as it comes. A failed call rejects with the shell's
// CloudError and its `code` ("not-configured", "denied", "over-limit", …); an aborted or destroyed one with an
// "AbortError" DOMException, as in the browser. This never sets the page's global LanguageModel.

/** One AI SDK LanguageModelV4 stream part, loosely: what the shell's port sends. */
type StreamPart = { type: string; [k: string]: unknown };
type ShellCall = (options: Record<string, unknown>, model?: string, signal?: AbortSignal) => ReadableStream<StreamPart>;

let shell: { call: ShellCall; permission: () => Promise<string>; inShell: () => boolean } | undefined;

/** appos-client's index hands over its shell port; kept apart so this file imports nothing. */
export function bindShell(s: NonNullable<typeof shell>) {
  shell = s;
}

export type Availability = "unavailable" | "downloadable" | "downloading" | "available";
export type Role = "system" | "user" | "assistant";
export type ContentType = "text" | "image" | "audio";
export type ThinkingEffort = "none" | "low" | "medium" | "high";

export interface ExpectedIO {
  type: ContentType | "tool-call" | "tool-response" | "thought";
  languages?: string[];
}

export interface MessageContent {
  type: ContentType;
  /** Text, or an image as a Blob, ArrayBuffer or typed array. */
  value: string | Blob | ArrayBuffer | ArrayBufferView;
}

export interface Message {
  role: Role;
  content: string | MessageContent[];
  /** On the last message, an assistant one: the answer goes on from this text. */
  prefix?: boolean;
}

export type Input = string | Message[];

export interface Tool {
  name: string;
  description?: string;
  /** A JSON schema of `type: "object"`: the arguments execute() gets. */
  inputSchema: Record<string, unknown>;
  /** Runs the call; what it returns (a string, or anything JSON) goes back to the model. A throw goes back as the error. */
  execute: (args: any) => unknown;
}

export interface CreateMonitor extends EventTarget {}

export interface CreateOptions {
  initialPrompts?: Message[];
  expectedInputs?: ExpectedIO[];
  expectedOutputs?: ExpectedIO[];
  tools?: Tool[];
  thinkingEffort?: ThinkingEffort;
  temperature?: number;
  topK?: number;
  signal?: AbortSignal;
  /** A "downloadprogress" event at 1: the shell's model needs no download. */
  monitor?: (m: CreateMonitor) => void;
  /** appOS: the model to ask for, a hint ("claude-haiku-5-5"); the shell's provider decides. */
  model?: string;
}

export interface PromptOptions {
  /** A JSON schema the answer follows; the answer is then JSON text (JSON.parse it). */
  responseConstraint?: Record<string, unknown>;
  omitResponseConstraintInput?: boolean;
  thinkingEffort?: ThinkingEffort;
  signal?: AbortSignal;
}

/** appOS: what a session has used, or one model call. Cost is in US dollars, at the model's list price. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
}

/** appOS: one model call's usage, and the model that answered (when the shell says). */
export interface CallUsage extends Usage {
  model?: string;
}

export interface Params {
  defaultTemperature: number;
  maxTemperature: number;
  defaultTopK: number;
  maxTopK: number;
}

/** What one prompt's text costs, roughly: no tokenizer runs here, so about four characters a token. */
const estimate = (text: string) => Math.ceil(text.length / 4);
/** Claude's context window, the shell's provider today. */
const CONTEXT_WINDOW = 200_000;
/** A runaway tool loop stops here. */
const MAX_STEPS = 32;

const abortError = (reason?: unknown) =>
  reason instanceof DOMException && reason.name === "AbortError" ? reason : new DOMException("The operation was aborted.", "AbortError");
const notSupported = (message: string) => new DOMException(message, "NotSupportedError");

function checkIO(list: ExpectedIO[] | undefined, allowed: string[], what: string) {
  for (const io of list ?? []) {
    if (!allowed.includes(io.type)) throw notSupported(`appos.LanguageModel doesn't take ${io.type} ${what}.`);
  }
}

function bytesOf(value: ArrayBuffer | ArrayBufferView): Uint8Array {
  return value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

type WireMessage = { role: string; content: unknown };

/** The input as the call's messages (the AI SDK's LanguageModelV4 prompt). */
async function toWire(input: Input, images: boolean, first: boolean): Promise<WireMessage[]> {
  if (typeof input === "string") return [{ role: "user", content: [{ type: "text", text: input }] }];
  if (!Array.isArray(input)) throw new TypeError("A prompt is a string or an array of messages.");
  const out: WireMessage[] = [];
  for (const [i, m] of input.entries()) {
    if (!m || !["system", "user", "assistant"].includes(m.role)) throw new TypeError(`Unknown role ${String(m?.role)}.`);
    if (m.prefix && (m.role !== "assistant" || i !== input.length - 1)) throw new DOMException("Only the last message, an assistant one, can be a prefix.", "SyntaxError");
    if (m.role === "system") {
      if (!first || i !== 0) throw new TypeError("A system message goes first in initialPrompts.");
      const text = typeof m.content === "string" ? m.content : m.content.map((c) => (c.type === "text" ? String(c.value) : "")).join("");
      out.push({ role: "system", content: text });
      continue;
    }
    const parts = typeof m.content === "string" ? [{ type: "text" as const, value: m.content }] : m.content;
    const content: unknown[] = [];
    for (const c of parts) {
      if (c.type === "text") content.push({ type: "text", text: String(c.value) });
      else if (c.type === "image") {
        if (m.role === "assistant") throw notSupported("An assistant message is text only.");
        if (!images) throw notSupported('Images need expectedInputs: [{ type: "image" }].');
        if (c.value instanceof Blob) content.push({ type: "file", mediaType: c.value.type || "image/png", data: base64(new Uint8Array(await c.value.arrayBuffer())) });
        else if (c.value instanceof ArrayBuffer || ArrayBuffer.isView(c.value)) content.push({ type: "file", mediaType: "image/png", data: base64(bytesOf(c.value)) });
        else throw notSupported("An image is a Blob, an ArrayBuffer or a typed array here.");
      } else throw notSupported(`appos.LanguageModel doesn't take ${c.type} input.`);
    }
    out.push({ role: m.role, content });
  }
  return out;
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const total = (v: unknown) => (typeof v === "object" && v ? n((v as { total?: unknown }).total) : n(v));

/** A model call's usage from its finish part; the shell adds the cost and model as providerMetadata.appos. */
function usageOf(finish: StreamPart | undefined, model: string | undefined): CallUsage {
  const u = (finish?.usage ?? {}) as { inputTokens?: unknown; outputTokens?: { reasoning?: unknown } | number };
  const appos = ((finish?.providerMetadata as Record<string, Record<string, unknown>> | undefined)?.appos ?? {}) as { costUsd?: unknown; model?: unknown };
  return {
    inputTokens: total(u.inputTokens),
    outputTokens: total(u.outputTokens),
    reasoningTokens: typeof u.outputTokens === "object" && u.outputTokens ? n(u.outputTokens.reasoning) : 0,
    costUsd: n(appos.costUsd),
    model: typeof appos.model === "string" ? appos.model : model,
  };
}

interface SessionState {
  history: WireMessage[];
  tools: Tool[];
  images: boolean;
  temperature?: number;
  topK?: number;
  thinkingEffort?: ThinkingEffort;
  model?: string;
  contextUsage: number;
  usage: Usage;
}

export class LanguageModel extends EventTarget {
  /** "available" inside a shell that hasn't turned AI off for this app; else "unavailable". */
  static async availability(options: Pick<CreateOptions, "expectedInputs" | "expectedOutputs"> = {}): Promise<Availability> {
    try {
      checkIO(options.expectedInputs, ["text", "image"], "input");
      checkIO(options.expectedOutputs, ["text"], "output");
    } catch {
      return "unavailable";
    }
    if (!shell?.inShell()) return "unavailable";
    try {
      return (await shell.permission()) === "denied" ? "unavailable" : "available";
    } catch {
      return "unavailable";
    }
  }

  /** The sampling limits of the shell's provider (Anthropic's: temperature 0 to 1, topK off unless set). */
  static async params(): Promise<Params | null> {
    if ((await LanguageModel.availability()) === "unavailable") return null;
    return { defaultTemperature: 1, maxTemperature: 1, defaultTopK: Infinity, maxTopK: Infinity };
  }

  static async create(options: CreateOptions = {}): Promise<LanguageModel> {
    if (options.signal?.aborted) throw abortError(options.signal.reason);
    if (!shell) throw new Error("appos-client isn't loaded.");
    checkIO(options.expectedInputs, ["text", "image"], "input");
    checkIO(options.expectedOutputs, ["text"], "output");
    for (const t of options.tools ?? []) {
      if (!t || typeof t.name !== "string" || typeof t.execute !== "function") throw new TypeError("A tool needs a name and an execute function.");
      if ((t.inputSchema as { type?: unknown })?.type !== "object") throw new TypeError(`Tool ${t.name}'s inputSchema needs type "object".`);
    }
    const images = !!options.expectedInputs?.some((io) => io.type === "image");
    const history = await toWire(options.initialPrompts ?? [], images, true);
    if (options.signal?.aborted) throw abortError(options.signal.reason);
    if (options.monitor) {
      const m = new EventTarget();
      options.monitor(m);
      const e = Object.assign(new Event("downloadprogress"), { loaded: 1, total: 1 });
      m.dispatchEvent(e);
    }
    return new LanguageModel({
      history,
      tools: [...(options.tools ?? [])],
      images,
      temperature: options.temperature,
      topK: options.topK,
      thinkingEffort: options.thinkingEffort,
      model: options.model,
      contextUsage: estimate(JSON.stringify(history)),
      usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: 0 },
    });
  }

  #s: SessionState;
  #destroyed = false;
  /** Aborts everything running or queued, on destroy(). */
  #all = new AbortController();
  /** Prompts and appends run one at a time. */
  #queue: Promise<unknown> = Promise.resolve();

  private constructor(state: SessionState) {
    super();
    this.#s = state;
  }

  get contextUsage(): number {
    return this.#s.contextUsage;
  }
  get contextWindow(): number {
    return CONTEXT_WINDOW;
  }
  /** The older names of contextUsage and contextWindow. */
  get inputUsage(): number {
    return this.contextUsage;
  }
  get inputQuota(): number {
    return this.contextWindow;
  }
  get temperature(): number | undefined {
    return this.#s.temperature;
  }
  get topK(): number | undefined {
    return this.#s.topK;
  }
  /** appOS: what this session has used so far, every model call (tool loops too) counted. */
  get usage(): Usage {
    return { ...this.#s.usage };
  }

  /** The answer, whole. */
  async prompt(input: Input, options: PromptOptions = {}): Promise<string> {
    let text = "";
    const reader = this.promptStreaming(input, options).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text;
      text += value;
    }
  }

  /** The answer as it comes: each chunk is the next piece of text. */
  promptStreaming(input: Input, options: PromptOptions = {}): ReadableStream<string> {
    const stop = new AbortController();
    const onAbort = (reason?: unknown) => stop.abort(reason);
    let ctrl!: ReadableStreamDefaultController<string>;
    const stream = new ReadableStream<string>({
      start: (c) => {
        ctrl = c;
      },
      cancel: () => onAbort(),
    });
    if (options.omitResponseConstraintInput && !options.responseConstraint) {
      ctrl.error(new TypeError("omitResponseConstraintInput needs a responseConstraint."));
      return stream;
    }
    if (options.responseConstraint instanceof RegExp) {
      ctrl.error(notSupported("A responseConstraint is a JSON schema here, not a RegExp."));
      return stream;
    }
    this.#enqueue(options.signal, stop, async (signal) => {
      const added = await toWire(input, this.#s.images, false);
      const messages = [...this.#s.history, ...added];
      const prefixed = Array.isArray(input) && !!input[input.length - 1]?.prefix;
      const counted = await this.#run(messages, prefixed, options, signal, (t) => ctrl.enqueue(t));
      // Only a prompt that finished joins the conversation. Its size is the model's count, else an estimate.
      this.#s.history = messages;
      if (!counted) this.#s.contextUsage = estimate(JSON.stringify(messages));
    }).then(
      () => ctrl.close(),
      (e) => ctrl.error(e),
    );
    return stream;
  }

  /** Adds messages to the conversation without asking for an answer. */
  async append(input: Input, options: { signal?: AbortSignal } = {}): Promise<void> {
    await this.#enqueue(options.signal, new AbortController(), async () => {
      const added = await toWire(input, this.#s.images, false);
      this.#s.history = [...this.#s.history, ...added];
      this.#s.contextUsage += estimate(JSON.stringify(added));
    });
  }

  /** A new session with this one's conversation and options, from here on its own. */
  async clone(options: { signal?: AbortSignal } = {}): Promise<LanguageModel> {
    return this.#enqueue(options.signal, new AbortController(), async () =>
      new LanguageModel({ ...this.#s, history: structuredClone(this.#s.history), tools: [...this.#s.tools], usage: { ...this.#s.usage } }),
    );
  }

  /** Roughly how much of the context window `input` would take (no tokenizer here: about four characters a token). */
  async measureContextUsage(input: Input, options: PromptOptions = {}): Promise<number> {
    if (this.#destroyed) throw abortError();
    if (options.signal?.aborted) throw abortError(options.signal.reason);
    const wire = await toWire(input, this.#s.images, false);
    return estimate(JSON.stringify(wire) + (options.responseConstraint ? JSON.stringify(options.responseConstraint) : ""));
  }

  /** The older name of measureContextUsage(). */
  measureInputUsage(input: Input, options: PromptOptions = {}): Promise<number> {
    return this.measureContextUsage(input, options);
  }

  /** Ends the session: what runs or waits rejects with an AbortError, and so does every later call. */
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#all.abort(new DOMException("The session was destroyed.", "AbortError"));
  }

  /** Runs `job` after what is queued, with a signal for its own signal, `stop`, and destroy(). */
  #enqueue<T>(signal: AbortSignal | undefined, stop: AbortController, job: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.#destroyed) return Promise.reject(abortError());
    if (signal?.aborted) return Promise.reject(abortError(signal.reason));
    const combined = AbortSignal.any([stop.signal, this.#all.signal, ...(signal ? [signal] : [])]);
    const run = this.#queue.then(() => {
      if (combined.aborted) throw abortError(combined.reason);
      return job(combined);
    });
    this.#queue = run.catch(() => {});
    return run.catch((e) => {
      throw combined.aborted ? abortError(combined.reason) : e;
    });
  }

  /**
   * Model calls until one answers without calling a tool; `messages` gets each step. True when the model counted the
   * conversation's tokens (contextUsage is then its count).
   */
  async #run(messages: WireMessage[], prefixed: boolean, options: PromptOptions, signal: AbortSignal, onText: (t: string) => void): Promise<boolean> {
    const s = this.#s;
    const effort = options.thinkingEffort ?? s.thinkingEffort;
    const call: Record<string, unknown> = {
      maxOutputTokens: 4096,
      ...(s.temperature !== undefined && { temperature: s.temperature }),
      ...(s.topK !== undefined && { topK: s.topK }),
      ...(effort && { reasoning: effort }),
      ...(options.responseConstraint && { responseFormat: { type: "json", schema: options.responseConstraint } }),
      ...(s.tools.length && {
        tools: s.tools.map((t) => ({ type: "function", name: t.name, description: t.description, inputSchema: t.inputSchema })),
      }),
    };
    for (let step = 0; step < MAX_STEPS; step++) {
      const calls: { toolCallId: string; toolName: string; input: unknown }[] = [];
      let text = "";
      let finish: StreamPart | undefined;
      let model: string | undefined;
      const reader = shell!.call({ ...call, prompt: messages }, s.model, signal).getReader();
      const cancel = () => void reader.cancel().catch(() => {});
      signal.addEventListener("abort", cancel, { once: true });
      try {
        for (;;) {
          const { done, value: p } = await reader.read();
          if (done) break;
          if (signal.aborted) throw abortError(signal.reason);
          if (p.type === "text-delta") {
            text += p.delta as string;
            onText(p.delta as string);
          } else if (p.type === "reasoning-delta") this.dispatchEvent(Object.assign(new Event("reasoning"), { delta: p.delta as string }));
          else if (p.type === "tool-call") {
            let input: unknown;
            try {
              input = JSON.parse((p.input as string) || "{}");
            } catch {
              input = {};
            }
            calls.push({ toolCallId: p.toolCallId as string, toolName: p.toolName as string, input });
          } else if (p.type === "response-metadata" && typeof p.modelId === "string") model = p.modelId;
          else if (p.type === "finish") finish = p;
          else if (p.type === "error") throw p.error;
        }
      } finally {
        signal.removeEventListener("abort", cancel);
      }
      if (signal.aborted) throw abortError(signal.reason);
      const used = usageOf(finish, model);
      s.usage = {
        inputTokens: s.usage.inputTokens + used.inputTokens,
        outputTokens: s.usage.outputTokens + used.outputTokens,
        reasoningTokens: s.usage.reasoningTokens + used.reasoningTokens,
        costUsd: s.usage.costUsd + used.costUsd,
      };
      const counted = used.inputTokens + used.outputTokens > 0;
      if (counted) s.contextUsage = used.inputTokens + used.outputTokens;
      this.dispatchEvent(Object.assign(new Event("usage"), { usage: used }));

      const assistant: unknown[] = text ? [{ type: "text", text }] : [];
      for (const c of calls) assistant.push({ type: "tool-call", ...c });
      // The assistant prefix the answer went on from becomes one message with it.
      const last = messages[messages.length - 1];
      if (prefixed && step === 0 && last?.role === "assistant" && Array.isArray(last.content)) {
        messages[messages.length - 1] = { role: "assistant", content: [...(last.content as unknown[]), ...assistant] };
      } else if (assistant.length) messages.push({ role: "assistant", content: assistant });
      if (!calls.length) return counted;

      const results: unknown[] = [];
      for (const c of calls) {
        const tool = s.tools.find((t) => t.name === c.toolName);
        let output: { type: string; value: unknown };
        try {
          if (!tool) throw new Error(`There is no tool named ${c.toolName}.`);
          const value = await tool.execute(c.input);
          output = typeof value === "string" ? { type: "text", value } : { type: "json", value: value === undefined ? null : JSON.parse(JSON.stringify(value)) };
        } catch (e) {
          output = { type: "error-text", value: e instanceof Error ? e.message : String(e) };
        }
        if (signal.aborted) throw abortError(signal.reason);
        results.push({ type: "tool-result", toolCallId: c.toolCallId, toolName: c.toolName, output });
      }
      messages.push({ role: "tool", content: results });
    }
    throw new DOMException(`The model called tools ${MAX_STEPS} times without answering.`, "OperationError");
  }
}
