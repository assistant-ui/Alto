// The window's folder as the terminal's Linux sees it (apps/vscode/src/terminal-fs.ts): unkernel's Fs over the page's
// store, here on fake IndexedDB, driven the way the kernel's 9p server drives it.
import "fake-indexeddb/auto";
import type { Fs } from "unkernel";
import { beforeEach, describe, expect, it } from "vitest";
import { CHANGED, type ChangeType, CREATED, createDirectory, DELETED, openStore, readFile, stat, writeFile } from "../../apps/vscode/src/store";
import { storeFs } from "../../apps/vscode/src/terminal-fs";

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const RW = { read: true, write: true, truncate: false, append: false };

let db: IDBDatabase;
let fs: Fs;
let changes: [ChangeType, string][];

beforeEach(async () => {
  indexedDB = new IDBFactory();
  db = await openStore();
  // Another appOS file's workspace, beside the window's.
  await createDirectory(db, "/Other");
  await writeFile(db, "/Other/secret.txt", bytes("theirs"), { create: true, overwrite: false });
  await createDirectory(db, "/W");
  await writeFile(db, "/W/a.txt", bytes("hello"), { create: true, overwrite: false });
  await createDirectory(db, "/W/src");
  changes = [];
  fs = storeFs(db, "/W", (type, path) => changes.push([type, path]));
});

const errno = (promise: unknown) =>
  Promise.resolve(promise).then(
    () => "ok",
    (e: { code?: string }) => e.code ?? String(e),
  );

describe("the window's folder as the guest's /workspace", () => {
  it("lists and stats the folder's files at the guest's root", async () => {
    expect(await fs.readdir("/")).toEqual([
      { name: "a.txt", type: "file" },
      { name: "src", type: "dir" },
    ]);
    expect(await fs.getattr("/a.txt")).toMatchObject({ type: "file", size: 5 });
    expect(await fs.getattr("/")).toMatchObject({ type: "dir" });
  });

  it("shows nothing outside the folder", async () => {
    expect(await errno(fs.getattr("/Other"))).toBe("ENOENT");
    expect(await errno(fs.open("/Other/secret.txt", RW))).toBe("ENOENT");
  });

  it("reads a file in pieces", async () => {
    const file = await fs.open("/a.txt", { ...RW, write: false });
    expect(text(await file.read(1, 3))).toBe("ell");
    expect(text(await file.read(3, 100))).toBe("lo");
    expect(await file.read(10, 4)).toHaveLength(0);
  });

  it("makes a file, writes it back when the guest closes it, and reports both", async () => {
    const file = await fs.create!("/b.txt", 0o644);
    await file.write!(0, bytes("hi\n"));
    // Not written back yet, but the guest sees its size already.
    expect(await fs.getattr("/b.txt")).toMatchObject({ size: 3 });
    expect((await stat(db, "/W/b.txt")).size).toBe(0);
    await file.close!();
    expect(text(await readFile(db, "/W/b.txt"))).toBe("hi\n");
    expect(changes).toEqual([
      [CREATED, "/W/b.txt"],
      [CHANGED, "/W/b.txt"],
    ]);
  });

  it("writes back on fsync, and only what changed", async () => {
    const file = await fs.open("/a.txt", RW);
    await file.fsync!();
    expect(changes).toEqual([]);
    await file.write!(5, bytes(" world"));
    await file.fsync!();
    expect(text(await readFile(db, "/W/a.txt"))).toBe("hello world");
    expect(changes).toEqual([[CHANGED, "/W/a.txt"]]);
  });

  it("gives every fid on a path the same copy", async () => {
    const writer = await fs.open("/a.txt", RW);
    const reader = await fs.open("/a.txt", { ...RW, write: false });
    await writer.write!(0, bytes("J"));
    expect(text(await reader.read(0, 5))).toBe("Jello");
    await reader.close!();
    await writer.close!();
    expect(text(await readFile(db, "/W/a.txt"))).toBe("Jello");
  });

  it("truncates on O_TRUNC and by setattr, and grows a file past its end with zeros", async () => {
    const file = await fs.open("/a.txt", { ...RW, truncate: true });
    expect(await file.getattr!()).toMatchObject({ size: 0 });
    await file.write!(2, bytes("x"));
    await file.close!();
    expect([...(await readFile(db, "/W/a.txt"))]).toEqual([0, 0, 120]);
    await fs.setattr!("/a.txt", { size: 1 });
    expect([...(await readFile(db, "/W/a.txt"))]).toEqual([0]);
    const open = await fs.open("/a.txt", RW);
    await open.setattr!({ size: 4 });
    await open.close!();
    expect([...(await readFile(db, "/W/a.txt"))]).toEqual([0, 0, 0, 0]);
  });

  it("takes a mode or times for an existing path, and keeps none of them", async () => {
    expect(await errno(fs.setattr!("/a.txt", { mode: 0o755, mtimeMs: 1 }))).toBe("ok");
    expect(await errno(fs.setattr!("/missing", { mode: 0o755 }))).toBe("ENOENT");
    expect(text(await readFile(db, "/W/a.txt"))).toBe("hello");
  });

  it("makes and removes folders as rmdir and unlink do", async () => {
    await fs.mkdir!("/src/lib", 0o755);
    expect(await errno(fs.mkdir!("/src/lib", 0o755))).toBe("EEXIST");
    expect(await errno(fs.remove!("/src", true))).toBe("ENOTEMPTY");
    expect(await errno(fs.remove!("/src", false))).toBe("EISDIR");
    expect(await errno(fs.remove!("/a.txt", true))).toBe("ENOTDIR");
    await fs.remove!("/src/lib", true);
    await fs.remove!("/a.txt", false);
    expect(await fs.readdir("/")).toEqual([{ name: "src", type: "dir" }]);
    expect(changes).toEqual([
      [CREATED, "/W/src/lib"],
      [DELETED, "/W/src/lib"],
      [DELETED, "/W/a.txt"],
    ]);
  });

  it("refuses to make a file that's there", async () => {
    expect(await errno(fs.create!("/a.txt", 0o644))).toBe("EEXIST");
    expect(await errno(fs.open("/missing", RW))).toBe("ENOENT");
  });

  it("renames over a file, but not a folder over a file, a file over a folder, or over a folder with files", async () => {
    await fs.mkdir!("/empty", 0o755);
    await writeFile(db, "/W/src/x.ts", bytes("x"), { create: true, overwrite: false });
    expect(await errno(fs.rename!("/a.txt", "/src"))).toBe("EISDIR");
    expect(await errno(fs.rename!("/src", "/a.txt"))).toBe("ENOTDIR");
    expect(await errno(fs.rename!("/empty", "/src"))).toBe("ENOTEMPTY");
    await fs.rename!("/src", "/empty");
    expect(text(await readFile(db, "/W/empty/x.ts"))).toBe("x");
    await writeFile(db, "/W/b.txt", bytes("bee"), { create: true, overwrite: false });
    await fs.rename!("/b.txt", "/a.txt");
    expect(text(await readFile(db, "/W/a.txt"))).toBe("bee");
    expect(changes.slice(-2)).toEqual([
      [DELETED, "/W/b.txt"],
      [CREATED, "/W/a.txt"],
    ]);
  });

  it("keeps a file the guest has open working after it's renamed or removed", async () => {
    const moved = await fs.open("/a.txt", RW);
    await fs.rename!("/a.txt", "/c.txt");
    await moved.write!(0, bytes("C"));
    await moved.close!();
    expect(text(await readFile(db, "/W/c.txt"))).toBe("Cello");
    expect(await errno(fs.getattr("/a.txt"))).toBe("ENOENT");

    const removed = await fs.open("/c.txt", RW);
    await fs.remove!("/c.txt", false);
    await removed.write!(0, bytes("gone"));
    expect(text(await removed.read(0, 4))).toBe("gone");
    await removed.close!();
    expect(await errno(stat(db, "/W/c.txt"))).toBe("FileNotFound");
  });
});
