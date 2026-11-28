// What an app's page keeps, kept by the shell too (src/lib/kept.ts, docs/host-contract.md §8 `appos:keep`): the page's
// frame is another site than the shell, and WebKit keeps such a frame's storage in memory only, so a restart of Safari
// or of the app lost the Board's queued replies and its draft. Kept per app, in the order the page said it; null drops
// it; past a limit nothing is kept (and the one before goes); files come back only when asked by key.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { ask, forgetKept, keep, MAX_CHARS, MAX_FILE_BYTES, MAX_FILES_BYTES, MAX_KEY, resetKept } from "../../src/lib/kept";

const QUEUE = "host:send-queue:board-1";
const record = JSON.stringify({ v: 1, replies: [{ thread: "LIFE-7", clientId: "c_one", text: "Typed offline", at: 1, state: "sending" }] });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetKept();
});

describe("the shell's copy of what an app keeps", () => {
  it("keeps it under the page's key and gives it back; null drops it; an ask finds every keep before it", async () => {
    // Not awaited: the page's messages come one after another, and each is handled in turn.
    void keep("board", { key: QUEUE, value: record });
    void keep("board", { key: "host:composer-draft", value: '{"v":1,"text":"Half a reply","at":1}' });
    expect(await ask("board", {})).toEqual({ [QUEUE]: record, "host:composer-draft": '{"v":1,"text":"Half a reply","at":1}' });
    void keep("board", { key: QUEUE, value: null });
    expect(await ask("board", {})).toEqual({ "host:composer-draft": '{"v":1,"text":"Half a reply","at":1}' });
  });

  it("is each app's own, and goes with the app's data", async () => {
    await keep("board", { key: QUEUE, value: record });
    await keep("notes", { key: QUEUE, value: "the other app's" });
    expect(await ask("board", {})).toEqual({ [QUEUE]: record });
    expect(await ask("notes", {})).toEqual({ [QUEUE]: "the other app's" });
    // An app whose id starts with another's isn't that one.
    expect(await ask("boar", {})).toEqual({});
    await forgetKept("board");
    expect(await ask("board", {})).toEqual({});
    expect(await ask("notes", {})).toEqual({ [QUEUE]: "the other app's" });
  });

  it("keeps files, leaves them out of the ask for everything, and gives them back by key", async () => {
    await keep("board", { key: "file:p1", value: new Blob(["photo"], { type: "image/jpeg" }) });
    await keep("board", { key: QUEUE, value: record });
    expect(await ask("board", {})).toEqual({ [QUEUE]: record });
    const got = await ask("board", { keys: ["file:p1", "file:none", 7] });
    expect(Object.keys(got)).toEqual(["file:p1"]);
    expect(got["file:p1"]).toBeInstanceOf(Blob);
    expect((got["file:p1"] as Blob).size).toBe(5);
  });

  it("changes nothing for a key that isn't one or a value that's neither a string, a Blob nor null", async () => {
    await keep("board", { key: QUEUE, value: record });
    for (const key of [undefined, 3, "", "x".repeat(MAX_KEY + 1), "a\nb", "a\u0000b"]) await keep("board", { key, value: "x" });
    for (const value of [undefined, 3, { text: "an object" }]) await keep("board", { key: QUEUE, value });
    expect(await ask("board", {})).toEqual({ [QUEUE]: record });
  });

  it("past a limit keeps nothing, and the one before it under that key goes too", async () => {
    await keep("board", { key: QUEUE, value: record });
    await keep("board", { key: QUEUE, value: "x".repeat(MAX_CHARS + 1) });
    expect(await ask("board", {})).toEqual({});
    await keep("board", { key: "file:big", value: new Blob(["a"]) });
    await keep("board", { key: "file:big", value: new Blob([new Uint8Array(MAX_FILE_BYTES + 1)]) });
    expect(await ask("board", { keys: ["file:big"] })).toEqual({});
    const each = new Blob([new Uint8Array(MAX_FILE_BYTES)]);
    for (let i = 0; i < MAX_FILES_BYTES / MAX_FILE_BYTES; i++) await keep("board", { key: `file:f${i}`, value: each });
    await keep("board", { key: "file:one-more", value: new Blob(["x"]) });
    expect(await ask("board", { keys: ["file:one-more", "file:f0"] })).toEqual({ "file:f0": expect.any(Blob) });
  });

  it("refuses the ask where IndexedDB can't be opened (the page then keeps nothing here), and a keep does nothing", async () => {
    // @ts-expect-error: a browser without IndexedDB (a locked-down web view)
    globalThis.indexedDB = undefined;
    resetKept();
    await keep("board", { key: QUEUE, value: record });
    await expect(ask("board", {})).rejects.toBeTruthy();
  });
});
