import { boxCorners, distanceToSegment, invert, pointInPolygon, rectContains, rectsIntersect, samplePath, transformPoint, worldBounds, worldMatrix } from "./geometry";
import { ancestorsOf, childrenOf } from "./tree";
import type { Doc, Rect, SceneNode, Vec } from "./types";

function strokeHalf(node: SceneNode): number {
  return "strokes" in node ? Math.max(0, ...node.strokes.map((s) => s.width / 2)) : 0;
}

/** Whether a world point touches a node's own shape (not its children). `tolerance` is in world units. */
function hitsShape(doc: Doc, node: SceneNode, world: Vec, tolerance: number): boolean {
  const m = worldMatrix(doc, node);
  const p = transformPoint(invert(m), world);
  const pad = tolerance + strokeHalf(node);
  switch (node.type) {
    case "group":
      return false;
    case "line":
      return distanceToSegment(p, { x: 0, y: 0 }, { x: node.width, y: 0 }) <= pad;
    case "ellipse": {
      const rx = node.width / 2 + pad;
      const ry = node.height / 2 + pad;
      const dx = p.x - node.width / 2;
      const dy = p.y - node.height / 2;
      return rx > 0 && ry > 0 && (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1;
    }
    case "path": {
      const samples = samplePath(node.points, node.closed);
      if (node.closed && node.fills.length > 0 && pointInPolygon(p, samples)) return true;
      return samples.some((a, i) => i > 0 && distanceToSegment(p, samples[i - 1] as Vec, a) <= pad);
    }
    default:
      return p.x >= -pad && p.y >= -pad && p.x <= node.width + pad && p.y <= node.height + pad;
  }
}

function insideBox(doc: Doc, node: SceneNode, world: Vec): boolean {
  const p = transformPoint(invert(worldMatrix(doc, node)), world);
  return pointInPolygon(p, boxCorners(node.width, node.height));
}

/** The deepest, topmost visible unlocked node under a world point. */
export function hitTest(doc: Doc, world: Vec, tolerance: number, parentId: string | null = null): SceneNode | undefined {
  const children = childrenOf(doc, parentId);
  for (let i = children.length - 1; i >= 0; i--) {
    const node = children[i] as SceneNode;
    if (!node.visible || node.locked) continue;
    const clipped = node.type === "frame" && node.clipsContent && !insideBox(doc, node, world);
    const child = clipped ? undefined : hitTest(doc, world, tolerance, node.id);
    if (child) return child;
    if (hitsShape(doc, node, world, tolerance)) return node;
  }
  return undefined;
}

/**
 * What a click on `hit` selects: the outermost group around it that the
 * selection isn't already inside. A double click (`deep`) also enters a group
 * that is itself selected.
 */
export function selectionTarget(doc: Doc, hit: SceneNode, selection: readonly string[], deep = false): SceneNode {
  const entered = new Set(selection.flatMap((id) => [...(deep ? [id] : []), ...ancestorsOf(doc, id).map((a) => a.id)]));
  const chain = [hit, ...ancestorsOf(doc, hit.id)].reverse();
  for (const node of chain) {
    if (node.type === "group" && !entered.has(node.id)) return node;
  }
  return hit;
}

/** The deepest visible, unlocked frame containing a world point, ignoring `exclude` and everything inside them. */
export function frameAt(doc: Doc, world: Vec, exclude: ReadonlySet<string>, parentId: string | null = null): SceneNode | undefined {
  const children = childrenOf(doc, parentId);
  for (let i = children.length - 1; i >= 0; i--) {
    const node = children[i] as SceneNode;
    if (!node.visible || node.locked || exclude.has(node.id) || !(node.type === "frame" || node.type === "group")) continue;
    if (node.type === "group") {
      const inner = frameAt(doc, world, exclude, node.id);
      if (inner) return inner;
      continue;
    }
    if (!insideBox(doc, node, world)) continue;
    return frameAt(doc, world, exclude, node.id) ?? node;
  }
  return undefined;
}

/**
 * Nodes a marquee selects: top-level nodes it touches; a frame it touches but
 * doesn't fully contain is entered instead, so its children are picked.
 */
export function marqueeSelect(doc: Doc, rect: Rect, parentId: string | null = null): string[] {
  const result: string[] = [];
  for (const node of childrenOf(doc, parentId)) {
    if (!node.visible || node.locked) continue;
    const bounds = worldBounds(doc, node);
    if (!rectsIntersect(rect, bounds)) continue;
    const hasChildren = childrenOf(doc, node.id).length > 0;
    if (node.type === "frame" && hasChildren && !rectContains(rect, bounds)) result.push(...marqueeSelect(doc, rect, node.id));
    else result.push(node.id);
  }
  return result;
}
