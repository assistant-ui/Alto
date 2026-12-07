import { apply } from "./apply";
import type { Doc, Op } from "./types";

/** Most undo steps kept. */
export const HISTORY_LIMIT = 200;

/** Both stacks hold inverse op batches; the last entry runs next. */
export interface History {
  undo: Op[][];
  redo: Op[][];
}

export const emptyHistory: History = { undo: [], redo: [] };

/** Records the inverse of a committed batch and clears redo. */
export function record(history: History, inverse: Op[]): History {
  if (inverse.length === 0) return history;
  return { undo: [...history.undo, inverse].slice(-HISTORY_LIMIT), redo: [] };
}

export interface Step {
  doc: Doc;
  history: History;
  /** The ops that ran, for sending to peers. */
  ops: Op[];
}

export function undo(doc: Doc, history: History): Step | undefined {
  const batch = history.undo.at(-1);
  if (!batch) return undefined;
  const result = apply(doc, batch);
  return { doc: result.doc, ops: batch, history: { undo: history.undo.slice(0, -1), redo: [...history.redo, result.inverse] } };
}

export function redo(doc: Doc, history: History): Step | undefined {
  const batch = history.redo.at(-1);
  if (!batch) return undefined;
  const result = apply(doc, batch);
  return { doc: result.doc, ops: batch, history: { undo: [...history.undo, result.inverse], redo: history.redo.slice(0, -1) } };
}
