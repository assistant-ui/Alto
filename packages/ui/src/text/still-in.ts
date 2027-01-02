import { hunksOf } from "./line-hunks";

/** The most work of comparing words letter by letter at one time, about 20 ms: the letters of the ones times those of the others. Past it, only whole words count. */
const MAX_LETTERS = 200_000;
/** Which of `words` are in `others` still, maybe corrected: more than half of the longer one's letters are in both. */
export function stillIn(words: string[], others: string[]): (word: string) => boolean {
  const whole = new Set(others);
  if (words.join("").length * others.join("").length > MAX_LETTERS) return (word) => whole.has(word);
  const letters = others.map((other) => [...other.toLowerCase()]);
  return (word) => {
    if (whole.has(word)) return true;
    const a = [...word.toLowerCase()];
    return letters.some((b) => {
      const most = Math.max(a.length, b.length);
      return Math.min(a.length, b.length) * 2 > most && hunksOf(a, b).reduce((left, h) => left - (h.to - h.from), a.length) * 2 > most;
    });
  };
}
