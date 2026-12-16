// One person's typing laid over someone else's change to the same text (Slides' deck, a Markdown document): where
// each changed it (stretch), and both changes in one text where they touch different parts (rebase).
import { findAgain } from "./find-again";

/** Where `b` differs from `a`, as one stretch: from `from` in both, to `to` in `a` and `toB` in `b`. */
export function stretch(a: string, b: string) {
  const n = Math.min(a.length, b.length);
  let from = 0;
  while (from < n && a[from] === b[from]) from++;
  let end = 0;
  while (end < n - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { from, to: a.length - end, toB: b.length - end };
}

/**
 * The person's typing (`mine`, over `base`) laid over the file as it is now (`theirs`, which someone else changed since
 * `base`): both changes, when they touch different parts of the text, on one side of the typing or both. Where they
 * overlap, the person's typing wins, as it is what they see (`lost`: their change isn't in it, so the page says so).
 * `move` takes an offset in `mine` to the merged text, for the caret: exactly within the typing, else by the stretch
 * that changed.
 */
export function rebase(base: string, mine: string, theirs: string): { text: string; move: (offset: number) => number; lost?: boolean } {
  const m = stretch(base, mine);
  const merged = (text: string, at = m.from) => {
    const d = stretch(mine, text);
    return { text, move: (i: number) => (i >= m.from && i <= m.toB ? at + i - m.from : i >= d.to ? i + d.toB - d.to : Math.min(i, d.toB)) };
  };
  if (theirs === base || mine === base) return merged(theirs === base ? mine : theirs);
  // The same change on both sides (this page's own save read back before it answered): once, not twice.
  if (theirs === mine) return merged(mine);
  const t = stretch(base, theirs);
  if (m.to <= t.from) return merged(mine.slice(0, m.toB) + base.slice(m.to, t.from) + theirs.slice(t.from));
  if (t.to <= m.from) return merged(theirs.slice(0, t.toB) + base.slice(t.to, m.from) + mine.slice(m.from), t.toB + m.from - t.to);
  // Their changes on both sides of the typing: find what the person changed, with the text around it, once in theirs.
  const at = findAgain(base, theirs, m.from, m.to);
  if (at !== undefined) return merged(theirs.slice(0, at) + mine.slice(m.from, m.toB) + theirs.slice(at + m.to - m.from), at);
  return { ...merged(mine), lost: true };
}
