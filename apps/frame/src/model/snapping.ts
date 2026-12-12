import { worldBounds } from "./geometry";
import { childrenOf } from "./tree";
import type { Doc, Rect } from "./types";

/** Screen pixels within which an edge or center snaps. */
export const SNAP_THRESHOLD_PX = 6;

export type Anchor = "start" | "center" | "end";

/** A guide line: vertical (axis "x", at x = pos) or horizontal (axis "y", at y = pos), from → to along the other axis. */
export interface Guide {
  axis: "x" | "y";
  pos: number;
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

export interface SnapAnchors {
  x: readonly Anchor[];
  y: readonly Anchor[];
}

const ALL: SnapAnchors = { x: ["start", "center", "end"], y: ["start", "center", "end"] };

function value(r: Rect, axis: "x" | "y", anchor: Anchor): number {
  const start = axis === "x" ? r.x : r.y;
  const size = axis === "x" ? r.width : r.height;
  return anchor === "start" ? start : anchor === "center" ? start + size / 2 : start + size;
}

function snapAxis(rect: Rect, targets: readonly Rect[], axis: "x" | "y", anchors: readonly Anchor[], threshold: number): number {
  let best = 0;
  let bestDistance = threshold;
  for (const anchor of anchors) {
    const v = value(rect, axis, anchor);
    for (const target of targets) {
      for (const t of ["start", "center", "end"] as const) {
        const delta = value(target, axis, t) - v;
        if (Math.abs(delta) <= bestDistance) {
          bestDistance = Math.abs(delta);
          best = delta;
        }
      }
    }
  }
  return best;
}

function guidesFor(rect: Rect, targets: readonly Rect[], axis: "x" | "y", anchors: readonly Anchor[]): Guide[] {
  const other = axis === "x" ? "y" : "x";
  const byPos = new Map<number, Guide>();
  for (const anchor of anchors) {
    const v = value(rect, axis, anchor);
    for (const target of targets) {
      for (const t of ["start", "center", "end"] as const) {
        if (Math.abs(value(target, axis, t) - v) > 1e-6) continue;
        const pos = Math.round(v * 1000) / 1000;
        const from = Math.min(value(rect, other, "start"), value(target, other, "start"));
        const to = Math.max(value(rect, other, "end"), value(target, other, "end"));
        const existing = byPos.get(pos);
        byPos.set(pos, existing ? { ...existing, from: Math.min(existing.from, from), to: Math.max(existing.to, to) } : { axis, pos, from, to });
      }
    }
  }
  return [...byPos.values()];
}

/**
 * Snaps `rect` (world coordinates) to the nearest edge or center of `targets`
 * within `threshold`, per axis. Only `anchors` of the rect snap (all three when
 * moving; the dragged edges when resizing).
 */
export function snapRect(rect: Rect, targets: readonly Rect[], threshold: number, anchors: SnapAnchors = ALL): SnapResult {
  const dx = snapAxis(rect, targets, "x", anchors.x, threshold);
  const dy = snapAxis(rect, targets, "y", anchors.y, threshold);
  const moved = { ...rect, x: rect.x + dx, y: rect.y + dy };
  return { dx, dy, guides: [...guidesFor(moved, targets, "x", anchors.x), ...guidesFor(moved, targets, "y", anchors.y)] };
}

/** World bounds to snap against: visible siblings of the moving nodes and their parent, minus the moving nodes themselves. */
export function snapTargets(doc: Doc, movingIds: readonly string[]): Rect[] {
  const moving = new Set(movingIds);
  const parentIds = new Set(movingIds.map((id) => doc.nodes[id]?.parentId ?? null));
  const rects: Rect[] = [];
  for (const parentId of parentIds) {
    const parent = parentId === null ? undefined : doc.nodes[parentId];
    if (parent) rects.push(worldBounds(doc, parent));
    for (const sibling of childrenOf(doc, parentId)) {
      if (sibling.visible && !moving.has(sibling.id)) rects.push(worldBounds(doc, sibling));
    }
  }
  return rects;
}
