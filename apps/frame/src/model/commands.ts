import {
  IDENTITY,
  invert,
  localMatrix,
  matrixRotation,
  multiply,
  normalizeAngle,
  parentBounds,
  parentMatrix,
  positionForCenter,
  rectCenter,
  rotate,
  transformPoint,
  transformVector,
  unionRects,
  worldBounds,
  worldMatrix,
  type Matrix,
} from "./geometry";
import { newId } from "./id";
import { makeNode, nextName } from "./nodes";
import { childrenOf, isAncestor, isContainer, keysAt, keysBetween, subtree, topLevelIds } from "./tree";
import type { Doc, Op, Rect, SceneNode, Vec } from "./types";

/** Ids sorted in document order: depth first, bottom to top within each parent. */
export function sortByOrder(doc: Doc, ids: readonly string[]): string[] {
  const order = new Map<string, number>();
  const walk = (parentId: string | null) => {
    for (const child of childrenOf(doc, parentId)) {
      order.set(child.id, order.size);
      walk(child.id);
    }
  };
  walk(null);
  return ids.filter((id) => order.has(id)).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

function nodeWorldMatrixIn(doc: Doc, parentId: string | null): Matrix {
  const parent = parentId === null ? undefined : doc.nodes[parentId];
  return parent ? worldMatrix(doc, parent) : IDENTITY;
}

/** x, y and rotation that keep `node` where it is on screen once its parent is `parentId`. */
export function placementIn(doc: Doc, node: SceneNode, parentId: string | null, world: Matrix = worldMatrix(doc, node)) {
  const local = multiply(invert(nodeWorldMatrixIn(doc, parentId)), world);
  const center = transformPoint(local, { x: node.width / 2, y: node.height / 2 });
  return { ...positionForCenter(node, center), rotation: normalizeAngle(matrixRotation(local)) };
}

/** Deletes the nodes and everything inside them (children before parents). */
export function deleteOps(doc: Doc, ids: readonly string[]): Op[] {
  return topLevelIds(doc, ids).flatMap((id) =>
    subtree(doc, id)
      .reverse()
      .map((n): Op => ({ type: "delete", id: n.id })),
  );
}

/** Moves nodes by a world-space delta. Locked nodes stay put. */
export function moveOps(doc: Doc, ids: readonly string[], dx: number, dy: number): Op[] {
  return topLevelIds(doc, ids).flatMap((id): Op[] => {
    const node = doc.nodes[id];
    if (!node || node.locked) return [];
    const v = transformVector(invert(parentMatrix(doc, node)), { x: dx, y: dy });
    return [{ type: "set", id, props: { x: node.x + v.x, y: node.y + v.y } }];
  });
}

/**
 * Moves nodes into `parentId` keeping their place on screen, inserted at sibling
 * `position` (0 = bottom; default on top). Nodes can't move into themselves.
 */
export function reparentOps(doc: Doc, ids: readonly string[], parentId: string | null, position?: number): Op[] {
  const parent = parentId === null ? undefined : doc.nodes[parentId];
  if (parentId !== null && (!parent || !isContainer(parent))) return [];
  const moving = sortByOrder(doc, topLevelIds(doc, ids)).filter((id) => id !== parentId && !(parentId && isAncestor(doc, id, parentId)));
  if (moving.length === 0) return [];
  const exclude = new Set(moving);
  const siblingCount = childrenOf(doc, parentId).filter((s) => !exclude.has(s.id)).length;
  const keys = keysAt(doc, parentId, position ?? siblingCount, moving.length, exclude);
  return moving.map((id, i): Op => {
    const node = doc.nodes[id] as SceneNode;
    return { type: "set", id, props: { parentId, index: keys[i] as string, ...placementIn(doc, node, parentId) } };
  });
}

/** Wraps the nodes in a new group in the topmost node's parent. */
export function groupOps(doc: Doc, ids: readonly string[]): { ops: Op[]; groupId: string } | undefined {
  const members = sortByOrder(doc, topLevelIds(doc, ids));
  const topmost = doc.nodes[members.at(-1) ?? ""];
  if (!topmost) return undefined;
  const parentId = topmost.parentId;
  const placed = members.map((id) => {
    const node = doc.nodes[id] as SceneNode;
    return { ...node, ...placementIn(doc, node, parentId) };
  });
  const bounds = unionRects(placed.map(parentBounds)) as Rect;
  const memberSet = new Set(members);
  const position = childrenOf(doc, parentId).filter((s) => !memberSet.has(s.id) && s.index < topmost.index).length;
  const [index] = keysAt(doc, parentId, position, 1, memberSet);
  const group = makeNode("group", { parentId, index: index as string, name: nextName(doc, "group"), ...bounds });
  const keys = keysBetween(null, null, placed.length);
  const ops: Op[] = [{ type: "create", node: group }];
  placed.forEach((node, i) => {
    ops.push({
      type: "set",
      id: node.id,
      props: { parentId: group.id, index: keys[i] as string, x: node.x - bounds.x, y: node.y - bounds.y, rotation: node.rotation },
    });
  });
  return { ops, groupId: group.id };
}

/** Moves each group's children to the group's place and removes the group. */
export function ungroupOps(doc: Doc, ids: readonly string[]): { ops: Op[]; childIds: string[] } {
  const ops: Op[] = [];
  const childIds: string[] = [];
  for (const id of ids) {
    const group = doc.nodes[id];
    if (group?.type !== "group") continue;
    const children = childrenOf(doc, id);
    const position = childrenOf(doc, group.parentId).filter((s) => s.index < group.index).length;
    const keys = keysAt(doc, group.parentId, position, children.length, new Set([id]));
    children.forEach((child, i) => {
      ops.push({ type: "set", id: child.id, props: { parentId: group.parentId, index: keys[i] as string, ...placementIn(doc, child, group.parentId) } });
      childIds.push(child.id);
    });
    ops.push({ type: "delete", id });
  }
  return { ops, childIds };
}

/** Moves each node one step up (forward) or down (backward) among its siblings. */
export function reorderOps(doc: Doc, ids: readonly string[], direction: "forward" | "backward"): Op[] {
  const selected = new Set(topLevelIds(doc, ids));
  const parents = new Set([...selected].map((id) => doc.nodes[id]?.parentId ?? null));
  const ops: Op[] = [];
  for (const parentId of parents) {
    const order = [...childrenOf(doc, parentId)];
    if (direction === "forward") {
      for (let i = order.length - 2; i >= 0; i--) swapIfMoving(order, i, i + 1, selected.has((order[i] as SceneNode).id) && !selected.has((order[i + 1] as SceneNode).id));
    } else {
      for (let i = 1; i < order.length; i++) swapIfMoving(order, i - 1, i, selected.has((order[i] as SceneNode).id) && !selected.has((order[i - 1] as SceneNode).id));
    }
    ops.push(...rekeyRuns(order, selected));
  }
  return ops;
}

function swapIfMoving(order: SceneNode[], a: number, b: number, should: boolean) {
  if (!should) return;
  const tmp = order[a] as SceneNode;
  order[a] = order[b] as SceneNode;
  order[b] = tmp;
}

/** New keys for each run of moved nodes, between the unmoved nodes around it. */
function rekeyRuns(order: SceneNode[], moved: ReadonlySet<string>): Op[] {
  const ops: Op[] = [];
  let i = 0;
  while (i < order.length) {
    if (!moved.has((order[i] as SceneNode).id)) {
      i++;
      continue;
    }
    let end = i;
    while (end < order.length && moved.has((order[end] as SceneNode).id)) end++;
    const keys = keysBetween(order[i - 1]?.index ?? null, order[end]?.index ?? null, end - i);
    for (let k = i; k < end; k++) {
      const node = order[k] as SceneNode;
      const index = keys[k - i] as string;
      if (index !== node.index) ops.push({ type: "set", id: node.id, props: { index } });
    }
    i = end;
  }
  return ops;
}

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Aligns nodes to their combined bounds, or a single node to its parent frame. */
export function alignOps(doc: Doc, ids: readonly string[], mode: AlignMode): Op[] {
  const nodes = topLevelIds(doc, ids).map((id) => doc.nodes[id] as SceneNode);
  const first = nodes[0];
  if (!first) return [];
  const parent = first.parentId ? doc.nodes[first.parentId] : undefined;
  const target = nodes.length === 1 ? (parent ? worldBounds(doc, parent) : undefined) : unionRects(nodes.map((n) => worldBounds(doc, n)));
  if (!target) return [];
  return nodes.flatMap((node) => {
    const b = worldBounds(doc, node);
    const dx = mode === "left" ? target.x - b.x : mode === "center" ? rectCenter(target).x - rectCenter(b).x : mode === "right" ? target.x + target.width - b.x - b.width : 0;
    const dy = mode === "top" ? target.y - b.y : mode === "middle" ? rectCenter(target).y - rectCenter(b).y : mode === "bottom" ? target.y + target.height - b.y - b.height : 0;
    return dx || dy ? moveOps(doc, [node.id], dx, dy) : [];
  });
}

/** Spaces three or more nodes evenly between the outermost two. */
export function distributeOps(doc: Doc, ids: readonly string[], axis: "horizontal" | "vertical"): Op[] {
  const horizontal = axis === "horizontal";
  const items = topLevelIds(doc, ids)
    .map((id) => ({ id, b: worldBounds(doc, doc.nodes[id] as SceneNode) }))
    .map(({ id, b }) => ({ id, start: horizontal ? b.x : b.y, size: horizontal ? b.width : b.height }))
    .sort((a, b) => a.start - b.start);
  const first = items[0];
  const last = items.at(-1);
  if (items.length < 3 || !first || !last) return [];
  const span = last.start + last.size - first.start;
  const gap = (span - items.reduce((sum, item) => sum + item.size, 0)) / (items.length - 1);
  let cursor = first.start;
  return items.flatMap((item) => {
    const delta = cursor - item.start;
    cursor += item.size + gap;
    if (Math.abs(delta) < 1e-9) return [];
    return moveOps(doc, [item.id], horizontal ? delta : 0, horizontal ? 0 : delta);
  });
}

/** Sets a node's box in its parent's coordinates, scaling path points and group contents to match. */
export function setBoxOps(doc: Doc, node: SceneNode, box: Rect): Op[] {
  const sx = node.width ? box.width / node.width : 1;
  const sy = node.height ? box.height / node.height : 1;
  const props: Extract<Op, { type: "set" }> = { type: "set", id: node.id, props: { x: box.x, y: box.y, width: box.width, height: box.height } };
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
 * Resizes a node to `box`, given in the node's own unrotated coordinates (its
 * current box is 0,0 → width,height). The rotation stays the same.
 */
export function resizeOps(doc: Doc, node: SceneNode, box: Rect): Op[] {
  const width = Math.abs(box.width);
  const height = Math.abs(box.height);
  const left = Math.min(box.x, box.x + box.width);
  const top = Math.min(box.y, box.y + box.height);
  const center = transformPoint(localMatrix(node), { x: left + width / 2, y: top + height / 2 });
  return setBoxOps(doc, node, { ...positionForCenter({ width, height }, center), width, height });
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

/** Copies of a subtree with fresh ids; the root gets `rootProps`. */
function cloneSubtree(doc: Doc, rootId: string, rootProps: Partial<SceneNode>): SceneNode[] {
  const ids = new Map<string, string>();
  return subtree(doc, rootId).map((node) => {
    const id = newId();
    ids.set(node.id, id);
    const parentId = node.parentId === null ? null : (ids.get(node.parentId) ?? node.parentId);
    return { ...node, id, parentId, ...(node.id === rootId ? rootProps : {}) } as SceneNode;
  });
}

/** Copies of the nodes, each placed right above its original and offset by (dx, dy) world units. */
export function duplicateOps(doc: Doc, ids: readonly string[], dx = 0, dy = 0): { ops: Op[]; newIds: string[] } {
  const ops: Op[] = [];
  const newIds: string[] = [];
  for (const id of sortByOrder(doc, topLevelIds(doc, ids))) {
    const node = doc.nodes[id] as SceneNode;
    const siblings = childrenOf(doc, node.parentId);
    const above = siblings[siblings.findIndex((s) => s.id === id) + 1];
    const [index] = keysBetween(node.index, above?.index ?? null, 1);
    const v = transformVector(invert(parentMatrix(doc, node)), { x: dx, y: dy });
    const copies = cloneSubtree(doc, id, { index, x: node.x + v.x, y: node.y + v.y });
    ops.push(...copies.map((n): Op => ({ type: "create", node: n })));
    newIds.push((copies[0] as SceneNode).id);
  }
  return { ops, newIds };
}

export interface ClipboardData {
  kind: "frame/nodes";
  version: 1;
  /** Top-level copied node ids, bottom to top. Their x/y/rotation are in world coordinates. */
  roots: string[];
  /** Where each root came from, to paste back into the same parent when it still exists. */
  sourceParents: Record<string, string | null>;
  nodes: SceneNode[];
}

export function copyNodes(doc: Doc, ids: readonly string[]): ClipboardData | undefined {
  const roots = sortByOrder(doc, topLevelIds(doc, ids));
  if (roots.length === 0) return undefined;
  const sourceParents: Record<string, string | null> = {};
  const nodes = roots.flatMap((id) => {
    const [root, ...rest] = subtree(doc, id) as [SceneNode, ...SceneNode[]];
    sourceParents[id] = root.parentId;
    return [{ ...root, parentId: null, ...placementIn(doc, root, null) }, ...rest];
  });
  return { kind: "frame/nodes", version: 1, roots, sourceParents, nodes };
}

/** Pastes clipboard nodes with fresh ids at the same place on screen, in their original parent when it exists. */
export function pasteOps(doc: Doc, clip: ClipboardData): { ops: Op[]; newIds: string[] } {
  const byId = new Map(clip.nodes.map((n) => [n.id, n]));
  const source: Doc = { ...doc, nodes: Object.fromEntries(clip.nodes.map((n) => [n.id, n])) };
  const ops: Op[] = [];
  const newIds: string[] = [];
  const perParent = new Map<string | null, string[]>();
  for (const id of clip.roots) {
    const wanted = clip.sourceParents[id] ?? null;
    const parentId = wanted !== null && doc.nodes[wanted] && isContainer(doc.nodes[wanted]) ? wanted : null;
    perParent.set(parentId, [...(perParent.get(parentId) ?? []), id]);
  }
  for (const [parentId, roots] of perParent) {
    const keys = keysAt(doc, parentId, childrenOf(doc, parentId).length, roots.length);
    roots.forEach((id, i) => {
      const root = byId.get(id);
      if (!root) return;
      const placement = placementIn(doc, root, parentId, localMatrix(root));
      const copies = cloneSubtree(source, id, { parentId, index: keys[i] as string, ...placement });
      ops.push(...copies.map((n): Op => ({ type: "create", node: n })));
      newIds.push((copies[0] as SceneNode).id);
    });
  }
  return { ops, newIds };
}
