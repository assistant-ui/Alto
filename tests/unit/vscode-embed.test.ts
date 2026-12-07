// @vitest-environment happy-dom
// The VS Code app embedded by a site (apps/vscode/src/seed.ts, serveEmbed): the seed handshake, and File > Open
// Recent's reload on ?folder=, which opens that folder rather than waiting for the seed again.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { applySeed, readSeed, serveEmbed, type EmbedHost, type Seed } from "../../apps/vscode/src/seed";
import { openStore } from "../../apps/vscode/src/store";

const SEED = { type: "vscode:seed", version: 1, name: "example", files: { "src/index.ts": "export {};\n" }, open: ["src/index.ts"] };

let db: IDBDatabase;
let host: { [K in keyof EmbedHost]: Mock<EmbedHost[K]> } & { posted: () => string[] };
beforeEach(async () => {
  db?.close();
  await new Promise((resolve) => (indexedDB.deleteDatabase("vscode").onsuccess = resolve));
  db = await openStore();
  const post = vi.fn<EmbedHost["post"]>();
  host = { start: vi.fn(async () => {}), run: vi.fn(async () => {}), reopen: vi.fn(), post, posted: () => post.mock.calls.map(([m]) => m.type) };
});

// serveEmbed's listener stays on the window; each test removes its own.
afterEach(() => {
  for (const [type, fn] of addListener.mock.calls) window.removeEventListener(type, fn as EventListener);
  addListener.mockClear();
});
const addListener = vi.spyOn(window, "addEventListener");

const send = (data: unknown) => window.dispatchEvent(new MessageEvent("message", { data, source: window }));

describe("an embedded editor", () => {
  it("opens the seed's workspace on its first load", async () => {
    await serveEmbed(db, null, host);
    expect(host.posted()).toEqual(["vscode:ready"]);
    expect(host.start).not.toHaveBeenCalled();
    send(SEED);
    await vi.waitFor(() => expect(host.posted()).toEqual(["vscode:ready", "vscode:seeded"]));
    expect(host.start).toHaveBeenCalledExactlyOnceWith("example", ["src/index.ts"]);
  });

  it("runs the seed's command once its workspace is open, and only then", async () => {
    const manifest = JSON.stringify({ contributes: { commands: [{ command: "aui.openChat" }] } });
    await serveEmbed(db, null, host);
    send({ ...SEED, files: { ...SEED.files, "package.json": manifest }, run: "aui.openChat" });
    await vi.waitFor(() => expect(host.run).toHaveBeenCalledExactlyOnceWith("aui.openChat"));
    expect(host.start.mock.invocationCallOrder[0]).toBeLessThan(host.run.mock.invocationCallOrder[0]);
    expect(host.posted()).toEqual(["vscode:ready", "vscode:seeded"]);
  });

  it("opens ?folder= at once, and stays on it when the page sends the seed it already gave", async () => {
    await applySeed(db, readSeed(SEED) as Seed);
    await serveEmbed(db, "other", host);
    expect(host.start).toHaveBeenCalledExactlyOnceWith("other");
    send(SEED);
    await vi.waitFor(() => expect(host.posted()).toEqual(["vscode:ready", "vscode:seeded"]));
    expect(host.start).toHaveBeenCalledOnce();
    expect(host.reopen).not.toHaveBeenCalled();
  });

  it("writes a new seed and reopens on it from ?folder=", async () => {
    await serveEmbed(db, "other", host);
    send(SEED);
    await vi.waitFor(() => expect(host.reopen).toHaveBeenCalledOnce());
    expect(host.start).toHaveBeenCalledExactlyOnceWith("other");
    expect(host.posted()).toEqual(["vscode:ready"]);
  });
});
