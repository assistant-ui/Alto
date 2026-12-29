// alto.LanguageModel: the "ai" capability in the shape of the browser's Prompt API (Chrome's `LanguageModel`,
// github.com/webmachinelearning/prompt-api), served by the shell's model instead of one in the browser.
//
//   const session = await alto.LanguageModel.create({ initialPrompts: [{ role: "system", content: "Be brief." }] });
//   await session.prompt("What is Alto?");                        // the whole answer
//   for await (const t of session.promptStreaming("And why?")) …   // each piece of it
//
// The standard names mean what they mean there: availability(), create(), params(); a session's prompt(),
// promptStreaming() (a ReadableStream of text deltas), append(), clone(), destroy(), measureContextUsage(),
// contextUsage and contextWindow (and the older measureInputUsage(), inputUsage, inputQuota); initialPrompts,
// expectedInputs/expectedOutputs, responseConstraint (a JSON schema: the answer is JSON text), thinkingEffort,
// signal, and tools ({ name, description, inputSchema, execute }), whose calls the session runs itself, feeding each
// result back until the model answers. Prompts run one at a time, in order. The conversation is kept here, in the app:
// each prompt sends it whole over the shell's "alto:ai" port, as aiCall().
//
// Alto's additions, which change none of the standard fields: `model` on create(), a hint the shell's provider maps
// or ignores; `maxOutputTokens` on create() and prompt(), how much one model call may write (4,096 unless set, up to
// the model's most); `stopWhen` on a prompt, which can end a tool loop after any step; `usage` on a session, what it
// has used so far (tokens, cache reads and writes, and cost), and its "usage" event after each model call (with the
// model and why the call ended, finishReason: "length" when the output limit, or the app's spend limit, cut it); its
// "reasoning" event with the model's thinking as it comes. The shell caches the prompt (Anthropic's automatic prompt
// caching), so each prompt of a session reads the conversation before it from the cache. A failed call rejects with the shell's
// CloudError and its `code` ("not-configured", "denied", "over-limit", …); an aborted or destroyed one with an
// "AbortError" DOMException, as in the browser. A call the model refused (even after the shell's refusal fallback)
// rejects with code "refused"; one whose stream ended before the model finished (a dropped connection) with code
// "interrupted", its partial answer and tool calls dropped, so the same prompt can be sent again. This never sets the page's global LanguageModel.

import type { LanguageModelV4FilePart, LanguageModelV4Message, LanguageModelV4TextPart } from "@ai-sdk/provider";
// index.ts and this file import each other: each uses the other's exports only when called, never as it loads.
import { aiCall, alto, CloudError, type StreamPart } from "./index.ts";
import { runToolLoop } from "./tool-loop.ts";

const inShell = () => typeof window !== "undefined" && window.parent !== window;

export type Availability = "unavailable" | "downloadable" | "downloading" | "available";
type Role = "system" | "user" | "assistant";
type ContentType = "text" | "image" | "audio";
type ThinkingEffort = "none" | "low" | "medium" | "high";

interface ExpectedIO {
  type: ContentType | "tool-call" | "tool-response" | "thought";
  languages?: string[];
}

interface MessageContent {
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

interface CreateMonitor extends EventTarget {}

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
  /** Alto: the model to ask for, a hint ("claude-haiku-5-5"); the shell's provider decides. */
  model?: string;
  /** Alto: the most tokens one model call writes, thinking included: 4,096 unless set, up to the model's most. */
  maxOutputTokens?: number;
}

/** Alto: one step of a prompt's tool loop: a model call that called tools, with what they returned. */
export interface Step {
  /** 0 for the prompt's first model call. */
  index: number;
  /** The step's text, before its calls. */
  text: string;
  calls: { name: string; input: unknown; output: unknown; error?: string }[];
}

export interface PromptOptions {
  /** A JSON schema the answer follows; the answer is then JSON text (JSON.parse it). */
  responseConstraint?: Record<string, unknown>;
  omitResponseConstraintInput?: boolean;
  thinkingEffort?: ThinkingEffort;
  signal?: AbortSignal;
  /** Alto: this prompt's maxOutputTokens, over the session's. */
  maxOutputTokens?: number;
  /**
   * Alto: runs after each step that called tools, once their results are in. True ends the prompt there: it answers
   * the text so far, and the conversation keeps the calls and their results. Without it, a prompt whose model calls
   * tools 32 times in a row without answering rejects; with it, the loop runs until stopWhen or the model ends it.
   */
  stopWhen?: (step: Step) => boolean;
}

/** Alto: what a session has used, or one model call. Cost is in US dollars, at the model's list price. */
export interface Usage {
  /** Every input token, cached ones included. */
  inputTokens: number;
  /** Of inputTokens, those read from the prompt cache, and those written to it. */
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
}

const NO_USAGE: Usage = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: 0 };

/** Alto: one model call's usage, the model that answered (when the shell says), and why the call ended. */
export interface CallUsage extends Usage {
  model?: string;
  /**
   * Why the model stopped, as the AI SDK's FinishReason ("ai" 7): "length" when it ran out of output tokens, which may
   * be fewer than maxOutputTokens when the shell cut the call to fit the app's AI spend limit; "tool-calls" when it
   * called tools; "stop" when it finished; "interrupted" when the stream ended before it finished.
   */
  finishReason: "stop" | "length" | "content-filter" | "tool-calls" | "error" | "interrupted" | "other";
}

const FINISH_REASONS: readonly string[] = ["stop", "length", "content-filter", "tool-calls", "error", "interrupted", "other"];

/** A model call's finish reason from its finish part: the AI SDK's unified one (or a plain string), "interrupted" with none. */
function finishReasonOf(finish: StreamPart | undefined): CallUsage["finishReason"] {
  if (!finish) return "interrupted";
  const r = finish.finishReason as { unified?: unknown } | string | undefined;
  const reason = typeof r === "string" ? r : r?.unified;
  return typeof reason === "string" && FINISH_REASONS.includes(reason) ? (reason as CallUsage["finishReason"]) : "other";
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
/** What a model call writes unless the session or prompt says (maxOutputTokens). */
const DEFAULT_OUTPUT_TOKENS = 4096;
/** A runaway tool loop stops here, in a prompt without a stopWhen (one with it ends its own loop). */
const MAX_STEPS = 32;

/** A stream's parts as the tool loop reads them (not every browser iterates a ReadableStream). */
async function* parts(stream: ReadableStream<StreamPart>): AsyncGenerator<StreamPart> {
  const reader = stream.getReader();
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

const abortError = (reason?: unknown) =>
  reason instanceof DOMException && reason.name === "AbortError" ? reason : new DOMException("The operation was aborted.", "AbortError");
const notSupported = (message: string) => new DOMException(message, "NotSupportedError");

/** A maxOutputTokens as given: a positive whole number, or none. */
function outputTokens(v: unknown): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) throw new RangeError("maxOutputTokens is a positive whole number.");
  return v;
}

function checkIO(list: ExpectedIO[] | undefined, allowed: string[], what: string) {
  for (const io of list ?? []) {
    if (!allowed.includes(io.type)) throw notSupported(`alto.LanguageModel doesn't take ${io.type} ${what}.`);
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

/** The input as the call's messages (the AI SDK's LanguageModelV4 prompt). */
async function toWire(input: Input, images: boolean, first: boolean): Promise<LanguageModelV4Message[]> {
  if (typeof input === "string") return [{ role: "user", content: [{ type: "text", text: input }] }];
  if (!Array.isArray(input)) throw new TypeError("A prompt is a string or an array of messages.");
  const out: LanguageModelV4Message[] = [];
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
    const content: (LanguageModelV4TextPart | LanguageModelV4FilePart)[] = [];
    const picture = (bytes: Uint8Array, mediaType: string) => content.push({ type: "file", mediaType, data: { type: "data", data: base64(bytes) } });
    for (const c of parts) {
      if (c.type === "text") content.push({ type: "text", text: String(c.value) });
      else if (c.type === "image") {
        if (m.role === "assistant") throw notSupported("An assistant message is text only.");
        if (!images) throw notSupported('Images need expectedInputs: [{ type: "image" }].');
        if (c.value instanceof Blob) picture(new Uint8Array(await c.value.arrayBuffer()), c.value.type || "image/png");
        else if (c.value instanceof ArrayBuffer || ArrayBuffer.isView(c.value)) picture(bytesOf(c.value), "image/png");
        else throw notSupported("An image is a Blob, an ArrayBuffer or a typed array here.");
      } else throw notSupported(`alto.LanguageModel doesn't take ${c.type} input.`);
    }
    out.push({ role: m.role, content });
  }
  return out;
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const total = (v: unknown) => (typeof v === "object" && v ? n((v as { total?: unknown }).total) : n(v));

/** A model call's usage from its finish part; the shell adds the cost and model as providerMetadata.alto. */
function usageOf(finish: StreamPart | undefined, model: string | undefined): CallUsage {
  const u = (finish?.usage ?? {}) as { inputTokens?: { cacheRead?: unknown; cacheWrite?: unknown } | number; outputTokens?: { reasoning?: unknown } | number };
  const input = typeof u.inputTokens === "object" && u.inputTokens ? u.inputTokens : {};
  const meta = ((finish?.providerMetadata as Record<string, Record<string, unknown>> | undefined)?.alto ?? {}) as { costUsd?: unknown; model?: unknown };
  return {
    inputTokens: total(u.inputTokens),
    cacheReadTokens: n(input.cacheRead),
    cacheWriteTokens: n(input.cacheWrite),
    outputTokens: total(u.outputTokens),
    reasoningTokens: typeof u.outputTokens === "object" && u.outputTokens ? n(u.outputTokens.reasoning) : 0,
    costUsd: n(meta.costUsd),
    model: typeof meta.model === "string" ? meta.model : model,
    finishReason: finishReasonOf(finish),
  };
}

interface SessionState {
  history: LanguageModelV4Message[];
  tools: Tool[];
  images: boolean;
  temperature?: number;
  topK?: number;
  thinkingEffort?: ThinkingEffort;
  model?: string;
  maxOutputTokens?: number;
  contextUsage: number;
  usage: Usage;
}

/** The events a session dispatches of its own. */
interface SessionEvents {
  usage: Event & { readonly usage: CallUsage };
  reasoning: Event & { readonly delta: string };
}
type SessionListener<E extends Event> = ((this: LanguageModel, event: E) => void) | { handleEvent(event: E): void } | null;

// EventTarget's own two, which the class inherits as they are, knowing these events: only types.
export interface LanguageModel {
  addEventListener<K extends keyof SessionEvents>(type: K, listener: SessionListener<SessionEvents[K]>, options?: AddEventListenerOptions | boolean): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean): void;
  removeEventListener<K extends keyof SessionEvents>(type: K, listener: SessionListener<SessionEvents[K]>, options?: EventListenerOptions | boolean): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean): void;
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
    if (!inShell()) return "unavailable";
    try {
      return (await alto.permissions.query("ai")) === "denied" ? "unavailable" : "available";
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
      maxOutputTokens: outputTokens(options.maxOutputTokens),
      contextUsage: estimate(JSON.stringify(history)),
      usage: { ...NO_USAGE },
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
  /** Alto: what this session has used so far, every model call (tool loops too) counted. */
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
    try {
      outputTokens(options.maxOutputTokens);
    } catch (e) {
      ctrl.error(e);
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
      if (signal.aborted) throw abortError(signal.reason);
      const counted = await this.#run(messages, prefixed, options, signal, (t) => ctrl.enqueue(t));
      // Only a prompt that finished joins the conversation, and its size with it: the model's count, else an estimate.
      this.#s.history = messages;
      this.#s.contextUsage = counted ?? estimate(JSON.stringify(messages));
    }).then(
      () => ctrl.close(),
      (e) => ctrl.error(e),
    );
    return stream;
  }

  /** Adds messages to the conversation without asking for an answer. */
  async append(input: Input, options: { signal?: AbortSignal } = {}): Promise<void> {
    await this.#enqueue(options.signal, new AbortController(), async (signal) => {
      const added = await toWire(input, this.#s.images, false);
      if (signal.aborted) throw abortError(signal.reason);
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
   * Model calls until one answers without calling a tool; `messages` gets each step. The last step's count of the
   * conversation's tokens, when the model gave one.
   */
  async #run(messages: LanguageModelV4Message[], prefixed: boolean, options: PromptOptions, signal: AbortSignal, onText: (t: string) => void): Promise<number | undefined> {
    const s = this.#s;
    const effort = options.thinkingEffort ?? s.thinkingEffort;
    let model: string | undefined;
    let counted: number | undefined;
    await runToolLoop({
      // An abort ends the stream (aiCall errors it with the signal's reason).
      call: (call, signal) => parts(aiCall(call, s.model, signal)),
      options: {
        maxOutputTokens: options.maxOutputTokens ?? s.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS,
        ...(s.temperature !== undefined && { temperature: s.temperature }),
        ...(s.topK !== undefined && { topK: s.topK }),
        ...(effort && { reasoning: effort }),
        ...(options.responseConstraint && { responseFormat: { type: "json", schema: options.responseConstraint } }),
      },
      messages,
      tools: s.tools,
      signal,
      maxSteps: options.stopWhen ? undefined : MAX_STEPS,
      prefixed,
      aborted: abortError,
      failed: (code, message) => new CloudError(code, message),
      tooMany: (n) => new DOMException(`The model called tools ${n} times without answering.`, "OperationError"),
      onText,
      onPart: (p) => {
        if (p.type === "reasoning-delta") this.dispatchEvent(Object.assign(new Event("reasoning"), { delta: p.delta as string }));
        else if (p.type === "response-metadata" && typeof p.modelId === "string") model = p.modelId;
      },
      onCall: (finish) => {
        const used = usageOf(finish as StreamPart | undefined, model);
        model = undefined;
        for (const k of Object.keys(NO_USAGE) as (keyof Usage)[]) s.usage[k] += used[k];
        counted = used.inputTokens + used.outputTokens > 0 ? used.inputTokens + used.outputTokens : undefined;
        this.dispatchEvent(Object.assign(new Event("usage"), { usage: used }));
      },
      stopWhen: options.stopWhen && ((step) => options.stopWhen!({ index: step.index, text: step.text, calls: step.calls as Step["calls"] })),
    });
    return counted;
  }
}
