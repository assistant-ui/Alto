/**
 * What Undo (alto-ui/flag) takes back of the assistant's changes still marked, given in the order they were made: those of
 * the newest answer. `earlier`: others are marked too, and stay.
 */
export function lastAnswer<T>(marked: readonly T[], turnOf: (change: T) => string): { last: T[]; earlier: boolean } {
  const turn = marked.length ? turnOf(marked.at(-1)!) : undefined;
  const last = marked.filter((change) => turnOf(change) === turn);
  return { last, earlier: last.length < marked.length };
}
