import type { Segment, SubjectsFile, Utterance } from "@shared/protocol.ts";
import type { Stamp } from "./subjects-file.ts";

const STOP_WORDS = new Set(
  "the and but for not you your are was were has have had this that with from they them then than what when where which who will would could should just like yeah okay right also about into some there their it's i'm don't that's going think know really actually basically kind sort thing things".split(" "),
);
const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });
/** Scripts whose words are often two characters long. */
const SHORT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const OTHER = /[^\P{L}a-z]/u;
/** The words of a line or point that carry its meaning, for matching a point to the line it came from. */
const contentWords = (text: string) => {
  const words = new Set((text.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter((w) => w.length > 2 && !STOP_WORDS.has(w)));
  const lower = text.normalize("NFC").toLowerCase();
  // Words in other letters, but not one counted above by its a-z part ("caf" of "café").
  if (OTHER.test(lower)) for (const { segment: w } of WORDS.segment(lower)) if (OTHER.test(w) && !/[a-z0-9']{3}/.test(w) && w.length > (SHORT.test(w) ? 1 : 2)) words.add(w);
  return words;
};
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
/** "Uh...", "Yeah.", "Right, right." and the like: never the line a point or stretch is linked to. */
const isFiller = (segment: Segment) => contentWords(segment.text).size < 2;
/** How far back from an entry's time its line is looked for. */
export const LINK_WINDOW_SECONDS = 30;

/**
 * Links points to the line that shares the most words with them, among non-filler lines near their time. Only
 * entries `needsLink` picks are touched; true when anything changed.
 */
function linkPoints(file: SubjectsFile, segments: readonly Segment[], needsLink: (entry: SubjectsFile["timeline"][number]) => boolean) {
  let changed = false;
  for (const entry of file.timeline) {
    if (entry.kind !== "point" || !needsLink(entry)) continue;
    const target = contentWords(entry.text);
    let match: Segment | undefined;
    let score = 1;
    for (const s of segments) {
      if (s.end < entry.at - LINK_WINDOW_SECONDS || s.start > entry.at + LINK_WINDOW_SECONDS || isFiller(s)) continue;
      const n = shared(target, contentWords(s.text));
      if (n > score) [match, score] = [s, n];
    }
    if (match && match.id !== entry.segmentId) {
      entry.segmentId = match.id;
      entry.at = match.start;
      changed = true;
    }
  }
  return changed;
}

/** Repairs links made before points were matched by their words: to filler, to a line sharing no words, or missing. */
export function repairLinks(file: SubjectsFile, segments: readonly Segment[]) {
  const byId = new Map(segments.map((s) => [s.id, s]));
  return linkPoints(file, segments, (entry) => {
    const line = entry.segmentId ? byId.get(entry.segmentId) : undefined;
    return !line || isFiller(line) || (entry.kind === "point" && shared(contentWords(entry.text), contentWords(line.text)) === 0);
  });
}

/**
 * Where an entry made now goes on the timeline, linked to the transcript line it came from. A point is matched to
 * the recent line that shares the most words with it; a stretch to the line being said at its time. Filler lines are
 * never used. When the words are still being spoken, the entry gets the in-progress line's time and no link; it is
 * linked once that line is finalized (see linkFresh). `at` is the model's hint, `fallback` the run's first new line.
 */
export function stampEntry(segments: readonly Segment[], partial: Utterance | null, at: number | undefined, fallback: number, text?: string): Stamp {
  const time = at ?? fallback;
  const target = text ? contentWords(text) : undefined;
  let best: Segment | undefined;
  let bestScore = 0;
  for (let i = segments.length - 1; i >= 0 && segments[i]!.end >= Math.min(time, fallback) - LINK_WINDOW_SECONDS; i--) {
    const segment = segments[i]!;
    if (isFiller(segment)) continue;
    // Shared words first, then closeness to the hinted time.
    const score = (target ? shared(target, contentWords(segment.text)) : 0) * 100 - Math.abs(segment.start - time);
    const contains = segment.start - 1 <= time && time <= segment.end + 1;
    if (!best || score > bestScore || (score === bestScore && contains)) {
      best = segment;
      bestScore = score;
    }
  }
  if (target && partial && shared(target, contentWords(partial.text)) * 100 - Math.abs(partial.start - time) > bestScore) {
    return { at: partial.start };
  }
  if (!best || (target && bestScore < 100 && !(best.start - 1 <= time && time <= best.end + 1))) return { at: time };
  return { at: best.start, segmentId: best.id };
}

/**
 * Links entries from `from` on that were stamped while their words were still being spoken to the lines those words
 * became: points by their words, stretches to the first line said from their time. True when anything changed.
 */
export function linkFresh(file: SubjectsFile, fresh: readonly Segment[], from: number) {
  let changed = linkPoints(file, fresh, (entry) => !entry.segmentId && entry.at >= from);
  for (const entry of file.timeline) {
    if (entry.kind !== "span" || entry.segmentId || entry.at < from) continue;
    const match = fresh.find((s) => !isFiller(s) && s.start >= entry.at - 1);
    if (match) {
      entry.segmentId = match.id;
      entry.at = Math.min(entry.at, match.start);
      changed = true;
    }
  }
  return changed;
}
