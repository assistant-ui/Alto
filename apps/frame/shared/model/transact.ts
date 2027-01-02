import { apply, changesOnly } from "./apply";
import { parentBounds, rotate, transformVector, unionRects } from "./geometry";
import { childrenOf, depthOf } from "./tree";
import type { Doc, FrameNode, Op } from "./types";

/** How far off rounding may leave a layer's box. */
export const EPSILON = 1e-6;

interface TransactResult {
  kept: string[];
  doc: Doc;
  /**
   * Everything that was applied, derived layout ops included. A shared file sends only the batch it was given: its host
   * runs transact() again, on the file as it is by then.
   */
  ops: Op[];
  /** Without the `set`s of a group's fit, but for a group the batch resized: run through transact() too, it is fitted again, to its layers as they are by then. */
  inverse: Op[];
  /** With those too: on a file nobody else has changed since, this puts back all there was. */
  whole: Op[];
}

/** Positions for the children of an auto layout frame, in order along its direction. */
function layoutFrameOps(doc: Doc, frame: FrameNode): Op[] {
  if (frame.layoutDirection === "none") return [];
  const horizontal = frame.layoutDirection === "horizontal";
  const ops: Op[] = [];
  let cursor = frame.layoutPadding;
  for (const child of childrenOf(doc, frame.id)) {
    if (!child.visible) continue;
    // Place by the child's bounding box so rotated children don't overlap.
    const bounds = parentBounds(child);
    const x = horizontal ? cursor + (child.x - bounds.x) : frame.layoutPadding + (child.x - bounds.x);
    const y = horizontal ? frame.layoutPadding + (child.y - bounds.y) : cursor + (child.y - bounds.y);
    cursor += (horizontal ? bounds.width : bounds.height) + frame.layoutGap;
    if (Math.abs(x - child.x) > EPSILON || Math.abs(y - child.y) > EPSILON) ops.push({ type: "set", id: child.id, props: { x, y } });
  }
  return ops;
}

/**
 * Keeps a group's box equal to its children's bounds without moving anything on
 * screen, or deletes the group when it loses its last child.
 */
function fitGroupOps(doc: Doc, groupId: string): Op[] {
  const group = doc.nodes[groupId];
  if (group?.type !== "group") return [];
  const children = childrenOf(doc, groupId);
  const bounds = unionRects(children.map(parentBounds));
  if (!bounds) return [{ type: "delete", id: groupId }];
  const unchanged =
    Math.abs(bounds.x) < EPSILON && Math.abs(bounds.y) < EPSILON && Math.abs(bounds.width - group.width) < EPSILON && Math.abs(bounds.height - group.height) < EPSILON;
  if (unchanged) return [];
  // The child-space point `bounds.x/y` must stay put while the rotation center moves:
  // x' = x + c - c' + R(m + c' - c), with c, c' the old and new half sizes.
  const c = { x: group.width / 2, y: group.height / 2 };
  const c2 = { x: bounds.width / 2, y: bounds.height / 2 };
  const turned = transformVector(rotate(group.rotation), { x: bounds.x + c2.x - c.x, y: bounds.y + c2.y - c.y });
  const ops: Op[] = [
    {
      type: "set",
      id: groupId,
      props: { x: group.x + c.x - c2.x + turned.x, y: group.y + c.y - c2.y + turned.y, width: bounds.width, height: bounds.height },
    },
  ];
  for (const child of children) ops.push({ type: "set", id: child.id, props: { x: child.x - bounds.x, y: child.y - bounds.y } });
  return ops;
}

/**
 * Keep a group's size only if the batch places it or one of its layers.
 * Resizing that group also places a layer in its parent.
 */
function withoutLoneSizes(doc: Doc, ops: readonly Op[]): readonly Op[] {
  if (!ops.some((op) => op.type === "set" && (op.props.width ?? op.props.height) !== undefined && doc.nodes[op.id]?.type === "group")) return ops;
  const placed = new Set<string | null | undefined>();
  const sizedGroups = new Set<string>();
  for (const op of changesOnly(doc, ops)) {
    if (op.type === "create") placed.add(op.node.parentId);
    if (op.type !== "set") continue;
    const { x, y, width, height, parentId } = op.props;
    const node = doc.nodes[op.id];
    const sized = (width ?? height) !== undefined;
    if (sized && node?.type === "group") sizedGroups.add(op.id);
    if ((x ?? y) !== undefined || (sized && node?.type !== "group")) placed.add(op.id).add(node?.parentId).add(parentId);
  }
  for (const id of [...sizedGroups].sort((a, b) => depthOf(doc, b) - depthOf(doc, a))) {
    if (placed.has(id)) placed.add(doc.nodes[id]?.parentId);
  }
  return ops.map((op) => {
    if (op.type !== "set" || doc.nodes[op.id]?.type !== "group" || placed.has(op.id)) return op;
    const { width: _width, height: _height, ...props } = op.props;
    return { ...op, props };
  });
}

/**
 * Applies `ops`, then the derived fixes that keep the document consistent: group
 * boxes fit their children (deepest first) and auto layout frames place theirs.
 */
export function transact(doc: Doc, ops: readonly Op[]): TransactResult {
  ops = withoutLoneSizes(doc, ops);
  let current = apply(doc, ops);
  const { kept } = current;
  const all: Op[] = [...ops];
  let { inverse } = current;
  let whole = inverse;
  const run = (more: Op[], fit = false) => {
    if (more.length === 0) return;
    const next = apply(current.doc, more);
    all.push(...more);
    inverse = [...next.inverse.filter((op) => !fit || op.type !== "set"), ...inverse];
    whole = [...next.inverse, ...whole];
    current = next;
  };
  const sized = new Set(ops.flatMap((op) => (op.type === "set" && (op.props.width ?? op.props.height) !== undefined ? [op.id] : [])));
  const groups = Object.values(current.doc.nodes)
    .filter((n) => n.type === "group")
    .sort((a, b) => depthOf(current.doc, b.id) - depthOf(current.doc, a.id));
  for (const group of groups) {
    const fit = fitGroupOps(current.doc, group.id);
    // A guarded delete can leave a changed group empty. An unrelated edit later must leave it there too.
    if (fit[0]?.type === "delete" && (kept.includes(group.id) || (doc.nodes[group.id] && !childrenOf(doc, group.id).length))) continue;
    run(fit, !sized.has(group.id));
  }
  for (const node of Object.values(current.doc.nodes)) if (node.type === "frame") run(layoutFrameOps(current.doc, node));
  return { doc: current.doc, ops: all, inverse, whole, kept };
}
