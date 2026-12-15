// node --test workers/dashboard/src/lib/ai-spend.test.ts
// A model id prices as the longest key it starts with, so an alias the table misses falls to its family's row. The
// hold and limit check price a call at the id the app named: a $5 / $25 price on a $15 / $75 model lets a limit
// through three times over.
import assert from "node:assert/strict";
import { test } from "node:test";
import { costMicros } from "./ai-spend.ts";

const M = 1_000_000;
/** Dollars per million input and output tokens, read back from what a million of each costs. */
const rates = (model: string) => [costMicros(model, { inputTokens: M }) / M, costMicros(model, { outputTokens: M }) / M];

test("Opus 4.0 and 4.1 price at $15 / $75 by alias and by dated id", () => {
  for (const model of ["claude-opus-4-0", "claude-opus-4-20250514", "claude-opus-4-1", "claude-opus-4-1-20250805"]) {
    assert.deepEqual(rates(model), [15, 75], model);
  }
});

test("the later Opus 4.x stays at $5 / $25, and Sonnet 4.0 at $3 / $15", () => {
  assert.deepEqual(rates("claude-opus-4-5"), [5, 25]);
  assert.deepEqual(rates("claude-opus-4-8"), [5, 25]);
  assert.deepEqual(rates("claude-sonnet-4-0"), [3, 15]);
  assert.deepEqual(rates("claude-sonnet-4-20250514"), [3, 15]);
});
