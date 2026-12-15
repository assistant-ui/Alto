// Find by name, the one way the Files app's search and the shell's quick open (⌘K) match a file: its name contains
// what was typed, with case and accents not counting. Names only, never what's in a file.

/** Lowercase, without accents ("Café" → "cafe"), so either is found by typing the other. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const wordChar = /[\p{L}\p{N}]/u;

/**
 * How well `name` matches `query`: 0 when it starts with it, 1 when a word in it does ("plan" in "Q3 plan"), 2 when it's
 * elsewhere in it; undefined when it isn't in it.
 */
export function nameMatch(name: string, query: string): number | undefined {
  const n = fold(name);
  const q = fold(query.trim());
  const at = n.indexOf(q);
  if (at < 0) return undefined;
  if (at === 0) return 0;
  for (let i = at; i >= 0; i = n.indexOf(q, i + 1)) if (!wordChar.test(n[i - 1]!)) return 1;
  return 2;
}

/** The items whose name has `query` in it, best match first; equal ones keep their order. All of them for an empty query. */
export function findByName<T>(items: readonly T[], query: string, name: (item: T) => string): T[] {
  if (!query.trim()) return [...items];
  return items
    .map((item) => ({ item, rank: nameMatch(name(item), query) }))
    .filter((m): m is { item: T; rank: number } => m.rank !== undefined)
    .sort((a, b) => a.rank - b.rank)
    .map((m) => m.item);
}
