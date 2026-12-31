// A stretch of a text found again in the text as someone else changed it (what a person types or has selected: alto-ui/rebase),
// by its own words and the unchanged text around it.

/**
 * How much unchanged text on each side of a stretch finds it again: the most that is still there. Down to one character
 * (someone else changed the lines right next to it): once in both texts still says it is the same stretch.
 */
const CONTEXT = [40, 20, 10, 5, 2, 1];

/**
 * Where `part` is in `text`, when it is there exactly once; else -1. A stretch found again has to be once in the text
 * it came from too: text that was twice there and is once now only because the other one changed is the other one.
 */
export function once(text: string, part: string) {
  const at = text.indexOf(part);
  return at >= 0 && text.indexOf(part, at + 1) < 0 ? at : -1;
}

/** Where one text differs from another, as one stretch: from `from` in both, to `to` in the first and `toB` in the second. */
export type Stretch = { from: number; to: number; toB: number };

/**
 * `d` (a change from `was` to `now`, found by their common start and end) begun at `at`, before where it was found, when
 * the texts allow it, else `d`. A line put in after a shared start ("- Limes\n" before "- Beans") is found after the
 * "- "; begun where a selection does, it goes before the selection instead of into it.
 */
export function beginAt(was: string, now: string, d: Stretch, at: number): Stretch {
  let { from, to, toB } = d;
  while (from > at) {
    const c = was[from - 1];
    // Moved back a character, the change takes `c` in and gives up its own last character: the same in both texts.
    if ((to > from ? was[to - 1] : c) !== (toB > from ? now[toB - 1] : c)) return d;
    from--;
    to--;
    toB--;
  }
  return { from, to, toB };
}

/**
 * Where `start`–`end` of `was` begins in `now`: the stretch with up to CONTEXT characters on each side, once in both
 * texts, else the stretch alone, once in both (someone else changed the characters right next to it on both sides).
 * Undefined when it isn't (it changed, or is there twice). A short context can be the same text in another place
 * ("€200/" moving from one line to the next as two currencies swap), so of the stretch's copies in `now` one whose text
 * around it agrees more with `was` wins; two that agree as much are undefined.
 */
export function findAgain(was: string, now: string, start: number, end: number): number | undefined {
  for (const k of CONTEXT) {
    const before = was.slice(Math.max(0, start - k), start);
    const around = before + was.slice(start, end) + was.slice(end, end + k);
    const at = once(now, around);
    if (at >= 0 && once(was, around) >= 0) return best(was, now, start, end, at + before.length);
  }
  const part = was.slice(start, end);
  const at = part ? once(now, part) : -1;
  return at >= 0 && once(was, part) >= 0 ? at : undefined;
}

/**
 * Of the copies of `start`–`end` of `was` in `now`, the one whose text around it agrees more with `was` (up to 200
 * characters a side): `found`, unless another does. Text both texts start or end with alike doesn't count: a copy where
 * the stretch was would win by it alone.
 */
function best(was: string, now: string, start: number, end: number, found: number): number | undefined {
  const part = was.slice(start, end);
  const n = Math.min(was.length, now.length);
  let pre = 0;
  while (pre < n && was[pre] === now[pre]) pre++;
  let suf = 0;
  while (suf < n - pre && was[was.length - 1 - suf] === now[now.length - 1 - suf]) suf++;
  const score = (at: number) => {
    let back = 0;
    while (back < 200 && start - back > 0 && at - back > 0 && was[start - back - 1] === now[at - back - 1] && !(start - back <= pre && at - back <= pre)) back++;
    const [a, b] = [end, at + part.length];
    let ahead = 0;
    while (ahead < 200 && a + ahead < was.length && b + ahead < now.length && was[a + ahead] === now[b + ahead] && !(a + ahead >= was.length - suf && b + ahead >= now.length - suf)) ahead++;
    return back + ahead;
  };
  let top = score(found);
  let pick = found;
  let tied = false;
  for (let at = now.indexOf(part); at >= 0; at = at < now.length ? now.indexOf(part, at + 1) : -1) {
    if (at === found) continue;
    const s = score(at);
    if (s > top) [top, pick, tied] = [s, at, false];
    else if (s === top) tied = true;
  }
  return tied ? undefined : pick;
}
