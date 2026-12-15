// node --test workers/dashboard/src/lib/sdk-requests.test.ts
// launch() forwards SDK_REQUESTS to cloudRequest (sandbox.ts); each one it forwards must be one cloudRequest answers,
// and each one cloudRequest answers must be forwarded, or an app's call gets no answer.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SDK_REQUESTS } from "./sdk-requests.ts";

test("launch() forwards exactly the requests cloudRequest answers", () => {
  const source = readFileSync(new URL("./sandbox.ts", import.meta.url), "utf8");
  const start = source.indexOf("async function cloudRequest(");
  const body = source.slice(start, source.indexOf("\n}\n", start));
  const answered = new Set([...body.matchAll(/(?:case |msg\.type === )"(appos:[a-z-]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...answered].sort(), [...SDK_REQUESTS].sort());
});
