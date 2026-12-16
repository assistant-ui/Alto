// node --test scripts/tests.test.mjs
// Which test files a push runs (scripts/tests.mjs testsFor): a package's all of them when its code changed, wherever
// they sit in it (a test/ folder beside src/); the root's by folder, an app's test/ by anything in its app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { testsFor } from "./tests.mjs";

const picked = [
  { dir: "", files: ["workers/cloud/relay.test.ts", "apps/draw/test/move.test.ts", "scripts/app-moves.test.mjs"] },
  { dir: "packages/appos-client", files: ["packages/appos-client/test/dbat.test.ts", "packages/appos-client/test/tool-loop.test.ts"] },
  { dir: "apps/examples", files: ["apps/examples/scripts/client.test.ts"] },
  { dir: "apps/examples/examples/a/b/app", files: [] },
];
const run = (...changed) => testsFor(changed, picked).map(({ dir, files }) => [dir, files]);

test("a change in a package's src/ runs the tests in its test/", () => {
  assert.deepEqual(run("packages/appos-client/src/index.ts"), [["packages/appos-client", ["packages/appos-client/test/dbat.test.ts", "packages/appos-client/test/tool-loop.test.ts"]]]);
});

test("the root's tests run by folder, and an app's test/ by anything in its app", () => {
  assert.deepEqual(run("workers/cloud/relay.ts"), [["", ["workers/cloud/relay.test.ts"]]]);
  assert.deepEqual(run("apps/draw/src/canvas.ts"), [["", ["apps/draw/test/move.test.ts"]]]);
  assert.deepEqual(run("workers/dashboard/src/lib/x.ts"), []);
});

test("a change in a package inside another runs neither the outer package's tests nor the root's", () => {
  assert.deepEqual(run("apps/examples/examples/a/b/app/index.html"), []);
  assert.deepEqual(run("apps/examples/scripts/coverage.ts"), [["apps/examples", ["apps/examples/scripts/client.test.ts"]]]);
});
