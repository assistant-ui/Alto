// node --test workers/cloud/storage-warning.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { storageNotice, storageNoticeKey, storageWarning, unnamedStorageNotice } from "./storage-warning.ts";

const MB = 1 << 20;
const BOARD = "did:web:appos.assistant-ui.workers.dev:apps:board";

test("a file filling up is named as Files shows it and opens at its address", () => {
  const n = storageNotice({ app: BOARD, id: "cloud-Board-abc", name: "Team board", path: "/simon/Work/Team%20board" }, 231 * MB, 256 * MB, 5);
  assert.deepEqual(n, {
    app: BOARD,
    key: storageNoticeKey(BOARD, "cloud-Board-abc"),
    title: "Team board is 90% full",
    body: "231 of 256 MB. Once full, it takes nothing new until something in it is removed.",
    path: "/simon/Work/Team%20board",
    at: 5,
  });
  // Another file of the same app has a notice of its own.
  assert.notEqual(storageNotice({ app: BOARD, id: "cloud-Board-def" }, 231 * MB, 256 * MB, 5).key, n.key);
});

test("a file with no name or address yet still says how full it is, and opens nothing", () => {
  const n = storageNotice({ app: BOARD, id: "cloud-Board-abc" }, 205 * MB, 256 * MB, 5);
  assert.equal(n.title, "A live file is 80% full");
  assert.equal("path" in n, false);
});

test("warns once at 80%, clears under 70%", () => {
  assert.equal(storageWarning(200 * MB, 256 * MB, false), null);
  assert.equal(storageWarning(205 * MB, 256 * MB, false), "warn");
  assert.equal(storageWarning(231 * MB, 256 * MB, true), null);
  assert.equal(storageWarning(180 * MB, 256 * MB, true), null);
  assert.equal(storageWarning(179 * MB, 256 * MB, true), "clear");
});

test("only the old unnamed storage notice is hidden", () => {
  assert.equal(unnamedStorageNotice({ app: BOARD, title: "A live file is 90% full", body: "It holds 231 MB of its 256 MB.", at: 1 }), true);
  assert.equal(unnamedStorageNotice(storageNotice({ app: BOARD, id: "x" }, 231 * MB, 256 * MB, 1)), false);
  assert.equal(unnamedStorageNotice({ app: BOARD, title: "Your export is ready", at: 1 }), false);
});
