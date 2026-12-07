// The VS Code app's search in appos-device: folders (apps/vscode/extensions/workspace-fs/search.ts): what Quick Open and the Search view
// find, and the files they go through (src/store.ts filesUnder).
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { findMatches, fuzzyMatches, queryRegExp, textOf } from "../../apps/vscode/extensions/workspace-fs/search";
import { ensureDirectory, filesUnder, openStore, pathsUnder, writeFile } from "../../apps/vscode/src/store";

describe("Quick Open's match", () => {
  it("finds a file by letters of its path in order, in any case, spaces aside", () => {
    expect(fuzzyMatches("idx", "src/index.ts")).toBe(true);
    expect(fuzzyMatches("SrcInd", "src/index.ts")).toBe(true);
    expect(fuzzyMatches("src index", "src/index.ts")).toBe(true);
    expect(fuzzyMatches("src\\index", "src/index.ts")).toBe(true);
    expect(fuzzyMatches("", "src/index.ts")).toBe(true);
    expect(fuzzyMatches("xi", "src/index.ts")).toBe(false);
    expect(fuzzyMatches("main", "src/index.ts")).toBe(false);
  });
});

describe("text search", () => {
  const text = "const a = 1;\r\nlet abc = a + a;\nconst b = 2;\n";

  it("finds each match on its line, with the line as its preview", () => {
    expect(findMatches(text, { pattern: "a" }).map((m) => [m.start, m.end])).toEqual([
      [{ line: 0, character: 6 }, { line: 0, character: 7 }],
      [{ line: 1, character: 4 }, { line: 1, character: 5 }],
      [{ line: 1, character: 10 }, { line: 1, character: 11 }],
      [{ line: 1, character: 14 }, { line: 1, character: 15 }],
    ]);
    const [, second] = findMatches(text, { pattern: "a" });
    expect(second).toMatchObject({ preview: "let abc = a + a;", previewStart: { line: 0, character: 4 }, previewEnd: { line: 0, character: 5 } });
  });

  it("reads the pattern as a regular expression, a word or literally, in case or not", () => {
    expect(findMatches(text, { pattern: "\\b[ab]\\b", isRegExp: true })).toHaveLength(4);
    expect(findMatches(text, { pattern: "a", isWordMatch: true })).toHaveLength(3);
    expect(findMatches(text, { pattern: "A" })).toHaveLength(4);
    expect(findMatches(text, { pattern: "A", isCaseSensitive: true })).toHaveLength(0);
    expect(findMatches("a.b axb", { pattern: "a.b" }).map((m) => m.start.character)).toEqual([0]);
    expect(() => queryRegExp({ pattern: "(", isRegExp: true })).toThrow(SyntaxError);
  });

  it("keeps a match within its line unless the query is multiline, and skips empty matches", () => {
    expect(findMatches("ab\ncd", { pattern: "b\\s*c", isRegExp: true })).toEqual([]);
    expect(findMatches("ab\ncd", { pattern: "^", isRegExp: true })).toEqual([]);
    expect(findMatches("ab\ncd", { pattern: "^", isRegExp: true, isMultiline: true })).toEqual([]);
    const [m] = findMatches("x\nab\ncd\n", { pattern: "b\\nc", isRegExp: true, isMultiline: true });
    expect(m).toEqual({
      start: { line: 1, character: 1 },
      end: { line: 2, character: 1 },
      preview: "ab\ncd",
      previewStart: { line: 0, character: 1 },
      previewEnd: { line: 1, character: 1 },
    });
  });

  it("reads files as UTF-8 and skips binary ones", () => {
    expect(textOf(new TextEncoder().encode("héllo"))).toBe("héllo");
    expect(textOf(new Uint8Array([104, 0, 105]))).toBeUndefined();
    expect(textOf(undefined)).toBe("");
  });
});

describe("the files search goes through", () => {
  it("lists every file under a folder, at any depth, and nothing else", async () => {
    const db = await openStore();
    const create = { create: true, overwrite: false };
    await ensureDirectory(db, "/A/src/empty");
    await ensureDirectory(db, "/AB");
    await writeFile(db, "/A/README.md", new TextEncoder().encode("# A"), create);
    await writeFile(db, "/A/src/index.ts", new TextEncoder().encode("export {};"), create);
    await writeFile(db, "/AB/other.ts", new Uint8Array(), create);
    expect((await filesUnder(db, "/A")).map(([path, entry]) => [path, entry.size])).toEqual([
      ["/A/README.md", 3],
      ["/A/src/index.ts", 10],
    ]);
    db.close();
  });

  it("lists Quick Open's paths from keys alone, never reading a file", async () => {
    const db = await openStore();
    const create = { create: true, overwrite: false };
    await ensureDirectory(db, "/Q/node_modules/pkg/empty");
    await ensureDirectory(db, "/Q/src");
    await ensureDirectory(db, "/QR");
    await writeFile(db, "/Q/src/index.ts", new TextEncoder().encode("export {};"), create);
    await writeFile(db, "/Q/node_modules/pkg/index.js", new Uint8Array(1024), create);
    await writeFile(db, "/QR/other.ts", new Uint8Array(), create);
    const reads = [vi.spyOn(IDBObjectStore.prototype, "get"), vi.spyOn(IDBObjectStore.prototype, "getAll"), vi.spyOn(IDBObjectStore.prototype, "openCursor")];
    expect((await pathsUnder(db, "/Q")).sort()).toEqual(["/Q/node_modules/pkg/index.js", "/Q/src/index.ts"]);
    for (const read of reads) expect(read).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    db.close();
  });

  it("indexes a workspace written before the index existed", async () => {
    await new Promise((resolve) => (indexedDB.deleteDatabase("vscode").onsuccess = resolve));
    const old = await new Promise<IDBDatabase>((resolve) => {
      const open = indexedDB.open("vscode", 1);
      open.onupgradeneeded = () => {
        for (const name of ["files", "seeds", "secrets"]) open.result.createObjectStore(name);
        const files = open.transaction!.objectStore("files");
        files.put({ type: 2, ctime: 0, mtime: 0, size: 0 }, "/Old");
        files.put({ type: 2, ctime: 0, mtime: 0, size: 0 }, "/Old/src");
        files.put({ type: 1, ctime: 0, mtime: 0, size: 2, data: new Uint8Array(2) }, "/Old/src/a.ts");
      };
      open.onsuccess = () => resolve(open.result);
    });
    old.close();
    const db = await openStore();
    expect(await pathsUnder(db, "/Old")).toEqual(["/Old/src/a.ts"]);
    db.close();
  });
});
