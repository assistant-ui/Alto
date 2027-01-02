import { apply, changesOnly, layoutMarks, outside } from "./apply";
import { parentBounds, rotate, transformVector, unionRects } from "./geometry";
import { childrenOf, depthOf } from "./tree";
import type { Doc, FrameNode, Op, SceneNode } from "./types";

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
  const x = group.x + c.x - c2.x + turned.x;
  const y = group.y + c.y - c2.y + turned.y;
  // Save the two shifts in their own axes. The inverse restores the previous pair exactly.
  const box = { x: (group.fit?.box.x ?? 0) + (x - group.x), y: (group.fit?.box.y ?? 0) + (y - group.y) };
  const origin = { x: (group.fit?.origin.x ?? 0) + bounds.x, y: (group.fit?.origin.y ?? 0) + bounds.y };
  const fit = box.x || box.y || origin.x || origin.y ? { box, origin } : null;
  const parent = doc.nodes[group.parentId ?? ""];
  const props = { x, y, width: bounds.width, height: bounds.height };
  const fitted = { ...group, ...props, fit: fit ?? undefined, place: undefined };
  // Only store an extra position when reversing the shifts loses precision.
  function exact(node: SceneNode, from: SceneNode | undefined, next: SceneNode, to: SceneNode | undefined) {
    const place = outside(node, from);
    const recovered = outside(next, to);
    return place.x === recovered.x && place.y === recovered.y ? {} : { place };
  }
  const ops: Op[] = [{ type: "set", id: groupId, fit, props, ...exact(group, parent, fitted, parent) }];
  for (const child of children) {
    const position = { x: child.x - bounds.x, y: child.y - bounds.y };
    const next = { ...child, ...position, place: undefined };
    ops.push({ type: "set", id: child.id, props: position, ...exact(child, group, next, fitted) });
  }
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
  let whole = current.inverse;
  let inverse = whole.filter((op) => op.type !== "set" || !op.layout);
  const run = (more: Op[], fit?: string) => {
    if (more.length === 0) return;
    const next = apply(current.doc, more);
    all.push(...more);
    inverse = [...next.inverse.filter((op) => !fit || op.type !== "set"), ...inverse];
    for (const op of next.inverse) if (fit && op.type === "set") op.layout = { id: fit, mark: "" };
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
    run(fit, sized.has(group.id) ? undefined : group.id);
  }
  for (const node of Object.values(current.doc.nodes)) if (node.type === "frame") run(layoutFrameOps(current.doc, node));
  const layout = layoutMarks(current.doc);
  for (const op of whole) if (op.type === "set" && op.layout) op.layout = { id: op.layout.id, mark: layout(op.layout.id) };
  return { doc: current.doc, ops: all, inverse, whole, kept };
}
