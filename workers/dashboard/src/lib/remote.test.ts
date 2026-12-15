// node --test workers/dashboard/src/lib/remote.test.ts
// An app's URL (remote.ts normalizeAppUrl): a space in the path is encoded, a space in the host is no URL.
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeAppUrl } from "./remote.ts";

test("a space in the path is encoded", () => {
  assert.equal(normalizeAppUrl("https://example.com/my app/"), "https://example.com/my%20app/");
  assert.equal(normalizeAppUrl("example.com/my app"), "https://example.com/my%20app/");
});

test("a line break or tab pasted into the URL is dropped", () => {
  assert.equal(normalizeAppUrl("https://example.com/my\napp/"), "https://example.com/myapp/");
  assert.equal(normalizeAppUrl("  https://example.com/\tapp/index.html "), "https://example.com/app/");
});

test("a space in the host is no URL", () => {
  assert.deepEqual(normalizeAppUrl("https://exam ple.com/app/"), { error: "That is not a URL." });
  assert.deepEqual(normalizeAppUrl("not a url"), { error: "That is not a URL." });
});
