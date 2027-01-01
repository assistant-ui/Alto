import {
  boundsOfPoints, invert, localMatrix, matrixRotation, multiply, normalizeAngle, parentMatrix, positionForCenter, rectCenter,
  rotate, samplePath, transformPoint, transformVector, worldMatrix, worldRotation, type Matrix,
} from "../../shared/model/geometry";
import { childrenOf, topLevelIds } from "../../shared/model/tree";
import type { Doc, Op, PathPoint, Rect, SceneNode, Vec } from "../../shared/model/types";

/** Express the same stretch in axes turned by `turn` degrees. */
function stretched(stretch: Matrix, turn: number): Matrix {
  if (!turn || (stretch[0] === stretch[3] && !stretch[1] && !stretch[2])) return stretch;
  return multiply(rotate(-turn), multiply(stretch, rotate(turn)));
}

function mapPath(points: PathPoint[], map: (v: Vec) => Vec): PathPoint[] {
  return points.map((p) => ({ ...map(p), ...(p.in ? { in: map(p.in) } : {}), ...(p.out ? { out: map(p.out) } : {}) }));
}

/** The new center is in parent coordinates. The stretch acts on offsets from the old center in node coordinates. */
function setBoxOps(doc: Doc, node: SceneNode, center: Vec, stretch: Matrix, size?: Pick<Rect, "width" | "height">): Op[] {
  let width = size?.width ?? node.width * Math.hypot(stretch[0], stretch[1]);
  let height = size?.height ?? node.height * Math.hypot(stretch[2], stretch[3]);
  let rotation = node.rotation;
  let points: PathPoint[] | undefined;
  const children: Op[] = [];
  switch (node.type) {
    case "group":
      // transact fits the group afterwards. Its provisional size only locates the new origin.
      for (const child of childrenOf(doc, node.id)) {
        const old = rectCenter(child);
        const offset = transformVector(stretch, { x: old.x - node.width / 2, y: old.y - node.height / 2 });
        const next = { x: width / 2 + offset.x, y: height / 2 + offset.y };
        children.push(...setBoxOps(doc, child, next, stretched(stretch, child.rotation)));
      }
      break;
    case "line":
      if (width && stretch[1]) rotation = normalizeAngle(rotation + matrixRotation(stretch));
      break;
    case "path": {
      if (Math.abs(stretch[1]) < 1e-12 && Math.abs(stretch[2]) < 1e-12) {
        points = mapPath(node.points, (v) => ({ x: stretch[0] * v.x, y: stretch[3] * v.y }));
        break;
      }
      // Fit a sheared path in parent axes so empty corners of a turned box don't enlarge its group.
      const m = multiply(rotate(rotation), stretch);
      const mapped = mapPath(node.points, (v) => transformVector(m, { x: v.x - node.width / 2, y: v.y - node.height / 2 }));
      const bounds = boundsOfPoints(samplePath(mapped, node.closed));
      points = mapPath(mapped, (v) => ({ x: v.x - bounds.x, y: v.y - bounds.y }));
      width = bounds.width;
      height = bounds.height;
      rotation = 0;
      center = { x: center.x + bounds.x + width / 2, y: center.y + bounds.y + height / 2 };
      break;
    }
    case "rect":
    case "ellipse":
    case "text":
    case "frame":
      // These boxes keep their angle and the lengths of their stretched sides.
      break;
    default:
      node satisfies never;
  }
  const { x, y } = positionForCenter({ width, height }, center);
  // A side that didn't change keeps its value exactly: x + w/2 - w/2 can come back a hair off, and sent, it would undo
  // someone else's move (changesOnly leaves out only what is exactly the same).
  const same = (next: number, was: number) => (Math.abs(next - was) < 1e-9 ? was : next);
  const props = { x: same(x, node.x), y: same(y, node.y), width: same(width, node.width), height: same(height, node.height), rotation: same(rotation, node.rotation) };
  return [{ type: "set", id: node.id, props: points ? { ...props, points } : props }, ...children];
}

/**
 * Resizes a node to `box`, given in the node's own unrotated coordinates (its
 * current box is 0,0 → width,height). The rotation stays the same.
 */
export function resizeOps(doc: Doc, node: SceneNode, box: Rect): Op[] {
  const width = Math.abs(box.width);
  const height = Math.abs(box.height);
  const left = Math.min(box.x, box.x + box.width);
  const top = Math.min(box.y, box.y + box.height);
  const center = transformPoint(localMatrix(node), { x: left + width / 2, y: top + height / 2 });
  const sx = node.width ? width / node.width : 1;
  const sy = node.height ? height / node.height : 1;
  return setBoxOps(doc, node, center, [sx, 0, 0, sy, 0, 0], { width, height });
}

/** Scales nodes from the world rect `from` to `to` (multi-selection resize). */
export function scaleOps(doc: Doc, ids: readonly string[], from: Rect, to: Rect): Op[] {
  const sx = from.width ? to.width / from.width : 1;
  const sy = from.height ? to.height / from.height : 1;
  return topLevelIds(doc, ids).flatMap((id) => {
    const node = doc.nodes[id] as SceneNode;
    const world = transformPoint(worldMatrix(doc, node), { x: node.width / 2, y: node.height / 2 });
    const mapped = { x: to.x + (world.x - from.x) * sx, y: to.y + (world.y - from.y) * sy };
    const center = transformPoint(invert(parentMatrix(doc, node)), mapped);
    return setBoxOps(doc, node, center, stretched([sx, 0, 0, sy, 0, 0], worldRotation(doc, node)));
  });
}

/** Rotates nodes by `degrees` around a world point. */
export function rotateOps(doc: Doc, ids: readonly string[], degrees: number, pivot: Vec): Op[] {
  const turn = multiply(multiply([1, 0, 0, 1, pivot.x, pivot.y], rotate(degrees)), [1, 0, 0, 1, -pivot.x, -pivot.y]);
  return topLevelIds(doc, ids).flatMap((id): Op[] => {
    const node = doc.nodes[id] as SceneNode;
    if (node.locked) return [];
    const world = transformPoint(worldMatrix(doc, node), { x: node.width / 2, y: node.height / 2 });
    const center = transformPoint(invert(parentMatrix(doc, node)), transformPoint(turn, world));
    return [{ type: "set", id, props: { ...positionForCenter(node, center), rotation: normalizeAngle(node.rotation + degrees) } }];
  });
}
