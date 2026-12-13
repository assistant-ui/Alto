// A stretch of a text found again in the text as someone else changed it (Markdown's selection, Slides' typing and
// selection): by its own words and the unchanged text around it.

/** How much unchanged text on each side of a stretch finds it again: the most that is still there. */
const CONTEXT = [40, 20, 10, 5];

/**
 * Where `part` is in `text`, when it is there exactly once; else -1. A stretch found again has to be once in the text
 * it came from too: text that was twice there and is once now only because the other one changed is the other one.
 */
function once(text: string, part: string) {
  const at = text.indexOf(part);
  return at >= 0 && text.indexOf(part, at + 1) < 0 ? at : -1;
}

/**
 * Where `start`–`end` of `was` begins in `now`: the stretch with up to CONTEXT characters on each side, once in both
 * texts. Undefined when it isn't (it changed, or the text around it did).
 */
export function findAgain(was: string, now: string, start: number, end: number): number | undefined {
  for (const k of CONTEXT) {
    const before = was.slice(Math.max(0, start - k), start);
    const around = before + was.slice(start, end) + was.slice(end, end + k);
    const at = once(now, around);
    if (at >= 0 && once(was, around) >= 0) return at + before.length;
  }
  return undefined;
}
