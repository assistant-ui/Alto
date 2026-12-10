// appos.LanguageModel (packages/appos-client/src/language-model.ts) against a fake shell port: the Prompt API's
// shape over the "appos:ai" call. Each scripted answer is the AI SDK stream parts one model call sends.
import { beforeEach, describe, expect, it } from "vitest";
import { LanguageModel, bindShell } from "../../packages/appos-client/src/language-model";
import { withCost } from "../../src/lib/ai-spend";

type Part = { type: string; [k: string]: unknown };
type Call = { options: Record<string, unknown>; model?: string; signal?: AbortSignal };

let calls: Call[];
let answers: ((call: Call) => Part[] | "hang")[];
let permission: string;

const finish = (input = 10, output = 5): Part => ({
  type: "finish",
  finishReason: { unified: "stop" },
  usage: { inputTokens: { total: input }, outputTokens: { total: output, reasoning: 1 } },
  providerMetadata: { appos: { model: "claude-haiku-5-5", costUsd: 0.001 } },
});
const text = (...pieces: string[]): Part[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t" },
  ...pieces.map((delta) => ({ type: "text-delta", id: "t", delta })),
  { type: "text-end", id: "t" },
  finish(),
];
const toolCall = (toolCallId: string, toolName: string, input: unknown): Part[] => [
  { type: "tool-call", toolCallId, toolName, input: JSON.stringify(input) },
  { ...finish(), finishReason: { unified: "tool-calls" } },
];

beforeEach(() => {
  calls = [];
  answers = [];
  permission = "granted";
  bindShell({
    inShell: () => true,
    permission: async () => permission,
    call(options, model, signal) {
      const call = { options: structuredClone(options), model, signal };
      calls.push(call);
      const parts = (answers.shift() ?? (() => text("(no answer scripted)")))(call);
      return new ReadableStream<Part>({
        async start(c) {
          if (parts === "hang") return;
          for (const p of parts) {
            await Promise.resolve();
            c.enqueue(p);
          }
          c.close();
        },
      });
    },
  });
});

const read = async (stream: ReadableStream<string>) => {
  const chunks: string[] = [];
  for (const reader = stream.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) return chunks;
    chunks.push(value);
  }
};
const lastPrompt = () => calls[calls.length - 1].options.prompt as { role: string; content: unknown }[];

describe("appos.LanguageModel", () => {
  it("is available in a shell that hasn't turned AI off", async () => {
    expect(await LanguageModel.availability()).toBe("available");
    expect(await LanguageModel.availability({ expectedInputs: [{ type: "audio" }] })).toBe("unavailable");
    permission = "denied";
    expect(await LanguageModel.availability()).toBe("unavailable");
    expect(await LanguageModel.params()).toBeNull();
  });

  it("streams the answer as deltas, and keeps the conversation", async () => {
    const session = await LanguageModel.create({ initialPrompts: [{ role: "system", content: "Be brief." }], model: "claude-haiku-5-5" });
    answers.push(() => text("Hel", "lo", "!"));
    expect(await read(session.promptStreaming("Hi"))).toEqual(["Hel", "lo", "!"]);
    expect(calls[0].model).toBe("claude-haiku-5-5");
    expect(lastPrompt()).toEqual([
      { role: "system", content: "Be brief." },
      { role: "user", content: [{ type: "text", text: "Hi" }] },
    ]);

    answers.push(() => text("Fine."));
    expect(await session.prompt("How are you?")).toBe("Fine.");
    expect(lastPrompt()).toEqual([
      { role: "system", content: "Be brief." },
      { role: "user", content: [{ type: "text", text: "Hi" }] },
      { role: "assistant", content: [{ type: "text", text: "Hello!" }] },
      { role: "user", content: [{ type: "text", text: "How are you?" }] },
    ]);
    // appOS's usage: two calls, and the shell's cost.
    expect(session.usage).toEqual({ inputTokens: 20, outputTokens: 10, reasoningTokens: 2, costUsd: 0.002 });
    expect(session.contextUsage).toBe(15);
    expect(session.inputUsage).toBe(session.contextUsage);
    expect(session.inputQuota).toBe(session.contextWindow);
  });

  it("sends a responseConstraint as a JSON response format", async () => {
    const session = await LanguageModel.create();
    const schema = { type: "object", properties: { rating: { type: "number" } }, required: ["rating"] };
    answers.push(() => text('{"rating":', "4}"));
    const answer = await session.prompt("Rate it", { responseConstraint: schema });
    expect(JSON.parse(answer)).toEqual({ rating: 4 });
    expect(calls[0].options.responseFormat).toEqual({ type: "json", schema });
    await expect(session.prompt("x", { omitResponseConstraintInput: true })).rejects.toThrow(TypeError);
    await expect(session.prompt("x", { responseConstraint: /a+/ as never })).rejects.toMatchObject({ name: "NotSupportedError" });
  });

  it("runs the tool loop: calls, results back to the model, then the answer", async () => {
    const seen: unknown[] = [];
    const session = await LanguageModel.create({
      tools: [
        {
          name: "getWeather",
          description: "The weather in a city.",
          inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
          execute: async (args: { city: string }) => {
            seen.push(args);
            return { city: args.city, celsius: 21 };
          },
        },
        { name: "broken", inputSchema: { type: "object" }, execute: () => Promise.reject(new Error("no network")) },
      ],
    });
    answers.push(() => toolCall("c1", "getWeather", { city: "Paris" }));
    answers.push(() => toolCall("c2", "broken", {}));
    answers.push(() => text("It's 21 °C in Paris."));
    expect(await session.prompt("Weather in Paris?")).toBe("It's 21 °C in Paris.");
    expect(seen).toEqual([{ city: "Paris" }]);
    expect(calls).toHaveLength(3);
    expect(calls[0].options.tools).toEqual([
      { type: "function", name: "getWeather", description: "The weather in a city.", inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } },
      { type: "function", name: "broken", inputSchema: { type: "object" } },
    ]);
    expect(lastPrompt().slice(1)).toEqual([
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "c1", toolName: "getWeather", input: { city: "Paris" } }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "c1", toolName: "getWeather", output: { type: "json", value: { city: "Paris", celsius: 21 } } }] },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "c2", toolName: "broken", input: {} }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "c2", toolName: "broken", output: { type: "error-text", value: "no network" } }] },
    ]);
    expect(session.usage.inputTokens).toBe(30);
    await expect(LanguageModel.create({ tools: [{ name: "x", inputSchema: { type: "object" } } as never] })).rejects.toThrow(TypeError);
  });

  it("aborts a prompt by its signal, and keeps nothing of it", async () => {
    const session = await LanguageModel.create();
    answers.push(() => "hang");
    const stop = new AbortController();
    const pending = session.prompt("Long one", { signal: stop.signal });
    await new Promise((r) => setTimeout(r, 0));
    stop.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(calls[0].signal?.aborted).toBe(true);
    answers.push(() => text("ok"));
    await session.prompt("Next");
    expect(lastPrompt()).toEqual([{ role: "user", content: [{ type: "text", text: "Next" }] }]);
    await expect(session.prompt("x", { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
    await expect(LanguageModel.create({ signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("destroy() aborts what runs and refuses what comes", async () => {
    const session = await LanguageModel.create();
    answers.push(() => "hang");
    const pending = session.prompt("Long one");
    await new Promise((r) => setTimeout(r, 0));
    session.destroy();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(session.prompt("again")).rejects.toMatchObject({ name: "AbortError" });
    await expect(session.append("again")).rejects.toMatchObject({ name: "AbortError" });
  });

  it("append() adds to the conversation; clone() goes on from it on its own", async () => {
    const session = await LanguageModel.create({ initialPrompts: [{ role: "system", content: "S" }] });
    await session.append([{ role: "user", content: "Remember 7." }, { role: "assistant", content: "Got it." }]);
    expect(calls).toHaveLength(0);
    const copy = await session.clone();
    answers.push(() => text("7"));
    expect(await copy.prompt("Which number?")).toBe("7");
    expect(lastPrompt()).toEqual([
      { role: "system", content: "S" },
      { role: "user", content: [{ type: "text", text: "Remember 7." }] },
      { role: "assistant", content: [{ type: "text", text: "Got it." }] },
      { role: "user", content: [{ type: "text", text: "Which number?" }] },
    ]);
    answers.push(() => text("ok"));
    await session.prompt("Hi");
    // The original never saw the clone's turn.
    expect(lastPrompt()).toHaveLength(4);
    expect(lastPrompt()[3]).toEqual({ role: "user", content: [{ type: "text", text: "Hi" }] });
  });

  it("runs prompts one at a time, in order", async () => {
    const session = await LanguageModel.create();
    answers.push(() => text("one"));
    answers.push(() => text("two"));
    const [a, b] = await Promise.all([session.prompt("1"), session.prompt("2")]);
    expect([a, b]).toEqual(["one", "two"]);
    expect(lastPrompt().map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("checks messages as the Prompt API does", async () => {
    await expect(LanguageModel.create({ initialPrompts: [{ role: "user", content: "a" }, { role: "system", content: "late" }] })).rejects.toThrow(TypeError);
    const session = await LanguageModel.create();
    await expect(session.prompt([{ role: "assistant", content: "x", prefix: true }, { role: "user", content: "y" }])).rejects.toMatchObject({ name: "SyntaxError" });
    await expect(session.prompt([{ role: "user", content: [{ type: "image", value: new Uint8Array([1]) }] }])).rejects.toMatchObject({ name: "NotSupportedError" });
    const withImages = await LanguageModel.create({ expectedInputs: [{ type: "text" }, { type: "image" }] });
    answers.push(() => text("A dot."));
    await withImages.prompt([{ role: "user", content: [{ type: "text", value: "What is it?" }, { type: "image", value: new Blob([new Uint8Array([1, 2])], { type: "image/png" }) }] }]);
    expect(lastPrompt()[0].content).toEqual([
      { type: "text", text: "What is it?" },
      { type: "file", mediaType: "image/png", data: "AQI=" },
    ]);
  });

  it("tells reasoning and usage as events", async () => {
    const session = await LanguageModel.create({ thinkingEffort: "low" });
    const thoughts: string[] = [];
    const used: unknown[] = [];
    session.addEventListener("reasoning", (e) => thoughts.push((e as Event & { delta: string }).delta));
    session.addEventListener("usage", (e) => used.push((e as Event & { usage: unknown }).usage));
    answers.push(() => [{ type: "reasoning-delta", id: "r", delta: "Hmm." }, ...text("Yes.")]);
    expect(await session.prompt("?")).toBe("Yes.");
    expect(calls[0].options.reasoning).toBe("low");
    expect(thoughts).toEqual(["Hmm."]);
    expect(used).toEqual([{ inputTokens: 10, outputTokens: 5, reasoningTokens: 1, costUsd: 0.001, model: "claude-haiku-5-5" }]);
  });

  it("rejects with the shell's error", async () => {
    const session = await LanguageModel.create();
    const error = Object.assign(new Error("Set up AI in appOS Settings."), { code: "not-configured" });
    answers.push(() => [{ type: "error", error }]);
    await expect(session.prompt("Hi")).rejects.toMatchObject({ code: "not-configured" });
  });
});

describe("the shell's cost on a finish part", () => {
  it("adds providerMetadata.appos to a finish part only", () => {
    const part = { type: "finish", usage: { inputTokens: { total: 1_000_000 }, outputTokens: { total: 0 } }, providerMetadata: { anthropic: { x: 1 } } };
    expect(withCost(part, "claude-haiku-5-5").providerMetadata).toEqual({ anthropic: { x: 1 }, appos: { model: "claude-haiku-5-5", costUsd: 0.1 } });
    const delta = { type: "text-delta", delta: "x" };
    expect(withCost(delta, "claude-haiku-5-5")).toBe(delta);
  });
});
