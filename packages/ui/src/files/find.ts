// Find by name, the one way the Files app's search and the shell's quick open (⌘K) match a file: its name contains
// what was typed, with case, accents, kinds of space and wide letters not counting. A file is found by its name as it
// shows too, with its app's ending ("Saturday route.canvas"). Names only, never what's in a file.

/** Lowercase, without accents ("Café" → "cafe"), each character in its plain form ("Ｑ３" → "q3", a no-break space → a space), and spaces in a row as one. A line's end stays. */
const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/ +/g, " ").trim().toLowerCase().replaceAll("ς", "σ");

const wordChar = /[\p{L}\p{N}]/u;

/**
 * How well `name` matches `query`: 0 when it starts with it, 1 when a word in it does ("plan" in "Q3 plan"), 2 when it's
 * elsewhere in it; undefined when it isn't in it. `ending`: what is shown after the name (".canvas"). A query that runs on
 * into it matches as its start does; one that begins with it, or with it less its dot, comes after every match of a name (3).
 */
export function nameMatch(name: string, query: string, ending = ""): number | undefined {
  return rank(fold(name), fold(query), ending);
}

function rank(n: string, q: string, ending = ""): number | undefined {
  const at = n.indexOf(q);
  if (at < 0) {
    const from = ending ? (n + fold(ending)).indexOf(q, Math.max(0, n.length - q.length + 1)) : -1;
    // Not from the middle of the ending, or a letter would find every file of an app.
    if (from < 0 || from > n.length + 1) return undefined;
    return from >= n.length ? 3 : from === 0 ? 0 : wordChar.test(n[from - 1]!) ? 2 : 1;
  }
  if (at === 0) return 0;
  for (let i = at; i >= 0; i = n.indexOf(q, i + 1)) if (!wordChar.test(n[i - 1]!)) return 1;
  return 2;
}

/** The items whose name has `query` in it, best match first, one called just that before all (its name's first line: what else finds it is on others); equal ones keep their order. All of them for an empty query. `ending`: what an item shows after its name (nameMatch). */
export function findByName<T>(items: readonly T[], query: string, name: (item: T) => string, ending?: (item: T) => string | undefined): T[] {
  const q = fold(query);
  if (!q) return [...items];
  const matches: T[][] = [[], [], [], [], []];
  for (const item of items) {
    const n = fold(name(item));
    const at = n.split("\n", 1)[0] === q ? -1 : rank(n, q, ending?.(item));
    if (at !== undefined) matches[at + 1]!.push(item);
  }
  return matches.flat();
}
