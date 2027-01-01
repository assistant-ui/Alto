import { MARKS, type Block, type Doc, type Edit } from "../shared/doc";
import { gapAfter } from "alto-ui/gap";
import { deletedLines, type Restore } from "alto-ui/table-ids";

export type Step = { list: Block[] } | { block: Block; above: string[] } | { id: string; restore: Restore } | { was: Block; is: Block; line?: string } | { swapped: [string, string] };

/** What a block is besides its words. */
const look = (b?: Block) => b && JSON.stringify([b.type, !!b.checked, MARKS.filter((mark) => b.marks?.includes(mark))]);

/** What Undo takes back of an edit made in `blocks`: a delete, a move, a tick, a "/" pick or a change of kind or style. Typing has its own steps (alto-ui/own-undo). */
export function stepOf(blocks: Block[], edit: Edit): Step | undefined {
  const removed = edit.remove?.[0];
  if (removed) {
    const i = blocks.findIndex((b) => b.id === removed);
    if (blocks[i]) return { block: blocks[i], above: blocks.slice(0, i).map((b) => b.id) };
  }
  const put = edit.put?.[0];
  // A move is two neighbors changing places: diff places the one that was first after the other.
  const placed = edit.place?.[0];
  if (placed?.after && !put) {
    const i = blocks.findIndex((b) => b.id === placed.id);
    if (blocks[i + 1]?.id === placed.after) return { swapped: [placed.id, placed.after] };
  }
  const restore = put?.rows && deletedLines.get(put.rows);
  if (restore) return { id: put.id, restore };
  const was = put && blocks.find((b) => b.id === put.id);
  if (!was || look(was) === look(put)) return;
  // A "/" menu pick takes the "/…" with it. A divider or a table put last also brings a line to go on in.
  const picked = !!was.text?.startsWith("/") && !put.text;
  const [, line, more] = edit.put!;
  const other = picked ? more || (line && blocks.some((b) => b.id === line.id)) : line || edit.place?.length || was.text !== put.text;
  return other ? undefined : { was, is: put, line: line?.id };
}

/** Make the inverse against the document as it is now. Someone else's edits stay. */
export function undoEdit(step: Step, { blocks, order }: Doc): Edit | undefined {
  if ("list" in step) {
    const from = step.list.filter((b) => JSON.stringify(blocks[b.id]) === JSON.stringify(b));
    if (from.length) return { remove: from.map((b) => b.id), from };
  } else if ("block" in step) {
    const { block, above } = step;
    if (!blocks[block.id]) return { put: [block], place: [{ id: block.id, after: above.findLast((id) => blocks[id]) ?? null }] };
  } else if ("swapped" in step) {
    // Only while the two still stand as the move left them: one that somebody else moved or took away stays so.
    const [first, second] = step.swapped;
    const i = order.indexOf(second);
    if (i >= 0 && order[i + 1] === first) return { place: [{ id: first, after: order[i - 1] ?? null }] };
  } else if ("is" in step) {
    const { was, is, line } = step;
    const now = blocks[is.id];
    if (!matches(now, is)) return;
    // The line a pick brought goes too, unless it has been used since.
    const added = line ? blocks[line] : undefined;
    const unused = added?.type === "paragraph" && !added.text && !added.marks ? [added] : [];
    return { put: [{ ...now, type: was.type, checked: was.checked, marks: was.marks }], remove: unused.map((b) => b.id), from: [now, ...unused] };
  } else {
    const now = blocks[step.id];
    const rows = now?.rows && step.restore(now.rows);
    if (rows) return { put: [{ ...now, rows }], from: [now] };
  }
}

/** Words can merge with later typing. Replaying a table change needs the same cells in the same places. */
const matches = (now: Block | undefined, was: Block) =>
  look(now) === look(was) && JSON.stringify(now?.rows) === JSON.stringify(was.rows);

/** Whether `edit`, which Undo or Redo made before, still fits: what somebody else has changed, moved or taken away since stays so. */
export function fits({ put, place = [], from }: Edit, { blocks, order }: Doc): boolean {
  if (from?.some((b) => !matches(blocks[b.id], b))) return false;
  return place.every(({ id, after }) => {
    if (put?.some((b) => b.id === id)) return !blocks[id];
    const i = order.indexOf(id);
    return i >= 0 && order[i + 1] === after;
  });
}

/** The order before Undo or Redo removed blocks, kept only for the edit that puts them back. */
export const beforeRemoval = new WeakMap<Edit, string[]>();

export function placeRestored(edit: Edit, doc: Doc): Edit {
  if (!edit.place?.length) return edit;
  const before = beforeRemoval.get(edit);
  if (!before) return edit;
  // A pasted item can follow another one coming back in the same edit.
  const here = doc.order.concat(edit.place.map(({ id }) => id));
  return {
    ...edit,
    place: edit.place.map(({ id, after }) => ({ id, ...gapAfter({ after }, before, here) })),
  };
}
