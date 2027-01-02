// A rev says what the agent has seen, never more: an answer gives none for a layer the agent had not read as it was.
import { markOf, nameFew } from "alto-ui/as-seen";
import { StatewireReject } from "statewire/host";
import type { NodeProps, Op, SceneNode } from "../../shared/model/types";

type Nodes = Readonly<Record<string, SceneNode>>;

/** A layer as an agent reads it: without what the file notes of its group's fits (types.ts). `withHidden` puts that back when the layer comes back. */
export function shownOf({ place: _, ...node }: SceneNode): Omit<SceneNode, "place"> {
  if ("fit" in node) delete node.fit;
  return node;
}

/** An agent's op that puts a layer in place of one that is there, with what `shownOf` left out of that one: without it, everybody's marks of the layers in a group change. */
export function withHidden(nodes: Nodes, op: Op): Op {
  const was = op.type === "create" ? nodes[op.node.id] : undefined;
  if (op.type !== "create" || !was) return op;
  const { node } = op;
  const stays = was.place && node.x === was.x && node.y === was.y && node.parentId === was.parentId;
  return { ...op, node: { ...node, ...(stays && { place: was.place }), ...(node.type === "group" && was.type === "group" && was.fit && { fit: was.fit }) } as SceneNode };
}

const place = new Set(["parentId", "index", "x", "y", "rotation"]);

// The file itself determines the rev: a mark of the whole layer, then a short one of each field a stale set can merge, as an
// agent reads and writes a rev with every layer. Each type has a fixed set of visible fields, in alphabetical order here.
function fields(node: SceneNode) {
  return Object.entries(shownOf(node)).filter(([key]) => !place.has(key)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

const SHORT = 4;
const shortOf = (value: unknown) => markOf(value).slice(-SHORT).padStart(SHORT, "0");

const revisions = new WeakMap<SceneNode, string>();

export function revOf(node: SceneNode) {
  const cached = revisions.get(node);
  if (cached) return cached;
  const rev = `${markOf(shownOf(node))}.${fields(node).map(([, value]) => shortOf(value)).join("")}`;
  revisions.set(node, rev);
  return rev;
}

export type Named = Op & { rev?: unknown; parentRev?: unknown };

// Keep a concurrent edit to a field the agent sent back unchanged. A different edit to the same field conflicts.
function merge(node: SceneNode, current: SceneNode, props: NodeProps, rev: unknown): NodeProps | undefined {
  if (typeof rev !== "string") return;
  const marks = rev.split(".")[1]?.match(/.{4}/g) ?? [];
  const entries = fields(node);
  if (marks.length !== entries.length) return;
  const read = Object.fromEntries(entries.map(([key], i) => [key, marks[i]]));
  if (read.id !== shortOf(node.id) || read.type !== shortOf(node.type)) return;
  const now = Object.fromEntries(entries);
  const working = Object.fromEntries(fields(current));
  const changes: NodeProps = { ...props };
  for (const [key, value] of Object.entries(props)) {
    if (shortOf(value) === read[key] && markOf(working[key]) === markOf(now[key])) Reflect.deleteProperty(changes, key);
    else if (read[key] !== shortOf(now[key]) && markOf(value) !== markOf(now[key])) return;
  }
  return changes;
}

const rewrites = (node: SceneNode, props: NodeProps): boolean =>
  ("content" in node && !!node.content && typeof props.content === "string" && props.content !== node.content) || ("points" in node && node.points.length > 0 && !!props.points && markOf(props.points) !== markOf(node.points));

/** What is wrong with a batch, by kind: the layers' ids. `placed`: by the parent whose rev is missing or old. */
type Wrong = { old: Set<string>; gone: Set<string>; left: Set<string>; lost: Set<string>; placed: Map<string, Set<string>>; locked: Set<string> };
/** The most parents a refusal says it of. */
const PARENTS = 5;
/** Why a batch was refused, as short for 2,000 layers as for two, and with all that has to be read for it to go through. */
function refusal({ old, gone, left, lost, placed, locked }: Wrong): string {
  const again = [...new Set([...old, ...left, ...placed.keys()])].sort();
  const said = [...placed].slice(0, PARENTS).map(([parent, ids]) => `x, y, rotation and index of ${nameFew([...ids], 10)} are measured in ${parent}: take them as they are now, and put the rev of ${parent} on each of these ops as parentRev.`);
  if (placed.size > PARENTS) said.push(`The same goes for what is in ${nameFew([...placed.keys()].slice(PARENTS))}.`);
  if (old.size) said.push(`The rev of ${nameFew([...old])} is missing or old: use the one it has now.`);
  if (left.size) said.push(`Move or delete too what is in a layer you delete: ${nameFew([...left])}.`);
  if (gone.size) said.push(`Somebody has deleted ${nameFew([...gone])}: leave it out, or create it as a new one, without rev.`);
  if (lost.size) said.push(`There is no parent ${nameFew([...lost])}: choose one that is there, or create it.`);
  if (locked.size) said.push(`${nameFew([...locked])} ${locked.size > 1 ? "are locked, to stay as they are with all that is in them" : "is locked, to stay as it is with all that is in it"}. If you mean to change that, set locked: false on ${locked.size > 1 ? "each" : "it"} first, with the rev it has now, in the same op or an earlier one of the batch.`);
  // read answers by id, so from the first of them on it comes to all.
  if (again.length) said.push(`Read ${again.length > 1 ? "these" : "it"} again first: read({"from":"${again[0]}"})${again.length > 1 ? `, and on to ${again.at(-1)}` : ""}. ${left.size || gone.size || lost.size || locked.size ? "Then send the batch again with these changes." : "The same batch goes through with what it answers."}`);
  return `Nothing was done. ${said.join(" ")}`;
}

/**
 * Check every op against the file at batch start. The destination follows earlier ops, before any fits.
 * `known`: the layers the agent made, or named by their current rev. Only these get a new one in the answer: a rev says
 * that its agent has read the whole layer, and with one of a layer it hasn't, it could write over somebody's words.
 */
export function agentChanges(nodes: Nodes, ops: Named[]) {
  const current = { ...nodes };
  const made = new Set<string>();
  // A stale rename may merge, but it cannot vouch for the parent’s coordinates.
  const checked = new Set<string>();
  const parents = new Set<string>();
  const wrong: Wrong = { old: new Set(), gone: new Set(), left: new Set(), lost: new Set(), placed: new Map(), locked: new Set() };
  /** The locked layer a layer in `id` is in, if any: `id` itself or one around it. What the agent made in this batch is its own. */
  const lockOver = (id: string | null | undefined, seen = new Set<string>()): string | undefined => {
    const over = id && !seen.has(id) ? current[id] : undefined;
    if (!over) return;
    return over.locked && !made.has(over.id) ? over.id : lockOver(over.parentId, seen.add(over.id));
  };
  const changes = ops.map((op): Op => {
    const id = op.type === "create" ? op.node.id : op.id;
    const before = nodes[id];
    const node = current[id];
    const props = op.type === "create" ? op.node : op.type === "set" ? op.props : undefined;
    const places = props && Object.keys(props).some((key) => place.has(key));
    if (places) {
      const parentId = props.parentId === undefined ? node?.parentId : props.parentId;
      const parent = parentId && nodes[parentId];
      if (parent && op.parentRev === revOf(parent)) parents.add(parent.id);
      else if (parent && !checked.has(parent.id)) {
        wrong.placed.set(parent.id, (wrong.placed.get(parent.id) ?? new Set()).add(id));
      }
    }

    if (!before && op.rev !== undefined && op.type !== "delete") wrong.gone.add(id);
    if (op.type === "create" && !node) made.add(id);
    if (before && !made.has(id) && op.rev !== revOf(before)) {
      let merged: NodeProps | undefined;
      if (op.type === "set" && !places && node) {
        merged = op.rev === undefined && !rewrites(node, op.props) ? op.props : merge(before, node, op.props, op.rev);
      }
      if (merged && op.type === "set") op = { ...op, props: merged };
      else wrong.old.add(id);
    } else checked.add(id);

    // A locked layer stays as it is, with all that is in it, until its agent unlocks it. Asked of what the op does now that it
    // is merged. What is there already is its own op, sent again.
    const does = op.type === "create" ? op.node : op.type === "set" ? op.props : undefined;
    if (!node || !does || Object.entries(does).some(([key, value]) => key !== "rev" && markOf(value) !== markOf(Reflect.get(node, key)))) {
      const own = node?.locked && !made.has(id) && does?.locked !== false ? id : undefined;
      const lock = lockOver(node?.parentId) ?? lockOver(does?.parentId) ?? own;
      if (lock) wrong.locked.add(lock);
    }

    if (op.type === "delete") delete current[id];
    else if (op.type === "create") current[id] = op.node;
    else if (node) current[id] = { ...node, ...op.props };
    return op;
  });
  for (const node of Object.values(current)) {
    if (!node.parentId || current[node.parentId]) continue;
    if (nodes[node.parentId]) wrong.left.add(node.id);
    else wrong.lost.add(node.parentId);
  }
  if (Object.values(wrong).some((of) => of.size)) throw new StatewireReject(refusal(wrong), { code: wrong.locked.size ? "locked" : "stale" });
  return { changes, known: new Set([...checked, ...parents]) };
}

/** The most layers an answer has revs of: each is a line the agent reads. The rest it reads again. */
const MOST = 200;
/** Store replaces exactly the changed rows, including those changed by a fit. Include explicit no-ops too. */
export function revsAfter(before: Nodes, now: Nodes, ops: readonly Op[], known: ReadonlySet<string>) {
  const touched = new Set<string>();
  for (const op of ops) {
    if (op.type === "delete") touched.delete(op.id);
    else touched.add(op.type === "create" ? op.node.id : op.id);
  }
  const missing = [...touched].filter((id) => !now[id]);
  for (const [id, node] of Object.entries(now)) if (node !== before[id]) touched.add(id);
  const revs = Object.fromEntries([...touched].filter((id) => now[id] && known.has(id)).slice(0, MOST).map((id) => {
    const node = now[id]!;
    return [id, { x: node.x, y: node.y, rev: revOf(node) }];
  }));
  return { ...(missing.length && { missing }), ...(Object.keys(revs).length && { revs }) };
}
