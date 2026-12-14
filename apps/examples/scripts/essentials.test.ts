import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { ESSENTIALS, essentialLines } from "../gallery/essentials.ts";
import { listExamples } from "./list-examples.ts";

const examples = resolve(import.meta.dirname, "../examples");

test("every example names its essential lines, and every named line is in its file once", () => {
  assert.deepEqual(Object.keys(ESSENTIALS).sort(), listExamples(examples).map((e) => e.folder));
  for (const [folder, files] of Object.entries(ESSENTIALS)) {
    for (const [path, essentials] of Object.entries(files)) {
      const file = join(examples, folder, path);
      assert.ok(existsSync(file), `examples/${folder}/${path} isn't there`);
      assert.doesNotThrow(() => essentialLines(readFileSync(file, "utf8"), essentials), `examples/${folder}/${path}`);
    }
  }
});

test("a line is named by its text, once; a range runs to the first match after its start", () => {
  const text = "a\nb\nc\nb\n";
  assert.deepEqual(essentialLines(text, ["c"]), [3]);
  assert.deepEqual(essentialLines(text, ["*"]), [1, 2, 3, 4]);
  assert.deepEqual(essentialLines(text, [["c", "b"]]), [3, 4]);
  assert.throws(() => essentialLines(text, ["b"]), { message: '"b" is on 2 lines, not one' });
  assert.throws(() => essentialLines(text, ["z"]), { message: '"z" is on 0 lines, not one' });
});
