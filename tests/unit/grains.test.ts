// Grains (src/lib/grains.ts): files on this device, and deleting them with
// their data.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("window", new EventTarget());

const { req, resetDb, store, META } = await import("../../src/lib/db");
const { listApps, resetMigration } = await import("../../src/lib/apps");
const g = await import("../../src/lib/grains");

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

describe("files", () => {
  it("an app's first grain takes its id and owns its data", async () => {
    await seed([app("a1")], ["a1"]);
    const first = await g.createGrain(app("a1"), { from: "new" });
    expect([first.id, first.primary]).toEqual(["a1", true]);
  });

  it("New makes a second grain with its own id and a numbered title", async () => {
    await seed([app("a1")], ["a1"]);
    await g.createGrain(app("a1"), { from: "new" });
    const made = await g.createGrain(app("a1"), { from: "new" });
    expect(made.id).not.toBe("a1");
    expect(made.title).toBe("A1 2");
    expect(made.primary).toBeUndefined();
    const cloud = await g.createGrain(app("a1"), { kind: "cloud", actor: "cloud-Board-k1", from: "link" });
    expect(cloud.actor).toBe("cloud-Board-k1");
    expect((await g.grainsOf("a1")).length).toBe(3);
  });

  it("deleting a local grain erases the origin only when it was the app's last local one", async () => {
    await seed([app("a1")], ["a1"]);
    await g.createGrain(app("a1"), { from: "new" });
    const second = await g.createGrain(app("a1"), { from: "new" });
    const erase = vi.fn(async () => {});
    await g.deleteGrain(second.id, erase);
    expect(erase).not.toHaveBeenCalled();
    // The app hears about it at its next launch, once.
    expect(await g.takeRemoved("a1")).toEqual([second.id]);
    expect(await g.takeRemoved("a1")).toEqual([]);
    await g.deleteGrain("a1", erase);
    expect(erase).toHaveBeenCalledTimes(1);
    // The app stays in Apps.
    expect((await listApps()).map((a) => a.id)).toEqual(["a1"]);
  });

  it("Remove takes every grain of the app and its code", async () => {
    await seed([app("a1")], ["a1"]);
    await g.createGrain(app("a1"), { kind: "cloud", from: "new" });
    const erase = vi.fn(async () => {});
    await g.removeAppWithFiles("a1", erase);
    expect(await g.listGrains()).toEqual([]);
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
    expect((await g.grainsOf("a1")).length).toBe(1);
  });

  it("Separate: each actor becomes a file of its own (an existing one is kept) and the workspace goes", async () => {
    await seed([app("a1")], ["a1"]);
    const { saveWorkspace } = await import("../../src/lib/picker");
    const had = await g.createGrain(app("a1"), { kind: "cloud", actor: "cloud-Board-c1", from: "file", title: "Plan" });
    const ws = await saveWorkspace(app("a1"), ["cloud-Board-c1", "work.example.com-Board-w1"]);
    const erase = vi.fn(async () => {});
    expect(await g.separateWorkspace(ws.id, erase)).toEqual(["cloud-Board-c1", "work.example.com-Board-w1"]);
    const left = await g.grainsOf("a1");
    expect(left.some((x) => x.actors)).toBe(false);
    expect(left.map((x) => x.actor).sort()).toEqual(["cloud-Board-c1", "work.example.com-Board-w1"]);
    expect((await g.findActorGrain("a1", "cloud-Board-c1"))?.id).toBe(had.id);
    expect(erase).not.toHaveBeenCalled();
    await expect(g.separateWorkspace(had.id, erase)).rejects.toThrow("isn't a workspace");
  });
});

describe("Remove from Home", () => {
  it("hides a shared actor here and deletes its grains; opening it again brings it back", async () => {
    await seed([app("a1")], ["a1"]);
    const erase = vi.fn(async () => {});
    await g.createGrain(app("a1"), { kind: "cloud", actor: "cloud-Board-s", from: "link" });
    await g.hideActor("cloud-Board-s", erase);
    expect([...(await g.hiddenActors())]).toEqual(["cloud-Board-s"]);
    expect(await g.listGrains()).toEqual([]);
    await g.createGrain(app("a1"), { kind: "cloud", actor: "cloud-Board-s", from: "link" });
    expect([...(await g.hiddenActors())]).toEqual([]);
  });
});
