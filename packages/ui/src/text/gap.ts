// Somebody took away the block a person writes in, or the ones they picked. What that person types next is theirs alone:
// it goes in a new block where the old one was, never into a neighbour's words. An editor keeps the place (Gap) while the
// caret is still where the removal left it, and fills it as the next words come in (gapKey).
import { composing } from "../input/keys";
import type { Placement } from "./lay-blocks";

/** The block a gap is after; null: at the top. */
export type Gap = { after: string | null };

/** Where the block `id` was, in the blocks `now`: after the nearest of those before it that is still there. */
export function gapOf(was: readonly string[], id: string, now: readonly string[]): Gap {
  return { after: was.slice(0, Math.max(was.indexOf(id), 0)).findLast((one) => now.includes(one)) ?? null };
}

/** The gap once the blocks `was` became `now`: the block it is after may have gone, too. */
export const gapAfter = (gap: Gap, was: readonly string[], now: readonly string[]): Gap => (gap.after === null || now.includes(gap.after) ? gap : gapOf(was, gap.after, now));

/** Undo and Redo place blocks in document order. A block can follow one restored earlier in the same step. */
export function placeStep(was: readonly string[], now: readonly string[], places: readonly Omit<Placement, "after">[]): Placement[] {
  const here = [...now];
  return places.map((place) => {
    const gap = gapOf(was, place.id, here);
    // A move can't bring back a block somebody else deleted.
    if (!place.move) here.push(place.id);
    return { ...place, ...gap };
  });
}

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
