// Frame's LiveWorker (apps/frame/backend): one design per file, its nodes in the file's SQLite, served by one Statewire
// host. Through the LiveWorker's fetch() as appOS reaches it: owners and editors change the design with batches of the
// model's ops, run through the same transact() as the page's commit; viewers can't; a batch that is malformed, too big
// or would break the layers is refused whole and nothing is written; a restart reads the design back. Everyone on the
// file shares where they point and what they selected.
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_NODES, MAX_OPS, PRESENCE_TTL_MS } from "../../../apps/frame/backend/src/host";
import { create, frameFile, page, shape } from "./backend";

afterEach(() => {
  vi.useRealTimers();
});

const ready = (p: ReturnType<typeof page>) => p.until((s) => s?.nodes !== undefined);

describe("a Frame file", () => {
  it("keeps what owners and editors apply, and a restart reads it back", async () => {
    const db = new DatabaseSync(":memory:");
    const owner = page(frameFile(db), "simon", "owner");
    await ready(owner);
    expect(await owner.commands.apply(create(shape("rect", "r", { x: 5 })))).toEqual({ changed: 1 });
    expect((await owner.until((s) => !!s?.nodes.r)).nodes.r).toMatchObject({ type: "rect", x: 5 });

    const file = frameFile(db);
    const editor = page(file, "ada", "editor");
    expect((await editor.until((s) => !!s?.nodes.r)).nodes.r).toMatchObject({ type: "rect", x: 5 });
    await editor.commands.apply([{ type: "set", id: "r", props: { x: 40, name: "Moved" } }]);
    await editor.commands.apply(create(shape("ellipse", "e")));
    await editor.commands.apply([{ type: "delete", id: "e" }]);

    const restarted = await ready(page(frameFile(db), "simon", "owner"));
    expect(Object.keys(restarted.nodes)).toEqual(["r"]);
    expect(restarted.nodes.r).toMatchObject({ x: 40, name: "Moved" });
  });

  it("runs the model's derived ops: an auto layout frame places what is put in it", async () => {
    const owner = page(frameFile(), "simon", "owner");
    await ready(owner);
    const row = shape("frame", "row", { layoutDirection: "horizontal", layoutPadding: 10, layoutGap: 5 });
    await owner.commands.apply(create(row, shape("rect", "a", { parentId: "row", index: "a0", x: 300 }), shape("rect", "b", { parentId: "row", index: "a1", x: 300 })));
    const { nodes } = await owner.until((s) => !!s?.nodes.b);
    expect([nodes.a!.x, nodes.b!.x, nodes.a!.y]).toEqual([10, 25, 10]);
  });

  it("checks each node whole once the batch ran: a property of another node type is refused", async () => {
    const owner = page(frameFile(), "simon", "owner");
    await ready(owner);
    await owner.commands.apply(create(shape("rect", "r"), shape("text", "t")));
    await expect(owner.commands.apply([{ type: "set", id: "r", props: { content: "Hi" } }])).rejects.toMatchObject({
      failure: { code: "invalid", message: expect.stringMatching(/node r: content: not a property of a rect/) },
    });
    expect(await owner.commands.apply([{ type: "set", id: "t", props: { content: "Hi" } }])).toEqual({ changed: 1 });
  });

  it("skips ops on nodes that are gone, as the model does", async () => {
    const owner = page(frameFile(), "simon", "owner");
    await ready(owner);
    expect(await owner.commands.apply([{ type: "set", id: "ghost", props: { x: 1 } }, { type: "delete", id: "ghost" }])).toEqual({ changed: 0 });
  });

  it("refuses a viewer's change", async () => {
    const file = frameFile();
    const viewer = page(file, "ada", "viewer");
    await ready(viewer);
    await expect(viewer.commands.apply(create(shape("rect", "r")))).rejects.toMatchObject({ failure: { fate: "rejected", code: "forbidden" } });
    expect(Object.keys((await ready(page(file, "simon", "owner"))).nodes)).toEqual([]);
  });

  it("refuses a malformed or oversized batch whole, writing nothing", async () => {
    const db = new DatabaseSync(":memory:");
    const owner = page(frameFile(db), "simon", "owner");
    await ready(owner);
    await owner.commands.apply(create(shape("rect", "r")));
    const refused = async (ops: unknown, code = "invalid", message?: RegExp) => {
      const failure = await owner.commands.apply(ops as never).then(
        () => undefined,
        (e: unknown) => (e as { failure?: { code?: string; message?: string } }).failure,
      );
      expect(failure?.code).toBe(code);
      if (message) expect(failure?.message).toMatch(message);
    };
    // Each refused batch starts with a good op, which must not land either.
    const good = create(shape("ellipse", "e"))[0]!;
    await refused("not ops", "invalid", /Not a valid change/);
    await refused([good, { type: "create", node: { ...shape("rect", "bad"), fills: [{ color: "red", opacity: 1 }] } }], "invalid", /color/);
    await refused([good, { type: "set", id: "r", props: { colour: "#ffffff" } }]);
    await refused([good, { type: "set", id: "r", props: { x: "far" } }]);
    await refused([good, { type: "set", id: "r", props: { type: "text" } }]);
    await refused([good, { type: "set", id: "r", props: { width: -1 } }]);
    await refused(Array.from({ length: MAX_OPS + 1 }, () => good), "too-many");

    const restarted = await ready(page(frameFile(db), "simon", "owner"));
    expect(Object.keys(restarted.nodes)).toEqual(["r"]);
    expect(restarted.nodes.r).toEqual((await ready(owner)).nodes.r);
  });

  it("refuses a change that would break the layers: a frame inside itself, a missing parent, a bad order key", async () => {
    const db = new DatabaseSync(":memory:");
    const owner = page(frameFile(db), "simon", "owner");
    await ready(owner);
    await owner.commands.apply(create(shape("frame", "outer"), shape("frame", "inner", { parentId: "outer" })));
    for (const [ops, reason] of [
      [[{ type: "set", id: "outer", props: { parentId: "inner" } }], /inside itself/],
      [[{ type: "set", id: "inner", props: { parentId: "ghost" } }], /missing parent/],
      [[{ type: "set", id: "inner", props: { index: "!" } }], /order key/],
      [[{ type: "delete", id: "outer" }], /missing parent/],
    ] as const) {
      await expect(owner.commands.apply(ops as never)).rejects.toMatchObject({ failure: { code: "invalid", message: expect.stringMatching(reason) } });
    }
    const { nodes } = await ready(page(frameFile(db), "simon", "owner"));
    expect([nodes.outer!.parentId, nodes.inner!.parentId, nodes.inner!.index]).toEqual([null, "outer", "a0"]);
  });

  it("refuses a group put inside its own child before deriving anything, so the file never hangs", async () => {
    const db = new DatabaseSync(":memory:");
    const owner = page(frameFile(db), "simon", "owner");
    await ready(owner);
    await owner.commands.apply(create(shape("group", "ga"), shape("group", "gb", { parentId: "ga" }), shape("rect", "gr", { parentId: "gb" })));
    // transact() fits groups deepest first, walking each one's parents: with ga inside gb that walk would never end.
    await expect(owner.commands.apply([{ type: "set", id: "ga", props: { parentId: "gb" } }])).rejects.toMatchObject({ failure: { code: "invalid", message: expect.stringMatching(/inside itself/) } });
    expect((await ready(page(frameFile(db), "simon", "owner"))).nodes.ga!.parentId).toBeNull();
  });

  it(`keeps at most ${MAX_NODES} layers`, async () => {
    // A full file, written as its rows: filling it through apply() takes five 2000-op batches and seconds of CPU.
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE nodes (id TEXT PRIMARY KEY, json TEXT NOT NULL)");
    const row = db.prepare("INSERT INTO nodes (id, json) VALUES (?, ?)");
    db.exec("BEGIN");
    for (let i = 0; i < MAX_NODES; i++) row.run(`n${i}`, JSON.stringify(shape("rect", `n${i}`)));
    db.exec("COMMIT");
    const owner = page(frameFile(db), "simon", "owner");
    expect(Object.keys((await ready(owner)).nodes)).toHaveLength(MAX_NODES);
    await expect(owner.commands.apply(create(shape("rect", "one-more")))).rejects.toMatchObject({ failure: { code: "full" } });
    // Deleting still works on a full file.
    expect(await owner.commands.apply([{ type: "delete", id: "n0" }])).toEqual({ changed: 1 });
  });
});

describe("presence", () => {
  it("shows each person's cursor and selection, stamped by the host, and answers who they are", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    const file = frameFile();
    const simon = page(file, "simon", "owner");
    const ada = page(file, "ada", "viewer");
    await Promise.all([ready(simon), ready(ada)]);
    expect(await simon.commands.presence({ cursor: { x: 1, y: 2 }, selection: ["r"] })).toEqual({ user: "simon" });
    vi.setSystemTime(1_000_500);
    expect(await ada.commands.presence({ cursor: null, selection: [] })).toEqual({ user: "ada" });
    expect((await simon.until((s) => !!s?.presence.ada)).presence).toEqual({
      simon: { cursor: { x: 1, y: 2 }, selection: ["r"], at: 1_000_000 },
      ada: { cursor: null, selection: [], at: 1_000_500 },
    });

    // Someone nobody heard from in a while goes with the next presence.
    vi.setSystemTime(1_000_500 + PRESENCE_TTL_MS + 1);
    await ada.commands.presence({ cursor: { x: 3, y: 3 }, selection: [] });
    expect(Object.keys((await simon.until((s) => !s?.presence.simon)).presence)).toEqual(["ada"]);
  });

  it("refuses what isn't a cursor and a selection", async () => {
    const simon = page(frameFile(), "simon", "owner");
    await ready(simon);
    for (const bad of [null, { cursor: { x: "1", y: 2 }, selection: [] }, { cursor: null, selection: "r" }, { cursor: null, selection: [7] }, { cursor: null, selection: Array(1001).fill("r") }]) {
      await expect(simon.commands.presence(bad as never)).rejects.toMatchObject({ failure: { code: "invalid" } });
    }
  });
});
