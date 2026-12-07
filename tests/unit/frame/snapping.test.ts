import { describe, expect, it } from "vitest";
import { add, docWith } from "./fixtures";
import { snapRect, snapTargets } from "../../../apps/frame/src/model/snapping";

describe("snapRect", () => {
  const targets = [{ x: 100, y: 0, width: 50, height: 50 }];

  it("snaps the nearest edge within the threshold and draws a guide", () => {
    const result = snapRect({ x: 47, y: 200, width: 50, height: 20 }, targets, 6);
    expect(result.dx).toBe(3);
    expect(result.dy).toBe(0);
    expect(result.guides).toEqual([{ axis: "x", pos: 100, from: 0, to: 220 }]);
  });

  it("snaps centers to centers", () => {
    const result = snapRect({ x: 112, y: 22, width: 20, height: 10 }, targets, 6);
    // centers: rect (122, 27) vs target (125, 25)
    expect(result.dx).toBe(3);
    expect(result.dy).toBe(-2);
  });

  it("does nothing beyond the threshold", () => {
    expect(snapRect({ x: 300, y: 300, width: 10, height: 10 }, targets, 6)).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  it("only snaps the given anchors when resizing", () => {
    const result = snapRect({ x: 0, y: 0, width: 98, height: 10 }, targets, 6, { x: ["end"], y: [] });
    expect(result.dx).toBe(2);
    expect(result.dy).toBe(0);
    expect(snapRect({ x: 98, y: 0, width: 10, height: 10 }, targets, 6, { x: ["end"], y: [] }).dx).toBe(0);
  });

  it("merges guides at the same position", () => {
    const two = [
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 0, y: 100, width: 10, height: 10 },
    ];
    const result = snapRect({ x: 1, y: 50, width: 10, height: 10 }, two, 6, { x: ["start"], y: [] });
    expect(result.guides).toEqual([{ axis: "x", pos: 0, from: 0, to: 110 }]);
  });
});

describe("snapTargets", () => {
  it("collects visible siblings and the parent frame, minus the moving nodes", () => {
    const doc = docWith(
      (d) => add(d, "frame", "f", { x: 100, y: 100, width: 200, height: 200 }),
      (d) => add(d, "rect", "a", { parentId: "f", x: 10, y: 10 }),
      (d) => add(d, "rect", "b", { parentId: "f", x: 50, y: 50 }),
      (d) => add(d, "rect", "hidden", { parentId: "f", visible: false }),
      (d) => add(d, "rect", "outside", { x: 500, y: 500 }),
    );
    expect(snapTargets(doc, ["a"])).toEqual([
      { x: 100, y: 100, width: 200, height: 200 },
      { x: 150, y: 150, width: 10, height: 10 },
    ]);
  });

  it("snaps top-level nodes to the other top-level nodes, ignoring ids that are gone", () => {
    const doc = docWith(
      (d) => add(d, "rect", "a", { x: 0, y: 0 }),
      (d) => add(d, "rect", "b", { x: 40, y: 0 }),
    );
    expect(snapTargets(doc, ["a", "ghost"])).toEqual([{ x: 40, y: 0, width: 10, height: 10 }]);
  });
});
