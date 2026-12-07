import { describe, expect, it } from "vitest";
import { add, docWith, node } from "./fixtures";
import { boundsOfPoints, constrainAngle, distanceToSegment, invert, lineBetween, localMatrix, multiply, normalizeAngle, pathData, rotate, samplePath, snapAngle, transformPoint, translate, unionRects, worldRotation } from "../../../apps/frame/src/model/geometry";
import { estimateTextWidth, textHeight } from "../../../apps/frame/src/model/text";
import { fitRect, screenToWorld, worldToScreen, zoomAround } from "../../../apps/frame/src/model/viewport";

describe("geometry", () => {
  it("composes and inverts matrices", () => {
    const m = multiply(translate(10, 0), rotate(90));
    const p = transformPoint(m, { x: 1, y: 0 });
    expect(p.x).toBeCloseTo(10);
    expect(p.y).toBeCloseTo(1);
    const back = transformPoint(invert(m), p);
    expect(back.x).toBeCloseTo(1);
    expect(back.y).toBeCloseTo(0);
    expect(invert([0, 0, 0, 0, 0, 0])).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it("measures bounds and paths", () => {
    expect(boundsOfPoints([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(unionRects([])).toBeUndefined();
    expect(pathData([], false)).toBe("");
    expect(samplePath([], false)).toEqual([]);
    const curve = samplePath([{ x: 0, y: 0, out: { x: 0, y: 10 } }, { x: 10, y: 0, in: { x: 10, y: 10 } }], false, 4);
    expect(curve).toHaveLength(5);
    expect(boundsOfPoints(curve).height).toBeCloseTo(7.5);
  });

  it("leaves an open path unclosed", () => {
    expect(pathData([{ x: 0, y: 0 }, { x: 10, y: 5 }], false)).toBe("M0 0 L10 5");
  });

  it("measures the distance to a segment, or to a point when it has no length", () => {
    expect(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBe(5);
  });

  it("adds up rotations through the parents", () => {
    const doc = docWith(
      (d) => add(d, "frame", "f", { rotation: 45 }),
      (d) => add(d, "rect", "r", { parentId: "f", rotation: 30 }),
    );
    expect(worldRotation(doc, node(doc, "r"))).toBeCloseTo(75);
    expect(worldRotation(doc, node(doc, "f"))).toBeCloseTo(45);
  });

  it("builds a line node between two points", () => {
    const props = lineBetween({ x: 0, y: 0 }, { x: 0, y: 10 });
    expect(props.width).toBe(10);
    expect(props.rotation).toBe(90);
    const m = localMatrix({ ...props, id: "l", type: "line", parentId: null, index: "a0", name: "", opacity: 1, visible: true, locked: false, fills: [], strokes: [] });
    const end = transformPoint(m, { x: props.width, y: 0 });
    expect(end.x).toBeCloseTo(0);
    expect(end.y).toBeCloseTo(10);
    const snapped = constrainAngle({ x: 0, y: 0 }, { x: 10, y: 1 }, 45);
    expect(snapped.x).toBeCloseTo(Math.hypot(10, 1));
    expect(snapped.y).toBeCloseTo(0);
  });

  it("snaps and normalizes angles", () => {
    expect(snapAngle(52, 45)).toBe(45);
    expect(normalizeAngle(270)).toBe(-90);
    expect(normalizeAngle(-190)).toBe(170);
  });

  it("sizes text roughly without a DOM", () => {
    expect(textHeight("a\nb", 10)).toBe(25);
    expect(estimateTextWidth("abcd\nab", 10)).toBe(22);
  });
});

describe("viewport", () => {
  it("converts between screen and world", () => {
    const v = { x: 100, y: 50, zoom: 2 };
    expect(screenToWorld(v, { x: 120, y: 70 })).toEqual({ x: 10, y: 10 });
    expect(worldToScreen(v, { x: 10, y: 10 })).toEqual({ x: 120, y: 70 });
  });

  it("zooms around a fixed screen point within limits", () => {
    const v = zoomAround({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 100 }, 2);
    expect(v).toEqual({ x: -100, y: -100, zoom: 2 });
    expect(zoomAround(v, { x: 0, y: 0 }, 1e9).zoom).toBe(256);
    expect(zoomAround(v, { x: 0, y: 0 }, 0).zoom).toBe(0.02);
  });

  it("fits a rect into the screen, never past 100% by default", () => {
    expect(fitRect({ x: 0, y: 0, width: 1000, height: 500 }, { width: 600, height: 400 }, 50)).toEqual({ zoom: 0.5, x: 50, y: 75 });
    expect(fitRect({ x: 0, y: 0, width: 10, height: 10 }, { width: 600, height: 400 }, 50).zoom).toBe(1);
  });
});
