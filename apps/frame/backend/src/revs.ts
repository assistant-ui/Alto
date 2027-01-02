// What an agent names a layer by, so that it only replaces or deletes one as it read it (alto-ui/as-seen): its rev, which
// read answers, and which its ops carry.
import { markOf, type Unread } from "alto-ui/as-seen";
import { fromTable } from "alto-ui/from-table";
import type { NodeProps, Op, SceneNode } from "../../shared/model/types";

type Nodes = Readonly<Record<string, SceneNode>>;

/** A layer as an agent reads it: without what the file notes of its group's fits (types.ts). `withHidden` puts that back when the layer comes back. */
export function shownOf({ place: _, ...node }: SceneNode): Omit<SceneNode, "place"> {
  if ("fit" in node) delete node.fit;
  return node;
}

/** An agent's op that puts a layer in place of one that is there, with what `shownOf` left out of that one: without it, everybody's marks of the layers in a group change. */
export function withHidden(nodes: Nodes, op: Op): Op {
  const was = op.type === "create" ? fromTable(nodes, op.node.id) : undefined;
  if (op.type !== "create" || !was) return op;
  const { node } = op;
  const stays = was.place && node.x === was.x && node.y === was.y && node.parentId === was.parentId;
  return { ...op, node: { ...node, ...(stays && { place: was.place }), ...(node.type === "group" && was.type === "group" && was.fit && { fit: was.fit }) } as SceneNode };
}

/** What a rev covers: all a layer is but its place. A move loses nothing, and auto layout and a group's fit move and size layers that nobody touched. */
function sayOf(node: SceneNode): Partial<SceneNode> {
  const { parentId: _parent, index: _index, x: _x, y: _y, width: _width, height: _height, rotation: _rotation, ...rest } = shownOf(node);
  return Object.fromEntries(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)));
}
/** Kept as long as the layer is: a changed one is another object. */
const revs = new WeakMap<SceneNode, string>();
/** A layer's rev. Of a frame or group it is its own alone: what is in it has revs too. */
export function revOf(node: SceneNode): string {
  let rev = revs.get(node);
  if (!rev) revs.set(node, (rev = markOf(sayOf(node))));
  return rev;
}

/** Whether `props` puts other words or another drawing in place of what somebody made: a text's, a path's. */
const rewrites = (node: SceneNode, props: NodeProps): boolean =>
  ("content" in node && !!node.content && typeof props.content === "string" && props.content !== node.content) || ("points" in node && node.points.length > 0 && !!props.points && markOf(props.points) !== markOf(node.points));

const nameOf = (node: SceneNode) => `Layer ${node.id} (${node.type} ${JSON.stringify(node.name)})`;

/**
 * The layers an agent's `ops` would replace or delete without having read them as they are, each op with its `rev`. A frame
 * or group goes only with all that is in it: one the batch leaves out is one the agent never saw, so it is named here.
 * Setting other props than a text's words or a path's points asks for none; those that are there already, and a layer put
 * where the same one stands, are its own call, sent again.
 */
export function unreadLayers(nodes: Nodes, ops: readonly (Op & { rev?: unknown })[]): Unread[] {
  const unread = new Map<string, Unread>();
  const add = (node: SceneNode, named: unknown, why?: string) => unread.set(node.id, { what: nameOf(node), named, now: revOf(node), text: JSON.stringify(sayOf(node)), ...(why && { why }) });
  const going = new Set<string>();
  const kept = new Set<string>();
  for (const op of ops) {
    const id = op.type === "create" ? op.node.id : op.id;
    const node = fromTable(nodes, id);
    (op.type === "delete" ? going : kept).add(id);
    if (unread.has(id)) continue;
    // A create with a rev is of a layer that was there: it would bring back what somebody has deleted.
    if (!node && op.type === "create" && op.rev !== undefined) unread.set(id, { what: nameOf(op.node), named: op.rev, text: "", gone: true });
    if (!node || op.rev === revOf(node)) continue;
    if (op.type === "set" && !rewrites(node, op.props)) continue;
    if (op.type === "create" && (op.keep || op.was !== undefined || revOf(op.node) === revOf(node))) continue;
    add(node, op.rev);
  }
  for (const node of Object.values(nodes)) if (node.parentId !== null && going.has(node.parentId) && !going.has(node.id) && !kept.has(node.id) && !unread.has(node.id)) add(node, undefined, `${nameOf(node)} is in a ${nodes[node.parentId]!.type} that this batch deletes, and the batch doesn't name it.`);
  return [...unread.values()];
}

/** The most revs the answer to a batch has: read has the rest. */
const MOST = 200;
/**
 * The revs for the answer to a batch, of its layers as they are `now`: those it made, and those whose rev it named as it was
 * `before`. One it only moved or colored may hold what the agent never read.
 */
export function revsAfter(before: Nodes, now: Nodes, ops: readonly (Op & { rev?: unknown })[]): Record<string, string> {
  const read = new Set<string>();
  for (const op of ops) {
    const id = op.type === "create" ? op.node.id : op.id;
    const was = fromTable(before, id);
    if (op.type === "create" ? !was || revOf(op.node) === revOf(was) || op.rev === revOf(was) : !!was && op.rev === revOf(was)) read.add(id);
  }
  return Object.fromEntries([...read].filter((id) => Object.hasOwn(now, id)).slice(0, MOST).map((id) => [id, revOf(now[id]!)]));
}

/** The layers a batch set or made that aren't there `now`, though it deletes none of them: gone before it, or a group with nothing in it. */
export function missingAfter(now: Nodes, ops: readonly Op[]): string[] {
  const deleted = new Set(ops.flatMap((op) => (op.type === "delete" ? [op.id] : [])));
  return [...new Set(ops.map((op) => (op.type === "create" ? op.node.id : op.id)))].filter((id) => !deleted.has(id) && !Object.hasOwn(now, id));
}
