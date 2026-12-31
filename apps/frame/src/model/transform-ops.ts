import { invert, localMatrix, multiply, normalizeAngle, parentMatrix, positionForCenter, rotate, transformPoint, worldMatrix } from "../../shared/model/geometry";
import { childrenOf, topLevelIds } from "../../shared/model/tree";
import type { Doc, Op, Rect, SceneNode, Vec } from "../../shared/model/types";

/**
 * `box` as a node's new one. A side that didn't change keeps its value exactly: x + w/2 - w/2 can come back a hair
 * off, and sent, it would undo someone else's move (changesOnly leaves out only what is exactly the same).
 */
function boxFor(node: SceneNode, box: Rect): Rect {
  const same = (next: number, was: number) => (Math.abs(next - was) < 1e-9 ? was : next);
  return { x: same(box.x, node.x), y: same(box.y, node.y), width: same(box.width, node.width), height: same(box.height, node.height) };
}

/** Sets a node's box in its parent's coordinates, scaling path points and group contents to match. */
function setBoxOps(doc: Doc, node: SceneNode, box: Rect): Op[] {
  const sx = node.width ? box.width / node.width : 1;
  const sy = node.height ? box.height / node.height : 1;
  const props: Extract<Op, { type: "set" }> = {
    type: "set",
    id: node.id,
    props: boxFor(node, box),
  };
  if (node.type === "path") {
    const s = (v: Vec): Vec => ({ x: v.x * sx, y: v.y * sy });
    props.props.points = node.points.map((p) => ({ ...s(p), ...(p.in ? { in: s(p.in) } : {}), ...(p.out ? { out: s(p.out) } : {}) }));
  }
  const ops: Op[] = [props];
  if (node.type === "group") {
    for (const child of childrenOf(doc, node.id)) {
      const width = child.width * sx;
      const height = child.height * sy;
      const cx = (child.x + child.width / 2) * sx;
      const cy = (child.y + child.height / 2) * sy;
      ops.push(...setBoxOps(doc, child, { x: cx - width / 2, y: cy - height / 2, width, height }));
    }
  }
  return ops;
}

/**
 * A node's box in its parent's coordinates once it is resized to `box`, given in the node's own unrotated coordinates
 * (its current box is 0,0 → width,height). The rotation stays the same.
 */
export function resizedBox(node: SceneNode, box: Rect): Rect {
  const width = Math.abs(box.width);
  const height = Math.abs(box.height);
  const left = Math.min(box.x, box.x + box.width);
  const top = Math.min(box.y, box.y + box.height);
  const center = transformPoint(localMatrix(node), { x: left + width / 2, y: top + height / 2 });
  return boxFor(node, { ...positionForCenter({ width, height }, center), width, height });
}

/** Resizes a node to `box` (resizedBox). */
export const resizeOps = (doc: Doc, node: SceneNode, box: Rect): Op[] => setBoxOps(doc, node, resizedBox(node, box));

/** Scales nodes from the world rect `from` to `to` (multi-selection resize). */
export function scaleOps(doc: Doc, ids: readonly string[], from: Rect, to: Rect): Op[] {
  const sx = from.width ? to.width / from.width : 1;
  const sy = from.height ? to.height / from.height : 1;
  return topLevelIds(doc, ids).flatMap((id) => {
    const node = doc.nodes[id] as SceneNode;
    const world = transformPoint(worldMatrix(doc, node), { x: node.width / 2, y: node.height / 2 });
    const mapped = { x: to.x + (world.x - from.x) * sx, y: to.y + (world.y - from.y) * sy };
    const center = transformPoint(invert(parentMatrix(doc, node)), mapped);
    const width = node.width * Math.abs(sx);
    const height = node.height * Math.abs(sy);
    return setBoxOps(doc, node, { ...positionForCenter({ width, height }, center), width, height });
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
