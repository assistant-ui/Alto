import { apply, sawIn, subtreeMark } from "../../shared/model/apply";
import { IDENTITY, invert, matrixRotation, multiply, normalizeAngle, parentBounds, positionForCenter, transformPoint, unionRects, worldMatrix, type Matrix } from "../../shared/model/geometry";
import { makeNode, nextName } from "../../shared/model/nodes";
import { childrenOf, isAncestor, isContainer, keysAbove, keysAt, subtree, topLevelIds, untieOps } from "../../shared/model/tree";
import type { Doc, Op, Rect, SceneNode } from "../../shared/model/types";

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

/** `doc` with the children of `parentIds` untied (untieOps), and the ops that untie them, to go first in the batch. */
function untied(doc: Doc, parentIds: Iterable<string | null>): { doc: Doc; ops: Op[] } {
  const ops = [...new Set(parentIds)].flatMap((parentId) => untieOps(doc, parentId));
  return ops.length ? { doc: apply(doc, ops).doc, ops } : { doc, ops };
}

/** A person's delete of a layer, which names what they saw in it: a layer changed since stays. */
const deleteOf = (doc: Doc, node: SceneNode, withChildren = false): Op => ({
  type: "delete",
  id: node.id,
  saw: sawIn(node),
  seen: subtreeMark(node, doc.nodes, withChildren),
});

/** Deletes the nodes and everything inside them (children before parents). */
export function deleteOps(doc: Doc, ids: readonly string[]): Op[] {
  return topLevelIds(doc, ids).flatMap((id) =>
    subtree(doc, id)
      .reverse()
      .map((node) => deleteOf(doc, node, node.type === "group" && childrenOf(doc, node.id).length > 0)),
  );
}

/**
 * Moves nodes into `parentId` keeping their place on screen, inserted at sibling
 * `position` (0 = bottom; default on top). Nodes can't move into themselves.
 */
export function reparentOps(given: Doc, ids: readonly string[], parentId: string | null, position?: number): Op[] {
  const { doc, ops: untie } = untied(given, [parentId]);
  const parent = parentId === null ? undefined : doc.nodes[parentId];
  if (parentId !== null && (!parent || !isContainer(parent))) return [];
  const moving = sortByOrder(doc, topLevelIds(doc, ids)).filter((id) => id !== parentId && !(parentId && isAncestor(doc, id, parentId)));
  if (moving.length === 0) return [];
  const exclude = new Set(moving);
  const siblingCount = childrenOf(doc, parentId).filter((s) => !exclude.has(s.id)).length;
  const keys = keysAt(doc, parentId, position ?? siblingCount, moving.length, exclude);
  return [
    ...untie,
    ...moving.map((id, i): Op => {
      const node = doc.nodes[id] as SceneNode;
      return { type: "set", id, props: { parentId, index: keys[i] as string, ...placementIn(doc, node, parentId) } };
    }),
  ];
}

/** Wraps the nodes in a new group in the topmost node's parent. */
export function groupOps(given: Doc, ids: readonly string[]): { ops: Op[]; groupId: string } | undefined {
  const members = sortByOrder(given, topLevelIds(given, ids));
  const parentId = given.nodes[members.at(-1) ?? ""]?.parentId;
  if (parentId === undefined) return undefined;
  const { doc, ops: untie } = untied(given, [parentId]);
  const topmost = doc.nodes[members.at(-1) as string] as SceneNode;
  const placed = members.map((id) => {
    const node = doc.nodes[id] as SceneNode;
    return { ...node, ...placementIn(doc, node, parentId) };
  });
  const bounds = unionRects(placed.map(parentBounds)) as Rect;
  const memberSet = new Set(members);
  const position = childrenOf(doc, parentId).filter((s) => !memberSet.has(s.id) && s.index < topmost.index).length;
  const [index] = keysAt(doc, parentId, position, 1, memberSet);
  const group = makeNode("group", { parentId, index: index as string, name: nextName(doc, "group"), ...bounds });
  const keys = keysAbove(null, [], placed.length);
  const ops: Op[] = [...untie, { type: "create", node: group }];
  placed.forEach((node, i) => {
    ops.push({
      type: "set",
      id: node.id,
      props: { parentId: group.id, index: keys[i] as string, x: node.x - bounds.x, y: node.y - bounds.y, rotation: node.rotation },
    });
  });
  return { ops, groupId: group.id };
}

/**
 * Moves each group's children to the group's place and removes the group. What the group did to them they keep: hidden,
 * locked, its opacity. Each group is worked out on the document as the groups before it left it, so neighbour groups get
 * distinct keys and a group inside another ends up where the outer one's children go.
 */
export function ungroupOps(doc: Doc, ids: readonly string[]): { ops: Op[]; childIds: string[] } {
  const ops: Op[] = [];
  const childIds: string[] = [];
  let current = doc;
  for (const id of ids) {
    if (current.nodes[id]?.type !== "group") continue;
    const tie = untied(current, [(current.nodes[id] as SceneNode).parentId]);
    current = tie.doc;
    ops.push(...tie.ops);
    const group = current.nodes[id] as SceneNode;
    const children = childrenOf(current, id);
    const position = childrenOf(current, group.parentId).filter((s) => s.index < group.index).length;
    const keys = keysAt(current, group.parentId, position, children.length, new Set([id]));
    const step: Op[] = children.map((child, i) => ({
      type: "set",
      id: child.id,
      props: {
        parentId: group.parentId,
        index: keys[i] as string,
        ...placementIn(current, child, group.parentId),
        ...(!group.visible && { visible: false }),
        ...(group.locked && { locked: true }),
        ...(group.opacity < 1 && { opacity: child.opacity * group.opacity }),
      },
    }));
    step.push(deleteOf(current, group));
    current = apply(current, step).doc;
    ops.push(...step);
    childIds.push(...children.map((child) => child.id));
  }
  return { ops, childIds: [...new Set(childIds)].filter((childId) => current.nodes[childId]) };
}

/** Moves each node one step up (forward) or down (backward) among its siblings. */
export function reorderOps(given: Doc, ids: readonly string[], direction: "forward" | "backward"): Op[] {
  const selected = new Set(topLevelIds(given, ids));
  const parents = new Set([...selected].map((id) => given.nodes[id]?.parentId ?? null));
  const { doc, ops } = untied(given, parents);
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
    const keys = keysAbove(order[i - 1]?.index ?? null, order.slice(end), end - i);
    for (let k = i; k < end; k++) {
      const node = order[k] as SceneNode;
      const index = keys[k - i] as string;
      if (index !== node.index) ops.push({ type: "set", id: node.id, props: { index } });
    }
    i = end;
  }
  return ops;
}
