import { lay } from "alto-ui/lay";
import { apply, layoutMarks, sawIn, subtreeMark } from "../../shared/model/apply";
import { placementIn } from "./hierarchy-ops";
import { IDENTITY, invert, localMatrix, multiply, parentMatrix, worldMatrix, type Matrix } from "../../shared/model/geometry";
import { transact } from "../../shared/model/transact";
import { childrenOf, subtree } from "../../shared/model/tree";
import type { Doc, NodeProps, Op, SceneNode, TextNode } from "../../shared/model/types";

/** Most undo steps kept. */
const HISTORY_LIMIT = 200;

/**
 * An op undo runs. `keepPlace`: it moves a layer back to the parent it had, and the move it undoes (Group, say) kept the
 * layer where it was on screen; undone, it keeps the layer where it is by then, so a move someone made since stays.
 * `from`: it places a layer in a group, or a group, whose places change each time the group is fitted to its layers:
 * where that is by now is told from how the group's layers have moved since.
 */
type UndoOp = Op & { keepPlace?: true; from?: { was: SceneNode; parent: Matrix; group?: Fitted; self?: Fitted } };

/** Where a group and its layers were on screen right after a step. */
interface Fitted {
  at: Matrix;
  layers: [id: string, at: Matrix][];
}

/** What takes a change back: `whole` while the layers it places stand as the change left them (`left`: they and the groups they are in), or else `ops`, which leave alone what others moved. */
interface Inverse {
  ops: UndoOp[];
  whole: UndoOp[];
  left: Doc;
}

/** The last entry of each runs next. */
export interface History {
  undo: Inverse[];
  redo: Inverse[];
}

export const emptyHistory: History = { undo: [], redo: [] };

/** Records the inverse of a committed batch and clears redo. */
export function record(history: History, inverse: Inverse): History {
  if (inverse.whole.length === 0) return history;
  return { undo: [...history.undo, inverse].slice(-HISTORY_LIMIT), redo: [] };
}

/** Whether an op is the words of the text layer `id` in a step: another one on the same layer, its weight say, isn't. */
const writes = (id: string) => (op: UndoOp) => "id" in op && op.id === id && (op.type === "delete" || (op.type === "set" && op.was !== undefined));

/** What a step's sets make of each layer, all of them together: one fitted and then placed by its frame has two, and the last one counts. */
function setsOf(step: readonly UndoOp[]): Map<string, NodeProps> {
  const all = new Map<string, NodeProps>();
  for (const op of step) if (op.type === "set") all.set(op.id, { ...all.get(op.id), ...op.props });
  return all;
}

/**
 * As record, for a text layer `id` written on in one go (a save took `before` to `after`): all of it is the one step its
 * first words made. What somebody else did to it since the last save stays when that step is undone.
 */
export function recordText(history: History, inverse: Inverse, id: string, before: Doc, after: Doc): History {
  const last = history.undo.at(-1);
  const [was, now] = [before.nodes[id], after.nodes[id]];
  if (!was || !("content" in was) || (now && !("content" in now)) || !last?.ops.some(writes(id))) return record(history, inverse);
  const whole = joined(last.whole, inverse.whole, id, was, now, before, after);
  return { undo: [...history.undo.slice(0, -1), { ops: joined(last.ops, inverse.ops, id, was, now, before, after), whole, left: around(after, whole) }], redo: [] };
}

/** The step `last` with what a later save of the same text layer adds to it. */
function joined(last: UndoOp[], inverse: UndoOp[], id: string, was: TextNode, now: TextNode | undefined, before: Doc, after: Doc): UndoOp[] {
  /** What this save changed besides the words, as it was: the step's own is older, and stays. */
  const older = setsOf(inverse);
  // Undo returns to the first values, but compares each one with the last save that changed it.
  const seen = new Map<string, Record<string, string>>();
  for (const op of inverse) if (op.type === "set") seen.set(op.id, { ...op.seen, ...seen.get(op.id) });
  const first = setsOf(last);
  /** Emptied, the layer is gone, and the groups it was the last thing in: undone, they come back as they were at the step's start, the groups first, and it with its first words. */
  const back = now
    ? []
    : inverse.flatMap((op): UndoOp[] => {
        if (op.type !== "create" || op.node.id === id) return [];
        return [{ ...op, node: { ...op.node, ...first.get(op.node.id) } }];
      });
  const held = new Set(back.flatMap((op) => (op.type === "create" ? [op.node.id] : [])));
  const own = now ? undefined : inverse.find((op) => op.type === "create" && op.node.id === id);
  const step = last.flatMap((op): UndoOp[] => {
    if (!("id" in op) || op.id !== id) {
      if ("id" in op && held.has(op.id)) return [];
      if (op.type !== "set" || !older.has(op.id)) return [op];
      const props = older.get(op.id);
      older.delete(op.id);
      return [{ ...op, props: { ...props, ...op.props }, seen: { ...op.seen, ...seen.get(op.id) } }];
    }
    // Made in this edit, and gone with it: nothing to bring back.
    if (op.type === "delete") return !now ? [] : [op.seen === subtreeMark(was, before.nodes) ? { ...op, saw: sawIn(now), seen: subtreeMark(now, after.nodes) } : op];
    // Its place, where its frame gave it another, goes with its words: before them the layer isn't there yet.
    if (op.type !== "set" || op.was === undefined || typeof op.props.content !== "string") return op.type === "set" ? [] : [op];
    const props = { ...older.get(id), ...first.get(id), content: lay(op.was, was.content, op.props.content).text };
    if (!now) return own?.type === "create" ? [...back, { ...own, node: { ...own.node, ...props } }] : [op];
    return [{ ...op, props, was: now.content, seen: { ...op.seen, ...seen.get(id) } }];
  });
  older.delete(id);
  const more = inverse.filter((op) => op.type === "set" && older.has(op.id));
  return [...step, ...more];
}

/** Less than this is a rounding error: a group fitted to its layers and back. */
const SAME = 1e-6;
const same = (a: unknown, b: unknown) => Object.is(a, b) || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < SAME);

const equal = (a: unknown, b: unknown): boolean =>
  same(a, b) ||
  (typeof a === "object" && typeof b === "object" && !!a && !!b && Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => key in b && equal(value, (b as Record<string, unknown>)[key])));

/** Whether `after` shows what `before` did: the same layers, looking and stacked as they were, whatever their index keys are now. */
export function showsSame(before: Doc, after: Doc): boolean {
  const nodes = Object.values(after.nodes);
  if (nodes.length !== Object.keys(before.nodes).length) return false;
  const restacked = new Set<string | null>();
  for (const now of nodes) {
    const was = before.nodes[now.id];
    if (was === now) continue;
    if (!was || !equal({ ...was, index: now.index }, now)) return false;
    if (was.index !== now.index) restacked.add(now.parentId);
  }
  return [...restacked].every((parent) => {
    const order = childrenOf(after, parent);
    return childrenOf(before, parent).every((n, i) => n.id === order[i]!.id);
  });
}

/** Whether the last step is the words of the text layer `id`. */
export const wroteLast = (history: History, id: string) => !!history.undo.at(-1)?.ops.some(writes(id));

/**
 * `history` as an edit of the text layer `id` ends, written in several saves: without what its last step no longer changes on `doc`. `asBegun`: it
 * ended with the words it began with, and leaves none: the sizes in it only followed from them.
 */
export function settled(history: History, doc: Doc, id: string, asBegun: boolean): History {
  const last = history.undo.at(-1);
  if (!last) return history;
  const none = asBegun && wroteLast(history, id);
  const changing = (ops: UndoOp[], sets = setsOf(ops)) => ops.filter((op) => {
    if (none) return false;
    const node = op.type === "set" ? (doc.nodes[op.id] as unknown as Record<string, unknown> | undefined) : undefined;
    if (op.type !== "set") return true;
    // On a layer that is gone it only says where that stood, for a step that brings it back.
    if (!node) return ops.some((other) => other.type === "create" && other.node.id === op.id);
    return Object.entries(sets.get(op.id)!).some(([key, value]) => !same(node[key], value));
  });
  const [step, whole] = [changing(last.ops), changing(last.whole)];
  if (step.length && step.length === last.ops.length && whole.length === last.whole.length) return history;
  return { ...history, undo: [...history.undo.slice(0, -1), ...(step.length ? [{ ops: step, whole, left: around(last.left, whole) }] : [])] };
}

const sameMatrix = (a: Matrix, b: Matrix) => a.every((v, i) => same(v, b[i]));

/** The layers `ops` places on `doc`, with the groups they are in and all that is in those: a group fitted anew moves them all. */
function around(doc: Doc, ops: UndoOp[]): Doc {
  const ids = ops.map((op) => (op.type === "create" ? op.node.id : op.id));
  const parents = new Set(ops.flatMap((op, i) => [doc.nodes[ids[i]!]?.parentId, op.type === "create" ? op.node.parentId : op.type === "set" ? op.props.parentId : null]));
  const groups = [...parents].filter((id) => id && doc.nodes[id]?.type === "group") as string[];
  const all = [...ids, ...groups, ...groups.flatMap((id) => childrenOf(doc, id).map((n) => n.id))];
  return { ...doc, nodes: Object.fromEntries(all.flatMap((id) => (doc.nodes[id] ? [[id, doc.nodes[id]]] : []))) };
}

const PLACE = ["parentId", "x", "y", "width", "height", "rotation"] as const;

/** Whether all that `ops` places stands on `doc` as in `left`. */
function asLeft(doc: Doc, { whole, left }: Inverse): boolean {
  const { nodes } = around(doc, whole);
  return Object.keys(nodes).length === Object.keys(left.nodes).length && Object.values(nodes).every((n) => left.nodes[n.id] && PLACE.every((key) => same(n[key], left.nodes[n.id]![key])));
}

/** The step back from a batch that took `before` to `after`, with what its ops need to keep others' moves (UndoOp). */
export function keepingPlace(before: Doc, after: Doc, { inverse, whole }: { inverse: Op[]; whole: Op[] }): Inverse {
  const kept = (op: Op) => {
    if (op.type !== "set" || op.props.parentId === undefined) return false;
    const [was, now] = [before.nodes[op.id], after.nodes[op.id]];
    return !!was && !!now && sameMatrix(worldMatrix(before, was), worldMatrix(after, now));
  };
  const set = new Set(inverse.map((op) => (op.type === "create" ? op.node.id : op.id)));
  const resized = new Set(inverse.flatMap((op) => (op.type === "set" && (op.props.width ?? op.props.height) !== undefined ? [op.id] : [])));
  const known = new Map<string, Fitted>();
  const fitted = (group: SceneNode | undefined) => {
    if (group?.type !== "group") return undefined;
    const [at, old] = [worldMatrix(after, group), before.nodes[group.id]];
    const layers = childrenOf(after, group.id).map((n): [string, Matrix] => [n.id, worldMatrix(after, n)]);
    // Fitted to its one layer left, it moves as that layer does: whether someone moves the one or the other can't be told.
    const alone = layers.length === 1 && old && !sameMatrix(at, worldMatrix(before, old));
    if (!known.has(group.id)) known.set(group.id, { at, layers: alone ? [] : layers });
    return known.get(group.id);
  };
  const ops = inverse.map((op): UndoOp => {
    const id = op.type === "create" ? op.node.id : op.id;
    const [was, now] = [before.nodes[id], after.nodes[id]];
    if (!was || op.type === "delete") return op;
    if (kept(op)) return { ...op, keepPlace: true };
    if (op.origin || (op.type === "set" && op.at)) return op;
    if (op.type === "set" && op.props.x === undefined && op.props.y === undefined) return op;
    const group = resized.has(was.parentId ?? "") ? undefined : fitted(after.nodes[was.parentId ?? ""]);
    const self = resized.has(id) ? undefined : fitted(now);
    // An auto layout around the group may have moved it all: taken to be as far as it moved a layer the batch left alone.
    const still = group && childrenOf(after, was.parentId).find((n) => before.nodes[n.id] && subtree(after, n.id).every((m) => !set.has(m.id)));
    const by = still ? multiply(worldMatrix(after, still), invert(worldMatrix(before, before.nodes[still.id]!))) : IDENTITY;
    return group || self ? { ...op, from: { was, parent: multiply(by, parentMatrix(before, was)), group, self } } : op;
  });
  return { ops, whole: whole.map((op) => (kept(op) ? { ...op, keepPlace: true } : op)), left: around(after, whole) };
}

/** Matrix arithmetic may take the long way back to a stored coordinate. Keep the original bit for bit. */
function stored(value: number, original: number | undefined) {
  return original !== undefined && same(value, original) ? original : value;
}

/** `op` with the x and y that put its layer back where it was on screen, or as far from there as someone has moved its group since. */
function putBack(doc: Doc, op: Exclude<Op, { type: "delete" }>, { was, parent, group, self }: NonNullable<UndoOp["from"]>): Op {
  const node: SceneNode = op.type === "create" ? op.node : { ...was, parentId: (doc.nodes[op.id] ?? was).parentId, ...op.props };
  // The step itself brings its group back, with the places its layers had in it.
  if (node.parentId && !doc.nodes[node.parentId]) return op;
  let world = multiply(parent, localMatrix(node));
  const moved = (id: string, at: Matrix) => multiply(worldMatrix(doc, doc.nodes[id]!), invert(at));
  // One that has left the group says nothing of where the group is.
  const layersOf = (id: string, { layers }: Fitted) => layers.flatMap(([layer, at]) => (doc.nodes[layer]?.parentId === id ? [moved(layer, at)] : []));
  if (group && node.parentId) {
    const layers = layersOf(node.parentId, group);
    const by = [IDENTITY, moved(node.parentId, group.at)].find((m) => layers.some((other) => sameMatrix(m, other))) ?? layers[0] ?? IDENTITY;
    world = multiply(by, world);
  }
  const now = doc.nodes[node.id];
  // A layer of it stands where it did, so the group is taken to have only been fitted to the others.
  if (self && now && layersOf(node.id, self).some((m) => sameMatrix(m, IDENTITY))) world = multiply(world, multiply(invert(self.at), worldMatrix(doc, now)));
  const placed = placementIn(doc, node, node.parentId, world);
  const x = stored(placed.x, node.x);
  const y = stored(placed.y, node.y);
  if (op.type === "create") return { ...op, node: { ...node, x, y } };
  return { ...op, ...(op.at && now && { at: { x: now.x, y: now.y } }), props: { ...op.props, ...(op.props.x !== undefined && { x }), ...(op.props.y !== undefined && { y }) } };
}

/** `step` as it runs on `doc`: each op marked keepPlace with the x, y and rotation that keep its layer in place, and each `from` with where that is by now. */
function placed(doc: Doc, step: Inverse): Op[] {
  const batch = asLeft(doc, step) ? step.whole : step.ops;
  if (!batch.some((op) => op.keepPlace || op.from)) return batch;
  // All steps of a fit check the geometry at the start of the batch.
  const layout = layoutMarks(doc);
  let current = doc;
  return batch.map((op) => {
    const { keepPlace, from, ...rest } = op;
    let run: Op = rest;
    const node = run.type === "set" ? current.nodes[run.id] : undefined;
    if (keepPlace && node && run.type === "set") {
      const parent = current.nodes[run.props.parentId ?? ""];
      const origin = parent?.type === "group" ? parent.fit?.origin ?? { x: 0, y: 0 } : undefined;
      const place = placementIn(current, node, run.props.parentId ?? null);
      const x = stored(place.x, run.props.x ?? node.x);
      const y = stored(place.y, run.props.y ?? node.y);
      const rotation = stored(place.rotation, run.props.rotation ?? node.rotation);
      run = { ...run, origin, props: { ...run.props, x, y, rotation } };
    }
    if (from && (run.type === "create" || (node && run.type === "set"))) run = putBack(doc, run, from);
    current = apply(current, [run], layout).doc;
    return run;
  });
}

interface Step {
  doc: Doc;
  history: History;
  /** The ops that ran, for sending to peers. */
  ops: Op[];
}

export function undo(doc: Doc, history: History): Step | undefined {
  const marked = history.undo.at(-1);
  if (!marked) return undefined;
  const batch = placed(doc, marked);
  const result = transact(doc, batch);
  const inverse = keepingPlace(doc, result.doc, result);
  return { doc: result.doc, ops: batch, history: { undo: history.undo.slice(0, -1), redo: [...history.redo, inverse] } };
}

export function redo(doc: Doc, history: History): Step | undefined {
  const marked = history.redo.at(-1);
  if (!marked) return undefined;
  const batch = placed(doc, marked);
  const result = transact(doc, batch);
  const inverse = keepingPlace(doc, result.doc, result);
  return { doc: result.doc, ops: batch, history: { undo: [...history.undo, inverse], redo: history.redo.slice(0, -1) } };
}
