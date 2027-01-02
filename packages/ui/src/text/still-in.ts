import { hunksOf } from "./line-hunks";

/** The most work of comparing words letter by letter at one time, about 20 ms: the letters of the ones times those of the others. Past it, only whole words count. */
const MAX_LETTERS = 200_000;
const size = (words: string[]) => words.reduce((sum, word) => sum + word.length, 0);
const letters = (word: string) => [...word.toLowerCase()];

/** A corrected word shares more than half the longer one's letters. */
function correction(word: string, others: string[][]) {
  const a = letters(word);
  return others.findIndex((b) => {
    const most = Math.max(a.length, b.length);
    return Math.min(a.length, b.length) * 2 > most && hunksOf(a, b).reduce((left, h) => left - (h.to - h.from), a.length) * 2 > most;
  });
}

/** Which of `words` are in `others` still, maybe corrected. */
export function stillIn(words: string[], others: string[]): (word: string) => boolean {
  const whole = new Set(others);
  const candidates = size(words) * size(others) > MAX_LETTERS ? [] : others.map(letters);
  return (word) => whole.has(word) || (candidates.length > 0 && correction(word, candidates) >= 0);
}

/** How many words remain, using each occurrence once. Match whole words before corrections. */
export function countStillIn(words: string[], others: string[]): number {
  const left = new Map<string, number>();
  for (const word of others) left.set(word, (left.get(word) ?? 0) + 1);
  const missing = words.filter((word) => {
    const n = left.get(word);
    if (!n) return true;
    left.set(word, n - 1);
    return false;
  });
  let count = words.length - missing.length;
  if (!missing.length || count === others.length || size(words) * size(others) > MAX_LETTERS) return count;
  const candidates: string[][] = [];
  for (const [word, n] of left) for (let i = 0; i < n; i++) candidates.push(letters(word));
  for (const word of missing) {
    if (!candidates.length) break;
    const i = correction(word, candidates);
    if (i < 0) continue;
    count++;
    candidates.splice(i, 1);
  }
  return count;
}
