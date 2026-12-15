// node --test apps/riff/test/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { PART_BYTES, splitParts } from "../src/engine/parts.ts";

const size = (s: string) => new TextEncoder().encode(JSON.stringify(s)).length;

for (const [name, unit] of [
  ["Latin", "word "],
  ["Persian (2 bytes a character)", "سلام دنیا "],
  ["CJK (3 bytes)", "你好世界"],
  ["emoji (4 bytes, surrogate pairs)", "🎙️😀"],
  ["quotes and escapes (JSON doubles them)", '"\\\n'],
] as const) {
  test(`a long state in ${name} goes in parts under the cap, whole`, () => {
    const text = JSON.stringify({ transcript: [{ text: unit.repeat(Math.ceil(2_500_000 / unit.length)) }] });
    const parts = splitParts(text);
    assert.ok(parts.length > 1);
    for (const p of parts) assert.ok(size(p) <= PART_BYTES, `${size(p)} bytes`);
    assert.equal(parts.join(""), text);
    for (const p of parts) assert.doesNotThrow(() => encodeURIComponent(p)); // no lone surrogate at a cut
  });
}

test("a short or empty state is one part", () => {
  assert.deepEqual(splitParts(""), [""]);
  assert.deepEqual(splitParts("{}"), ["{}"]);
});
