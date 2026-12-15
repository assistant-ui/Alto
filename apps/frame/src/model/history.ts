import { apply } from "./apply";
import { placementIn } from "./commands";
import { worldMatrix } from "./geometry";
import type { Doc, Op } from "./types";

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

/** `inverse` (of a batch that took `before` to `after`) with each move to another parent that kept its layer in place marked so. */
export function keepingPlace(before: Doc, after: Doc, inverse: Op[]): UndoOp[] {
  return inverse.map((op) => {
    if (op.type !== "set" || op.props.parentId === undefined) return op;
    const [was, now] = [before.nodes[op.id], after.nodes[op.id]];
    if (!was || !now) return op;
    const [a, b] = [worldMatrix(before, was), worldMatrix(after, now)];
    return a.every((v, i) => Math.abs(v - (b[i] as number)) < 1e-6) ? { ...op, keepPlace: true } : op;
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
