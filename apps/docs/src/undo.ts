import { MARKS, type Block, type Doc, type Edit } from "../shared/doc";
import { gapAfter, gapOf } from "alto-ui/gap";
import { laidTables, sameIds, tableOf, type Table } from "alto-ui/tables";

export type Step = { list: Block[] } | { block: Block; before: string[] } | { table: Block; before: Block } | { was: Block; is: Block; line?: string } | { swapped: [string, string] } | { split: Block; rest: Block };

/** What a block is besides its words. */
const look = (b?: Block) => b && JSON.stringify([b.type, !!b.checked, MARKS.filter((mark) => b.marks?.includes(mark))]);

/** What Undo takes back of an edit made in `blocks`: a delete, a move, a table's row or column added, moved or deleted, a tick, a "/" pick, a change of kind or style, or a block added or split. Typing has its own steps (alto-ui/own-undo). */
export function stepOf(blocks: Block[], edit: Edit): Step | undefined {
  const removed = edit.remove?.[0];
  if (removed) {
    const block = blocks.find((b) => b.id === removed);
    if (block) return { block, before: blocks.map((b) => b.id) };
  }
  // Redo lists the halves in document order. Someone may have moved the new one before the original.
  const [first, second, more] = edit.put ?? [];
  const [put, line] = second && edit.from?.[0]?.id === second.id ? [second, first] : [first, second];
  // A move is two neighbors changing places: diff places the one that was first after the other.
  const placed = edit.place?.[0];
  if (placed?.after && !put) {
    const i = blocks.findIndex((b) => b.id === placed.id);
    if (blocks[i + 1]?.id === placed.after) return { swapped: [placed.id, placed.after] };
  }
  const was = put && blocks.find((b) => b.id === put.id);
  if (put?.rows && was?.rows && !sameIds(put.ids, was.ids)) return { table: put, before: was };
  if (!was) return put && { list: edit.put! };
  if (look(was) === look(put)) return line && { split: put, rest: line };
  // A "/" menu pick takes the "/…" with it. A divider or a table put last also brings a line to go on in.
  const picked = !!was.text?.startsWith("/") && !put.text;
  const other = picked ? more || (line && blocks.some((b) => b.id === line.id)) : line || edit.place?.length || was.text !== put.text;
  return other ? undefined : { was, is: put, line: line?.id };
}

/** Make the inverse against the document as it is now. Someone else's edits stay. `text`: what a split block says again. */
export function undoEdit(step: Step, { blocks, order }: Doc, text?: string): Edit | undefined {
  if ("list" in step) {
    const from = step.list.filter((b) => JSON.stringify(blocks[b.id]) === JSON.stringify(b));
    if (from.length) return { remove: from.map((b) => b.id), from };
  } else if ("block" in step) {
    const { block, before } = step;
    if (!blocks[block.id]) return { put: [block], place: [{ id: block.id, ...gapOf(before, block.id, order) }] };
  } else if ("swapped" in step) {
    // Only while the two still stand as the move left them: one that somebody else moved or took away stays so.
    const [first, second] = step.swapped;
    const i = order.indexOf(second);
    if (i >= 0 && order[i + 1] === first) return { place: [{ id: first, after: order[i - 1] ?? null }] };
  } else if ("split" in step) {
    // Only while what Enter moved down is as it was: else its words would stand twice.
    const { split, rest } = step;
    const [now, next] = [blocks[split.id], blocks[rest.id]];
    if (now?.text !== undefined && JSON.stringify(next) === JSON.stringify(rest)) return { put: [{ ...now, text: text ?? now.text }], remove: [rest.id], from: [now, next!] };
  } else if ("is" in step) {
    const { was, is, line } = step;
    const now = blocks[is.id];
    if (!matches(now, is)) return;
    // The line a pick brought goes too, unless it has been used since.
    const added = line ? blocks[line] : undefined;
    const unused = added?.type === "paragraph" && !added.text && !added.marks ? [added] : [];
    return { put: [{ ...now, type: was.type, checked: was.checked, marks: was.marks }], remove: unused.map((b) => b.id), from: [now, ...unused] };
  } else {
    // A row or column is the same one wherever it is by now: only what the step did with it is taken back, and one somebody wrote in since stays.
    const now = blocks[step.table.id];
    if (!now?.rows) return;
    const [is, was, there] = [step.table, step.before, now].map(({ rows, ids }) => tableOf(rows!, ids)) as [Table, Table, Table];
    const { rows, ids } = laidTables(is, was, there).table;
    if (!sameIds(ids, there.ids)) return { put: [{ ...now, rows, ids }], from: [now] };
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

/** `edit`, which puts blocks back, with each after the nearest above it that is still there. `before`: the order as it was with them. */
export function placeRestored(edit: Edit, before: string[], { order }: Doc): Edit {
  // A pasted item can follow another one coming back in the same edit.
  const here = order.concat((edit.place ?? []).map(({ id }) => id));
  return { ...edit, place: edit.place?.map(({ id, after }) => ({ id, ...gapAfter({ after }, before, here) })) };
}
