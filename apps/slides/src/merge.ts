// How the page lays one person's typing and others' changes together (main.tsx): the caret and selection through someone
// else's change (kept), typing over a deck that moved (rebase, holds), and, where the typing won over someone's lines,
// just those lines (lineRanges, conflicts) and putting them back (restore).
import { beginAt, findAgain } from "appos-ui/find-again";
import { lineHunks } from "appos-ui/line-hunks";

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
 * Where a selection in `was` is in `now`, which someone else changed: outside what changed, with the text around it;
 * inside, found again by the text it had and around it (findAgain). Not found once, a caret closes up where the change
 * ends, and a selection is undefined: put anywhere, typing over it would replace the wrong text or none.
 */
export function kept(was: string, now: string, start: number, end: number): [number, number] | undefined {
  const changed = stretch(was, now);
  // Text put in right at a selection's start (or after a start it shares: "- Limes" before a selected "- Beans") goes
  // before it, not into it; a caret stays before such text.
  const d = start < end && start < changed.from ? beginAt(was, now, changed, start) : changed;
  const before = start < end && d.to === d.from && start === d.from;
  const outside = (i: number) => (i <= d.from && !(before && i === start) ? i : i >= d.to ? i + d.toB - d.to : undefined);
  const [from, to] = [outside(start), outside(end)];
  // A change within the selection (one save putting lines on both sides of it) would stretch it over that change:
  // the selected text found again, untouched, is where it went.
  const found = from === undefined || to === undefined || (d.from < end && d.to > start) ? findAgain(was, now, start, end) : undefined;
  if (found !== undefined) return [found, found + end - start];
  if (from !== undefined && to !== undefined) return [from, to];
  if (start < end) return undefined;
  const at = Math.min(start, d.toB);
  return [at, at];
}

/**
 * The person's typing (`mine`, over `base`) laid over the file as it is now (`theirs`, which someone else changed since
 * `base`): both changes, when they touch different parts of the deck, on one side of the typing or both. Where they
 * overlap, the person's typing wins, as it is what they see (`lost`: their change isn't in it; the save says so, and the
 * deck keeps their version). `move` takes an offset in `mine` to the merged deck, for the caret: exactly within the
 * typing, else by the stretch that changed.
 */
export function rebase(base: string, mine: string, theirs: string): { text: string; move: (offset: number) => number; lost?: boolean } {
  const m = stretch(base, mine);
  const merged = (text: string, at = m.from) => {
    const d = stretch(mine, text);
    return { text, move: (i: number) => (i >= m.from && i <= m.toB ? at + i - m.from : i >= d.to ? i + d.toB - d.to : Math.min(i, d.toB)) };
  };
  if (theirs === base || mine === base) return merged(theirs === base ? mine : theirs);
  const t = stretch(base, theirs);
  if (m.to <= t.from) return merged(mine.slice(0, m.toB) + base.slice(m.to, t.from) + theirs.slice(t.from));
  if (t.to <= m.from) return merged(theirs.slice(0, t.toB) + base.slice(t.to, m.from) + mine.slice(m.from), t.toB + m.from - t.to);
  // Their changes on both sides of the typing: find what the person changed, with the text around it, once in theirs.
  const at = findAgain(base, theirs, m.from, m.to);
  if (at !== undefined) return merged(theirs.slice(0, at) + mine.slice(m.from, m.toB) + theirs.slice(at + m.to - m.from), at);
  return { ...merged(mine), lost: true };
}

/**
 * Whether `now`, a newer deck, holds a save of `sent` (typed over `was`) whose answer never came (lost with a restart):
 * it does when what changed from `sent` to `now` keeps clear of the typing, and it doesn't when what changed from `was`
 * does. When neither tells, it does: typing kept once is safer than typing laid in twice.
 */
export function holds(was: string, sent: string, now: string): boolean {
  const m = stretch(was, sent);
  const apart = (d: { from: number; to: number }, from: number, to: number) => d.to <= from || d.from >= to;
  return apart(stretch(sent, now), m.from, m.toB) || !apart(stretch(was, now), m.from, m.to);
}

/** A stretch of the deck the page's base has (start to end), kept up to date as the base moves (shiftRanges). */
export type Range = { from: number; to: number };
/** Whether a hunk's stretch from `from` to `to` meets a range: overlaps it, or, either empty, touches it. */
const meets = (from: number, to: number, r: Range) => (from < r.to && r.from < to) || ((from === to || r.from === r.to) && from <= r.to && r.from <= to);

/** The lines of `now` that changed from `was` (someone else's, which the person's typing replaced), as ranges in `now`. */
export const lineRanges = (was: string, now: string): Range[] => lineHunks(was, now).map((h) => ({ from: h.fromB, to: h.toB }));

/**
 * `ranges`, in `was`, moved to where their text is in `now`: past a change before them, and stretched over one that
 * changed their lines. In place, so a save holding them sees them move.
 */
export function shiftRanges(ranges: Range[], was: string, now: string) {
  if (!ranges.length || was === now) return;
  const hunks = lineHunks(was, now);
  const at = (i: number, start: boolean) => {
    let shift = 0;
    for (const h of hunks) {
      if (h.to <= i && !(start && h.from === h.to && h.from === i)) shift += h.toB - h.fromB - (h.to - h.from);
      else if (h.from < i) return start ? h.fromB : h.toB;
      else break;
    }
    return i + shift;
  };
  for (const r of ranges) [r.from, r.to] = [at(r.from, true), at(r.to, false)];
}

/**
 * What a save of `value` over `base` replaced of others' lines (`ranges`, in `base`): each stretch of `base` whose lines
 * the typing changed where it meets a range, with the typing's text there (`text`). None: the typing left their lines be.
 */
export function conflicts(base: string, value: string, ranges: Range[]): { from: number; to: number; text: string }[] {
  if (!ranges.length) return [];
  return lineHunks(base, value)
    .filter((h) => ranges.some((r) => meets(h.from, h.to, r)))
    .map((h) => ({ from: h.from, to: h.to, text: value.slice(h.fromB, h.toB) }));
}

/**
 * `replaced`'s lines that `won` took over (each stretch where they differ) put back into `deck`, where `deck` still has
 * them as `won` had them: the deck with them back, and where in `deck` each went (`ranges`, what the putting back
 * replaces in turn). Undefined when someone changed any of those lines since: then they can't go back on their own.
 */
export function restore(won: string, replaced: string, deck: string): { text: string; ranges: Range[] } | undefined {
  const back = lineHunks(won, replaced);
  const since = lineHunks(won, deck);
  if (!back.length) return undefined;
  const placed: { from: number; to: number; text: string }[] = [];
  for (const h of back) {
    if (since.some((s) => meets(s.from, s.to, h))) return undefined;
    const shift = since.filter((s) => s.to <= h.from).reduce((sum, s) => sum + s.toB - s.fromB - (s.to - s.from), 0);
    placed.push({ from: h.from + shift, to: h.to + shift, text: replaced.slice(h.fromB, h.toB) });
  }
  let text = deck;
  for (const p of [...placed].reverse()) text = text.slice(0, p.from) + p.text + text.slice(p.to);
  return { text, ranges: placed.map((p) => ({ from: p.from, to: p.to })) };
}
