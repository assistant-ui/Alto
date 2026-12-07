// @vitest-environment happy-dom
// The VS Code app's language model (apps/vscode): the workbench's chat requests as appOS AI calls and the calls' parts
// and errors back (src/chat-request.ts), and the page's end of the port that carries a framed workbench's calls
// (src/appos-bridge.ts), with the shell's aiCall stood in for.
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { StreamPart } from "appos-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BridgeReply } from "../../apps/vscode/src/appos-bridge";
import { estimateTokens, fromStreamPart, languageModelError, type Message, type RequestOptions, toCallOptions } from "../../apps/vscode/src/chat-request";

/** The workbench's messages (IChatMessage), as the extension host converts an extension's. */
const messages = (list: { role: number; content: unknown[] }[]) => list as Message[];
const options = (o: Partial<{ tools: unknown[]; toolMode: number }> = {}) => ({ modelOptions: {}, toolMode: 1, ...o }) as RequestOptions;
/** ChatMessageRole's values. */
const SYSTEM = 0;
const USER = 1;
const ASSISTANT = 2;
const text = (value: unknown) => ({ type: "text", value });

describe("a chat request as an appOS AI call", () => {
  it("maps text, tool calls and tool results, naming each result after its call", () => {
    const call = toCallOptions(
      messages([
        { role: SYSTEM, content: [text("Be brief.")] },
        { role: USER, content: [text("Weather in "), text("Paris?"), { type: "image_url", value: { mimeType: "image/png", data: new Uint8Array() } }] },
        { role: ASSISTANT, content: [text("Checking."), { type: "tool_use", toolCallId: "c1", name: "weather", parameters: { city: "Paris" } }] },
        { role: USER, content: [{ type: "tool_result", toolCallId: "c1", value: [text("18"), { type: "prompt_tsx", value: { unit: "C" } }] }, text("And Rome?")] },
      ]),
      options(),
    );
    expect(call).toEqual({
      prompt: [
        { role: "system", content: "Be brief." },
        { role: "user", content: [{ type: "text", text: "Weather in " }, { type: "text", text: "Paris?" }] },
        { role: "assistant", content: [{ type: "text", text: "Checking." }, { type: "tool-call", toolCallId: "c1", toolName: "weather", input: { city: "Paris" } }] },
        { role: "tool", content: [{ type: "tool-result", toolCallId: "c1", toolName: "weather", output: { type: "text", value: '18{"unit":"C"}' } }] },
        { role: "user", content: [{ type: "text", text: "And Rome?" }] },
      ],
    });
  });

  it("leaves out data parts and empty user messages, and names a result whose call it never saw as nothing", () => {
    const call = toCallOptions(
      messages([
        { role: ASSISTANT, content: [{ type: "data", mimeType: "image/png", data: new Uint8Array() }, text("Done.")] },
        { role: USER, content: [{ type: "tool_result", toolCallId: "gone", value: [text("ok")] }] },
      ]),
      options(),
    );
    expect(call.prompt).toEqual([
      { role: "assistant", content: [{ type: "text", text: "Done." }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "gone", toolName: "", output: { type: "text", value: "ok" } }] },
    ]);
  });

  it("passes tools as functions, and a required tool mode as the tool choice", () => {
    const tools = [{ name: "weather", description: "The weather", inputSchema: { type: "object", properties: { city: { type: "string" } } } }, { name: "now", description: "The time" }];
    const call = toCallOptions(messages([{ role: USER, content: [text("Hi")] }]), options({ tools, toolMode: 2 }));
    expect(call.tools).toEqual([
      { type: "function", name: "weather", description: "The weather", inputSchema: tools[0].inputSchema },
      { type: "function", name: "now", description: "The time", inputSchema: { type: "object", properties: {} } },
    ]);
    expect(call.toolChoice).toEqual({ type: "required" });
    expect(toCallOptions(messages([]), options({ tools })).toolChoice).toEqual({ type: "auto" });
  });

  it("takes text and tool calls from the stream and nothing else", () => {
    expect(fromStreamPart({ type: "text-delta", id: "1", delta: "Hi" })).toEqual({ type: "text", value: "Hi" });
    expect(fromStreamPart({ type: "tool-call", toolCallId: "c1", toolName: "weather", input: '{"city":"Paris"}' })).toEqual({ type: "tool_use", toolCallId: "c1", name: "weather", parameters: { city: "Paris" } });
    expect(fromStreamPart({ type: "tool-call", toolCallId: "c2", toolName: "now", input: "" })).toEqual({ type: "tool_use", toolCallId: "c2", name: "now", parameters: {} });
    expect(fromStreamPart({ type: "text-start", id: "1" })).toBeUndefined();
  });

  it("turns appOS's error codes into LanguageModelError kinds with short messages", () => {
    expect(languageModelError({ code: "not-configured", message: "x" })).toEqual({ kind: "NotFound", message: "Set up AI in appOS Settings." });
    expect(languageModelError({ code: "denied", message: "x" })).toEqual({ kind: "NoPermissions", message: "appOS AI isn't allowed for this app." });
    expect(languageModelError({ code: "rate-limited", message: "Try again in 30 s." })).toEqual({ kind: "Blocked", message: "Try again in 30 s." });
    expect(languageModelError({ code: "unavailable", message: "x" })).toEqual({ kind: "", message: "appOS AI isn't available here." });
    expect(languageModelError({ code: "over-limit", message: "Over $5 today." })).toEqual({ kind: "Blocked", message: "Over $5 today." });
    expect(languageModelError({ code: "provider", message: "Overloaded." })).toEqual({ kind: "", message: "Overloaded." });
  });

  it("estimates tokens at four characters each", () => {
    expect(estimateTokens("12345")).toBe(2);
    expect(estimateTokens(messages([{ role: USER, content: [text("1234"), text("5678")] }])[0])).toBe(2);
  });
});

// The shell's side of aiCall: each test sets what the next call streams.
const shell = vi.hoisted(() => ({ parts: [] as unknown[], fail: undefined as Error | undefined, hang: false, cancelled: 0, calls: [] as unknown[], models: [] as unknown[] }));
vi.mock("appos-client", async (actual) => ({
  ...(await actual<typeof import("appos-client")>()),
  aiCall(options: Record<string, unknown>, model?: string) {
    if (shell.fail) throw shell.fail;
    shell.calls.push(options);
    shell.models.push(model);
    return new ReadableStream<StreamPart>({
      start(controller) {
        for (const part of shell.parts) controller.enqueue(part as StreamPart);
        if (!shell.hang) controller.close();
      },
      cancel: () => void shell.cancelled++,
    });
  },
}));

describe("the page's end of the port", () => {
  afterEach(() => Object.assign(shell, { parts: [], fail: undefined, hang: false, cancelled: 0, calls: [], models: [] }));

  async function bridge() {
    const { createAppOSBridgePort } = await import("../../apps/vscode/src/appos-bridge");
    const port = createAppOSBridgePort();
    const replies: BridgeReply[] = [];
    port.onmessage = (e) => replies.push(e.data);
    const settled = (id: number) => vi.waitFor(() => expect(replies.some((r) => r.id === id && !("part" in r))).toBe(true));
    return { port, replies, settled };
  }

  const delta = (delta: string): LanguageModelV4StreamPart => ({ type: "text-delta", id: "1", delta });

  it("streams a call's parts back, then done", async () => {
    shell.parts = [delta("Hello"), delta(" there")];
    const { port, replies, settled } = await bridge();
    port.postMessage({ type: "chat", id: 7, options: { prompt: [] } });
    await settled(7);
    expect(replies).toEqual([{ id: 7, part: delta("Hello") }, { id: 7, part: delta(" there") }, { id: 7, done: true }]);
    expect(shell.calls).toEqual([{ prompt: [] }]);
    port.close();
  });

  it("serves the frame's calls, model hint included, through bridgeCall", async () => {
    const { bridgeCall, createAppOSBridgePort } = await import("../../apps/vscode/src/appos-bridge");
    shell.parts = [delta("Hi")];
    const call = bridgeCall(createAppOSBridgePort());
    const parts: LanguageModelV4StreamPart[] = [];
    for await (const part of call({ prompt: [] }, new AbortController().signal, "claude-opus-5-5")) parts.push(part);
    expect(parts).toEqual([delta("Hi")]);
    expect(shell.models).toEqual(["claude-opus-5-5"]);
  });

  it("answers appOS's errors, in the stream or before it, with their code", async () => {
    const { CloudError } = await import("appos-client");
    shell.parts = [delta("Hel"), { type: "error", error: new CloudError("rate-limited", "Too many requests.") }];
    const { port, replies, settled } = await bridge();
    port.postMessage({ type: "chat", id: 1, options: { prompt: [] } });
    await settled(1);
    shell.fail = new CloudError("no-shell", "Open this app from appOS.");
    port.postMessage({ type: "chat", id: 2, options: { prompt: [] } });
    await settled(2);
    shell.fail = new TypeError("Failed to fetch");
    port.postMessage({ type: "chat", id: 3, options: { prompt: [] } });
    await settled(3);
    expect(replies).toEqual([
      { id: 1, part: delta("Hel") },
      { id: 1, error: { code: "rate-limited", message: "Too many requests." } },
      { id: 2, error: { code: "no-shell", message: "Open this app from appOS." } },
      { id: 3, error: { code: "error", message: "Failed to fetch" } },
    ]);
    port.close();
  });

  it("makes no call the workbench cancelled before it started", async () => {
    const { shellCall } = await import("../../apps/vscode/src/language-model");
    const controller = new AbortController();
    controller.abort();
    for await (const part of shellCall({ prompt: [] }, controller.signal)) throw new Error(`unexpected ${JSON.stringify(part)}`);
    expect(shell.calls).toEqual([]);
  });

  it("cancels the shell's call when the extension cancels", async () => {
    shell.parts = [delta("Hel")];
    shell.hang = true;
    const { port, replies, settled } = await bridge();
    port.postMessage({ type: "chat", id: 3, options: { prompt: [] } });
    await vi.waitFor(() => expect(replies).toEqual([{ id: 3, part: delta("Hel") }]));
    port.postMessage({ type: "cancel", id: 3 });
    await settled(3);
    expect(shell.cancelled).toBe(1);
    port.close();
  });
});
