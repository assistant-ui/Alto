import { translate, worldBounds, worldMatrix, worldRotation, type Matrix } from "../../shared/model/geometry";
import { topLevelIds } from "../../shared/model/tree";
import type { Doc, Rect, SceneNode, Vec } from "../../shared/model/types";

export type HandleId = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** Handle positions as fractions of the selection box. */
export const HANDLES: Record<HandleId, Vec> = {
  nw: { x: 0, y: 0 },
  n: { x: 0.5, y: 0 },
  ne: { x: 1, y: 0 },
  e: { x: 1, y: 0.5 },
  se: { x: 1, y: 1 },
  s: { x: 0.5, y: 1 },
  sw: { x: 0, y: 1 },
  w: { x: 0, y: 0.5 },
};

export const CORNERS: HandleId[] = ["nw", "ne", "se", "sw"];

/** Screen px: handle square size, and how far outside a corner the rotate zone reaches. */
export const HANDLE_SIZE = 8;
export const ROTATE_ZONE = 18;

/** The box handles attach to: a single node's own (rotated) box, or the bounds of several. */
export interface SelectionFrame {
  /** Maps box coordinates (0,0 → width,height) to world coordinates. */
  matrix: Matrix;
  width: number;
  height: number;
  /** Set when exactly one node is selected. */
  node?: SceneNode;
  /** World-axis aligned, so edges can snap. */
  aligned: boolean;
}

export function unlockedIds(doc: Doc, ids: readonly string[]): string[] {
  return topLevelIds(doc, ids).filter((id) => !doc.nodes[id]?.locked);
}

export function selectionFrame(doc: Doc, ids: readonly string[]): SelectionFrame | undefined {
  // A locked layer stays as it is, so the box and its handles are of the rest.
  const held = ids.some((id) => doc.nodes[id]?.locked);
  const nodes = (held ? unlockedIds(doc, ids) : ids).flatMap((id) => (doc.nodes[id] ? [doc.nodes[id] as SceneNode] : []));
  const [only] = nodes;
  if (nodes.length === 1 && only) {
    const turn = Math.abs(worldRotation(doc, only)) % 360;
    return { matrix: worldMatrix(doc, only), width: only.width, height: only.height, node: only, aligned: turn < 1e-6 };
  }
  const rects = nodes.map((n) => worldBounds(doc, n));
  if (rects.length === 0) return undefined;
  const minX = Math.min(...rects.map((r) => r.x));
  const minY = Math.min(...rects.map((r) => r.y));
  const maxX = Math.max(...rects.map((r) => r.x + r.width));
  const maxY = Math.max(...rects.map((r) => r.y + r.height));
  return { matrix: translate(minX, minY), width: maxX - minX, height: maxY - minY, aligned: true };
}

/**
 * The box after dragging `handle` to box-space point `p`. Shift (`keepRatio`)
 * scales uniformly: from the opposite corner, or symmetrically for edge handles.
 * The result may have negative size when dragged past the opposite side.
 */
export function resizeBox(handle: HandleId, width: number, height: number, p: Vec, keepRatio: boolean): Rect {
  const h = HANDLES[handle];
  let left = h.x === 0 ? p.x : 0;
  let right = h.x === 1 ? p.x : width;
  let top = h.y === 0 ? p.y : 0;
  let bottom = h.y === 1 ? p.y : height;
  if (keepRatio && width > 0 && height > 0) {
    const sx = (right - left) / width;
    const sy = (bottom - top) / height;
    if (h.x !== 0.5 && h.y !== 0.5) {
      const s = Math.max(Math.abs(sx), Math.abs(sy));
      const w = width * s * Math.sign(sx || 1);
      const ht = height * s * Math.sign(sy || 1);
      if (h.x === 0) left = right - w;
      else right = left + w;
      if (h.y === 0) top = bottom - ht;
      else bottom = top + ht;
    } else if (h.x === 0.5) {
      const w = width * Math.abs(sy);
      left = (width - w) / 2;
      right = left + w;
    } else {
      const ht = height * Math.abs(sx);
      top = (height - ht) / 2;
      bottom = top + ht;
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function normalizeRect(r: Rect): Rect {
  return { x: Math.min(r.x, r.x + r.width), y: Math.min(r.y, r.y + r.height), width: Math.abs(r.width), height: Math.abs(r.height) };
}

/** CSS cursor for a resize handle, turned by the selection's rotation. */
export function handleCursor(handle: HandleId, rotation: number): string {
  const base: Record<HandleId, number> = { e: 0, se: 45, s: 90, sw: 135, w: 180, nw: 225, n: 270, ne: 315 };
  const angle = (((base[handle] + rotation) % 180) + 180) % 180;
  const cursors = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];
  return cursors[Math.round(angle / 45) % 4] as string;
}
