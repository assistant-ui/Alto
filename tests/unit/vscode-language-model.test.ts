// @vitest-environment happy-dom
// The VS Code app's language model as the workbench's main thread takes it (apps/vscode/src/language-model.ts, the
// `languageModelProvider` of patches/embedder-language-model.patch): the workbench's request in, its response
// parts and LanguageModelErrors out, and cancelling, over a stand-in call.
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { describe, expect, it } from "vitest";
import { type Call, languageModelProvider } from "../../apps/vscode/src/language-model";

const delta = (delta: string): LanguageModelV4StreamPart => ({ type: "text-delta", id: "1", delta });

/** A call that streams `parts`, then fails with `error` if given, and records what it was asked and whether it was aborted. */
function fakeCall(parts: LanguageModelV4StreamPart[], error?: unknown) {
  const seen = { options: [] as unknown[], models: [] as (string | undefined)[], aborted: false };
  const call: Call = async function* (options, signal, model) {
    seen.options.push(options);
    seen.models.push(model);
    signal.addEventListener("abort", () => (seen.aborted = true));
    for (const part of parts) yield part;
    if (error) throw error;
  };
  return { call, seen };
}

const collect = async (stream: AsyncIterable<unknown>) => {
  const parts: unknown[] = [];
  for await (const part of stream) parts.push(part);
  return parts;
};

describe("the appos model on the workbench's main thread", () => {
  it("names one model for the vendor its built-in extension contributes", () => {
    const provider = languageModelProvider(fakeCall([]).call);
    expect(provider).toMatchObject({ vendor: "appos", extensionId: "appos.workspace-fs", label: "appOS" });
    expect(provider.models).toEqual([expect.objectContaining({ id: "appos", toolCalling: true })]);
  });

  it("makes the call from the workbench's messages and streams its text and tool calls back", async () => {
    const { call, seen } = fakeCall([delta("Hi"), { type: "tool-call", toolCallId: "c1", toolName: "now", input: "{}" }]);
    const response = await languageModelProvider(call).sendChatRequest("appos", [{ role: 1, content: [{ type: "text", value: "Time?" }] }], {}, new AbortController().signal);
    expect(await collect(response.stream)).toEqual([{ type: "text", value: "Hi" }, { type: "tool_use", toolCallId: "c1", name: "now", parameters: {} }]);
    await expect(response.result).resolves.toBeUndefined();
    expect(seen.options).toEqual([{ prompt: [{ role: "user", content: [{ type: "text", text: "Time?" }] }] }]);
  });

  it("passes the extension's model id to the call as a hint, and none for anything but a string", async () => {
    const { call, seen } = fakeCall([]);
    const provider = languageModelProvider(call);
    for (const options of [{ modelOptions: { model: "claude-opus-5-5" } }, { modelOptions: { model: 5 } }, {}]) {
      await collect((await provider.sendChatRequest("appos", [], options, new AbortController().signal)).stream);
    }
    expect(seen.models).toEqual(["claude-opus-5-5", undefined, undefined]);
  });

  it("ends with the LanguageModelError the extension host rebuilds, from appOS's error code", async () => {
    const { call } = fakeCall([delta("Hel")], Object.assign(new Error("Too many requests."), { code: "denied" }));
    const response = await languageModelProvider(call).sendChatRequest("appos", [], {}, new AbortController().signal);
    const failure = await collect(response.stream).catch((e: unknown) => e);
    expect(failure).toMatchObject({ name: "LanguageModelError", code: "NoPermissions", message: "appOS AI isn't allowed for this app." });
    await expect(response.result).rejects.toBe(failure);
  });

  it("passes the workbench's cancellation to the call", async () => {
    const seen = { aborted: false };
    const call: Call = async function* (_options, signal) {
      yield delta("a");
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
      seen.aborted = true;
    };
    const controller = new AbortController();
    const response = await languageModelProvider(call).sendChatRequest("appos", [], {}, controller.signal);
    const stream = response.stream[Symbol.asyncIterator]();
    expect((await stream.next()).value).toEqual({ type: "text", value: "a" });
    const rest = stream.next();
    controller.abort();
    expect((await rest).done).toBe(true);
    expect(seen.aborted).toBe(true);
  });
});
