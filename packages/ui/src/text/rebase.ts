// One person's typing laid over someone else's change to the same text (Slides' deck, a Markdown document): where
// each changed it (stretch), where the caret or a selection is after it (kept), and both changes in one text where they
// touch different parts (rebase).
import { diffArrays } from "diff";
import { beginAt, findAgain, once } from "./find-again";
import { hunksOf, lineHunks } from "./line-hunks";
import { mergeLines } from "./merge-lines";
import { stillIn } from "./still-in";

/** Where `b` differs from `a`, two texts or two lists, as one stretch: from `from` in both, to `to` in `a` and `toB` in `b`. */
export function stretch(a: ArrayLike<string>, b: ArrayLike<string>) {
  const n = Math.min(a.length, b.length);
  let from = 0;
  while (from < n && a[from] === b[from]) from++;
  let end = 0;
  while (end < n - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { from, to: a.length - end, toB: b.length - end };
}

/**
 * Where a selection in `was` is in `now`, which someone else changed: in its line, wherever that stands now; a caret by whole lines
 * (byLines), but at the text's end it stays before what is added there; else outside what changed, with the text around it;
 * inside, found again by the text it had and around it (findAgain). Not found once, a caret closes up where the change
 * ends, and a selection is undefined: put anywhere, typing over it would replace the wrong text or none.
 */
export function kept(was: string, now: string, start: number, end: number): [number, number] | undefined {
  const inLine = sameLine(was, now, start, end) ?? (start === end && end < was.length ? byLines(was, now, start) : undefined);
  if (typeof inLine === "number") return [inLine, inLine + end - start];
  const changed = stretch(was, now);
  // Text put in right at a selection's start (or after a start it shares: "- Limes" before a selected "- Beans") goes
  // before it, not into it; a caret stays before such text.
  const d = start < end && start < changed.from ? beginAt(was, now, changed, start) : changed;
  if (end <= d.from) return [start, end];
  if (start >= d.to) {
    const shift = d.toB - d.to;
    return [start + shift, end + shift];
  }
  // Both endpoints can survive even when someone replaced every word between them.
  const found = findAgain(was, now, start, end);
  if (found !== undefined) return [found, found + end - start];
  if (start < end) return undefined;
  return [d.toB, d.toB];
}

/** Where a place in `was` is in `now`: with its line, in a line that changed with its word, in a word that changed with its letter. */
function through(was: string, now: string, i: number) {
  // The last line ends as the others do, or it would be another line once one comes after it.
  let [a, b, at, start] = [`${was}\n`, `${now}\n`, i, 0];
  for (const split of [undefined, wordsOf, (word: string) => word.split("")]) {
    // What changed right where the place is comes after the word that ends there. Where none does, the place is in it, or after it.
    const h = lineHunks(a, b, split).findLast((h) => h.from < at || (h.from === at && !a[at - 1]?.trim()));
    // Not past the end, where the last line went.
    if (!h || at >= h.to) return Math.min(start + at + (h ? h.toB - h.to : 0), now.length);
    [a, b, at, start] = [a.slice(h.from, h.to), b.slice(h.fromB, h.toB), at - h.from, start + h.fromB];
  }
  return Math.min(start + Math.min(at, b.length), now.length);
}

/** Where `from` to `to` of `was` begins in `now`, when it is within one line, which stands once in each, whole. Its letters may stand in other lines too. */
function sameLine(was: string, now: string, from: number, to: number): number | undefined {
  const start = from && was.lastIndexOf("\n", from - 1) + 1;
  const end = was.indexOf("\n", from);
  const line = `\n${was.slice(start, end < 0 ? was.length : end)}\n`;
  if (!line.trim() || to > start + line.length - 2) return undefined;
  const at = once(`\n${now}\n`, line);
  return at >= 0 && once(`\n${was}\n`, line) >= 0 ? at + from - start : undefined;
}

// Up to the last line that changed: of lines alike, those after it are the same ones.
function changedLines(was: string, now: string) {
  const end = `${was}\n`.indexOf("\n", stretch(was, now).to) + 1;
  return lineHunks(`${was}\n`.slice(0, end), `${now}\n`.slice(0, end + now.length - was.length));
}

/**
 * Where a caret in `was` is in `now` by whole lines: in its line, or where that was taken out, at the start of the line there now.
 * By letters "- beta\n" taken out before "- gamma" is "beta\n- " as well, and the caret would go in among that line's words.
 * Returns the hunk where the caller needs to place it by letters. At a selection's end, inserted lines stay outside.
 */
export function byLines(was: string, now: string, at: number, hunks = changedLines(was, now), selectionEnd = false) {
  const h = hunks.findLast((h) => h.from <= at && (!selectionEnd || h.from < at || h.to > at));
  if (!h) return at;
  const by = h.toB - h.to;
  if (at >= h.to) return at + by;
  if (h.fromB < h.toB || selectionEnd) return h;
  // Which of two lines alike was taken out can't be told: not the caret's.
  const line = `\n${was}`.lastIndexOf("\n", at);
  if (`\n${was}\n`.slice(line, h.to + 1) === `\n${now}\n`.slice(line + by, h.toB + 1)) return at + by;
  const moved = sameLine(was, now, at, at);
  if (moved !== undefined) return moved;
  // The letters around the caret can match by chance. Follow a moved line only if it kept most of its words.
  if (hunks.some((part) => part.from === part.to)) {
    const found = findAgain(was, now, at, at);
    if (found !== undefined && hunks.some((part) => part.from === part.to && part.fromB <= found && found < part.toB)) {
      const lineWords = (text: string, start: number) => {
        const end = text.indexOf("\n", start);
        return wordsOf(text.slice(start, end < 0 ? text.length : end)).filter((word) => /[\p{L}\p{M}\p{N}_]/u.test(word));
      };
      const words = lineWords(was, line);
      const there = lineWords(now, found && now.lastIndexOf("\n", found - 1) + 1);
      if (words.filter(stillIn(words, there)).length * 2 > words.length) return found;
    }
  }
  return Math.min(h.toB, now.length);
}

/** `typed`'s change of `base` (`d`), where it is within one line, put in that line of `now` (sameLine), at `at`. */
function inSameLine(base: string, typed: string, now: string, d: ReturnType<typeof stretch>) {
  // Lines put in between two others go with the one above, as after Enter at its end; where that is gone, with the one below.
  const above = d.from === d.to && typed[d.toB - 1] === "\n" && base[d.from - 1] === "\n" ? [{ from: d.from - 1, to: d.to - 1, toB: d.toB - 1 }] : [];
  for (const one of [...above, d]) {
    const at = sameLine(base, now, one.from, one.to);
    if (at !== undefined) return { text: now.slice(0, at) + typed.slice(one.from, one.toB) + now.slice(at + one.to - one.from), at, d: one };
  }
  return undefined;
}

type Rebased = { lost?: undefined; text: string; move: (offset: number) => number; lines?: true } | { lost: true };

/**
 * The person's typing (`mine`, over `base`) laid over the file as it is now (`theirs`, which someone else changed since
 * `base`): both changes, letter by letter, or where that can't, line by line (mergeLines). Where the lines clash too
 * there is no text with both (`lost`): the caller says whose stays, or asks (alto-ui/lay keeps both).
 * `move` takes an offset in `mine` to the merged text, for the caret: letter by letter exactly within the typing, else
 * by the stretch that changed; line by line as `through` does.
 */
export function rebase(base: string, mine: string, theirs: string): Rebased {
  const m = stretch(base, mine);
  const merged = (text: string, at = m.from, { from, toB } = m): Rebased => {
    const d = stretch(mine, text);
    return { text, move: (i: number) => (i >= from && i <= toB ? at + i - from : i >= d.to ? i + d.toB - d.to : Math.min(i, d.toB)) };
  };
  if (theirs === base || mine === base) return merged(theirs === base ? mine : theirs);
  // The same change on both sides (this page's own save read back before it answered): once, not twice.
  if (theirs === mine) return merged(mine);
  const t = stretch(base, theirs);
  // Typed in a line the other left whole, wherever it stands now: it goes in that line.
  const mineIn = inSameLine(base, mine, theirs, m);
  if (mineIn) return merged(mineIn.text, mineIn.at, mineIn.d);
  const theirsIn = inSameLine(base, theirs, mine, t);
  if (theirsIn) {
    const { text, at, d } = theirsIn;
    const [end, by] = [at + d.to - d.from, d.toB - d.to];
    return { text, move: (i) => (i <= at ? i : Math.max(at, i >= end ? i + by : Math.min(i, end + by))) };
  }
  // What they did letter by letter: with more than one change of theirs, right before and after the typing, say, the stretch says too little.
  // `added`: only where they took nothing out, as letters that happen to be the same in what they took out and put in would cut their words.
  const between = (added: boolean) => {
    const hunks = hunksOf(base.slice(t.from, t.to).split(""), theirs.slice(t.from, t.toB).split("")).map((h) => ({ from: h.from + t.from, to: h.to + t.from, by: h.toB - h.fromB - (h.to - h.from) }));
    if (added && hunks.some((h) => h.to > h.from)) return undefined;
    if (!hunks.every((h) => h.to < m.from || h.from > m.to || (h.from === h.to && (h.from === m.from || h.from === m.to)))) return undefined;
    // What they put right where the typing is goes after it; before what it replaces.
    const by = hunks.reduce((sum, h) => (h.from < m.from || (h.from === m.from && m.to > m.from) ? sum + h.by : sum), 0);
    return merged(theirs.slice(0, m.from + by) + mine.slice(m.from, m.toB) + theirs.slice(m.to + by), m.from + by);
  };
  const near = (m.to === t.from || t.to === m.from) && t.to > t.from && t.toB > t.from ? between(true) : undefined;
  if (near) return near;
  if (m.to <= t.from) return merged(mine.slice(0, m.toB) + base.slice(m.to, t.from) + theirs.slice(t.from));
  if (t.to <= m.from) return merged(theirs.slice(0, t.toB) + base.slice(t.to, m.from) + mine.slice(m.from), t.toB + m.from - t.to);
  // Their changes on both sides of the typing: find what the person changed, with the text around it, once in theirs.
  const at = findAgain(base, theirs, m.from, m.to);
  if (at !== undefined) return merged(theirs.slice(0, at) + mine.slice(m.from, m.toB) + theirs.slice(at + m.to - m.from), at);
  const both = between(false);
  if (both) return both;
  // Typed in two places, with theirs in between: line by line both still stand.
  const lines = mergeLines(base, mine, theirs);
  return lines.clash ? { lost: true } : { text: lines.text, move: (i) => through(mine, lines.text, i), lines: true };
}

/** A letter of a language written without spaces: a word of its own, or a whole sentence would count as one. */
const ALONE = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}";
const WORD = new RegExp(`(?:(?![${ALONE}])[\\p{L}\\p{M}\\p{N}_])+|[^]`, "gu");
/** `text`'s words, and each sign and space between them. */
export const wordsOf = (text: string) => text.match(WORD) ?? [];
/** The most words taken out and put in that a hunk is looked at for: past it, all of it is changed. */
const MAX_WORDS = 1000;
/**
 * How many letters were taken out and put in from `a` to `b`: of the words that changed whole, and of these only what
 * changed in them ("plan" to "plans": 9, and 1).
 */
function apart(a: string, b: string): [whole: number, within: number] {
  let [whole, within] = [0, 0];
  for (const h of lineHunks(a, b)) {
    const [out, put] = [a.slice(h.from, h.to), b.slice(h.fromB, h.toB)];
    let [was, now] = ["", ""];
    const add = () => {
      const { from, to, toB } = stretch(was, now);
      whole += was.length + now.length;
      within += to - from + toB - from;
      was = now = "";
    };
    for (const part of diffArrays(wordsOf(out), wordsOf(put), { maxEditLength: MAX_WORDS }) ?? [{ removed: true, value: [out] }, { added: true, value: [put] }]) {
      if (part.removed) was += part.value.join("");
      else if (part.added) now += part.value.join("");
      else add();
    }
    add();
  }
  return [whole, within];
}

/**
 * Whether `now`, a newer text, holds a save of `sent` (changed from `was`) whose answer never came. It does when everything
 * since keeps clear of the words it put in, or when most of the change, what it put in as well as what it took out, shows in
 * `now`, so that `now` is that much nearer to `sent` than to `was`. By whole words, as two words share letters by chance,
 * and by what changed within them, as somebody else may have written in the same word. A text alone can't always tell:
 * somebody may have made the same change, or taken this one back since. In doubt it doesn't, and the change is laid in
 * again: words that stand there twice can be seen and taken out, words that are gone can't. A file that can say which saves
 * it took is asked instead (Slides' `saves`).
 */
export function holds(was: string, sent: string, now: string): boolean {
  if (sent === now) return true;
  const mine = stretch(was, sent);
  const put = !!sent.slice(mine.from, mine.toB).trim();
  // Emptied by somebody, with or without it: its words aren't there.
  if (put && !now.trim()) return false;
  // What was put in may as well begin earlier, where the letters are the same: a fourth "-" is any of the four.
  let { from } = mine;
  if (mine.to === from) while (from && sent[from - 1] === sent[from - 1 + mine.toB - mine.from]) from--;
  const since = stretch(sent, now);
  // Not from an empty text: there two may have begun alike.
  if (put && was.trim() && (since.to <= from || since.from >= mine.toB)) return true;
  const [change, before, after] = [apart(was, sent), apart(was, now), apart(sent, now)];
  return change.every((all, i) => (before[i]! - after[i]!) * 2 > all);
}
