import { lay } from "alto-ui/lay";
import { apply, sawIn } from "./apply";
import { placementIn } from "./commands";
import { worldMatrix } from "./geometry";
import type { Doc, NodeProps, Op, SceneNode } from "./types";

/** Most undo steps kept. */
const HISTORY_LIMIT = 200;

/**
 * An op undo runs. `keepPlace`: it moves a layer back to the parent it had, and the move it undoes (Group, say) kept the
 * layer where it was on screen; undone, it keeps the layer where it is by then, so a move someone made since stays.
 */
type UndoOp = Op & { keepPlace?: true };

/** Both stacks hold inverse op batches; the last entry runs next. */
export interface History {
  undo: UndoOp[][];
  redo: UndoOp[][];
}

export const emptyHistory: History = { undo: [], redo: [] };

/** Records the inverse of a committed batch and clears redo. */
export function record(history: History, inverse: Op[]): History {
  if (inverse.length === 0) return history;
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
export function recordText(history: History, inverse: Op[], id: string, before: Doc, after: Doc): History {
  const last = history.undo.at(-1);
  const [was, now] = [before.nodes[id], after.nodes[id]];
  if (!was || !("content" in was) || (now && !("content" in now)) || !last?.some(writes(id))) return record(history, inverse);
  /** What this save changed besides the words, as it was: the step's own is older, and stays. */
  const older = setsOf(inverse);
  const first = setsOf(last);
  /** Emptied, the layer is gone, and the groups it was the last thing in: undone, they come back as they were at the step's start, the groups first, and it with its first words. */
  const back = now
    ? []
    : inverse.flatMap((op): UndoOp[] => {
        if (op.type !== "create" || op.node.id === id) return [];
        return [{ ...op, node: { ...op.node, ...first.get(op.node.id) } as SceneNode }];
      });
  const held = new Set(back.flatMap((op) => (op.type === "create" ? [op.node.id] : [])));
  const own = now ? undefined : inverse.find((op) => op.type === "create" && op.node.id === id);
  const step = last.flatMap((op): UndoOp[] => {
    if (!("id" in op) || op.id !== id) {
      if ("id" in op && held.has(op.id)) return [];
      if (op.type !== "set" || !older.has(op.id)) return [op];
      const props = older.get(op.id);
      older.delete(op.id);
      return [{ ...op, props: { ...props, ...op.props } }];
    }
    // Made in this edit, and gone with it: nothing to bring back.
    if (op.type === "delete") return !now ? [] : [op.saw === sawIn(was) ? { ...op, saw: sawIn(now) } : op];
    // Its place, where its frame gave it another, goes with its words: before them the layer isn't there yet.
    if (op.type !== "set" || op.was === undefined || typeof op.props.content !== "string") return op.type === "set" ? [] : [op];
    const props = { ...older.get(id), ...first.get(id), content: lay(op.was, was.content, op.props.content).text };
    if (!now) return own?.type === "create" ? [...back, { ...own, node: { ...own.node, ...props } as SceneNode }] : [op];
    return [{ ...op, props, was: now.content }];
  });
  older.delete(id);
  const more = inverse.filter((op) => op.type === "set" && older.has(op.id));
  return { undo: [...history.undo.slice(0, -1), [...step, ...more]], redo: [] };
}

/** Less than this is a rounding error: a group fitted to its layers and back. */
const SAME = 1e-6;
const same = (a: unknown, b: unknown) => Object.is(a, b) || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < SAME);

/** Whether the last step is the words of the text layer `id`. */
export const wroteLast = (history: History, id: string) => !!history.undo.at(-1)?.some(writes(id));

/**
 * `history` as an edit of the text layer `id` ends, written in several saves: without what its last step no longer changes on `doc`. `asBegun`: it
 * ended with the words it began with, and leaves none: the sizes in it only followed from them.
 */
export function settled(history: History, doc: Doc, id: string, asBegun: boolean): History {
  const last = history.undo.at(-1);
  if (!last) return history;
  const none = asBegun && wroteLast(history, id);
  const sets = setsOf(last);
  const step = last.filter((op) => {
    if (none) return false;
    const node = op.type === "set" ? (doc.nodes[op.id] as unknown as Record<string, unknown> | undefined) : undefined;
    if (op.type !== "set") return true;
    // On a layer that is gone it only says where that stood, for a step that brings it back.
    if (!node) return last.some((other) => other.type === "create" && other.node.id === op.id);
    return Object.entries(sets.get(op.id)!).some(([key, value]) => !same(node[key], value));
  });
  if (step.length && step.length === last.length) return history;
  return { ...history, undo: [...history.undo.slice(0, -1), ...(step.length ? [step] : [])] };
}

/** `inverse` (of a batch that took `before` to `after`) with each move to another parent that kept its layer in place marked so. */
export function keepingPlace(before: Doc, after: Doc, inverse: Op[]): UndoOp[] {
  return inverse.map((op) => {
    if (op.type !== "set" || op.props.parentId === undefined) return op;
    const [was, now] = [before.nodes[op.id], after.nodes[op.id]];
    if (!was || !now) return op;
    const [a, b] = [worldMatrix(before, was), worldMatrix(after, now)];
    return a.every((v, i) => same(v, b[i])) ? { ...op, keepPlace: true } : op;
  });
}

/** `batch` as it runs on `doc`: each op marked keepPlace with the x, y and rotation that keep its layer in place. */
function placed(doc: Doc, batch: UndoOp[]): Op[] {
  if (!batch.some((op) => op.keepPlace)) return batch;
  let current = doc;
  return batch.map((op) => {
    let run: Op = op;
    if (op.type === "set" && op.keepPlace) {
      const { keepPlace: _, ...rest } = op;
      const node = current.nodes[op.id];
      run = node ? { ...rest, props: { ...rest.props, ...placementIn(current, node, op.props.parentId ?? null) } } : rest;
    }
    current = apply(current, [run]).doc;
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
  const result = apply(doc, batch);
  const inverse = keepingPlace(doc, result.doc, result.inverse);
  return { doc: result.doc, ops: batch, history: { undo: history.undo.slice(0, -1), redo: [...history.redo, inverse] } };
}

export function redo(doc: Doc, history: History): Step | undefined {
  const marked = history.redo.at(-1);
  if (!marked) return undefined;
  const batch = placed(doc, marked);
  const result = apply(doc, batch);
  const inverse = keepingPlace(doc, result.doc, result.inverse);
  return { doc: result.doc, ops: batch, history: { undo: [...history.undo, inverse], redo: history.redo.slice(0, -1) } };
}
