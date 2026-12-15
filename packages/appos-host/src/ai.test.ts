// node --test packages/appos-host/src/ai.test.ts
// A page's spendLimit (embedApp's option): 0 allows no AI spend, and a value that isn't a limit throws instead of
// quietly becoming the $5 default. A call is sent no more output than its hold covers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiBudget, pageSpendLimit, serveAiPort, type SpendStore } from "./ai.ts";

const memory = (): SpendStore => {
  let value: string | null = null;
  return { get: () => value, set: (v) => (value = v) };
};
const call = { input: 1_000, perOutputToken: 15, asked: 1_000 };

test("missing is $5, null is no limit, a number is that many dollars", () => {
  assert.equal(pageSpendLimit(undefined), 5);
  assert.equal(pageSpendLimit(null), null);
  assert.equal(pageSpendLimit(2.5), 2.5);
  assert.equal(pageSpendLimit(10_000), 10_000);
});

test("0 allows no AI spend: the call is refused as over the limit", () => {
  assert.equal(pageSpendLimit(0), 0);
  const budget = aiBudget("app-zero", () => pageSpendLimit(0), memory());
  assert.throws(
    () => budget.start(call, () => {}),
    (e: { code?: string; message?: string }) => e.code === "over-limit" && e.message === "This site doesn't let this app spend on AI.",
  );
});

test("a value that isn't a limit throws, naming spendLimit and the range", () => {
  for (const v of [-1, Number.NaN, Infinity, 10_000.01, 0.001, "5"]) {
    assert.throws(() => pageSpendLimit(v), (e: Error) => e instanceof RangeError && /spendLimit/.test(e.message) && /10000/.test(e.message), String(v));
  }
});

test("a call that sets no maxOutputTokens is sent what its hold covers, not the provider's default", async () => {
  // Left unset, @ai-sdk/anthropic asks for the model's most (128,000 on current Claude models), while the hold is 4,096.
  for (const options of [{ prompt: [] }, { prompt: [], providerOptions: { anthropic: { thinking: { type: "adaptive" } } } }]) {
    const budget = aiBudget("app-cap", () => 5, memory());
    let held = 0;
    const watched: typeof budget = {
      start: (cost, fit) =>
        budget.start(cost, (most) => {
          held = most;
          fit(most);
        }),
    };
    let sent: Record<string, unknown> | undefined;
    const { port1, port2 } = new MessageChannel();
    const done = new Promise<unknown>((resolve) => {
      port2.onmessage = (e) => (e.data?.done || e.data?.error) && resolve(e.data);
    });
    serveAiPort(
      port1,
      async function* (request) {
        sent = request.options;
        yield { type: "finish", finishReason: "stop", usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } };
      },
      async () => true,
      watched,
    );
    port2.postMessage({ op: "stream", options });
    assert.deepEqual(await done, { done: true });
    port2.close();
    assert.equal(held, 4096);
    assert.equal(sent?.maxOutputTokens, held, JSON.stringify(options));
  }
});
