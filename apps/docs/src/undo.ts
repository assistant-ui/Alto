import type { Block, Doc, Edit } from "../shared/doc";
import { deletedLines, type Restore } from "alto-ui/table-ids";

export type Step = { list: Block[]; under: EventTarget } | { block: Block; above: string[] } | { id: string; restore: Restore } | { was: Block; is: Block };

/** What a block is besides its words. */
const look = (b: Block) => JSON.stringify([b.type, !!b.checked, b.marks ?? []]);

/** Consecutive deletes, ticks and changes of kind or style go back one at a time. Any other edit ends the run. */
export function afterEdit(steps: Step[], blocks: Block[], edit: Edit): Step[] {
  const previous = steps[0] && "list" in steps[0] ? [] : steps;
  const removed = edit.remove?.[0];
  if (removed) {
    const i = blocks.findIndex((b) => b.id === removed);
    if (blocks[i]) return [...previous, { block: blocks[i], above: blocks.slice(0, i).map((b) => b.id) }];
  }
  const put = edit.put?.[0];
  const restore = put?.rows && deletedLines.get(put.rows);
  if (restore) return [...previous, { id: put.id, restore }];
  const was = put && blocks.find((b) => b.id === put.id);
  const restyled = was && edit.put!.length === 1 && !edit.place?.length && was.text === put.text && look(was) !== look(put);
  return restyled ? [...previous, { was, is: put }] : [];
}

/** Make the inverse against the document as it is now. Someone else's edits stay. */
export function undoEdit(step: Step, blocks: Doc["blocks"]): Edit | undefined {
  if ("list" in step) {
    const from = step.list.filter((b) => JSON.stringify(blocks[b.id]) === JSON.stringify(b));
    if (from.length) return { remove: from.map((b) => b.id), from };
  } else if ("block" in step) {
    const { block, above } = step;
    if (!blocks[block.id]) return { put: [block], place: [{ id: block.id, after: above.findLast((id) => blocks[id]) ?? null }] };
  } else if ("is" in step) {
    const { was, is } = step;
    const now = blocks[is.id];
    if (now && look(now) === look(is)) return { put: [{ ...now, type: was.type, checked: was.checked, marks: was.marks }], from: [now] };
  } else {
    const now = blocks[step.id];
    const rows = now?.rows && step.restore(now.rows);
    if (rows) return { put: [{ ...now, rows }], from: [now] };
  }
}
