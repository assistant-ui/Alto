// node --test packages/appos-host/src/ai.test.ts
// A page's spendLimit (embedApp's option): 0 allows no AI spend, and a value that isn't a limit throws instead of
// quietly becoming the $5 default.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiBudget, pageSpendLimit, type SpendStore } from "./ai.ts";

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
    (e: { code?: string; message?: string }) => e.code === "over-limit" && /\(\$0\/day\)/.test(e.message ?? ""),
  );
});

test("a value that isn't a limit throws, naming spendLimit and the range", () => {
  for (const v of [-1, Number.NaN, Infinity, 10_000.01, 0.001, "5"]) {
    assert.throws(() => pageSpendLimit(v), (e: Error) => e instanceof RangeError && /spendLimit/.test(e.message) && /10000/.test(e.message), String(v));
  }
});
