// A fake Anthropic Messages API for appOS's AI gateway (cloud/ai.ts): it
// answers "fake reply to <last user text>" and remembers what it was asked.
// Used by the unit tests and, behind the mock server, by the cloud suite.

export interface FakeCall {
  model: string;
  max_tokens: number;
  stream: boolean;
  text: string;
  /** The x-api-key it was called with, when the caller passes it. */
  key?: string;
}

function lastText(body: { messages?: { role: string; content: string | { type: string; text?: string }[] }[] }): string {
  const last = body.messages?.filter((m) => m.role === "user").at(-1);
  if (!last) return "";
  return typeof last.content === "string" ? last.content : last.content.map((c) => c.text ?? "").join("");
}

export function fakeAnthropicResponse(body: Record<string, unknown>, calls: FakeCall[], key?: string): Response {
  const text = lastText(body as Parameters<typeof lastText>[0]);
  const call: FakeCall = { model: String(body.model), max_tokens: Number(body.max_tokens), stream: body.stream === true, text, ...(key !== undefined ? { key } : {}) };
  calls.push(call);
  const reply = `fake reply to ${text}`;
  const usage = { input_tokens: 5, output_tokens: 4 };
  if (!call.stream) {
    return Response.json({ id: "msg_1", type: "message", role: "assistant", model: call.model, content: [{ type: "text", text: reply }], stop_reason: "end_turn", usage });
  }
  const events: [string, unknown][] = [
    ["message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: call.model, content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 1 } } }],
    ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: reply } }],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } }],
    ["message_stop", { type: "message_stop" }],
  ];
  const sse = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
  return new Response(sse, { headers: { "content-type": "text/event-stream" } });
}
