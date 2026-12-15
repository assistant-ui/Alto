// node --test apps/draw/test/move.test.ts
// The board Draw kept for a device file moves into the file's board (src/move.ts): every kept stroke the file lacks
// goes in, in batches; a move cut short finishes; a file drawn on since is left as it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Stroke } from "../src/board.ts";
import { batches, moveBoard } from "../src/move.ts";

const stroke = (id: string, points = 2): Stroke => ({ id, color: "#111111", size: 0.004, points: Array.from({ length: points }, (_, i) => i / 100) });

/** The kept board as backend strokes(from) pages it: `per` strokes a page. */
const pages = (kept: Stroke[], per = 2) => async (from: number) => ({
  strokes: kept.slice(from, from + per),
  ...(from + per < kept.length ? { next: from + per } : {}),
});

test("every page of the kept board goes into an empty file", async () => {
  const kept = ["a", "b", "c", "d", "e"].map((id) => stroke(id));
  const took: Stroke[][] = [];
  assert.equal(await moveBoard(pages(kept), [], async (s) => took.push(s)), true);
  assert.deepEqual(took.flat().map((s) => s.id), ["a", "b", "c", "d", "e"]);
});

test("a move cut short finishes: only the strokes the file lacks go in", async () => {
  const kept = ["a", "b", "c"].map((id) => stroke(id));
  const took: Stroke[] = [];
  assert.equal(await moveBoard(pages(kept), [stroke("a")], async (s) => took.push(...s)), true);
  assert.deepEqual(took.map((s) => s.id), ["b", "c"]);
});

test("a file drawn on since keeps its board: nothing goes in", async () => {
  const kept = ["a", "b"].map((id) => stroke(id));
  let calls = 0;
  assert.equal(await moveBoard(pages(kept), [stroke("a"), stroke("mine")], async () => calls++), false);
  assert.equal(calls, 0);
});

test("a file that already holds every kept stroke takes nothing and is done", async () => {
  const kept = ["a", "b"].map((id) => stroke(id));
  let calls = 0;
  assert.equal(await moveBoard(pages(kept), kept, async () => calls++), true);
  assert.equal(calls, 0);
});

test("batches stay within what one request carries, in order", () => {
  const big = Array.from({ length: 40 }, (_, i) => stroke(`s${i}`, 4000));
  const all = batches(big);
  assert.ok(all.length > 1);
  for (const b of all) assert.ok(b.length === 1 || JSON.stringify(b).length <= 256 * 1024 + b.length);
  assert.deepEqual(all.flat().map((s) => s.id), big.map((s) => s.id));
  assert.deepEqual(batches([]), []);
});
