// Where one text differs from another in whole lines, as character offsets in both (Slides' replaced lines and putting
// them back), or as line numbers (mergeLines): the `diff` package's line diff, its runs of removed and added lines joined into one hunk each.
import { diffArrays } from "diff";

/** Where `b` differs from `a` in whole lines: `a`'s from `from` to `to` became `b`'s from `fromB` to `toB`, in characters (lineHunks) or lines (hunksOf). */
export type Hunk = { from: number; to: number; fromB: number; toB: number };

/**
 * The most lines added and removed together the diff looks for (about 30 ms on 1,000 lines all changed, 0.5 s on 3,000
 * without it); past it, what lies between the lines both texts start and end with is one hunk.
 */
const MAX_EDIT = 1000;

/** `text`'s lines, each with its line break. */
const linesOf = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** Whether `lines` from `from` to `to` reads the same moved `by` lines (back when negative): each line it gives up is one it takes in. */
function slides(lines: string[], from: number, to: number, by: number) {
  for (let k = 0; k < Math.abs(by); k++) if (by < 0 ? lines[from - 1 - k] !== lines[to - 1 - k] : lines[from + k] !== lines[to + k]) return false;
  return true;
}

/**
 * Where the lines `lb` differ from `la` (a longest common run of lines), in order. Of the diffs as short, one with
 * few hunks: a line cleared ("alpha" to "") between blank lines is one hunk, not a line removed and a blank line added a
 * line on, which is how the diff alone can match them. So a hunk all added or all removed that reads the same moved over
 * the unchanged lines to its neighbour joins it.
 */
export function hunksOf(la: string[], lb: string[]): Hunk[] {
  const hunks: Hunk[] = [];
  let [i, j] = [0, 0];
  const parts = diffArrays(la, lb, { maxEditLength: MAX_EDIT });
  if (!parts) {
    let head = 0;
    while (head < la.length && head < lb.length && la[head] === lb[head]) head++;
    let tail = 0;
    while (tail < la.length - head && tail < lb.length - head && la[la.length - 1 - tail] === lb[lb.length - 1 - tail]) tail++;
    hunks.push({ from: head, to: la.length - tail, fromB: head, toB: lb.length - tail });
  }
  for (const part of parts ?? []) {
    const n = part.value.length;
    if (!part.added && !part.removed) {
      [i, j] = [i + n, j + n];
      continue;
    }
    const g = { from: i, to: i, fromB: j, toB: j };
    if (part.added) g.toB = j += n;
    else g.to = i += n;
    const h = hunks.at(-1);
    const gap = h ? g.from - h.to : 0;
    if (h && !gap) [h.to, h.toB] = [g.to, g.toB];
    else if (h && g.fromB === g.toB && slides(la, g.from, g.to, -gap)) h.to = g.to - gap;
    else if (h && g.from === g.to && slides(lb, g.fromB, g.toB, -gap)) h.toB = g.toB - gap;
    else if (h && h.fromB === h.toB && slides(la, h.from, h.to, gap)) [h.from, h.to, h.fromB, h.toB] = [h.from + gap, g.to, g.fromB, g.toB];
    else if (h && h.from === h.to && slides(lb, h.fromB, h.toB, gap)) [h.from, h.to, h.fromB, h.toB] = [g.from, g.to, h.fromB + gap, g.toB];
    else hunks.push(g);
  }
  return hunks;
}

/** Where `b` differs from `a`, line by line or by what else `split` makes of them, in characters (hunksOf). */
export function lineHunks(a: string, b: string, split: (text: string) => string[] = linesOf): Hunk[] {
  const la = split(a);
  const lb = split(b);
  const offsets = (lines: string[]) => {
    const at = [0];
    for (const line of lines) at.push(at.at(-1)! + line.length);
    return at;
  };
  const [oa, ob] = [offsets(la), offsets(lb)];
  return hunksOf(la, lb).map((h) => ({ from: oa[h.from]!, to: oa[h.to]!, fromB: ob[h.fromB]!, toB: ob[h.toB]! }));
}

/**
 * `typed` in a file that was `base`, with the file's line ends: a textarea makes each \r\n a \n. In a file with both, lines
 * that weren't changed keep theirs, and those changed together all end as the first of them did.
 */
export function withEnds(base: string, typed: string) {
  if (!base.includes("\r\n")) return typed;
  if (!/(?<!\r)\n/.test(base)) return typed.replaceAll("\n", "\r\n");
  const [was, now] = [linesOf(base), linesOf(typed)];
  let at = 0;
  let out: string[] = [];
  for (const { from, to, fromB, toB } of hunksOf(was.map((line) => line.replace("\r\n", "\n")), now)) {
    const crlf = was.slice(0, Math.max(to > from ? from + 1 : from, 1)).findLast((line) => line.endsWith("\n"))?.endsWith("\r\n");
    out = out.concat(was.slice(at, from), now.slice(fromB, toB).map((line) => (crlf ? line.replace("\n", "\r\n") : line)));
    at = to;
  }
  return out.concat(was.slice(at)).join("");
}
