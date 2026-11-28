// Live files (src/lib/live-files.ts): files on this device, and deleting them with
// their data.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("window", new EventTarget());

const { req, resetDb, store, db, META, LIVE_FILES, REMOVED_PREFIX, SAVED_HOSTS } = await import("../../src/lib/db");
const { listApps, resetMigration } = await import("../../src/lib/apps");
const g = await import("../../src/lib/live-files");

const app = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  key: `k${id}`,
  bundleId: `did:key:z${id}`,
  name: id.toUpperCase(),
  size: 1,
  addedAt: Number(id.replace(/\D/g, "")) || 1,
  bundle: new ArrayBuffer(1),
  ...extra,
});

async function seed(apps: ReturnType<typeof app>[], order: string[]) {
  for (const a of apps) await req((await store("readwrite")).put(a));
  await req((await store("readwrite", META)).put(order, "home-order"));
}

beforeEach(() => {
  indexedDB = new IDBFactory();
  resetDb();
  resetMigration();
});

describe("the v5 migration (the LiveFile rename)", () => {
  it("moves a v4 device's live files into liveFiles and renames meta's old keys; the old store goes", async () => {
    // A device as v4 left it.
    const v4 = indexedDB.open("appos", 4);
    v4.onupgradeneeded = () => {
      for (const [name, opts] of [["apps", { keyPath: "id" }], ["meta", undefined], ["keys", { keyPath: "did" }], ["grains", { keyPath: "id" }]] as const) v4.result.createObjectStore(name, opts);
      v4.transaction!.objectStore("grains").put({ id: "g1", app: "a1", did: "did:key:za1", kind: "cloud", actor: "cloud-Board-k1", from: "home", createdAt: 1 });
      v4.transaction!.objectStore("meta").put(["g2"], "grains-removed:a1");
      v4.transaction!.objectStore("meta").put({ hosts: [], default: "cloud" }, "actor-hosts");
      v4.transaction!.objectStore("meta").put(["a1"], "home-order");
    };
    (await req(v4)).close();
    const d = await db();
    expect(d.version).toBe(5);
    expect([...d.objectStoreNames]).not.toContain("grains");
    expect(await req((await store("readonly", LIVE_FILES)).getAll())).toEqual([{ id: "g1", app: "a1", did: "did:key:za1", kind: "cloud", actor: "cloud-Board-k1", from: "home", createdAt: 1 }]);
    const meta = await store("readonly", META);
    expect(await req(meta.get(REMOVED_PREFIX + "a1"))).toEqual(["g2"]);
    expect(await req(meta.get(SAVED_HOSTS))).toEqual({ hosts: [], default: "cloud" });
    expect(await req(meta.getAllKeys())).toEqual(["home-order", "hosts", "live-files-removed:a1"]);
  });
});

describe("files", () => {
  it("an app's first live file takes its id and owns its data", async () => {
    await seed([app("a1")], ["a1"]);
    const first = await g.createLiveFile(app("a1"), { from: "new" });
    expect([first.id, first.primary]).toEqual(["a1", true]);
  });

  it("New makes a second live file with its own id and a numbered title", async () => {
    await seed([app("a1")], ["a1"]);
    await g.createLiveFile(app("a1"), { from: "new" });
    const made = await g.createLiveFile(app("a1"), { from: "new" });
    expect(made.id).not.toBe("a1");
    expect(made.title).toBe("A1 2");
    expect(made.primary).toBeUndefined();
    const cloud = await g.createLiveFile(app("a1"), { kind: "cloud", actor: "cloud-Board-k1", from: "link" });
    expect(cloud.actor).toBe("cloud-Board-k1");
    expect((await g.liveFilesOf("a1")).length).toBe(3);
  });

  it("two opens of one link at once (two tabs, React's double effect) find one file", async () => {
    await seed([app("a1")], ["a1"]);
    await g.createLiveFile(app("a1"), { from: "new" });
    const open = () => g.findOrCreateLiveFile(app("a1"), (files) => files.find((f) => f.link === "n1"), { link: "n1", from: "link" });
    const [one, two] = await Promise.all([open(), open()]);
    expect(two.id).toBe(one.id);
    expect((await g.liveFilesOf("a1")).filter((f) => f.link === "n1")).toHaveLength(1);
    expect((await open()).id).toBe(one.id);
  });

  it("deleting a local live file erases the origin only when it was the app's last local one", async () => {
    await seed([app("a1")], ["a1"]);
    await g.createLiveFile(app("a1"), { from: "new" });
    const second = await g.createLiveFile(app("a1"), { from: "new" });
    const erase = vi.fn(async () => {});
    await g.deleteLiveFile(second.id, erase);
    expect(erase).not.toHaveBeenCalled();
    // The app hears about it at its next launch, once.
    expect(await g.takeRemoved("a1")).toEqual([second.id]);
    expect(await g.takeRemoved("a1")).toEqual([]);
    await g.deleteLiveFile("a1", erase);
    expect(erase).toHaveBeenCalledTimes(1);
    // The app stays in Apps.
    expect((await listApps()).map((a) => a.id)).toEqual(["a1"]);
  });

  it("Remove takes every live file of the app and its code", async () => {
    await seed([app("a1")], ["a1"]);
    await g.createLiveFile(app("a1"), { kind: "cloud", from: "new" });
    const erase = vi.fn(async () => {});
    await g.removeAppWithFiles("a1", erase);
    expect(await g.listLiveFiles()).toEqual([]);
    expect(await listApps()).toEqual([]);
    expect(erase).toHaveBeenCalled();
  });
});

describe("workspaces", () => {
  it("a picked set saves once: the same set again is the same workspace", async () => {
    await seed([app("a1")], ["a1"]);
    const { saveWorkspace } = await import("../../src/lib/picker");
    const ws = await saveWorkspace(app("a1"), ["cloud-Board-c1", "work.example.com-Board-w1"]);
    expect([ws.kind, ws.actors, ws.title]).toEqual(["cloud", ["cloud-Board-c1", "work.example.com-Board-w1"], "A1 workspace"]);
    expect((await saveWorkspace(app("a1"), ["work.example.com-Board-w1", "cloud-Board-c1"])).id).toBe(ws.id);
    expect((await g.liveFilesOf("a1")).length).toBe(1);
  });

  it("Separate: each LiveWorker becomes a file of its own (an existing one is kept) and the workspace goes", async () => {
    await seed([app("a1")], ["a1"]);
    const { saveWorkspace } = await import("../../src/lib/picker");
    const had = await g.createLiveFile(app("a1"), { kind: "cloud", actor: "cloud-Board-c1", from: "file", title: "Plan" });
    const ws = await saveWorkspace(app("a1"), ["cloud-Board-c1", "work.example.com-Board-w1"]);
    const erase = vi.fn(async () => {});
    expect(await g.separateWorkspace(ws.id, erase)).toEqual(["cloud-Board-c1", "work.example.com-Board-w1"]);
    const left = await g.liveFilesOf("a1");
    expect(left.some((x) => x.actors)).toBe(false);
    expect(left.map((x) => x.actor).sort()).toEqual(["cloud-Board-c1", "work.example.com-Board-w1"]);
    expect((await g.findLiveWorkerLiveFile("a1", "cloud-Board-c1"))?.id).toBe(had.id);
    expect(erase).not.toHaveBeenCalled();
    await expect(g.separateWorkspace(had.id, erase)).rejects.toThrow("isn't a workspace");
  });
});

describe("Remove from Home", () => {
  it("hides a shared LiveWorker here and deletes its live files; opening it again brings it back", async () => {
    await seed([app("a1")], ["a1"]);
    const erase = vi.fn(async () => {});
    await g.createLiveFile(app("a1"), { kind: "cloud", actor: "cloud-Board-s", from: "link" });
    await g.hideLiveWorker("cloud-Board-s", erase);
    expect([...(await g.hiddenLiveWorkers())]).toEqual(["cloud-Board-s"]);
    expect(await g.listLiveFiles()).toEqual([]);
    await g.createLiveFile(app("a1"), { kind: "cloud", actor: "cloud-Board-s", from: "link" });
    expect([...(await g.hiddenLiveWorkers())]).toEqual([]);
  });
});
