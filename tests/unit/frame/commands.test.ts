import { describe, expect, it } from "vitest";
import { apply } from "../../../apps/frame/src/model/apply";
import {
  alignOps,
  copyNodes,
  deleteOps,
  distributeOps,
  duplicateOps,
  groupOps,
  moveOps,
  pasteOps,
  reorderOps,
  reparentOps,
  resizeOps,
  rotateOps,
  scaleOps,
  setBoxOps,
  sortByOrder,
  ungroupOps,
} from "../../../apps/frame/src/model/commands";
import { add, docWith, node } from "./fixtures";
import { worldBounds } from "../../../apps/frame/src/model/geometry";
import { transact } from "../../../apps/frame/src/model/transact";
import { childrenOf } from "../../../apps/frame/src/model/tree";
import type { Doc, Rect } from "../../../apps/frame/src/model/types";

const run = (doc: Doc, ops: Parameters<typeof transact>[1]) => transact(doc, ops).doc;
const close = (r: Rect, expected: Rect) => {
  for (const key of ["x", "y", "width", "height"] as const) expect(r[key]).toBeCloseTo(expected[key], 6);
};
const order = (doc: Doc, parentId: string | null = null) => childrenOf(doc, parentId).map((n) => n.id);

describe("reparenting", () => {
  const doc = docWith(
    (d) => add(d, "frame", "f", { x: 100, y: 100, width: 200, height: 200 }),
    (d) => add(d, "rect", "r", { x: 150, y: 120, width: 20, height: 10 }),
  );

  it("moves a node into a frame keeping its place on screen", () => {
    const next = run(doc, reparentOps(doc, ["r"], "f"));
    expect(node(next, "r")).toMatchObject({ parentId: "f", x: 50, y: 20 });
    close(worldBounds(next, node(next, "r")), { x: 150, y: 120, width: 20, height: 10 });
  });

  it("moves out of a rotated frame, carrying its rotation", () => {
    const rotated = run(doc, [{ type: "set", id: "f", props: { rotation: 90 } }]);
    const inside = run(rotated, reparentOps(rotated, ["r"], "f"));
    const before = worldBounds(inside, node(inside, "r"));
    const out = run(inside, reparentOps(inside, ["r"], null));
    expect(node(out, "r").parentId).toBeNull();
    expect(node(out, "r").rotation).toBeCloseTo(0);
    close(worldBounds(out, node(out, "r")), before);
    const back = run(out, reparentOps(out, ["r"], "f"));
    expect(node(back, "r").rotation).toBeCloseTo(-90);
  });

  it("refuses to put a node inside itself or a non-container", () => {
    const nested = run(doc, reparentOps(doc, ["r"], "f"));
    expect(reparentOps(nested, ["f"], "f")).toEqual([]);
    expect(reparentOps(nested, ["f"], "r")).toEqual([]);
    expect(reparentOps(nested, ["r"], "missing")).toEqual([]);
  });

  it("inserts at a given sibling position", () => {
    const three = docWith(
      (d) => add(d, "rect", "a"),
      (d) => add(d, "rect", "b"),
      (d) => add(d, "rect", "c"),
    );
    expect(order(run(three, reparentOps(three, ["c"], null, 0)))).toEqual(["c", "a", "b"]);
    expect(order(run(three, reparentOps(three, ["a"], null, 1)))).toEqual(["b", "a", "c"]);
  });
});

describe("group and ungroup", () => {
  const doc = docWith(
    (d) => add(d, "rect", "under"),
    (d) => add(d, "rect", "a", { x: 10, y: 10, width: 10, height: 10 }),
    (d) => add(d, "ellipse", "b", { x: 40, y: 30, width: 20, height: 20 }),
    (d) => add(d, "rect", "over"),
  );

  it("wraps nodes in a group sized to their bounds, at the topmost member's place", () => {
    const result = groupOps(doc, ["b", "a"]);
    if (!result) throw new Error("no group");
    const next = run(doc, result.ops);
    const group = node(next, result.groupId);
    expect(group).toMatchObject({ type: "group", x: 10, y: 10, width: 50, height: 40 });
    expect(order(next)).toEqual(["under", result.groupId, "over"]);
    expect(order(next, result.groupId)).toEqual(["a", "b"]);
    expect(node(next, "b")).toMatchObject({ x: 30, y: 20 });
    close(worldBounds(next, node(next, "b")), { x: 40, y: 30, width: 20, height: 20 });
  });

  it("ungroups back to the same order and positions", () => {
    const result = groupOps(doc, ["a", "b"]);
    if (!result) throw new Error("no group");
    const grouped = run(doc, result.ops);
    const { ops, childIds } = ungroupOps(grouped, [result.groupId]);
    const back = run(grouped, ops);
    expect(childIds).toEqual(["a", "b"]);
    expect(back.nodes[result.groupId]).toBeUndefined();
    expect(order(back)).toEqual(["under", "a", "b", "over"]);
    expect(node(back, "a")).toMatchObject({ x: 10, y: 10 });
    expect(ungroupOps(grouped, ["a"]).ops).toEqual([]);
  });

  it("ungroups a rotated group keeping children on screen", () => {
    const result = groupOps(doc, ["a", "b"]);
    if (!result) throw new Error("no group");
    const grouped = run(doc, result.ops);
    const turned = run(grouped, [{ type: "set", id: result.groupId, props: { rotation: 30 } }]);
    const before = worldBounds(turned, node(turned, "b"));
    const back = run(turned, ungroupOps(turned, [result.groupId]).ops);
    expect(node(back, "b").rotation).toBeCloseTo(30);
    close(worldBounds(back, node(back, "b")), before);
  });

  it("groups nodes from different parents into the topmost one's parent", () => {
    const nested = docWith(
      (d) => add(d, "frame", "f", { x: 100, y: 0, width: 100, height: 100 }),
      (d) => add(d, "rect", "inner", { parentId: "f", x: 10, y: 10 }),
      (d) => add(d, "rect", "outer", { x: 0, y: 0 }),
    );
    const result = groupOps(nested, ["inner", "outer"]);
    if (!result) throw new Error("no group");
    const next = run(nested, result.ops);
    expect(node(next, result.groupId).parentId).toBeNull();
    close(worldBounds(next, node(next, "inner")), { x: 110, y: 10, width: 10, height: 10 });
    expect(groupOps(nested, [])).toBeUndefined();
  });

  it("deletes a group when its last child leaves", () => {
    const result = groupOps(doc, ["a"]);
    if (!result) throw new Error("no group");
    const grouped = run(doc, result.ops);
    const next = run(grouped, reparentOps(grouped, ["a"], null));
    expect(next.nodes[result.groupId]).toBeUndefined();
  });

  it("refits the group when a child moves, without moving the others on screen", () => {
    const result = groupOps(doc, ["a", "b"]);
    if (!result) throw new Error("no group");
    const grouped = run(doc, result.ops);
    const moved = run(grouped, moveOps(grouped, ["a"], -10, -10));
    expect(node(moved, result.groupId)).toMatchObject({ x: 0, y: 0, width: 60, height: 50 });
    close(worldBounds(moved, node(moved, "b")), { x: 40, y: 30, width: 20, height: 20 });
  });
});

describe("ordering", () => {
  const doc = docWith(
    (d) => add(d, "rect", "a"),
    (d) => add(d, "rect", "b"),
    (d) => add(d, "rect", "c"),
    (d) => add(d, "rect", "d"),
  );

  it("brings forward and sends backward one step", () => {
    expect(order(run(doc, reorderOps(doc, ["a"], "forward")))).toEqual(["b", "a", "c", "d"]);
    expect(order(run(doc, reorderOps(doc, ["d"], "backward")))).toEqual(["a", "b", "d", "c"]);
    expect(order(run(doc, reorderOps(doc, ["d"], "forward")))).toEqual(["a", "b", "c", "d"]);
  });

  it("moves several selected nodes together", () => {
    expect(order(run(doc, reorderOps(doc, ["a", "b"], "forward")))).toEqual(["c", "a", "b", "d"]);
    expect(order(run(doc, reorderOps(doc, ["b", "d"], "backward")))).toEqual(["b", "a", "d", "c"]);
  });

  it("sorts ids in document order", () => {
    expect(sortByOrder(doc, ["d", "a", "missing", "c"])).toEqual(["a", "c", "d"]);
  });
});

describe("align and distribute", () => {
  const doc = docWith(
    (d) => add(d, "frame", "f", { x: 0, y: 0, width: 300, height: 100 }),
    (d) => add(d, "rect", "a", { parentId: "f", x: 0, y: 0, width: 10, height: 10 }),
    (d) => add(d, "rect", "b", { parentId: "f", x: 50, y: 40, width: 30, height: 20 }),
    (d) => add(d, "rect", "c", { parentId: "f", x: 200, y: 10, width: 20, height: 20 }),
  );

  it("aligns to the selection's edges and centers", () => {
    expect(node(run(doc, alignOps(doc, ["a", "b", "c"], "right")), "a").x).toBe(210);
    expect(node(run(doc, alignOps(doc, ["a", "b", "c"], "bottom")), "c").y).toBe(40);
    expect(node(run(doc, alignOps(doc, ["a", "b", "c"], "center")), "b").x).toBe(95);
    expect(node(run(doc, alignOps(doc, ["a", "b", "c"], "middle")), "a").y).toBe(25);
    expect(node(run(doc, alignOps(doc, ["a", "b"], "left")), "b").x).toBe(0);
    expect(node(run(doc, alignOps(doc, ["a", "b"], "top")), "b").y).toBe(0);
  });

  it("aligns a single node to its parent frame", () => {
    expect(node(run(doc, alignOps(doc, ["b"], "center")), "b").x).toBe(135);
    expect(alignOps(doc, ["f"], "left")).toEqual([]);
    expect(alignOps(doc, [], "left")).toEqual([]);
  });

  it("distributes gaps evenly between the outermost nodes", () => {
    const next = run(doc, distributeOps(doc, ["c", "a", "b"], "horizontal"));
    // span 0..220, sizes 60, so two gaps of 80
    expect(node(next, "b").x).toBe(90);
    const vertical = run(doc, distributeOps(doc, ["a", "b", "c"], "vertical"));
    expect(node(vertical, "c").y).toBe(15);
    expect(distributeOps(doc, ["a", "b"], "horizontal")).toEqual([]);
  });
});

describe("move, resize, rotate", () => {
  const doc = docWith(
    (d) => add(d, "frame", "f", { x: 100, y: 100, width: 100, height: 100, rotation: 90 }),
    (d) => add(d, "rect", "r", { parentId: "f", x: 0, y: 0, width: 10, height: 10 }),
    (d) => add(d, "rect", "locked", { locked: true }),
  );

  it("moves by a world delta through a rotated parent and leaves locked nodes", () => {
    const before = worldBounds(doc, node(doc, "r"));
    const next = run(doc, moveOps(doc, ["r", "locked"], 5, 0));
    const after = worldBounds(next, node(next, "r"));
    expect(after.x - before.x).toBeCloseTo(5);
    expect(after.y - before.y).toBeCloseTo(0);
    expect(node(next, "locked").x).toBe(0);
  });

  it("resizes in local space keeping the rotation and the opposite corner", () => {
    const turned = docWith((d) => add(d, "rect", "r", { x: 0, y: 0, width: 100, height: 50, rotation: 90 }));
    const before = worldBounds(turned, node(turned, "r"));
    // Drag the local right edge out by 50: the shape grows downward on screen.
    const next = run(turned, resizeOps(turned, node(turned, "r"), { x: 0, y: 0, width: 150, height: 50 }));
    expect(node(next, "r").width).toBe(150);
    const after = worldBounds(next, node(next, "r"));
    expect(after.y).toBeCloseTo(before.y);
    expect(after.height).toBeCloseTo(150);
  });

  it("normalizes a flipped resize to positive sizes", () => {
    const plain = docWith((d) => add(d, "rect", "r", { x: 0, y: 0, width: 10, height: 10 }));
    const next = run(plain, resizeOps(plain, node(plain, "r"), { x: 0, y: 0, width: -20, height: 10 }));
    expect(node(next, "r")).toMatchObject({ x: -20, width: 20 });
  });

  it("scales path points and group contents with their box", () => {
    const shapes = docWith(
      (d) => add(d, "path", "p", { x: 0, y: 0, width: 10, height: 10, points: [{ x: 0, y: 0, out: { x: 5, y: 0 } }, { x: 10, y: 10, in: { x: 10, y: 5 } }] }),
      (d) => add(d, "rect", "a", { x: 0, y: 0, width: 10, height: 10 }),
      (d) => add(d, "rect", "b", { x: 10, y: 10, width: 10, height: 10 }),
    );
    const scaled = run(shapes, resizeOps(shapes, node(shapes, "p"), { x: 0, y: 0, width: 20, height: 10 }));
    const p = node(scaled, "p");
    expect(p.type === "path" && p.points[1]).toEqual({ x: 20, y: 10, in: { x: 20, y: 5 } });
    const grouped = groupOps(shapes, ["a", "b"]);
    if (!grouped) throw new Error("no group");
    const g = run(shapes, grouped.ops);
    const bigger = run(g, resizeOps(g, node(g, grouped.groupId), { x: 0, y: 0, width: 40, height: 40 }));
    expect(node(bigger, "b")).toMatchObject({ x: 20, y: 20, width: 20, height: 20 });
  });

  it("keeps a flat side flat when its box is resized", () => {
    const flat = docWith(
      (d) => add(d, "path", "v", { x: 0, y: 0, width: 0, height: 10, points: [{ x: 0, y: 0 }, { x: 0, y: 10 }] }),
      (d) => add(d, "path", "h", { x: 0, y: 0, width: 10, height: 0, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }),
    );
    const next = run(flat, [...setBoxOps(flat, node(flat, "v"), { x: 0, y: 0, width: 5, height: 20 }), ...setBoxOps(flat, node(flat, "h"), { x: 0, y: 0, width: 20, height: 5 })]);
    const v = node(next, "v");
    const h = node(next, "h");
    expect(v.type === "path" && v.points).toEqual([{ x: 0, y: 0 }, { x: 0, y: 20 }]);
    expect(h.type === "path" && h.points).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }]);
  });

  it("scales a selection with no width or height along the other axis only", () => {
    const lines = docWith(
      (d) => add(d, "line", "v", { x: 0, y: 0, width: 0, height: 10 }),
      (d) => add(d, "line", "h", { x: 0, y: 0, width: 10, height: 0 }),
    );
    const tall = run(lines, scaleOps(lines, ["v"], { x: 0, y: 0, width: 0, height: 10 }, { x: 5, y: 0, width: 0, height: 20 }));
    expect(node(tall, "v")).toMatchObject({ x: 5, y: 0, width: 0, height: 20 });
    const wide = run(lines, scaleOps(lines, ["h"], { x: 0, y: 0, width: 10, height: 0 }, { x: 0, y: 5, width: 20, height: 0 }));
    expect(node(wide, "h")).toMatchObject({ x: 0, y: 5, width: 20, height: 0 });
  });

  it("scales a multi-selection from one rect to another", () => {
    const two = docWith(
      (d) => add(d, "rect", "a", { x: 0, y: 0, width: 10, height: 10 }),
      (d) => add(d, "rect", "b", { x: 30, y: 0, width: 10, height: 10 }),
    );
    const next = run(two, scaleOps(two, ["a", "b"], { x: 0, y: 0, width: 40, height: 10 }, { x: 0, y: 0, width: 80, height: 20 }));
    expect(node(next, "b")).toMatchObject({ x: 60, y: 0, width: 20, height: 20 });
  });

  it("rotates around a pivot", () => {
    const one = docWith((d) => add(d, "rect", "a", { x: 10, y: -5, width: 10, height: 10 }));
    const next = run(one, rotateOps(one, ["a"], 90, { x: 0, y: 0 }));
    expect(node(next, "a").rotation).toBe(90);
    expect(node(next, "a").x).toBeCloseTo(-5);
    expect(node(next, "a").y).toBeCloseTo(10);
    expect(rotateOps(doc, ["locked"], 10, { x: 0, y: 0 })).toEqual([]);
  });
});

describe("delete, duplicate, copy and paste", () => {
  const doc = docWith(
    (d) => add(d, "frame", "f", { x: 100, y: 100, width: 100, height: 100 }),
    (d) => add(d, "rect", "r", { parentId: "f", x: 10, y: 10 }),
    (d) => add(d, "rect", "s", { x: 0, y: 0 }),
  );

  it("deletes a node with its descendants and undoes it", () => {
    const { doc: next, inverse } = transact(doc, deleteOps(doc, ["f", "r"]));
    expect(Object.keys(next.nodes)).toEqual(["s"]);
    expect(apply(next, inverse).doc.nodes).toEqual(doc.nodes);
  });

  it("duplicates right above the original with fresh ids", () => {
    const { ops, newIds } = duplicateOps(doc, ["f"], 10, 0);
    const next = run(doc, ops);
    const [copy] = newIds;
    expect(order(next)).toEqual(["f", copy, "s"]);
    expect(node(next, copy!)).toMatchObject({ x: 110, y: 100, name: "f" });
    expect(childrenOf(next, copy!).map((n) => n.name)).toEqual(["r"]);
    expect(childrenOf(next, copy!)[0]?.id).not.toBe("r");
  });

  it("duplicates the topmost child of a frame into the same frame, on top", () => {
    const { ops, newIds } = duplicateOps(doc, ["r"], 5, 5);
    const next = run(doc, ops);
    const [copy] = newIds;
    expect(order(next, "f")).toEqual(["r", copy]);
    expect(node(next, copy!)).toMatchObject({ parentId: "f", x: 15, y: 15 });
  });

  it("pastes at the top level when the clipboard doesn't say where a node came from", () => {
    const clip = copyNodes(doc, ["r"]);
    if (!clip) throw new Error("no clip");
    const { ops, newIds } = pasteOps(doc, { ...clip, sourceParents: {} });
    const next = run(doc, ops);
    expect(node(next, newIds[0]!)).toMatchObject({ parentId: null, x: 110, y: 110 });
  });

  it("skips clipboard roots it has no node for", () => {
    const clip = copyNodes(doc, ["s"]);
    if (!clip) throw new Error("no clip");
    const { ops, newIds } = pasteOps(doc, { ...clip, roots: ["missing", ...clip.roots] });
    expect(newIds).toHaveLength(1);
    expect(node(run(doc, ops), newIds[0]!)).toMatchObject({ name: "s", parentId: null });
  });

  it("pastes into the original parent at the same place", () => {
    const clip = copyNodes(doc, ["r"]);
    if (!clip) throw new Error("no clip");
    expect(clip.nodes[0]).toMatchObject({ parentId: null, x: 110, y: 110 });
    const { ops, newIds } = pasteOps(doc, clip);
    const next = run(doc, ops);
    expect(node(next, newIds[0]!)).toMatchObject({ parentId: "f", x: 10, y: 10 });
    expect(copyNodes(doc, [])).toBeUndefined();
  });

  it("pastes at the top level in world position when the parent is gone", () => {
    const clip = copyNodes(doc, ["r"]);
    if (!clip) throw new Error("no clip");
    const without = run(doc, deleteOps(doc, ["f"]));
    const { ops, newIds } = pasteOps(without, clip);
    const next = run(without, ops);
    expect(node(next, newIds[0]!)).toMatchObject({ parentId: null, x: 110, y: 110 });
  });
});
