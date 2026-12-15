import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import type { Doc, Op, SceneNode } from "./types";

type ChildMap = Map<string | null, SceneNode[]>;

const childMaps = new WeakMap<Doc["nodes"], ChildMap>();

function compareIndex(a: SceneNode, b: SceneNode): number {
  if (a.index !== b.index) return a.index < b.index ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Children of every parent, bottom to top. Cached per (immutable) nodes object. */
function childMap(doc: Doc): ChildMap {
  const cached = childMaps.get(doc.nodes);
  if (cached) return cached;
  const map: ChildMap = new Map();
  for (const node of Object.values(doc.nodes)) {
    const list = map.get(node.parentId);
    if (list) list.push(node);
    else map.set(node.parentId, [node]);
  }
  for (const list of map.values()) list.sort(compareIndex);
  childMaps.set(doc.nodes, map);
  return map;
}

/** Children of `parentId` (null = top level), bottom to top. */
export function childrenOf(doc: Doc, parentId: string | null): SceneNode[] {
  return childMap(doc).get(parentId) ?? [];
}

export function isContainer(node: SceneNode): boolean {
  return node.type === "frame" || node.type === "group";
}

/** Ancestors of `id`, nearest first. */
export function ancestorsOf(doc: Doc, id: string): SceneNode[] {
  const result: SceneNode[] = [];
  // A node inside itself (a broken file, a hostile batch) would loop forever; it stops at the first repeat.
  const seen = new Set([id]);
  let parentId = doc.nodes[id]?.parentId ?? null;
  while (parentId !== null && !seen.has(parentId)) {
    const parent = doc.nodes[parentId];
    if (!parent) break;
    seen.add(parentId);
    result.push(parent);
    parentId = parent.parentId;
  }
  return result;
}

export function isAncestor(doc: Doc, ancestorId: string, id: string): boolean {
  return ancestorsOf(doc, id).some((a) => a.id === ancestorId);
}

/** `id` and all its descendants, parents before children. */
export function subtree(doc: Doc, id: string): SceneNode[] {
  const node = doc.nodes[id];
  if (!node) return [];
  return [node, ...childrenOf(doc, id).flatMap((child) => subtree(doc, child.id))];
}

/** Drops ids whose ancestor is also in the list, and ids that don't exist. */
export function topLevelIds(doc: Doc, ids: readonly string[]): string[] {
  const set = new Set(ids);
  return ids.filter((id) => doc.nodes[id] && !ancestorsOf(doc, id).some((a) => set.has(a.id)));
}

/** Depth from the top level (top-level nodes are 0). */
export function depthOf(doc: Doc, id: string): number {
  return ancestorsOf(doc, id).length;
}

/** Key that places a new child on top of `parentId`'s children. */
export function topIndex(doc: Doc, parentId: string | null): string {
  const siblings = childrenOf(doc, parentId);
  return generateKeyBetween(siblings.at(-1)?.index ?? null, null);
}

/**
 * `n` keys above `below` (null: the bottom), under the first of `above` (the siblings over it, bottom to top) whose key
 * is higher. Neighbours can share a key (two people adding a layer to one parent at once); the new keys then go over
 * the tie, where asking between the two equal keys would throw.
 */
export function keysAbove(below: string | null, above: readonly SceneNode[], n: number): string[] {
  const upper = above.find((s) => below === null || s.index > below);
  return generateNKeysBetween(below, upper?.index ?? null, n);
}

/**
 * `n` keys for inserting at position `position` among `parentId`'s children
 * (0 = bottom), skipping `exclude` (the nodes being moved).
 */
export function keysAt(doc: Doc, parentId: string | null, position: number, n: number, exclude: ReadonlySet<string> = new Set()): string[] {
  const siblings = childrenOf(doc, parentId).filter((s) => !exclude.has(s.id));
  const clamped = Math.max(0, Math.min(siblings.length, position));
  return keysAbove(siblings[clamped - 1]?.index ?? null, siblings.slice(clamped), n);
}

/**
 * Ops that give `parentId`'s children that share a key (two people adding a layer to one parent at once) keys of their
 * own, in the order they show. A move to a place inside such a tie has none to go between.
 */
export function untieOps(doc: Doc, parentId: string | null): Op[] {
  const siblings = childrenOf(doc, parentId);
  const ops: Op[] = [];
  for (let i = 0; i < siblings.length; ) {
    const first = siblings[i] as SceneNode;
    let end = i + 1;
    while (end < siblings.length && (siblings[end] as SceneNode).index === first.index) end++;
    if (end - i > 1) {
      const keys = generateNKeysBetween(first.index, siblings[end]?.index ?? null, end - i - 1);
      for (let k = i + 1; k < end; k++) ops.push({ type: "set", id: (siblings[k] as SceneNode).id, props: { index: keys[k - i - 1] as string } });
    }
    i = end;
  }
  return ops;
}
