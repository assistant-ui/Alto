// What an agent names a layer by, so that it only replaces or deletes one as it read it (alto-ui/as-seen): its rev, which
// read answers, and which its ops carry.
import { markOf, ruleMark, type Unread } from "alto-ui/as-seen";
import { fromTable } from "alto-ui/from-table";
import { layerMark, outside, RULE } from "../../shared/model/apply";
import type { NodeProps, Op, SceneNode, Vec } from "../../shared/model/types";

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

/** A hair between two ways to the same number (shared/model/apply.ts). */
const HAIR = 1e-6;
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

/** What places a layer in its parent. */
const PLACE = new Set(["parentId", "index", "x", "y", "rotation"]);

/**
 * Turn a read followed by a write into just the changes since that read. A clash leaves the old rev on the op for
 * unreadLayers to report. Numbers of a place are never adjusted: `fitted`: its group's fit, or its own, has
 * given the layer other ones since the read, and then a place is refused. Words, colors and names go on.
 */
export function agentChange(nodes: Nodes, op: Named, remembered: string, current: SceneNode | undefined): Named | { fitted: true } {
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
  // As the batch has it so far. Sending a read value again can undo an earlier op in it.
  const working = current && current !== node ? Object.fromEntries(sayOf(current)) : now;
  const own = new Set(Object.entries(sent).flatMap(([key, value]) => (field(value) !== read[key] || working[key] !== now[key] ? [key] : [])));
  // A place is meant as it is sent, also a number in it that was the same where the layer was.
  if (own.has("parentId") || working.parentId !== now.parentId) for (const key of PLACE) if (key in sent) own.add(key);
  if ([...own].some((key) => PLACE.has(key))) {
    const here = outside(node, nodes[node.parentId ?? ""]);
    const by = { x: here.x - Number(px), y: here.y - Number(py) };
    const fit = (key: keyof Vec) => node[key] - Number(read[key]) - by[key];
    const same = (key: string) => read[key] === field(now[key]);
    if (!same("parentId")) return op;
    if (Math.abs(fit("x")) > HAIR || Math.abs(fit("y")) > HAIR) return { fitted: true };
    const moved = Math.abs(by.x) > HAIR || Math.abs(by.y) > HAIR;
    if (own.has("parentId") && (moved || !same("index") || !same("rotation"))) return op;
    // A retry may already be at the intended position.
    if (moved && (["x", "y"] as const).some((key) => own.has(key) && sent[key] !== node[key])) return op;
  }
  const props: NodeProps = Object.fromEntries(Object.entries(sent).filter(([key]) => own.has(key)));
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
