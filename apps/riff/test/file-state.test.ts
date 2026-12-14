// node --test apps/riff/test/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionState } from "../shared/protocol.ts";
import { assemble, batches, diff, fromItems, type Op, toItems } from "../src/engine/file-state.ts";
import { PART_BYTES } from "../src/engine/parts.ts";

const state = (lines: number, word = "words"): SessionState => ({
  subjectsText: '{"subjects":[],"timeline":[]}',
  transcript: Array.from({ length: lines }, (_, i) => ({ id: `s${i}`, start: i, end: i + 1, speaker: 0, text: `${word} ${i}` })),
  partial: null,
  runs: [{ id: "r1", n: 1, startedAt: 1, reason: "live", reasoning: "", edits: [], status: "done", calls: [] }],
  processed: lines,
  updaterModel: "claude-haiku-5-5",
  failing: null,
});

/** The file's items after applying `ops`, as backend/index.ts does. */
function apply(file: Map<string, string[]>, meta: { lines: number; runs: string[] }, ops: Op[]) {
  const written = new Set<string>();
  for (const op of ops) {
    if (op.t === "put") {
      if (!written.has(op.key)) file.set(op.key, []);
      written.add(op.key);
      file.get(op.key)![op.part] = op.text;
    } else if (op.t === "lines") {
      for (const key of [...file.keys()]) if (key.startsWith("line:") && Number(key.slice(5)) >= op.n) file.delete(key);
      meta.lines = op.n;
    } else {
      for (const key of [...file.keys()]) if (key.startsWith("run:") && !op.ids.includes(key.slice(4))) file.delete(key);
      meta.runs = op.ids;
    }
  }
}
const parts = (file: Map<string, string[]>) => [...file].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([key, p]) => p.map((text, i) => [key, i, text] as [string, number, string]));

test("a save after a new line sends that line only, not the whole recording", () => {
  const before = toItems(state(5000));
  const after = toItems(state(5001));
  const ops = diff(before, after);
  assert.deepEqual(ops.map((op) => (op.t === "put" ? op.key : op.t)), ["head", "line:5000", "lines"]);
  assert.ok(JSON.stringify(ops).length < 1000);
  assert.deepEqual(diff(after, after), []);
});

test("a recording round-trips through the file's items, saves and batches under the cap", () => {
  const file = new Map<string, string[]>();
  const meta = { lines: 0, runs: [] as string[] };
  let last;
  for (const [lines, word] of [[3000, "سلام دنیا 你好 🎙️ \"quoted\""], [3001, "سلام دنیا 你好 🎙️ \"quoted\""], [10, "short"]] as const) {
    const next = state(lines, word.repeat(lines === 10 ? 1 : 60));
    const items = toItems(next);
    const sends = batches(diff(last, items));
    for (const batch of sends) assert.ok(new TextEncoder().encode(JSON.stringify(batch)).length <= PART_BYTES + 4_096 + 2);
    for (const batch of sends) apply(file, meta, batch);
    last = items;
    assert.deepEqual(fromItems(assemble(parts(file), meta.lines, meta.runs)), next);
  }
});
