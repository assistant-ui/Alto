/** The notes right above and below one on the wall, null at its top and its foot. */
export type Between = { above: number | null; below: number | null };
export const between = (notes: { id: number }[], id: number): Between => {
  const at = notes.findIndex((n) => n.id === id);
  return { above: notes[at + 1]?.id ?? null, below: notes[at - 1]?.id ?? null };
};
/** Whether somebody moved a note since it was between `saw`. With one of the two beside it still, only the other came, went or moved. */
export const movedSince = (notes: { id: number }[], id: number, saw?: Between): boolean => {
  const now = between(notes, id);
  return !!saw && now.above !== saw.above && now.below !== saw.below;
};

/**
 * The notes with one moved, for the file and for the page before the file answers. They are kept from the foot of the wall
 * up, so a new one, last, is at its top. `under`: the note this one goes right after on the wall, or null for the top.
 */
export function place<T extends { id: number }>(notes: T[], id: number, under: number | null): T[] {
  const note = notes.find((n) => n.id === id);
  const rest = notes.filter((n) => n.id !== id);
  const at = under === null ? rest.length : rest.findIndex((n) => n.id === under);
  return note && at >= 0 ? [...rest.slice(0, at), note, ...rest.slice(at)] : notes;
}
