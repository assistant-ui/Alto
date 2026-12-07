// The workspace-fs built-in extension (apps/vscode/extensions/workspace-fs/extension.ts) against a stand-in for the
// vscode API, over a real MessageChannel to the page's store (fake IndexedDB) and terminals: what the workbench gets
// from its file system, searches and Linux terminals, and the change events it hears.
import "fake-indexeddb/auto";
import type { PtyEnd } from "unkernel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CREATED, createDirectory, DIRECTORY, FILE, openStore, writeFile } from "../../apps/vscode/src/store";
import { serveStore, type StoreChange } from "../../apps/vscode/src/store-bridge";
import { type Shell, serveTerminals } from "../../apps/vscode/src/terminal";

type Uri = { scheme: string; path: string; with(change: { path: string }): Uri };
const uri = (path: string): Uri => ({ scheme: "appos-device", path, with: ({ path: p }) => uri(p) });

/** What activate() registered, by kind. */
const registered = { providers: new Map<string, unknown>(), commands: new Map<string, (...args: unknown[]) => unknown>(), terminals: [] as unknown[] };

vi.mock("vscode", () => {
  class EventEmitter<T> {
    listeners: ((e: T) => void)[] = [];
    event = (listener: (e: T) => void) => (this.listeners.push(listener), { dispose() {} });
    fire(e: T) {
      for (const l of this.listeners) l(e);
    }
    dispose() {}
  }
  const error = (code: string) => (u: Uri) => Object.assign(new Error(`${code}: ${u.path}`), { code });
  return {
    EventEmitter,
    Disposable: class {
      constructor(readonly dispose: () => void) {}
    },
    Uri: { from: ({ path }: { path: string }) => uri(path) },
    FileChangeType: { Changed: 1, Created: 2, Deleted: 3 },
    FileSystemError: Object.fromEntries(["FileNotFound", "FileExists", "FileNotADirectory", "FileIsADirectory", "NoPermissions", "Unavailable"].map((c) => [c, error(c)])),
    Range: class {
      constructor(...at: number[]) {
        return { at };
      }
    },
    TextSearchMatch2: class {
      constructor(readonly uri: Uri, readonly ranges: unknown[], readonly preview: unknown) {}
    },
    ThemeIcon: class {
      constructor(readonly id: string) {}
    },
    TerminalProfile: class {
      constructor(readonly options: unknown) {}
    },
    window: {
      registerTerminalProfileProvider: (id: string, provider: unknown) => (registered.providers.set(id, provider), { dispose() {} }),
      createTerminal: (options: unknown) => (registered.terminals.push(options), { show() {} }),
    },
    commands: { registerCommand: (id: string, fn: (...args: unknown[]) => unknown) => (registered.commands.set(id, fn), { dispose() {} }) },
    workspace: {
      registerFileSystemProvider: (_s: string, p: unknown) => (registered.providers.set("fs", p), { dispose() {} }),
      registerFileSearchProvider2: (_s: string, p: unknown) => (registered.providers.set("files", p), { dispose() {} }),
      registerTextSearchProvider2: (_s: string, p: unknown) => (registered.providers.set("text", p), { dispose() {} }),
    },
  };
});

type Fs = {
  onDidChangeFile(listener: (events: { type: number; uri: Uri }[]) => void): void;
  stat(u: Uri): Promise<{ type: number; size: number }>;
  readDirectory(u: Uri): Promise<[string, number][]>;
  readFile(u: Uri): Promise<Uint8Array>;
  createDirectory(u: Uri): Promise<void>;
  writeFile(u: Uri, content: Uint8Array, options: { create: boolean; overwrite: boolean }): Promise<void>;
  delete(u: Uri, options: { recursive: boolean }): Promise<void>;
  rename(from: Uri, to: Uri, options: { overwrite: boolean }): Promise<void>;
};
const token = { isCancellationRequested: false };
let channel: MessageChannel;
let db: IDBDatabase | undefined;
let changes: [number, string][];
let shells: { size: [number, number]; typed: string[]; print(text: string): void; end(end: PtyEnd): void }[];

async function activate(withPort = true) {
  db = await openStore();
  await createDirectory(db, "/W");
  await writeFile(db, "/W/readme.md", new TextEncoder().encode("hello workspace\nsecond line"), { create: true, overwrite: false });
  await createDirectory(db, "/Other");
  channel = new MessageChannel();
  serveStore(channel.port1, db, "/W");
  serveTerminals(channel.port1, async ({ cols, rows }) => {
    let out!: ReadableStreamDefaultController<Uint8Array>;
    let finish!: (end: PtyEnd) => void;
    const record = { size: [cols, rows] as [number, number], typed: [] as string[], print: (t: string) => out.enqueue(new TextEncoder().encode(t)), end: (e: PtyEnd) => (out.close(), finish(e)) };
    shells.push(record);
    return {
      output: new ReadableStream({ start: (c) => void (out = c) }),
      write: async (data) => void record.typed.push(String(data)),
      resize: (c, r) => void (record.size = [c, r]),
      close: async () => record.end({ type: "closed" }),
      ended: new Promise((resolve) => (finish = resolve)),
    } satisfies Shell;
  });
  const port = channel.port2;
  const protocol = {
    onDidReceiveMessage: (listener: (m: unknown) => unknown) => {
      const handler = (e: MessageEvent) => listener(e.data);
      port.addEventListener("message", handler);
      port.start();
      return { dispose: () => port.removeEventListener("message", handler) };
    },
    postMessage: (m: unknown) => port.postMessage(m),
  };
  const { activate } = await import("../../apps/vscode/extensions/workspace-fs/extension");
  activate({ subscriptions: [], messagePassingProtocol: withPort ? protocol : undefined } as never);
  const fs = registered.providers.get("fs") as Fs;
  fs.onDidChangeFile((events) => changes.push(...events.map((e) => [e.type, e.uri.path] as [number, string])));
  return fs;
}

beforeEach(async () => {
  await new Promise((resolve) => (indexedDB.deleteDatabase("vscode").onsuccess = resolve));
  registered.providers.clear();
  registered.commands.clear();
  registered.terminals.length = 0;
  changes = [];
  shells = [];
});
afterEach(() => {
  channel?.port1.close();
  channel?.port2.close();
  // An open connection would block the next test's deleteDatabase.
  db?.close();
});

describe("the workspace on this device", () => {
  it("reads and writes the window's folder, telling the workbench of each change it makes", async () => {
    const fs = await activate();
    await fs.createDirectory(uri("/W/src"));
    await fs.writeFile(uri("/W/src/a.ts"), new TextEncoder().encode("export {}"), { create: true, overwrite: false });
    await fs.writeFile(uri("/W/src/a.ts"), new TextEncoder().encode("export const a = 1"), { create: false, overwrite: true });
    expect(new TextDecoder().decode(await fs.readFile(uri("/W/src/a.ts")))).toBe("export const a = 1");
    expect((await fs.stat(uri("/W/src"))).type).toBe(DIRECTORY);
    expect(await fs.readDirectory(uri("/W/src"))).toEqual([["a.ts", FILE]]);
    await fs.rename(uri("/W/src/a.ts"), uri("/W/src/b.ts"), { overwrite: false });
    await fs.delete(uri("/W/src/b.ts"), { recursive: false });
    expect(changes).toEqual([
      [2, "/W/src"],
      [2, "/W/src/a.ts"],
      [1, "/W/src/a.ts"],
      [3, "/W/src/a.ts"],
      [2, "/W/src/b.ts"],
      [3, "/W/src/b.ts"],
    ]);
  });

  it("answers with the workbench's own errors, and for nothing outside the window's folder", async () => {
    const fs = await activate();
    await expect(fs.stat(uri("/W/missing.txt"))).rejects.toMatchObject({ code: "FileNotFound" });
    await expect(fs.readDirectory(uri("/Other"))).rejects.toMatchObject({ code: "NoPermissions" });
  });

  it("can't reach the workspace without the page's port", async () => {
    const fs = await activate(false);
    await expect(fs.stat(uri("/W/readme.md"))).rejects.toMatchObject({ code: "Unavailable" });
  });

  it("finds files by path and text in them", async () => {
    await activate();
    const files = registered.providers.get("files") as { provideFileSearchResults(p: string, o: unknown, t: unknown): Promise<Uri[]> };
    const found = await files.provideFileSearchResults("rdme", { folderOptions: [{ folder: uri("/W") }], maxResults: 10 }, token);
    expect(found.map((u) => u.path)).toEqual(["/W/readme.md"]);
    const text = registered.providers.get("text") as { provideTextSearchResults(q: unknown, o: unknown, p: unknown, t: unknown): Promise<{ limitHit?: boolean }> };
    const matches: { uri: Uri }[] = [];
    const done = await text.provideTextSearchResults({ pattern: "second" }, { folderOptions: [{ folder: uri("/W") }], maxResults: 10 }, { report: (m: { uri: Uri }) => matches.push(m) }, token);
    expect(done).toEqual({ limitHit: false });
    expect(matches.map((m) => m.uri.path)).toEqual(["/W/readme.md"]);
  });

  it("reports what the page changed, the terminal's Linux among others", async () => {
    await activate();
    channel.port1.postMessage({ type: "changed", change: CREATED, path: "/W/from-shell.txt" } satisfies StoreChange);
    await vi.waitFor(() => expect(changes).toEqual([[CREATED, "/W/from-shell.txt"]]));
  });
});

describe("the Linux terminal", () => {
  it("relays a terminal's size, keys and output to a shell on the page, from the profile and from its command", async () => {
    await activate();
    const profile = (registered.providers.get("appos.linux") as { provideTerminalProfile(): { options: { name: string; pty: { onDidWrite(l: (d: string) => void): void; open(size?: { columns: number; rows: number }): void; handleInput(d: string): void; setDimensions(s: { columns: number; rows: number }): void; close(): void } } } }).provideTerminalProfile();
    expect(profile.options.name).toBe("Linux");
    const { pty } = profile.options;
    const written: string[] = [];
    pty.onDidWrite((d) => written.push(d));
    pty.open({ columns: 100, rows: 30 });
    await vi.waitFor(() => expect(shells).toHaveLength(1));
    expect(shells[0].size).toEqual([100, 30]);
    pty.handleInput("ls\r");
    pty.setDimensions({ columns: 120, rows: 40 });
    shells[0].print("readme.md\r\n");
    await vi.waitFor(() => expect(written.join("")).toContain("readme.md"));
    await vi.waitFor(() => expect(shells[0].typed).toEqual(["ls\r"]));
    await vi.waitFor(() => expect(shells[0].size).toEqual([120, 40]));
    pty.close();
    registered.commands.get("workspaceFs.newLinuxTerminal")!();
    expect(registered.terminals).toHaveLength(1);
  });
});
