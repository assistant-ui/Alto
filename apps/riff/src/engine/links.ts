import type { Segment, SubjectsFile, Utterance } from "../../shared/protocol.ts";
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
/** A line's words, kept: every stamp reads the whole transcript. */
const kept = new WeakMap<Utterance, Set<string>>();
const lineWords = (segment: Utterance) => kept.get(segment) ?? (kept.set(segment, contentWords(segment.text)), kept.get(segment)!);
type Weigh = (word: string) => number;
/**
 * How much a word counts, by how rare it is in this transcript: 1 for a word in one line in forty (in one line, up
 * to forty lines), more for a rarer one, less the more lines have it, nothing in all of them. So "это", "ます" or
 * "meeting" link little by themselves, in any language, and a word said once in a long recording links by itself.
 * Fewer than twenty lines can't tell which words are common: there every word counts 1, and the nearest line
 * decides between equals (linkPoints, stampEntry). `speaking`: the line in progress, where it is compared too: it
 * counts as a line, or a word first said in it would weigh less than in a finished one.
 */
function rarity(finished: readonly Segment[], speaking?: Utterance | null): Weigh {
  const transcript: readonly Utterance[] = speaking ? [...finished, speaking] : finished;
  if (transcript.length < 20) return () => 1;
  const lines = new Map<string, number>();
  for (const s of transcript) for (const w of lineWords(s)) lines.set(w, (lines.get(w) ?? 0) + 1);
  const all = Math.log(Math.min(transcript.length, 40));
  return (w) => (lines.has(w) ? Math.log(transcript.length / lines.get(w)!) / all : 1);
}
const weight = (words: Iterable<string>, weigh: Weigh) => [...words].reduce((sum, w) => sum + weigh(w), 0);
/** The words two texts share, each by its weight. */
const shared = (a: Set<string>, b: Set<string>, weigh: Weigh) => weight([...a].filter((w) => b.has(w)), weigh);
/**
 * "Uh...", "Yeah.", "Right, right." and the like: never the line a point or stretch is linked to. One word, or words
 * that together weigh less than one: "Budget approved." is a line of meaning however often the budget comes up.
 */
const isFiller = (segment: Segment, weigh: Weigh) => lineWords(segment).size < 2 || weight(lineWords(segment), weigh) < 1;
/** How a line fits a point: what the two share, by weight, and how many seconds the line is from the point's time. */
type Fit = { shares: number; away: number };
/**
 * Whether line `a` fits a point better than line `b`, for linkPoints and stampEntry alike: it shares more, or as much
 * and is nearer. Never nearness against words: a line with "falcon launch" 24 s nearer doesn't beat "falcon launch
 * budget", however common "budget" is.
 */
const better = (a: Fit, b: Fit) => (a.shares !== b.shares ? a.shares > b.shares : a.away < b.away);
/**
 * Whether a line away from a point's time shares enough to be linked, for linkPoints and stampEntry alike: one word's
 * weight, and more the farther it is. What doesn't is left out before lines are compared, so it can't stand in the way
 * of a line that does.
 */
const enough = (fit: Fit) => fit.shares * 100 - fit.away >= 100;
/** How far from an entry's time its line is looked for, before it and after it. */
export const LINK_WINDOW_SECONDS = 30;

/**
 * Links points to the line that shares the most words with them, among non-filler lines near their time that share
 * enough; of lines that share as much, the nearest. Only entries `needsLink` picks are touched; true when anything
 * changed.
 */
function linkPoints(file: SubjectsFile, segments: readonly Segment[], weigh: Weigh, needsLink: (entry: SubjectsFile["timeline"][number]) => boolean) {
  let changed = false;
  for (const entry of file.timeline) {
    if (entry.kind !== "point" || !needsLink(entry)) continue;
    const target = contentWords(entry.text);
    let match: Segment | undefined;
    let fit: Fit | undefined;
    for (const s of segments) {
      if (s.end < entry.at - LINK_WINDOW_SECONDS || s.start > entry.at + LINK_WINDOW_SECONDS || isFiller(s, weigh)) continue;
      const now = { shares: shared(target, lineWords(s), weigh), away: Math.abs(s.start - entry.at) };
      if (enough(now) && (!fit || better(now, fit))) [match, fit] = [s, now];
    }
    if (match && match.id !== entry.segmentId) {
      entry.segmentId = match.id;
      entry.at = match.start;
      changed = true;
    }
  }
  return changed;
}

/**
 * Repairs links made before points were matched by their words: to filler, to a line sharing no words, or missing.
 * Every word counts 1 for whether a link is good, so lines said later don't change that, and opening moves no good link.
 * Missing ones are linked here too, though that can change a map: leaving them alone kept 6 more of 864 changes when
 * devices save at once, but left recordings in Korean from before its words counted without any links.
 */
export function repairLinks(file: SubjectsFile, segments: readonly Segment[]) {
  const byId = new Map(segments.map((s) => [s.id, s]));
  return linkPoints(file, segments, rarity(segments), (entry) => {
    const line = entry.segmentId ? byId.get(entry.segmentId) : undefined;
    return !line || isFiller(line, () => 1) || (entry.kind === "point" && shared(contentWords(entry.text), lineWords(line), () => 1) === 0);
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
  const weigh = rarity(segments, partial);
  /** How a line, finished or still being spoken, fits the entry; undefined for one it can't go to. */
  const fitOf = (line: Utterance, words: Set<string>): Fit | undefined => {
    // Not a line said long after the time the model gave.
    if (at !== undefined && line.start > at + LINK_WINDOW_SECONDS) return undefined;
    const now = { shares: target ? shared(target, words, weigh) : 0, away: Math.abs(line.start - time) };
    // A point's line shares a word with it when it is said at its time, and enough when it isn't.
    return target && (holds(line) ? now.shares === 0 : !enough(now)) ? undefined : now;
  };
  const holds = (line: Utterance) => line.start - 1 <= time && time <= line.end + 1;
  let best: Segment | undefined;
  let fit: Fit = { shares: 0, away: 0 };
  for (let i = segments.length - 1; i >= 0 && segments[i]!.end >= Math.min(time, fallback) - LINK_WINDOW_SECONDS; i--) {
    const segment = segments[i]!;
    const now = isFiller(segment, weigh) ? undefined : fitOf(segment, lineWords(segment));
    if (now && (!best || better(now, fit) || (!better(fit, now) && holds(segment)))) [best, fit] = [segment, now];
  }
  const speaking = target && partial ? fitOf(partial, lineWords(partial)) : undefined;
  if (speaking && better(speaking, fit)) return { at: partial!.start };
  if (!best) return { at: time };
  return { at: best.start, segmentId: best.id };
}

/**
 * Links entries from `from` on that were stamped while their words were still being spoken to the lines those words
 * became: points by their words, stretches to the first line said from their time. True when anything changed.
 * `transcript`: every line so far, `fresh` among them, for how rare a word is.
 */
export function linkFresh(file: SubjectsFile, fresh: readonly Segment[], from: number, transcript: readonly Segment[]) {
  const weigh = rarity(transcript);
  let changed = linkPoints(file, fresh, weigh, (entry) => !entry.segmentId && entry.at >= from);
  for (const entry of file.timeline) {
    if (entry.kind !== "span" || entry.segmentId || entry.at < from) continue;
    const match = fresh.find((s) => !isFiller(s, weigh) && s.start >= entry.at - 1);
    if (match) {
      entry.segmentId = match.id;
      entry.at = Math.min(entry.at, match.start);
      changed = true;
    }
  }
  return changed;
}
