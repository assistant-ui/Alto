// Somebody took away the block a person writes in, or the ones they picked. What that person types next is theirs alone:
// it goes in a new block where the old one was, never into a neighbour's words. An editor keeps the place (Gap) while the
// caret is still where the removal left it, and fills it as the next words come in (gapKey).
import { composing } from "../input/keys";

/** The block a gap is after; null: at the top. */
export type Gap = { after: string | null };

/** Where the block `id` was, in the blocks `now`: after the nearest of those before it that is still there. */
export function gapOf(was: readonly string[], id: string, now: readonly string[]): Gap {
  return { after: was.slice(0, Math.max(was.indexOf(id), 0)).findLast((one) => now.includes(one)) ?? null };
}

/** The gap once the blocks `was` became `now`: the block it is after may have gone, too. */
export const gapAfter = (gap: Gap, was: readonly string[], now: readonly string[]): Gap => (gap.after === null || now.includes(gap.after) ? gap : gapOf(was, gap.after, now));

/** Which place in `now` a block that fills the gap takes. */
export const gapIndex = ({ after }: Gap, now: readonly string[]): number => (after === null ? 0 : now.indexOf(after) + 1);

/**
 * What a key or a paste does at a gap. "fill": words come in, by a key, an input method's first one or the clipboard.
 * "nothing": it would delete, and the words beside the gap aren't theirs. Undefined: it is about something else.
 */
export function gapKey(e: KeyboardEvent | ClipboardEvent): "fill" | "nothing" | undefined {
  if (!("key" in e)) return "fill";
  // AltGr, which types letters too, is Ctrl and Alt on Windows.
  if (e.metaKey || (e.ctrlKey && !e.getModifierState("AltGraph"))) return undefined;
  if (e.key === "Backspace" || e.key === "Delete") return "nothing";
  return e.key.length === 1 || composing(e) ? "fill" : undefined;
}

/** Where a table's cell was whose row, or `column`, somebody took out with the caret in it. */
export type CellGap = { r: number; c: number; column: boolean };
export const cellGap = (was: string[][], now: string[][], { r, c }: { r: number; c: number }): CellGap => ({ r, c, column: now.length === was.length && (now[0]?.length ?? 0) < (was[0]?.length ?? 0) });
/** The table with an empty row or column there for what is typed next, and the cell that takes it. */
export function fillCell(rows: string[][], { r, c, column }: CellGap): { rows: string[][]; r: number; c: number } {
  const wide = rows[0]?.length ?? 0;
  if (column) return { rows: rows.map((row) => row.toSpliced(c, 0, "")), r: Math.min(r, rows.length - 1), c: Math.min(c, wide) };
  return { rows: rows.toSpliced(r, 0, Array.from({ length: wide }, () => "")), r: Math.min(r, rows.length), c: Math.min(c, wide - 1) };
}
