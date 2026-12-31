import type { Block, Doc, Edit } from "../shared/doc";
import { deletedLines, type Restore } from "./table-ids";

export type Step = { list: Block[]; under: EventTarget } | { block: Block; above: string[] } | { id: string; restore: Restore };

/** Consecutive deletes go back one at a time. Any other edit ends the run. */
export function afterEdit(steps: Step[], blocks: Block[], edit: Edit): Step[] {
  const previous = steps[0] && "list" in steps[0] ? [] : steps;
  const removed = edit.remove?.[0];
  if (removed) {
    const i = blocks.findIndex((b) => b.id === removed && b.text !== "");
    if (blocks[i]) return [...previous, { block: blocks[i], above: blocks.slice(0, i).map((b) => b.id) }];
  }
  const table = edit.put?.[0];
  const restore = table?.rows && deletedLines.get(table.rows);
  return restore ? [...previous, { id: table.id, restore }] : [];
}

/** Make the inverse against the document as it is now. Someone else's edits stay. */
export function undoEdit(step: Step, blocks: Doc["blocks"]): Edit | undefined {
  if ("list" in step) {
    const from = step.list.filter((b) => JSON.stringify(blocks[b.id]) === JSON.stringify(b));
    if (from.length) return { remove: from.map((b) => b.id), from };
  } else if ("block" in step) {
    const { block, above } = step;
    if (!blocks[block.id]) return { put: [block], place: [{ id: block.id, after: above.findLast((id) => blocks[id]) ?? null }] };
  } else {
    const now = blocks[step.id];
    const rows = now?.rows && step.restore(now.rows);
    if (rows) return { put: [{ ...now, rows }], from: [now] };
  }
}
