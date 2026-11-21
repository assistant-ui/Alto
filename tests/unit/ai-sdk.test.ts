// appos-client/ai-sdk: apposModel() speaks the shell's "appos:ai" port.
import { afterEach, beforeAll, describe, expect, it } from "vitest";

type Shell = (port: MessagePort, first: Record<string, unknown>) => void;
let shell: Shell = () => {};
const posted: { msg: unknown; origin: string }[] = [];

beforeAll(() => {
  // A frame inside a shell on https://shell.test.
  const parent = {
    postMessage(msg: unknown, origin: string, transfer: MessagePort[] = []) {
      posted.push({ msg, origin });
      const port = transfer[0];
      if (!port) return;
      port.onmessage = (e) => shell(port, e.data as Record<string, unknown>);
    },
  };
  Object.assign(globalThis, {
    window: { parent },
    location: { hash: "", pathname: "/", search: "", ancestorOrigins: ["https://shell.test"] },
    document: { title: "Test", referrer: "" },
    history: { state: null, replaceState() {} },
  });
});

afterEach(() => {
  posted.length = 0;
  shell = () => {};
});

const prompt = [{ role: "user", content: [{ type: "text", text: "Hi" }] }];

async function read(stream: ReadableStream<unknown>) {
  const out: unknown[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out.push(value);
  }
}

describe("apposModel", () => {
  it("is a LanguageModelV4 that streams the shell's parts", async () => {
    const { apposModel } = await import("../../packages/appos-client/src/ai-sdk");
    let call: Record<string, unknown> | undefined;
    shell = (port, msg) => {
      call = msg;
      port.postMessage({ part: { type: "text-delta", id: "1", delta: "Hel" } });
      port.postMessage({ part: { type: "text-delta", id: "1", delta: "lo" } });
      port.postMessage({ done: true });
    };
    const model = apposModel("claude-haiku-5-5");
    expect(model).toMatchObject({ specificationVersion: "v4", provider: "appos", modelId: "claude-haiku-5-5" });
    const { stream } = await model.doStream({
      prompt: prompt as never,
      maxOutputTokens: 100,
      headers: { "x-secret": "no" },
      abortSignal: new AbortController().signal,
    });
    const parts = await read(stream);
    expect(parts.map((p) => (p as { delta: string }).delta).join("")).toBe("Hello");
    expect(posted[0]).toEqual({ msg: { type: "appos:ai" }, origin: "https://shell.test" });
    // Headers and the signal stay in the frame; the model id is a hint.
    expect(call).toEqual({ op: "stream", model: "claude-haiku-5-5", options: { prompt, maxOutputTokens: 100 } });
  });

  it("sends no model hint for the default model", async () => {
    const { apposModel } = await import("../../packages/appos-client/src/ai-sdk");
    let call: Record<string, unknown> | undefined;
    shell = (port, msg) => {
      call = msg;
      port.postMessage({ done: true });
    };
    await read((await apposModel().doStream({ prompt: prompt as never })).stream);
    expect(call?.model).toBeUndefined();
  });

  it("turns shell errors into errors with a code", async () => {
    const { apposModel } = await import("../../packages/appos-client/src/ai-sdk");
    shell = (port) => port.postMessage({ error: { code: "rate-limited", message: "Slow down." } });
    const { stream } = await apposModel().doStream({ prompt: prompt as never });
    await expect(read(stream)).rejects.toMatchObject({ code: "rate-limited", message: "Slow down." });
  });

  it("tells the shell when the call is aborted", async () => {
    const { apposModel } = await import("../../packages/appos-client/src/ai-sdk");
    const seen: unknown[] = [];
    shell = (_port, msg) => seen.push(msg);
    const abort = new AbortController();
    await apposModel().doStream({ prompt: prompt as never, abortSignal: abort.signal });
    await new Promise((r) => setTimeout(r, 10));
    abort.abort();
    await new Promise((r) => setTimeout(r, 10));
    expect(seen.map((m) => (m as { op: string }).op)).toEqual(["stream", "abort"]);
  });

  it("generates by collecting the stream", async () => {
    const { apposModel } = await import("../../packages/appos-client/src/ai-sdk");
    const usage = { inputTokens: { total: 1 }, outputTokens: { total: 2 } };
    shell = (port) => {
      port.postMessage({ part: { type: "stream-start", warnings: [] } });
      port.postMessage({ part: { type: "text-start", id: "1" } });
      port.postMessage({ part: { type: "text-delta", id: "1", delta: "Hel" } });
      port.postMessage({ part: { type: "text-delta", id: "1", delta: "lo" } });
      port.postMessage({ part: { type: "text-end", id: "1" } });
      port.postMessage({ part: { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage } });
      port.postMessage({ done: true });
    };
    const result = await apposModel().doGenerate({ prompt: prompt as never });
    expect(result).toMatchObject({ content: [{ type: "text", text: "Hello" }], finishReason: { unified: "stop" }, usage, warnings: [] });
  });
});
