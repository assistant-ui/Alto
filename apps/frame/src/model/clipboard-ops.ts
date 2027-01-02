import { invert, localMatrix, parentMatrix, rectsIntersect, transformVector, worldBounds } from "../../shared/model/geometry";
import { newId } from "../../shared/model/id";
import { ancestorsOf, childrenOf, isContainer, keysAbove, keysAt, subtree, topLevelIds } from "../../shared/model/tree";
import type { ClipboardData, Doc, Op, SceneNode } from "../../shared/model/types";
import { placementIn, sortByOrder } from "./hierarchy-ops";

/** Copies of a subtree with fresh ids; the root gets `rootProps`. */
function cloneSubtree(doc: Doc, rootId: string, rootProps: Partial<SceneNode>): SceneNode[] {
  const ids = new Map<string, string>();
  return subtree(doc, rootId).map((node) => {
    const id = newId();
    ids.set(node.id, id);
    const parentId = node.parentId === null ? null : (ids.get(node.parentId) ?? node.parentId);
    return { ...node, id, parentId, ...(node.id === rootId && { ...rootProps, place: undefined }) } as SceneNode;
  });
}

/** Copies of the nodes, each placed right above its original and offset by (dx, dy) world units. */
export function duplicateOps(doc: Doc, ids: readonly string[], dx = 0, dy = 0): { ops: Op[]; newIds: string[] } {
  const ops: Op[] = [];
  const newIds: string[] = [];
  for (const id of sortByOrder(doc, topLevelIds(doc, ids))) {
    const node = doc.nodes[id] as SceneNode;
    const siblings = childrenOf(doc, node.parentId);
    const [index] = keysAbove(node.index, siblings.slice(siblings.findIndex((s) => s.id === id) + 1), 1);
    const v = transformVector(invert(parentMatrix(doc, node)), { x: dx, y: dy });
    const copies = cloneSubtree(doc, id, { index, x: node.x + v.x, y: node.y + v.y });
    ops.push(...copies.map((n): Op => ({ type: "create", node: n })));
    newIds.push((copies[0] as SceneNode).id);
  }
  return { ops, newIds };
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

/**
 * Pastes clipboard nodes with fresh ids at the same place on screen, in their original parent when it exists. A frame
 * moved since, which would clip a paste there out of sight, leaves it at the top.
 */
export function pasteOps(doc: Doc, clip: ClipboardData): { ops: Op[]; newIds: string[] } {
  const byId = new Map(clip.nodes.map((n) => [n.id, n]));
  const source: Doc = { ...doc, nodes: Object.fromEntries(clip.nodes.map((n) => [n.id, n])) };
  const ops: Op[] = [];
  const newIds: string[] = [];
  const perParent = new Map<string | null, string[]>();
  for (const id of clip.roots) {
    const wanted = clip.sourceParents[id] ?? null;
    const parent = wanted === null ? undefined : doc.nodes[wanted];
    const root = byId.get(id);
    // An auto layout frame places what is pasted into it itself.
    const box = parent?.type === "frame" && parent.layoutDirection !== "none" ? worldBounds(doc, parent) : root && worldBounds(source, root);
    const clipped = parent && box && [parent, ...ancestorsOf(doc, parent.id)].some((a) => a.type === "frame" && a.clipsContent && !rectsIntersect(box, worldBounds(doc, a)));
    const parentId = parent && isContainer(parent) && !clipped ? parent.id : null;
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
