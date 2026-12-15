// node --test apps/aigateway/backend/test/usage.test.mjs
// What the Calls list (Gateway usage()) records for a role call: a finished stream's usage as the provider reported it,
// and for a call the app stopped first, what it sent and streamed, estimated as appOS's own gateway charges one
// (callMeter), never nothing: the provider bills the person's key for those either way. AI Gateway runs on
// scripts/app-stub.mjs, called as the host calls its role (x-appos-serving), with a fake Anthropic on globalThis.fetch.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startStub } from "../../../../scripts/app-stub.mjs";

const PROMPT = "Summarize this. ".repeat(1000);
const START = {
  type: "message_start",
  message: { id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1234, output_tokens: 1 } },
};
const TEXT = [
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "The first part of a long answer, " } },
];
const STOP = [
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 56 } },
  { type: "message_stop" },
];

/** The fake Anthropic's answer to the call a test makes: (init) => a Response, or a promise of one. */
let anthropic;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => (new URL(input instanceof Request ? input.url : String(input)).hostname === "api.anthropic.com" ? anthropic(init) : realFetch(input, init));

/** Anthropic's stream of `events`, left open unless `end`; `stopped` settles once the gateway cancels it. */
function sse(events, end) {
  const enc = new TextEncoder();
  let cancelled;
  const stopped = new Promise((r) => (cancelled = r));
  const body = new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
      if (end) c.close();
    },
    cancel: () => cancelled(),
  });
  return { response: new Response(body, { headers: { "content-type": "text/event-stream" } }), stopped };
}

let stub;
before(async () => {
  stub = await startStub("aigateway");
  await rpc("setKey", "anthropic", `sk-ant-${"x".repeat(24)}`);
});
after(() => {
  globalThis.fetch = realFetch;
  return stub?.close();
});

async function rpc(method, ...args) {
  const res = await fetch(`${stub.url}/__appos/actor/stub/_rpc`, { method: "POST", body: JSON.stringify({ method, args }) });
  const { result, message } = await res.json();
  assert.equal(res.status, 200, message);
  return result;
}

/** A streamed call from `app`, as the host sends the role's calls. */
const call = (app, signal, model = "claude-haiku-5-5") =>
  fetch(`${stub.url}/__appos/actor/stub/appos/ai-gateway/v1/language-model`, {
    method: "POST",
    signal,
    headers: {
      "x-appos-user": "simon",
      "x-appos-roles": "owner",
      "x-appos-serving": `ai-gateway ${app}`,
      "ai-language-model-id": `anthropic/${model}`,
      "ai-language-model-streaming": "true",
    },
    body: JSON.stringify({ prompt: [{ role: "user", content: [{ type: "text", text: PROMPT }] }] }),
  });

const recorded = async (app) => (await rpc("usage")).filter((u) => u.app === app);

test("a finished stream records the provider's usage", async () => {
  anthropic = () => sse([START, ...TEXT, ...STOP], true).response;
  const res = await call("did:web:finished.example");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /"type":"finish"/);
  assert.deepEqual(
    (await recorded("did:web:finished.example")).map(({ calls, inputTokens, outputTokens }) => ({ calls, inputTokens, outputTokens })),
    [{ calls: 1, inputTokens: 1234, outputTokens: 56 }],
  );
});

test("a call Anthropic's fallback served records every attempt, as it is priced", async () => {
  const iterations = [
    { type: "message", model: "claude-sonnet-5-5", input_tokens: 1234, output_tokens: 10 },
    { type: "fallback_message", model: "claude-opus-5-5", input_tokens: 1200, output_tokens: 56, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 },
  ];
  anthropic = () =>
    sse(
      [
        { ...START, message: { ...START.message, model: "claude-sonnet-5-5" } },
        ...TEXT,
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { input_tokens: 1200, output_tokens: 56, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, iterations } },
        { type: "message_stop" },
      ],
      true,
    ).response;
  const res = await call("did:web:fallback.example", undefined, "claude-sonnet-5-5");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /"type":"finish"/);
  assert.deepEqual(
    (await recorded("did:web:fallback.example")).map(({ calls, inputTokens, outputTokens }) => ({ calls, inputTokens, outputTokens })),
    [{ calls: 1, inputTokens: 1234 + 1200 + 100 + 20, outputTokens: 10 + 56 }],
  );
});

test("a stream the app stops before its finish records its prompt and what streamed, not zero", async () => {
  let upstream;
  anthropic = () => {
    upstream = sse([START, ...TEXT], false);
    return upstream.response;
  };
  const res = await call("did:web:stopped.example");
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  let seen = "";
  while (!seen.includes('"type":"text-delta"')) seen += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  // The gateway records before it cancels the provider's stream.
  await upstream.stopped;
  const [row] = await recorded("did:web:stopped.example");
  assert.equal(row?.calls, 1);
  assert.ok(row.inputTokens >= PROMPT.length / 3, `input ${row.inputTokens}: the prompt, estimated`);
  assert.ok(row.outputTokens > 0, `output ${row.outputTokens}: what streamed, estimated`);
});

test("a call stopped before the provider answers records its prompt", async () => {
  let reached;
  const asked = new Promise((r) => (reached = r));
  let aborted;
  const stopped = new Promise((r) => (aborted = r));
  anthropic = (init) =>
    new Promise((_, reject) => {
      init.signal.addEventListener("abort", () => {
        reject(init.signal.reason);
        aborted();
      });
      reached();
    });
  const app = new AbortController();
  const answered = call("did:web:aborted.example", app.signal).catch(() => {});
  await asked;
  app.abort();
  await answered;
  await stopped;
  const [row] = await recorded("did:web:aborted.example");
  assert.equal(row?.calls, 1);
  assert.ok(row.inputTokens >= PROMPT.length / 3, `input ${row.inputTokens}: the prompt, estimated`);
});
