// @vitest-environment happy-dom
// A CodeStorage commit's file as its open box shows it (apps/codestorage/src/file-diff.ts, AUI-766): its two blobs read
// and diffed; a file changesIn already found too large to diff isn't read at all; one the server won't make whole is
// too large too, not a page that fails.
import { CloudError } from "@assistant-ui/appos";
import { describe, expect, it, vi } from "vitest";
import { fileDiff } from "../../apps/codestorage/src/file-diff";
import type { FileChange } from "../../apps/codestorage/src/git";

const bytes = (text: string) => new TextEncoder().encode(text);
const blobs: Record<string, Uint8Array> = { a: bytes("one\ntwo\n"), b: bytes("one\nthree\n") };
const changed: FileChange = { path: "src/a.ts", status: "modified", before: "a", after: "b", add: 1, del: 1 };

describe("a CodeStorage commit's file diff", () => {
  it("reads both blobs and diffs them", async () => {
    const read = vi.fn(async (oid: string) => blobs[oid]!);
    const lines = await fileDiff(changed, read);
    expect(read.mock.calls.map(([oid]) => oid)).toEqual(["a", "b"]);
    expect(lines).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "del", text: "two" }), expect.objectContaining({ kind: "add", text: "three" })]));
  });

  it("reads nothing of a file changesIn found too large to diff", async () => {
    const read = vi.fn(async (oid: string) => blobs[oid]!);
    expect(await fileDiff({ ...changed, tooLarge: true }, read)).toBe("Too large to show here.");
    expect(read).not.toHaveBeenCalled();
  });

  it("reads nothing of a file changesIn found binary, or of a submodule", async () => {
    const read = vi.fn(async (oid: string) => blobs[oid]!);
    expect(await fileDiff({ ...changed, add: 0, del: 0, binary: true }, read)).toBe("A binary file.");
    expect(await fileDiff({ path: "vendor/lib", status: "modified", add: 0, del: 0 }, read)).toBe("A submodule.");
    expect(read).not.toHaveBeenCalled();
  });

  it("says a file the server won't make whole is too large, and fails on any other error", async () => {
    const tooBig = vi.fn(async (oid: string) => (oid === "b" ? Promise.reject(new CloudError("too-big", "past OBJECT_MAX")) : blobs[oid]!));
    expect(await fileDiff(changed, tooBig)).toBe("Too large to show here.");
    await expect(fileDiff(changed, async () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
  });
});
