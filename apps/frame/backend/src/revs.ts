// What an agent names a layer by, so that it only replaces or deletes one as it read it (alto-ui/as-seen): its rev, which
// read answers, and which its ops carry.
import { markOf, ruleMark, type Unread } from "alto-ui/as-seen";
import { fromTable } from "alto-ui/from-table";
import { layerMark, outside, RULE } from "../../shared/model/apply";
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

/** The order of the marks in a rev is fixed for each node type. */
function sayOf(node: SceneNode) {
  return Object.entries(shownOf(node)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

const field = (value: unknown) => typeof value === "number" ? String(value) : markOf(value);
const revs = new WeakMap<SceneNode, { parent?: SceneNode; marks: string; rev: string }>();

/** The whole layer for deletes, each field for edits. A move needs both the local
 * coordinates the agent read and the position independent of any later fit. */
export function revision(node: SceneNode, nodes: Nodes) {
  const parent = nodes[node.parentId ?? ""];
  const cached = revs.get(node);
  if (cached && cached.parent === parent) return cached;
  const place = outside(node, parent);
  const marks = [layerMark(node, parent), place.x, place.y, ...sayOf(node).map(([, value]) => field(value))].join("|");
  const entry = { parent, marks, rev: ruleMark(RULE, marks) };
  revs.set(node, entry);
  return entry;
}

export const revOf = (node: SceneNode, nodes: Nodes) => revision(node, nodes).rev;

export type Named = Op & { rev?: unknown };

/** What places a layer, in its parent (shared/model/apply.ts parts). */
const PLACE = new Set(["parentId", "index", "x", "y", "rotation"]);

/** Turn a read followed by a write into just the changes since that read. A clash
 * leaves the old rev on the op for unreadLayers to report. */
export function agentChange(nodes: Nodes, op: Named, remembered: string, current: SceneNode | undefined): Named {
  const node = fromTable(nodes, op.type === "create" ? op.node.id : op.id);
  if (!node) return op;
  const rev = revOf(node, nodes);
  const [all, px, py, ...marks] = remembered.split("|");
  if (op.type === "delete") return all === layerMark(node, nodes[node.parentId ?? ""]) ? { ...op, rev } : op;
  if (op.type === "create" && op.node.type !== node.type) return op;
  const fields = sayOf(node);
  if (marks.length !== fields.length) return op;
  const read = Object.fromEntries(fields.map(([key], i) => [key, marks[i]]));
  if (read.id !== markOf(node.id) || read.type !== markOf(node.type)) return op;
  const sent = op.type === "create" ? shownOf(op.node) : op.props;
  const now = Object.fromEntries(fields);
  // As the batch has it so far.
  const so = current ?? node;
  const working = so === node ? now : Object.fromEntries(sayOf(so));
  // A place is meant in the parent it is sent for. Another one than the layer was read in, by this op or an earlier one of
  // the batch: all that is sent of it counts as it is, also a number that was the same there.
  const [wasIn, isIn, putIn] = [read.parentId, field(node.parentId), field(working.parentId)];
  const put = putIn !== isIn;
  const goes = sent.parentId !== undefined && field(sent.parentId) !== putIn && (put || field(sent.parentId) !== wasIn);
  const elsewhere = put || goes;
  const whole = (key: string) => elsewhere && PLACE.has(key);
  // Sending a read value again can undo an earlier op in this batch.
  const props: NodeProps = Object.fromEntries(Object.entries(sent).filter(([key, value]) => whole(key) || field(value) !== read[key] || working[key] !== now[key]));
  const placed = props.x !== undefined || props.y !== undefined || props.parentId !== undefined;
  if ((placed || props.index !== undefined) && isIn !== wasIn) return op;
  if (placed) {
    const here = outside(node, nodes[node.parentId ?? ""]);
    const moved = here.x !== Number(px) || here.y !== Number(py);
    const x = Number(read.x), y = Number(read.y);
    if (elsewhere) {
      if (!put && (moved || read.index !== field(node.index) || read.rotation !== field(node.rotation))) return op;
      // The parent's fit since the read shifts only what stands in it. As the layer leaves, that is taken off a number that
      // isn't sent, and as it comes back in the same batch, it is added to both.
      const back = put && goes && field(sent.parentId) === isIn;
      const fit = { x: node.x - x, y: node.y - y };
      for (const key of ["x", "y"] as const) {
        if (back) props[key] = (props[key] ?? so[key]) + fit[key];
        else if (!put) props[key] ??= so[key] - fit[key];
      }
    } else if (moved) {
      // A retry may already be at the intended position.
      if (here.x !== (props.x ?? x) + (Number(px) - x) || here.y !== (props.y ?? y) + (Number(py) - y)) return op;
      delete props.x;
      delete props.y;
    } else {
      if (props.x !== undefined) props.x += node.x - x;
      if (props.y !== undefined) props.y += node.y - y;
    }
  }
  for (const [key, value] of Object.entries(props)) {
    if (key === "x" || key === "y") continue;
    if (read[key] !== field(now[key]) && field(value) !== field(now[key])) return op;
  }
  if (!current && op.type === "create") return { type: "create", node: { ...node, ...props }, rev };
  return { type: "set", id: node.id, props, rev };
}

/** Whether `props` puts other words or another drawing in place of what somebody made: a text's, a path's. */
const rewrites = (node: SceneNode, props: NodeProps): boolean =>
  ("content" in node && !!node.content && typeof props.content === "string" && props.content !== node.content) || ("points" in node && node.points.length > 0 && !!props.points && markOf(props.points) !== markOf(node.points));

const nameOf = (node: SceneNode) => `Layer ${node.id} (${node.type} ${JSON.stringify(node.name)})`;

/**
 * The layers an agent's `ops` would replace or delete without having read them as they are, each op with its `rev`. A frame
 * or group goes only with all that is in it: one the batch leaves out is one the agent never saw, so it is named here.
 * Without a rev, a set may still change properties other than existing words or path points.
 */
export function unreadLayers(nodes: Nodes, ops: readonly Named[]) {
  const unread = new Map<string, Unread>();
  const add = (node: SceneNode, named: unknown, why?: string) => unread.set(node.id, { what: nameOf(node), named, now: revOf(node, nodes), text: JSON.stringify(shownOf(node)), ...(why && { why }) });
  const going = new Set<string>();
  const kept = new Set<string>();
  for (const op of ops) {
    const id = op.type === "create" ? op.node.id : op.id;
    const node = fromTable(nodes, id);
    // Made again where the batch took it away: the delete's own rev said that it was read.
    const again = op.type === "create" && going.delete(id);
    (op.type === "delete" ? going : kept).add(id);
    if (unread.has(id) || (again && op.rev === undefined)) continue;
    if (!node && op.type !== "delete" && op.rev !== undefined) unread.set(id, { what: op.type === "create" ? nameOf(op.node) : `Layer ${id}`, named: op.rev, text: "", gone: true });
    if (!node || op.rev === revOf(node, nodes)) continue;
    if (op.type === "set" && op.rev === undefined && !rewrites(node, op.props)) continue;
    if (op.type === "create" && (op.keep || op.was !== undefined || markOf(sayOf(op.node)) === markOf(sayOf(node)))) continue;
    add(node, op.rev);
  }
  for (const node of Object.values(nodes)) if (node.parentId !== null && going.has(node.parentId) && !going.has(node.id) && !kept.has(node.id) && !unread.has(node.id)) add(node, undefined, `${nameOf(node)} is in a ${nodes[node.parentId]!.type} that this batch deletes, and the batch doesn't name it.`);
  return unread;
}

/** The most revs the answer to a batch has: read has the rest. */
const MOST = 200;
/**
 * The revs for the answer to a batch, of its layers as they are `now`: those it made, and those whose rev it named as it was
 * `before`. One it only moved or colored may hold what the agent never read.
 */
export function revsAfter(before: Nodes, now: Nodes, ops: readonly Named[]): Record<string, string> {
  const read = new Set<string>();
  for (const op of ops) {
    const id = op.type === "create" ? op.node.id : op.id;
    const was = fromTable(before, id);
    if (op.type === "create" ? !was || markOf(sayOf(op.node)) === markOf(sayOf(was)) || op.rev === revOf(was, before) : !!was && op.rev === revOf(was, before)) read.add(id);
  }
  return Object.fromEntries([...read].filter((id) => Object.hasOwn(now, id)).slice(0, MOST).map((id) => [id, revOf(now[id]!, now)]));
}

/** Layers the batch tried to leave in the design that are missing after it ran. */
export function missingAfter(now: Nodes, ops: readonly Op[]): string[] {
  const wanted = new Set<string>();
  for (const op of ops) {
    if (op.type === "delete") wanted.delete(op.id);
    else wanted.add(op.type === "create" ? op.node.id : op.id);
  }
  return [...wanted].filter((id) => !Object.hasOwn(now, id));
}
