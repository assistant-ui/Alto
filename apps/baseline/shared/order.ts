/** A page sends the last move it saw (null for none), and an id for this move. */
export type Move = { saw: string | null; move: string };
export const above = (notes: { id: number }[], id: number) => notes[notes.findIndex((n) => n.id === id) + 1]?.id ?? null;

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
