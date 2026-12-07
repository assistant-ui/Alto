// The VS Code app (apps/vscode): its files on this device (src/store.ts), the seed an embedding page sends
// (src/seed.ts), and what its build leaves out of Code-OSS (workbench/trim.ts).
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { applySeed, readSeed, seedHash } from "../../apps/vscode/src/seed";
import {
  createDirectory,
  deleteSecret,
  DIRECTORY,
  ensureDirectory,
  FILE,
  getSecret,
  openStore,
  readDirectory,
  readFile,
  remove,
  rename,
  secretKeys,
  setSecret,
  stat,
  writeFile,
} from "../../apps/vscode/src/store";
import { EXCLUDED_EXTENSIONS, keep } from "../../apps/vscode/workbench/trim";

const text = (s: string) => new TextEncoder().encode(s);
const read = async (db: IDBDatabase, path: string) => new TextDecoder().decode(await readFile(db, path));
const create = { create: true, overwrite: false };

let db: IDBDatabase;
beforeEach(async () => {
  db?.close();
  await new Promise((resolve) => (indexedDB.deleteDatabase("vscode").onsuccess = resolve));
  db = await openStore();
});

describe("the workspace on this device", () => {
  it("writes, lists, reads and stats files in folders", async () => {
    await ensureDirectory(db, "/Workspace/src");
    expect(await writeFile(db, "/Workspace/src/a.ts", text("let a = 1;"), create)).toBe(true);
    await writeFile(db, "/Workspace/README.md", text("# Hi"), create);
    expect((await readDirectory(db, "/Workspace")).sort()).toEqual([["README.md", FILE], ["src", DIRECTORY]]);
    expect(await readDirectory(db, "/")).toEqual([["Workspace", DIRECTORY]]);
    expect(await read(db, "/Workspace/src/a.ts")).toBe("let a = 1;");
    expect(await stat(db, "/Workspace/src/a.ts")).toMatchObject({ type: FILE, size: 10 });
    expect(await stat(db, "/")).toMatchObject({ type: DIRECTORY });
  });

  it("answers as a FileSystemProvider must: missing parents, existing files, folders as files", async () => {
    await ensureDirectory(db, "/W");
    await expect(writeFile(db, "/W/missing/a.ts", text(""), create)).rejects.toMatchObject({ code: "FileNotFound", path: "/W/missing" });
    await expect(writeFile(db, "/W/a.ts", text(""), { create: false, overwrite: true })).rejects.toMatchObject({ code: "FileNotFound" });
    await writeFile(db, "/W/a.ts", text("1"), create);
    await expect(writeFile(db, "/W/a.ts", text("2"), create)).rejects.toMatchObject({ code: "FileExists" });
    expect(await writeFile(db, "/W/a.ts", text("2"), { create: true, overwrite: true })).toBe(false);
    expect(await read(db, "/W/a.ts")).toBe("2");
    await expect(writeFile(db, "/W", text(""), { create: true, overwrite: true })).rejects.toMatchObject({ code: "FileIsADirectory" });
    await expect(readFile(db, "/W")).rejects.toMatchObject({ code: "FileIsADirectory" });
    await expect(readDirectory(db, "/W/a.ts")).rejects.toMatchObject({ code: "FileNotADirectory" });
    await expect(createDirectory(db, "/W/a.ts")).rejects.toMatchObject({ code: "FileExists" });
    await expect(createDirectory(db, "/nope/x")).rejects.toMatchObject({ code: "FileNotFound" });
    await expect(stat(db, "/W/b.ts")).rejects.toMatchObject({ code: "FileNotFound" });
    await expect(ensureDirectory(db, "/W/a.ts/x")).rejects.toMatchObject({ code: "FileNotADirectory" });
  });

  it("keeps a file's creation time across writes", async () => {
    await ensureDirectory(db, "/W");
    await writeFile(db, "/W/a.ts", text("1"), create);
    const { ctime } = await stat(db, "/W/a.ts");
    await new Promise((r) => setTimeout(r, 5));
    await writeFile(db, "/W/a.ts", text("22"), { create: true, overwrite: true });
    expect(await stat(db, "/W/a.ts")).toMatchObject({ ctime, size: 2 });
  });

  it("deletes and moves folders with everything in them, and nothing beside them", async () => {
    await ensureDirectory(db, "/W/src/deep");
    await writeFile(db, "/W/src/deep/a.ts", text("a"), create);
    await writeFile(db, "/W/src2.ts", text("sibling"), create);
    await rename(db, "/W/src", "/W/lib", { overwrite: false });
    expect(await read(db, "/W/lib/deep/a.ts")).toBe("a");
    await expect(stat(db, "/W/src")).rejects.toMatchObject({ code: "FileNotFound" });
    expect(await read(db, "/W/src2.ts")).toBe("sibling");
    await expect(rename(db, "/W/lib", "/W/src2.ts", { overwrite: false })).rejects.toMatchObject({ code: "FileExists" });
    await rename(db, "/W/lib", "/W/src2.ts", { overwrite: true });
    expect(await read(db, "/W/src2.ts/deep/a.ts")).toBe("a");
    await remove(db, "/W/src2.ts");
    expect(await readDirectory(db, "/W")).toEqual([]);
    await expect(remove(db, "/W/gone")).rejects.toMatchObject({ code: "FileNotFound" });
    await expect(remove(db, "/")).rejects.toMatchObject({ code: "FileNotFound" });
  });

  it("keeps the workbench's secrets", async () => {
    await setSecret(db, "github.auth", "token");
    expect(await getSecret(db, "github.auth")).toBe("token");
    expect(await secretKeys(db)).toEqual(["github.auth"]);
    await deleteSecret(db, "github.auth");
    expect(await getSecret(db, "github.auth")).toBeUndefined();
  });
});

describe("a seed from the embedding page", () => {
  const message = (over: Record<string, unknown> = {}) => ({
    type: "vscode:seed",
    version: 1,
    name: "Example",
    files: { "src/index.ts": "export const x = 1;\n", "logo.png": new Uint8Array([137, 80]) },
    open: ["src/index.ts"],
    ...over,
  });

  it("reads a valid seed, strings as UTF-8 and bytes as they are", () => {
    const seed = readSeed(message());
    expect(seed).toEqual({
      name: "Example",
      files: new Map([["src/index.ts", text("export const x = 1;\n")], ["logo.png", new Uint8Array([137, 80])]]),
      open: ["src/index.ts"],
    });
    expect(readSeed(message({ open: undefined }))).toMatchObject({ open: [] });
  });

  it("ignores anything that isn't a seed", () => {
    for (const data of [null, "vscode:seed", 1, {}, { type: "vscode:ready" }, { type: "appos:hello" }]) expect(readSeed(data)).toBeNull();
  });

  it("refuses a seed that doesn't check out, saying why", () => {
    const bad = [
      message({ version: 2 }),
      message({ name: "" }),
      message({ name: "a/b" }),
      message({ name: ".." }),
      message({ name: "x".repeat(129) }),
      message({ files: [] }),
      message({ files: null }),
      message({ files: new Map() }),
      message({ files: { "/abs.ts": "" } }),
      message({ files: { "../up.ts": "" } }),
      message({ files: { "a//b.ts": "" } }),
      message({ files: { "a\\b.ts": "" } }),
      message({ files: { "a\nb.ts": "" } }),
      message({ files: { "a.ts": 1 } }),
      message({ files: { a: "", "a/b.ts": "" } }),
      message({ open: ["missing.ts"] }),
      message({ open: "src/index.ts" }),
    ];
    for (const data of bad) expect(readSeed(data), JSON.stringify(data, (_, v) => (v instanceof Map ? "Map" : v))).toEqual({ error: expect.any(String) });
  });

  it("runs only a command the seed's own package.json contributes", () => {
    const manifest = JSON.stringify({ contributes: { commands: [{ command: "aui.openChat", title: "Assistant: Open Chat" }] } });
    const files = { "package.json": manifest, "src/index.ts": "" };
    expect(readSeed(message({ files, run: "aui.openChat" }))).toMatchObject({ run: "aui.openChat" });
    expect(readSeed(message())).not.toHaveProperty("run");
    for (const over of [{ files, run: "workbench.action.openSettings" }, { files, run: 1 }, { run: "aui.openChat" }, { files: { ...files, "package.json": "{" }, run: "aui.openChat" }]) {
      expect(readSeed(message(over))).toEqual({ error: expect.stringContaining("contributes") });
    }
  });

  it("refuses more files or bytes than a seed may hold", () => {
    const many = Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`f${i}.txt`, ""]));
    expect(readSeed(message({ files: many, open: [] }))).toEqual({ error: expect.stringContaining("5000") });
    expect(readSeed(message({ files: { "big.bin": new Uint8Array(32 * 2 ** 20 + 1) }, open: [] }))).toEqual({ error: expect.stringContaining("32 MiB") });
  });

  it("hashes the files, not their order", async () => {
    const a = new Map([["a", text("1")], ["b", text("2")]]);
    const b = new Map([["b", text("2")], ["a", text("1")]]);
    expect(await seedHash(a)).toBe(await seedHash(b));
    expect(await seedHash(a)).not.toBe(await seedHash(new Map([["a", text("12")], ["b", text("")]])));
    expect(await seedHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("writes a new seed, keeps the reader's edits to the same seed, and replaces it when it changes", async () => {
    const seed = readSeed(message());
    if (!seed || "error" in seed) throw new Error("bad fixture");
    expect(await applySeed(db, seed)).toBe("written");
    expect(await read(db, "/Example/src/index.ts")).toBe("export const x = 1;\n");

    await writeFile(db, "/Example/src/index.ts", text("export const x = 2; // edited\n"), { create: true, overwrite: true });
    await writeFile(db, "/Example/notes.md", text("mine"), create);
    expect(await applySeed(db, seed)).toBe("kept");
    expect(await read(db, "/Example/src/index.ts")).toBe("export const x = 2; // edited\n");

    const changed = readSeed(message({ files: { "src/index.ts": "export const x = 3;\n" } }));
    if (!changed || "error" in changed) throw new Error("bad fixture");
    expect(await applySeed(db, changed)).toBe("written");
    expect(await read(db, "/Example/src/index.ts")).toBe("export const x = 3;\n");
    expect((await readDirectory(db, "/Example")).sort()).toEqual([["src", DIRECTORY]]);
  });

  it("writes the seed again when the reader deleted its workspace", async () => {
    const seed = readSeed(message());
    if (!seed || "error" in seed) throw new Error("bad fixture");
    await applySeed(db, seed);
    await remove(db, "/Example");
    expect(await applySeed(db, seed)).toBe("written");
    expect(await read(db, "/Example/src/index.ts")).toBe("export const x = 1;\n");
  });
});

describe("what the build leaves out of Code-OSS", () => {
  it("drops what the workbench never loads here", () => {
    for (const path of [
      "out/vs/sessions/sessions.web.main.internal.js",
      "out/nls.keys.json",
      "node_modules/@vscode/tree-sitter-wasm/wasm/tree-sitter.wasm",
      "node_modules/katex/dist/katex.min.js",
      "node_modules/@xterm/xterm/lib/xterm.mjs",
      "extensions/typescript-language-features/dist/browser/typescript/de/diagnosticMessages.generated.json",
      "extensions/typescript-language-features/dist/browser/typescript/zh-cn/diagnosticMessages.generated.json",
      "extensions/markdown-language-features/markdown-editor-out/editor.js",
    ]) expect(keep(path), path).toBe(false);
  });

  it("keeps the workbench, its strings, TypeScript's server and libraries, and the terminal", () => {
    for (const path of [
      "out/vs/workbench/workbench.web.main.internal.js",
      "out/nls.messages.js",
      "out/vs/sessionsX/keep.js",
      "node_modules/vscode-oniguruma/release/onig.wasm",
      "node_modules/@xterm/xterm/lib/xterm.js",
      "extensions/typescript-language-features/dist/browser/typescript/tsserver.web.js",
      "extensions/typescript-language-features/dist/browser/typescript/lib.dom.d.ts",
      "extensions/markdown-language-features/dist/browser/extension.js",
    ]) expect(keep(path), path).toBe(true);
  });

  it("leaves out the big optional extensions", () => {
    expect(EXCLUDED_EXTENSIONS).toEqual(expect.arrayContaining(["mermaid-markdown-features", "html-language-features", "markdown-math"]));
  });
});
