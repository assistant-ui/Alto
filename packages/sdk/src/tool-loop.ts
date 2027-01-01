// A model's tool loop: model calls until one answers without calling a tool, running the tools it calls in between.
// alto.LanguageModel runs an app's prompts on it, and Chat its assistant.
// The messages and stream parts are the AI SDK's (LanguageModelV4). No
// imports: the caller brings the model call, the tools, and its own errors.

export type LoopPart = Record<string, unknown>;
export type LoopMessage = { role: string; content: unknown };

export interface LoopTool {
  name: string;
  description?: string;
  inputSchema: unknown;
  execute: (input: never) => unknown;
  /** What it answered as the model gets it (an AI SDK tool result's output), where that isn't its text or its JSON. */
  toModel?: (answer: unknown) => { type: string; value: unknown } | undefined;
}

/** A tool call: its output, or why it failed. One cut off before its input was complete failed without running: its input here is {}. */
export interface LoopCall {
  name: string;
  input: unknown;
  output?: unknown;
  error?: string;
}

/** A stream's parts as the tool loop reads them (not every browser iterates a ReadableStream). */
async function* parts(stream: ReadableStream<LoopPart>): AsyncGenerator<LoopPart> {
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

export interface LoopOptions {
  /** One model call: its options in, its stream's parts out. Stopped, it ends or throws. */
  call: (options: LoopPart, signal: AbortSignal) => ReadableStream<LoopPart>;
  /** Each call's options, but the prompt (the tools' are added). */
  options: LoopPart;
  /** The conversation: each step goes on it (the model's text and calls, the tools' results). */
  messages: LoopMessage[];
  tools: readonly LoopTool[];
  signal: AbortSignal;
  /** The most steps; none: no limit (then stopWhen ends it). */
  maxSteps?: number;
  /** The last message is an assistant prefix the first answer goes on from: they become one message. */
  prefixed?: boolean;
  /** What a stop throws (the signal's reason unless given). */
  aborted?: (reason: unknown) => unknown;
  /** A refused or cut-off answer's error, by code: "refused", "interrupted". */
  failed: (code: "refused" | "interrupted", message: string) => unknown;
  /** Too many steps' error. */
  tooMany: (steps: number) => unknown;
  onText?: (delta: string) => void;
  onPart?: (part: LoopPart) => void;
  /** After each model call, with its finish part (none: it never came). */
  onCall?: (finish: LoopPart | undefined) => void;
  /** After each tool it ran, and each call that failed before it could run. */
  onTool?: (call: LoopCall) => void;
  /** After each step that called tools: true ends the loop there. */
  stopWhen?: (step: { index: number; text: string; calls: LoopCall[] }) => boolean;
}

/** A tool call not run because the loop was stopped first: its result says so, so no call is left without one. */
export const NOT_RUN = "Stopped before it ran.";

/** Whether a model call's finish says the model refused to answer (the AI SDK's "content-filter"; Anthropic's "refusal"). */
export function refused(finish: LoopPart | undefined): boolean {
  const r = finish?.finishReason as { unified?: unknown; raw?: unknown } | string | undefined;
  return typeof r === "string" ? r === "content-filter" : r?.unified === "content-filter" || r?.raw === "refusal";
}

/** Whether a model call's stream ended before the model finished: no finish part, or the AI SDK's "interrupted". */
export function interrupted(finish: LoopPart | undefined): boolean {
  if (!finish) return true;
  const r = finish.finishReason as { unified?: unknown } | string | undefined;
  return (typeof r === "string" ? r : r?.unified) === "interrupted";
}

/** Whether a model call's answer ended at its limit, the output's or the context window's: the AI SDK's "length". */
export function atLimit(finish: LoopPart | undefined): boolean {
  const r = finish?.finishReason as { unified?: unknown } | string | undefined;
  return (typeof r === "string" ? r : r?.unified) === "length";
}

/** Runs the loop until the model answers without calling a tool (or stopWhen ends it). */
export async function runToolLoop(o: LoopOptions): Promise<void> {
  const { signal, messages, tools } = o;
  const stop = (): never => {
    throw o.aborted ? o.aborted(signal.reason) : signal.reason;
  };
  const options: LoopPart = {
    ...o.options,
    ...(tools.length && { tools: tools.map((t) => ({ type: "function", name: t.name, description: t.description, inputSchema: t.inputSchema })) }),
  };
  for (let step = 0; o.maxSteps === undefined || step < o.maxSteps; step++) {
    const calls: { toolCallId: string; toolName: string; input: unknown }[] = [];
    // The ids of those whose input didn't arrive whole. They don't run, and stand in the conversation with {}: a provider takes only an object.
    const cut = new Set<string>();
    let text = "";
    let finish: LoopPart | undefined;
    try {
      for await (const p of parts(o.call({ ...options, prompt: messages }, signal))) {
        if (signal.aborted) stop();
        o.onPart?.(p);
        if (p.type === "text-delta") {
          text += p.delta as string;
          o.onText?.(p.delta as string);
        } else if (p.type === "tool-call") {
          let input: unknown;
          try {
            input = JSON.parse((p.input as string) || "{}");
          } catch {
            input = {};
            cut.add(p.toolCallId as string);
          }
          calls.push({ toolCallId: p.toolCallId as string, toolName: p.toolName as string, input });
        } else if (p.type === "finish") finish = p;
        else if (p.type === "error") throw p.error;
      }
    } catch (e) {
      if (signal.aborted) stop();
      throw e;
    }
    if (signal.aborted) stop();
    o.onCall?.(finish);
    if (signal.aborted) stop();
    if (refused(finish)) throw o.failed("refused", "The model refused to answer.");
    if (interrupted(finish)) throw o.failed("interrupted", "The model's answer was cut off before it finished.");
    // At the limit, a last call with an empty input may have been cut before its input began: it looks the same as a whole one without arguments.
    const end = calls[calls.length - 1];
    if (end && atLimit(finish) && JSON.stringify(end.input) === "{}") cut.add(end.toolCallId);

    const said: unknown[] = text ? [{ type: "text", text }] : [];
    for (const c of calls) said.push({ type: "tool-call", ...c });
    const last = messages[messages.length - 1];
    if (o.prefixed && step === 0 && last?.role === "assistant" && Array.isArray(last.content)) {
      messages[messages.length - 1] = { role: "assistant", content: [...(last.content as unknown[]), ...said] };
    } else if (said.length) messages.push({ role: "assistant", content: said });
    if (!calls.length) return;

    // Each call gets a result, run or not: one stopped before it runs says so, and the loop ends after the step.
    const results: unknown[] = [];
    const ran: LoopCall[] = [];
    for (const c of calls) {
      let output: { type: string; value: unknown };
      if (signal.aborted) output = { type: "error-text", value: NOT_RUN };
      else {
        let answer: unknown;
        try {
          const tool = tools.find((t) => t.name === c.toolName);
          if (!tool) throw new Error(`There is no tool named ${c.toolName}.`);
          if (cut.has(c.toolCallId)) throw new Error("This call was cut off before its input was complete, so it didn't run. Send it again with less in it.");
          const value = await tool.execute(c.input as never);
          answer = value === undefined ? null : JSON.parse(JSON.stringify(value));
          output = tool.toModel?.(answer) ?? { type: typeof answer === "string" ? "text" : "json", value: answer };
        } catch (e) {
          output = { type: "error-text", value: e instanceof Error ? e.message : String(e) };
        }
        const done: LoopCall = { name: c.toolName, input: c.input, ...(output.type === "error-text" ? { error: String(output.value) } : { output: answer }) };
        ran.push(done);
        o.onTool?.(done);
      }
      results.push({ type: "tool-result", toolCallId: c.toolCallId, toolName: c.toolName, output });
    }
    messages.push({ role: "tool", content: results });
    if (signal.aborted) stop();
    if (o.stopWhen?.({ index: step, text, calls: ran })) return;
  }
  throw o.tooMany(o.maxSteps!);
}
