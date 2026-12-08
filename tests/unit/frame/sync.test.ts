// A shared Frame file's sync (apps/frame/src/sync.ts): the page shows the server's nodes with its own unanswered
// batches on top, through the same transact() the server runs, and drops a batch once the server answers it, so a
// refused one goes. Then who shows of the others on the file, in what color, and how presence is paced.
import { applyOptimistic } from "statewire/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { State } from "../../../apps/frame/backend/src/host";
import { colorOf, newest, optimistic, peers, STALE_MS, track } from "../../../apps/frame/src/sync";
import { create, frameFile, gate, page, shape } from "./backend";

afterEach(() => {
  vi.useRealTimers();
});

describe("the optimistic fold", () => {
  const server: State = { nodes: { r: shape("rect", "r", { x: 1 }) }, presence: {} };

  it("runs a batch on the server's nodes as the server will, derived ops included, and leaves the rest as it was", () => {
    const row = shape("frame", "row", { layoutDirection: "vertical", layoutPadding: 4, layoutGap: 0 });
    const ops = [...create(row, shape("rect", "a", { parentId: "row", y: 90 })), { type: "set" as const, id: "r", props: { name: "Kept" } }];
    const shown = applyOptimistic(server, (draft) => optimistic(draft, { method: "apply", params: [ops] }));
    expect(shown.nodes.a).toMatchObject({ x: 4, y: 4 });
    expect(shown.nodes.r).toMatchObject({ x: 1, name: "Kept" });
    expect(server.nodes.r!.name).toBe("r");
  });

  it("never shows a batch that would put a group inside itself", () => {
    const grouped: State = { nodes: { g: shape("group", "g"), h: shape("group", "h", { parentId: "g" }), r: shape("rect", "r", { parentId: "h" }) }, presence: {} };
    expect(applyOptimistic(grouped, (draft) => optimistic(draft, { method: "apply", params: [[{ type: "set", id: "g", props: { parentId: "h" } }]] }))).toEqual(grouped);
  });

  it("deletes what a batch deletes, and leaves presence to the server", () => {
    expect(applyOptimistic(server, (draft) => optimistic(draft, { method: "apply", params: [[{ type: "delete", id: "r" }]] })).nodes).toEqual({});
    expect(applyOptimistic(server, (draft) => optimistic(draft, { method: "presence", params: [{ cursor: { x: 1, y: 1 }, selection: [] }] }))).toBe(server);
  });
});

describe("a page on a shared file", () => {
  it("shows its batch at once, keeps it once the server took it, and shows another person's change meanwhile", async () => {
    const file = frameFile();
    const held = gate();
    const simon = page(file, "simon", "owner", { optimistic, held: held.opened });
    const ada = page(file, "ada", "editor");
    await Promise.all([simon.until((s) => !!s?.nodes), ada.until((s) => !!s?.nodes)]);

    const sent = simon.commands.apply(create(shape("rect", "mine")));
    await simon.until((s) => !!s?.nodes.mine);
    await ada.commands.apply(create(shape("ellipse", "theirs")));
    expect(Object.keys((await simon.until((s) => !!s?.nodes.theirs)).nodes).sort()).toEqual(["mine", "theirs"]);

    held.open();
    await sent;
    expect(Object.keys((await ada.until((s) => !!s?.nodes.mine)).nodes).sort()).toEqual(["mine", "theirs"]);
    expect(Object.keys(simon.state!.nodes).sort()).toEqual(["mine", "theirs"]);
  });

  it("drops a refused batch: the page falls back to the server's nodes", async () => {
    const held = gate();
    const viewer = page(frameFile(), "ada", "viewer", { optimistic, held: held.opened });
    await viewer.until((s) => !!s?.nodes);
    const sent = viewer.commands.apply(create(shape("rect", "r")));
    await viewer.until((s) => !!s?.nodes.r);
    held.open();
    await expect(sent).rejects.toMatchObject({ failure: { code: "forbidden" } });
    expect((await viewer.until((s) => !s?.nodes.r)).nodes).toEqual({});
  });
});

describe("who shows", () => {
  const presence = {
    simon: { cursor: { x: 1, y: 2 }, selection: ["r"], at: 5 },
    ada: { cursor: null, selection: [], at: 9 },
  };

  it("is everyone but this page's person, each in their color", () => {
    const seen = track(new Map(), presence, 1000);
    expect(peers(presence, seen, "simon", 1000)).toEqual([{ user: "ada", cursor: null, selection: [], color: colorOf("ada") }]);
    expect(peers(presence, seen, undefined, 1000).map((p) => p.user)).toEqual(["simon", "ada"]);
    // Not seen yet: not shown yet.
    expect(peers(presence, new Map(), undefined, 1000)).toEqual([]);
  });

  it("goes STALE_MS after this page last saw their entry change, whatever the server's clock says", () => {
    let seen = track(new Map(), presence, 1000);
    seen = track(seen, { ...presence, ada: { ...presence.ada, at: 10 } }, 1000 + STALE_MS - 1);
    expect(peers(presence, seen, undefined, 1000 + STALE_MS).map((p) => p.user)).toEqual(["ada"]);
    expect(peers(presence, seen, undefined, 1000 + 2 * STALE_MS)).toEqual([]);
    // Gone from the server: forgotten here too.
    expect([...track(seen, { ada: presence.ada }, 0).keys()]).toEqual(["ada"]);
  });

  it("colors a person the same every time, and people apart", () => {
    expect(colorOf("simon")).toBe(colorOf("simon"));
    expect(colorOf("simon")).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(["simon", "ada", "lois", "bob", "eve"].map(colorOf)).size).toBeGreaterThan(2);
  });

  it("gives every color a white name label readable at 4.5:1", () => {
    const luminance = (hex: string) =>
      [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const colors = new Set(Array.from({ length: 200 }, (_, i) => colorOf(`user-${i}`)));
    expect(colors.size).toBeGreaterThan(4);
    for (const color of colors) expect(1.05 / (luminance(color) + 0.05), color).toBeGreaterThanOrEqual(4.5);
  });
});

describe("newest", () => {
  it("sends one value at a time, at most one per interval, and only the newest of those that waited", async () => {
    vi.useFakeTimers();
    const sent: number[] = [];
    let answer: () => void = () => {};
    const send = newest((v: number) => {
      sent.push(v);
      return new Promise<void>((resolve) => (answer = resolve));
    }, 50);
    send(1);
    send(2);
    send(3);
    expect(sent).toEqual([1]);
    answer();
    await vi.advanceTimersByTimeAsync(49);
    expect(sent).toEqual([1]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([1, 3]);
  });

  it("carries on after a send fails", async () => {
    vi.useFakeTimers();
    const sent: number[] = [];
    const send = newest((v: number) => {
      sent.push(v);
      return Promise.reject(new Error("offline"));
    }, 50);
    send(1);
    send(2);
    await vi.advanceTimersByTimeAsync(50);
    expect(sent).toEqual([1, 2]);
  });
});
