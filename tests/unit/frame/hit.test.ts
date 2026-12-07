import { describe, expect, it } from "vitest";
import { add, docWith, node } from "./fixtures";
import { frameAt, hitTest, marqueeSelect, selectionTarget } from "../../../apps/frame/src/model/hit";
import { nextName } from "../../../apps/frame/src/model/nodes";

const doc = docWith(
  (d) => add(d, "frame", "f", { x: 0, y: 0, width: 100, height: 100 }),
  (d) => add(d, "group", "g", { parentId: "f", x: 10, y: 10, width: 30, height: 30 }),
  (d) => add(d, "rect", "r", { parentId: "g", x: 0, y: 0, width: 30, height: 30 }),
  (d) => add(d, "ellipse", "e", { x: 200, y: 0, width: 40, height: 20 }),
  (d) => add(d, "line", "l", { x: 300, y: 0, width: 50 }),
  (d) => add(d, "path", "p", { x: 400, y: 0, width: 20, height: 20, points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }], closed: true }),
  (d) => add(d, "rect", "locked", { x: 500, y: 0, locked: true }),
  (d) => add(d, "rect", "spill", { parentId: "f", x: 90, y: 90, width: 30, height: 30 }),
);

describe("hitTest", () => {
  const at = (x: number, y: number) => hitTest(doc, { x, y }, 0)?.id;

  it("finds the deepest topmost node under a point", () => {
    expect(at(15, 15)).toBe("r");
    expect(at(80, 20)).toBe("f");
    expect(at(-5, -5)).toBeUndefined();
  });

  it("tests real shapes for ellipses, lines and paths", () => {
    expect(at(220, 10)).toBe("e");
    expect(at(201, 1)).toBeUndefined();
    expect(at(320, 0)).toBe("l");
    expect(hitTest(doc, { x: 320, y: 3 }, 3)?.id).toBe("l");
    expect(at(320, 5)).toBeUndefined();
    expect(at(410, 0)).toBe("p");
    expect(at(405, 15)).toBeUndefined();
  });

  it("fills closed paths only when they have a fill", () => {
    const filled = docWith((d) => add(d, "path", "p", { width: 20, height: 20, fills: [{ color: "#000000", opacity: 1 }], points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }], closed: true }));
    expect(hitTest(filled, { x: 15, y: 5 }, 0)?.id).toBe("p");
  });

  it("skips locked nodes and children clipped by their frame", () => {
    expect(at(505, 5)).toBeUndefined();
    expect(at(110, 110)).toBeUndefined();
    expect(at(95, 95)).toBe("spill");
  });
});

describe("selectionTarget", () => {
  it("selects the outermost group first, then enters it", () => {
    const r = node(doc, "r");
    expect(selectionTarget(doc, r, []).id).toBe("g");
    expect(selectionTarget(doc, r, ["g"]).id).toBe("g");
    expect(selectionTarget(doc, r, ["g"], true).id).toBe("r");
    expect(selectionTarget(doc, r, ["r"]).id).toBe("r");
    expect(selectionTarget(doc, node(doc, "e"), []).id).toBe("e");
  });
});

describe("frameAt", () => {
  it("returns the deepest frame under a point, skipping excluded ones", () => {
    const nested = docWith(
      (d) => add(d, "frame", "outer", { x: 0, y: 0, width: 100, height: 100 }),
      (d) => add(d, "frame", "inner", { parentId: "outer", x: 10, y: 10, width: 20, height: 20 }),
      (d) => add(d, "group", "g"),
      (d) => add(d, "frame", "grouped", { parentId: "g", x: 200, y: 0, width: 10, height: 10 }),
    );
    expect(frameAt(nested, { x: 15, y: 15 }, new Set())?.id).toBe("inner");
    expect(frameAt(nested, { x: 15, y: 15 }, new Set(["inner"]))?.id).toBe("outer");
    expect(frameAt(nested, { x: 50, y: 50 }, new Set())?.id).toBe("outer");
    expect(frameAt(nested, { x: 205, y: 5 }, new Set())?.id).toBe("grouped");
    expect(frameAt(nested, { x: 500, y: 500 }, new Set())).toBeUndefined();
  });
});

describe("marqueeSelect", () => {
  it("selects touched top-level nodes and enters partly covered frames", () => {
    expect(marqueeSelect(doc, { x: 190, y: -10, width: 120, height: 20 }).sort()).toEqual(["e", "l"]);
    expect(marqueeSelect(doc, { x: 5, y: 5, width: 10, height: 10 })).toEqual(["g"]);
    expect(marqueeSelect(doc, { x: -10, y: -10, width: 200, height: 200 })).toEqual(["f"]);
  });
});

describe("nextName", () => {
  it("counts up from the highest default name of that type", () => {
    const named = docWith(
      (d) => add(d, "rect", "a", { name: "Rectangle 4" }),
      (d) => add(d, "rect", "b", { name: "Custom" }),
    );
    expect(nextName(named, "rect")).toBe("Rectangle 5");
    expect(nextName(named, "frame")).toBe("Frame 1");
  });
});
