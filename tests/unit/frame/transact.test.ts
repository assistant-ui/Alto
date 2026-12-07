import { describe, expect, it } from "vitest";
import { apply } from "../../../apps/frame/src/model/apply";
import { reorderOps } from "../../../apps/frame/src/model/commands";
import { add, docWith, node } from "./fixtures";
import { fitGroupOps, transact } from "../../../apps/frame/src/model/transact";

describe("auto layout", () => {
  const doc = docWith(
    (d) => add(d, "frame", "f", { width: 300, height: 100, layoutDirection: "horizontal", layoutGap: 10, layoutPadding: 5 }),
    (d) => add(d, "rect", "a", { parentId: "f", x: 90, y: 90, width: 20, height: 10 }),
    (d) => add(d, "rect", "b", { parentId: "f", x: 0, y: 0, width: 30, height: 10 }),
    (d) => add(d, "rect", "hidden", { parentId: "f", visible: false, x: 7, y: 7 }),
    (d) => add(d, "rect", "c", { parentId: "f", x: 0, y: 0, width: 5, height: 10 }),
  );

  it("places visible children in order with padding and gap", () => {
    const { doc: next, ops } = transact(doc, []);
    expect([node(next, "a").x, node(next, "b").x, node(next, "c").x]).toEqual([5, 35, 75]);
    expect(node(next, "a").y).toBe(5);
    expect(node(next, "hidden")).toMatchObject({ x: 7, y: 7 });
    expect(ops.length).toBeGreaterThan(0);
    expect(transact(next, []).ops).toEqual([]);
  });

  it("stacks vertically and follows reordering", () => {
    const vertical = transact(doc, [{ type: "set", id: "f", props: { layoutDirection: "vertical" } }]).doc;
    expect([node(vertical, "a").y, node(vertical, "b").y, node(vertical, "c").y]).toEqual([5, 25, 45]);
    const swapped = transact(vertical, reorderOps(vertical, ["a"], "forward")).doc;
    expect([node(swapped, "b").y, node(swapped, "a").y]).toEqual([5, 25]);
  });

  it("uses bounding boxes for rotated children", () => {
    const rotated = transact(doc, [{ type: "set", id: "a", props: { rotation: 90 } }]).doc;
    // a is 20x10, so turned it is 10 wide: b starts at 5 + 10 + 10.
    expect(node(rotated, "b").x).toBe(25);
  });

  it("undoes the layout together with the edit that caused it", () => {
    const settled = transact(doc, []).doc;
    const { doc: next, inverse } = transact(settled, [{ type: "set", id: "a", props: { width: 50 } }]);
    expect(node(next, "b").x).toBe(65);
    const back = apply(next, inverse).doc;
    expect(node(back, "b").x).toBe(35);
    expect(node(back, "a").width).toBe(20);
  });

  it("leaves frames without auto layout alone", () => {
    const off = transact(doc, [{ type: "set", id: "f", props: { layoutDirection: "none" } }]).doc;
    expect(node(off, "a")).toMatchObject({ x: 90, y: 90 });
  });
});

describe("group fitting", () => {
  it("ignores non-groups and settled groups", () => {
    const doc = docWith(
      (d) => add(d, "group", "g", { x: 0, y: 0, width: 10, height: 10 }),
      (d) => add(d, "rect", "r", { parentId: "g", x: 0, y: 0, width: 10, height: 10 }),
    );
    expect(fitGroupOps(doc, "r")).toEqual([]);
    expect(fitGroupOps(doc, "g")).toEqual([]);
  });

  it("refits nested groups from the inside out", () => {
    const doc = docWith(
      (d) => add(d, "group", "outer", { x: 0, y: 0, width: 10, height: 10 }),
      (d) => add(d, "group", "inner", { parentId: "outer", x: 0, y: 0, width: 10, height: 10 }),
      (d) => add(d, "rect", "r", { parentId: "inner", x: 0, y: 0, width: 10, height: 10 }),
    );
    const moved = transact(doc, [{ type: "set", id: "r", props: { x: 20 } }]).doc;
    expect(node(moved, "outer")).toMatchObject({ x: 20, y: 0, width: 10, height: 10 });
    expect(node(moved, "inner")).toMatchObject({ x: 0, y: 0 });
    expect(node(moved, "r")).toMatchObject({ x: 0, y: 0 });
  });

  it("keeps children still on screen when a rotated group refits", () => {
    const doc = docWith(
      (d) => add(d, "group", "g", { x: 0, y: 0, width: 20, height: 10, rotation: 90 }),
      (d) => add(d, "rect", "a", { parentId: "g", x: 0, y: 0, width: 10, height: 10 }),
      (d) => add(d, "rect", "b", { parentId: "g", x: 10, y: 0, width: 10, height: 10 }),
    );
    const moved = transact(doc, [{ type: "set", id: "b", props: { x: 30 } }]).doc;
    // The new center is the old local point (20, 5), which the 90° turn maps to (10, 15).
    expect(node(moved, "g").width).toBe(40);
    const g = node(moved, "g");
    const cx = g.x + g.width / 2;
    const cy = g.y + g.height / 2;
    expect(cx).toBeCloseTo(10);
    expect(cy).toBeCloseTo(15);
  });
});
