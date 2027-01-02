import { BLOCKS, MARKS, withoutIds, type Block, type Doc, type Edit } from "../shared/doc";
import { sawLastMove, sawMove } from "alto-ui/as-seen";
import { MoveHistory, type MoveStep } from "alto-ui/lay-blocks";
import { gapAfter, gapOf } from "alto-ui/gap";
import { laidTables, sameIds, tableOf, type Table } from "alto-ui/tables";

export type Step = { list: Block[] } | { block: Block; before: string[] } | { table: Block; before: Block } | { was: Block; is: Block; line?: string } | { move: MoveStep; before: string[] } | { split: Block; rest: Block };

/** What a block is besides its words. */
const look = (b?: Block) => b && JSON.stringify([b.type, !!b.checked, MARKS.filter((mark) => b.marks?.includes(mark))]);

/** What Undo takes back of an edit made in `blocks`: a delete, a move, a table's row or column added, moved or deleted, a tick, a "/" pick, a change of kind or style, or a block added or split. Typing has its own steps (alto-ui/own-undo). */
export function stepOf(blocks: Block[], edit: Edit, moves = new MoveHistory()): Step | undefined {
  const removed = edit.remove?.[0];
  if (removed) {
    const block = blocks.find((b) => b.id === removed);
    if (block) return { block, before: blocks.map((b) => b.id) };
  }
  // Redo lists the halves in document order. Someone may have moved the new one before the original.
  const [first, second, more] = edit.put ?? [];
  const [put, line] = second && edit.from?.[0]?.id === second.id ? [second, first] : [first, second];
  const placed = edit.place?.[0];
  if (placed?.move && !put) return { move: moves.step(placed), before: blocks.map((b) => b.id) };
  const was = put && blocks.find((b) => b.id === put.id);
  if (put?.rows && was?.rows && !sameIds(put.ids, was.ids)) return { table: put, before: was };
  if (!was) return put && { list: edit.put! };
  if (look(was) === look(put)) return line && { split: put, rest: line };
  // A "/" menu pick takes the "/…" with it. A divider or a table put last also brings a line to go on in.
  const picked = !!was.text?.startsWith("/") && !put.text;
  const other = picked ? more || (line && blocks.some((b) => b.id === line.id)) : line || edit.place?.length || was.text !== put.text;
  return other ? undefined : { was, is: put, line: line?.id };
}

/** The file normalizes defaults and supplies table ids. Only changes to what the person added keep it from Undo. */
const unchanged = (now: Block | undefined, added: Block) => !!now && BLOCKS.same(withoutIds(now), withoutIds(added));

/** Make the inverse against the document as it is now. Someone else's edits stay. `text`: what a split block says again. */
export function undoEdit(step: Step, { blocks, order }: Doc, text?: string, moves = new MoveHistory()): Edit | undefined {
  if ("list" in step) {
    const from = step.list.filter((b) => unchanged(blocks[b.id], b));
    if (from.length) return { remove: from.map((b) => b.id), from };
  } else if ("block" in step) {
    const { block, before } = step;
    if (!blocks[block.id]) return { put: [block], place: [{ id: block.id, ...gapOf(before, block.id, order) }] };
  } else if ("move" in step) {
    const { move, before } = step;
    if (!blocks[move.id]) return;
    const place = moves.back(move, sawMove(blocks[move.id]), gapOf(before, move.id, order).after);
    if (place) return { place: [place] };
  } else if ("split" in step) {
    // Only while what Enter moved down is as it was: else its words would stand twice.
    const { split, rest } = step;
    const [now, next] = [blocks[split.id], blocks[rest.id]];
    if (now?.text !== undefined && unchanged(next, rest)) return { put: [{ ...now, text: text ?? now.text }], remove: [rest.id], from: [now, next!] };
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
    const { rows, ids } = laidTables(is, was, there);
    if (!sameIds(ids, there.ids)) return { put: [{ ...now, rows, ids }], from: [now] };
  }
}

/** Words can merge with later typing. Replaying a table change needs the same cells in the same places. */
const matches = (now: Block | undefined, was: Block) =>
  look(now) === look(was) && JSON.stringify(now?.rows) === JSON.stringify(was.rows);

/** Whether `edit`, which Undo or Redo made before, still fits: what somebody else has changed, moved or taken away since stays so. */
export function fits({ put, place = [], from }: Edit, { blocks }: Doc): boolean {
  if (from?.some((b) => !matches(blocks[b.id], b))) return false;
  return place.every((placement) => {
    const { id } = placement;
    if (put?.some((b) => b.id === id)) return !blocks[id];
    return blocks[id] && sawLastMove(blocks[id], placement);
  });
}

/** `edit`, which puts blocks back, with each after the nearest above it that is still there. `before`: the order as it was with them. */
export function placeRestored(edit: Edit, before: string[], { order }: Doc): Edit {
  // A pasted item can follow another one coming back in the same edit.
  const here = order.concat((edit.place ?? []).map(({ id }) => id));
  return { ...edit, place: edit.place?.map(({ after, ...move }) => ({ ...move, ...gapAfter({ after }, before, here) })) };
}
