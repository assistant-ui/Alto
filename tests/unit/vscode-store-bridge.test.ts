// The VS Code app's workspace for an extension host on another origin (apps/vscode/src/store-bridge.ts): the built-in
// extension's store calls made on the page over the extension's port, for the window's folder only, here over a real
// MessageChannel and fake IndexedDB.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CREATED, createDirectory, openStore, StoreError, writeFile } from "../../apps/vscode/src/store";
import { inFolder, serveStore, type StoreChange, storeOverPort } from "../../apps/vscode/src/store-bridge";

let pagePort: MessagePort;
let port: MessagePort;
let store: ReturnType<typeof storeOverPort>;

beforeEach(async () => {
  indexedDB = new IDBFactory();
  const db = await openStore();
  // Another appOS file's workspace, beside the window's.
  await createDirectory(db, "/Other");
  await writeFile(db, "/Other/secret.txt", new TextEncoder().encode("theirs"), { create: true, overwrite: false });
  await createDirectory(db, "/W");
  const channel = new MessageChannel();
  serveStore(channel.port1, db, "/W");
  pagePort = channel.port1;
  port = channel.port2;
  // The extension's end, as the ipc proposal's vscode.MessagePassingProtocol.
  store = storeOverPort({
    onDidReceiveMessage: (listener) => {
      const handler = (e: MessageEvent) => listener(e.data);
      port.addEventListener("message", handler);
      port.start();
      return { dispose: () => port.removeEventListener("message", handler) };
    },
    postMessage: (message) => port.postMessage(message),
  });
});
afterEach(() => {
  store.dispose();
  port.close();
});

const refused = (promise: Promise<unknown>) => promise.then(() => "allowed", (e: unknown) => (e instanceof StoreError ? e.code : String(e)));

describe("the workspace over the extension's port", () => {
  it("writes and reads files in the window's folder", async () => {
    expect(await store.call("writeFile", "/W/a.txt", new TextEncoder().encode("hi"), { create: true, overwrite: false })).toBe(true);
    expect(new TextDecoder().decode(await store.call("readFile", "/W/a.txt"))).toBe("hi");
    expect(await store.call("readDirectory", "/W")).toEqual([["a.txt", 1]]);
    expect(await store.call("pathsUnder", "/W")).toEqual(["/W/a.txt"]);
    expect((await store.call("stat", "/W/a.txt")).size).toBe(2);
  });

  it("throws the page's StoreErrors here as StoreErrors, with their code and path", async () => {
    const error = await store.call("readFile", "/W/missing.txt").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StoreError);
    expect(error).toMatchObject({ code: "FileNotFound", path: "/W/missing.txt" });
  });

  it("answers nothing outside the window's folder, however the path is written", async () => {
    expect(await refused(store.call("readFile", "/Other/secret.txt"))).toBe("NoPermissions");
    expect(await refused(store.call("readFile", "/W/../Other/secret.txt"))).toBe("NoPermissions");
    expect(await refused(store.call("readDirectory", "/"))).toBe("NoPermissions");
    expect(await refused(store.call("filesUnder", "/Other"))).toBe("NoPermissions");
    expect(await refused(store.call("rename", "/W", "/Other/W", { overwrite: true }))).toBe("NoPermissions");
    expect(await refused(store.call("remove", "/Other"))).toBe("NoPermissions");
  });

  it("refuses a call the store doesn't make for extensions", async () => {
    port.postMessage({ type: "store", id: "x", call: "writeSeed", args: [] });
    const reply = await new Promise<{ id: string; error?: { message: string } }>((resolve) => port.addEventListener("message", (e) => e.data?.id === "x" && resolve(e.data)));
    expect(reply.error?.message).toContain("no store call writeSeed");
  });

  it("tells the extension about changes made on the page, beside its own calls' replies", async () => {
    const heard: [number, string][] = [];
    const watching = storeOverPort(
      {
        onDidReceiveMessage: (listener) => {
          const handler = (e: MessageEvent) => listener(e.data);
          port.addEventListener("message", handler);
          return { dispose: () => port.removeEventListener("message", handler) };
        },
        postMessage: (message) => port.postMessage(message),
      },
      (type, path) => heard.push([type, path]),
    );
    pagePort.postMessage({ type: "changed", change: CREATED, path: "/W/from-shell.txt" } satisfies StoreChange);
    expect(await watching.call("readDirectory", "/W")).toEqual([]);
    expect(heard).toEqual([[CREATED, "/W/from-shell.txt"]]);
    watching.dispose();
  });
});

describe("inFolder", () => {
  it("takes the folder and what's in it, and nothing beside it", () => {
    expect(inFolder("/W", "/W")).toBe(true);
    expect(inFolder("/W/a/b.txt", "/W")).toBe(true);
    expect(inFolder("/Wx/a.txt", "/W")).toBe(false);
    expect(inFolder("/W/./a", "/W")).toBe(false);
    expect(inFolder("/W//a", "/W")).toBe(false);
    expect(inFolder("/W/", "/W")).toBe(false);
    expect(inFolder("W/a", "/W")).toBe(false);
    expect(inFolder(undefined, "/W")).toBe(false);
  });
});
