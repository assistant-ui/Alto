// @vitest-environment happy-dom
// Where a design's document lives (apps/frame/src/storage.ts): one IndexedDB record per live file, here on
// fake-indexeddb, and the file id the page runs, outside appOS.
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentFile, fileStorage, keepUnreadable } from "../../../apps/frame/src/storage";

afterEach(() => {
  vi.useRealTimers();
});

describe("fileStorage", () => {
  it("has nothing for a file that was never saved", async () => {
    expect(await fileStorage("never-saved").load()).toBeUndefined();
  });

  it("loads what it saved, the latest save winning", async () => {
    const file = fileStorage("round-trip");
    await file.save('{"version":1}');
    expect(await file.load()).toBe('{"version":1}');
    await file.save('{"version":2}');
    expect(await file.load()).toBe('{"version":2}');
  });

  it("keeps each file's document apart", async () => {
    await fileStorage("one").save("first");
    await fileStorage("two").save("second");
    expect(await fileStorage("one").load()).toBe("first");
    expect(await fileStorage("two").load()).toBe("second");
  });
});

describe("keepUnreadable", () => {
  it("keeps the copy beside the file's own record without overwriting it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_700_000_000_000);
    await fileStorage("broken").save("the file's own");
    await keepUnreadable("broken", "{not json");
    expect(await fileStorage("broken").load()).toBe("the file's own");
    expect(await fileStorage("broken:unreadable:1700000000000").load()).toBe("{not json");
  });
});

describe("currentFile", () => {
  it('is "dev" outside appOS', async () => {
    expect(await currentFile()).toEqual({ id: "dev" });
  });
});
