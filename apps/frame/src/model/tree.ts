import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import type { Doc, SceneNode } from "./types";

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

/** `n` keys between `below` and `above` (either may be null for an open end). */
export function keysBetween(below: string | null, above: string | null, n: number): string[] {
  return generateNKeysBetween(below, above, n);
}

/**
 * `n` keys for inserting at position `position` among `parentId`'s children
 * (0 = bottom), skipping `exclude` (the nodes being moved).
 */
export function keysAt(doc: Doc, parentId: string | null, position: number, n: number, exclude: ReadonlySet<string> = new Set()): string[] {
  const siblings = childrenOf(doc, parentId).filter((s) => !exclude.has(s.id));
  const clamped = Math.max(0, Math.min(siblings.length, position));
  return generateNKeysBetween(siblings[clamped - 1]?.index ?? null, siblings[clamped]?.index ?? null, n);
}
