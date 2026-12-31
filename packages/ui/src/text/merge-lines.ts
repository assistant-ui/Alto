// Two changes to one text put together line by line (IDE's files, on its page and in its backend): the well-known
// three-way merge, on hunksOf.
import { hunksOf } from "./line-hunks";

/** `base`'s lines from `from` to `to`, and what they became. An empty range is lines added there. */
type Change = { from: number; to: number; lines: string[] };
const changes = (base: string[], next: string[]): Change[] => hunksOf(base, next).map((h) => ({ from: h.from, to: h.to, lines: next.slice(h.fromB, h.toB) }));

/** Whether both change the same lines, or add lines at the same place. Lines next to each other are not the same. */
const meet = (a: Change, b: Change) => (a.from < b.to && b.from < a.to) || (a.from === a.to && b.from === b.to && a.from === b.from);
const alike = (a: Change, b: Change) => a.from === b.from && a.to === b.to && a.lines.length === b.lines.length && a.lines.every((line, i) => line === b.lines[i]);

/**
 * `mine` and `theirs`, each changed from `base`, in one text. Where both changed the same lines, `mine` is what stands and
 * `clash` says so: their change to those lines isn't in it. The same change on both sides is made once. `both`: there
 * theirs stands, and right below it the lines `mine` put in.
 */
export function mergeLines(base: string, mine: string, theirs: string, both = false): { text: string; clash: boolean } {
  if (theirs === base || theirs === mine) return { text: mine, clash: false };
  if (mine === base) return { text: theirs, clash: false };
  const lines = base.split("\n");
  let ours = changes(lines, mine.split("\n"));
  let clash = false;
  let rest = changes(lines, theirs.split("\n"));
  const beside: Change[] = [];
  if (both)
    ours = ours.filter((own) => {
      const met = rest.filter((change) => meet(own, change) && !alike(own, change));
      if (!met.length) return true;
      clash = true;
      // What only this one changed goes, theirs or not: its new lines have it.
      for (let i = own.from; i < own.to; i++) if (!met.some((change) => change.from <= i && i < change.to)) beside.push({ from: i, to: i + 1, lines: [] });
      const end = Math.max(own.to, ...met.map((change) => change.to));
      if (own.lines.some((line) => line.trim())) beside.push({ from: end, to: end, lines: own.lines });
      return false;
    });
  rest = rest.filter((change) => {
    const met = ours.filter((own) => meet(own, change));
    clash ||= met.some((own) => !alike(own, change));
    return !met.length;
  });
  const out: string[] = [];
  let at = 0;
  // Lines added where the other side's change begins come before it. At one place: theirs, the lines beside them, then what was added after those.
  for (const change of [...rest, ...beside, ...ours].sort((a, b) => a.from - b.from || a.to - b.to)) {
    for (; at < change.from; at++) out.push(lines[at]!);
    for (const line of change.lines) out.push(line);
    at = change.to;
  }
  for (; at < lines.length; at++) out.push(lines[at]!);
  return { text: out.join("\n"), clash };
}
