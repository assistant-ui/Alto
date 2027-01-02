// How the page lays one person's typing and others' changes together: typing over a deck that moved (rebase),
// and, where the typing won over someone's lines, just those lines (lineRanges, conflicts) and putting them back (restore).
import { hunksOf, lineHunks, type Hunk } from "alto-ui/line-hunks";
import { joinsOther } from "alto-ui/lay";
import { mergeLines } from "alto-ui/merge-lines";
import { kept, rebase as rebaseText, stretch } from "alto-ui/rebase";
import { openAtEnd, split } from "../shared/deck";

/**
 * The typing in the slide it was typed in, where the slides' texts are the same as before in another order. Undefined where
 * they aren't, or the typing isn't all within one slide, or another slide has the same text as that one, or the other
 * slides wouldn't stay as they are: a code block opened in it, and not closed yet, takes in all that come after.
 */
export function inMoved(was: string, mine: string, now: string) {
  const [before, after] = [split(was), split(now)];
  const texts = (slides: typeof before) => slides.map((s) => s.text);
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((text, i) => text === b[i]);
  if (same(texts(before), texts(after)) || !same(texts(before).sort(), texts(after).sort())) return undefined;
  const start = (deck: string, s: (typeof before)[number]) => deck.indexOf(s.text, s.from);
  /** Where a slide ends, with the blanks after its text but for the blank line its break needs. */
  const last = (deck: string, s: (typeof before)[number]) => (s.to === deck.length ? s.to : s.from + deck.slice(s.from, s.to).replace(/\n[ \t]*\n$/, "").length);
  let { from, to } = stretch(was, mine);
  const slide = before.findLast((s) => s.text && start(was, s) <= from);
  if (!slide || before.filter((s) => s.text === slide.text).length > 1) return undefined;
  const at = start(was, slide);
  const ends = last(was, slide);
  const more = mine.length - was.length;
  // What was put in after the slide may as well begin earlier, where the letters before it are the ones it ends with.
  while (from === to && from > ends && mine[from - 1] === mine[from - 1 + more]) from = --to;
  if (to > ends) return undefined;
  const end = Math.max(at + slide.text.length, to);
  const place = after.findIndex((s) => s.text === slide.text);
  const there = start(now, after[place]!);
  const had = now.startsWith(was.slice(at, end), there) ? Math.min(there + end - at, last(now, after[place]!)) : there + slide.text.length;
  const text = now.slice(0, there) + mine.slice(at, end + more) + now.slice(had);
  const [others, read] = [texts(after), texts(split(text))];
  others.splice(place, 1);
  read.splice(place, read.length - others.length);
  if (!same(read, others)) return undefined;
  return { text, lost: undefined, move: (i: number) => (i >= at && i <= end + more ? there + i - at : kept(mine, text, i, i)![0]) };
}

/**
 * Merge separate runs of lines so a change between two edits stays and a shared change goes in once. On the same
 * line two people may still have changed different words. Where even those clash, or the typing goes on in a word that is another by now, both lines stay, the typing below; the typing wins where that would make other slides.
 * Where slides only changed places, the typing goes along with its own.
 */
export function rebase(was: string, mine: string, now: string) {
  const moved = inMoved(was, mine, now);
  if (moved) return moved;
  const { text, clash } = mergeLines(was, mine, now);
  if (clash && !joinsOther(was, mine, now)) {
    const typed = rebaseText(was, mine, now);
    if (!typed.lost) return typed;
  }
  if (clash) {
    const both = mergeLines(was, mine, now, true).text;
    if (split(both).length === Math.max(split(text).length, split(now).length)) return { text: both, lost: undefined, move: undefined };
  }
  // The selection through a change of whole lines goes by `kept` (alto-ui/rebase).
  return { text, lost: clash, move: undefined };
}

/** The words of a slide, each once, to tell which slide it became. */
const words = (slide: string) => {
  const lower = slide.normalize("NFC").toLowerCase().replaceAll("ς", "σ");
  return new Set(lower.match(/[\p{L}\p{M}\p{N}]+/gu));
};

const sharedWords = (a: Set<string>, b: Set<string>) => [...a].filter((word) => b.has(word)).length;

/** Where a slide removed in one hunk reappears in another. A copy that stayed put is outside the hunks. */
function movedTo(was: string[], now: string[], at: number, hunks: Hunk[]): number | undefined {
  const text = was[at]!;
  const had = words(text);
  let best: number | undefined;
  let most = 0;
  for (const h of hunks) {
    for (let i = h.fromB; i < h.toB; i++) {
      if (now[i] === text) return i;
      const candidate = words(now[i]!);
      const shared = sharedWords(candidate, had);
      // Keep most of the old words and at least half the new ones. An edit to another slide can share a heading.
      if (shared * 2 <= had.size || shared * 2 < candidate.size || shared < most) continue;
      if (was.slice(h.from, h.to).some((other) => sharedWords(words(other), candidate) >= shared)) continue;
      best = shared > most ? i : undefined;
      most = shared;
    }
  }
  return best;
}

/**
 * Where the slide at `at` in `was` went in `now`. A move can be a removal and an insertion in separate hunks, so
 * follow the text anywhere if it's unique in both decks. Tell duplicates apart by their place among the slides that
 * stayed. For edits, prefer the most words in common, breaking ties by distance from the old position within the
 * hunk. For deletions, take the next slide or, at the end, the last one left.
 */
export function slideAfter(was: string[], now: string[], at: number): number {
  const shown = was[at]!;
  const exact = now.indexOf(shown);
  if (exact >= 0 && now.lastIndexOf(shown) === exact && was.indexOf(shown) === was.lastIndexOf(shown)) return exact;

  let shift = 0;
  const hunks = hunksOf(was, now);
  for (const h of hunks) {
    if (h.from > at) break;
    if (h.to > at) {
      if (h.fromB === h.toB) return movedTo(was, now, at, hunks) ?? Math.max(0, Math.min(h.fromB, now.length - 1));
      const had = words(shown);
      const place = h.fromB + (at - h.from);
      let best = h.fromB;
      let most = 0;
      for (let i = h.fromB; i < h.toB; i++) {
        const shared = sharedWords(words(now[i]!), had);
        if (shared > most || (shared === most && Math.abs(i - place) < Math.abs(best - place))) {
          best = i;
          most = shared;
        }
      }
      return best;
    }
    shift += h.toB - h.fromB - (h.to - h.from);
  }
  return at + shift;
}

/** Whether the caret's slide went away. For a move, map the caret within its slide and update `range` in place. */
export function slideGone(was: string, now: string, caret: number, range?: [number, number]) {
  const [before, after] = [split(was), split(now)];
  const at = before.findLastIndex((s) => s.from <= caret);
  const texts = before.map((s) => s.text);
  const next = after.map((s) => s.text);
  const hunks = hunksOf(texts, next);
  if (!hunks.some((h) => h.from <= at && at < h.to && h.fromB === h.toB)) return false;
  const to = movedTo(texts, next, at, hunks);
  if (to === undefined) return true;
  if (range) {
    const [old, slide] = [before[at]!, after[to]!];
    const offset = Math.max(0, Math.min(old.text.length, caret - was.indexOf(old.text, old.from)));
    range[0] = range[1] = now.indexOf(slide.text, slide.from) + kept(old.text, slide.text, offset, offset)![0];
  }
  return false;
}

/** Whether slides of `was` are inside another one in `now`: a code block somebody is typing takes in those after it, up to the next fence, until they close it. */
export const swallowed = (was: string[], now: string[]) =>
  now.some(
    (slide) =>
      !was.includes(slide) &&
      was.some((text) => {
        const above = text && !now.includes(text) ? slide.slice(0, Math.max(0, slide.indexOf(text))) : "";
        if (!above.trimEnd().endsWith("\n---") || !openAtEnd(above)) return false;
        // If the block closes within the old slide's text, that fence was there before the typing.
        return openAtEnd(slide) || !openAtEnd(above + text);
      }),
  );

/** A stretch of the deck the page's base has (start to end), kept up to date as the base moves (shiftRanges). */
export type Range = { from: number; to: number };
/** Whether a hunk's stretch from `from` to `to` meets a range: overlaps it, or, either empty, touches it. */
const meets = (from: number, to: number, r: Range) => (from < r.to && r.from < to) || ((from === to || r.from === r.to) && from <= r.to && r.from <= to);

/** Just the lines that changed from `was` to `now` and the merge replaced, before the person types any more. */
export function lineRanges(was: string, now: string, merged: string): Range[] {
  const replaced = lineHunks(now, merged);
  return lineHunks(was, now)
    .map((h) => ({ from: h.fromB, to: h.toB }))
    .filter((r) => replaced.some((h) => meets(h.from, h.to, r)));
}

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
