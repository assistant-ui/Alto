/**
 * A session's notes as an image to send to the people who were on the call: the outline (subjects, the subjects under
 * them, their points) laid out on a fixed light page, whatever the app's theme. Laying out comes before painting because
 * the canvas has to be sized to the page's full height first; renderShareImage measures the text with that canvas and
 * paints the layout on it.
 */
import { saveName } from "alto-ui/save-name";
import { formatOffset } from "../format.ts";

/** What the image needs from a timeline block (TimelineBlock fits it). */
export type OutlineBlock = {
  subject: { id: string; title: string; summary: string };
  parent?: { id: string; title: string; summary: string };
  at?: number;
  points: readonly { key: string; text: string; sub?: boolean; state?: "done" | "discarded"; at?: number }[];
};

type OutlinePoint = { text: string; sub: boolean; state?: "done" | "discarded" };
export type OutlineSection = {
  id: string;
  title: string;
  /** When the talk first turned to it, in seconds from the start. */
  at: number;
  summary: string;
  points: OutlinePoint[];
  /** Subjects under this one; nesting goes one level deep. */
  children: OutlineSection[];
};

type OutlineOptions = {
  /** Keep ideas that were dropped (struck through). Off by default: the people on the call want what stands. */
  includeDropped?: boolean;
  summaries?: boolean;
  /** Only these top-level subjects (with the subjects under them). */
  sections?: ReadonlySet<string>;
  /** Only these points, by key. */
  points?: ReadonlySet<string>;
};

/**
 * The timeline regrouped as an outline: each top-level subject once, in the order the talk got to it, with every
 * stretch spent on it merged, and the subjects under it nested inside. A subject that never had points shows by its
 * summary, unless only some points were picked. One whose points were all left out goes, unless it has children to show.
 */
export function outlineFromBlocks(blocks: readonly OutlineBlock[], options: OutlineOptions = {}): OutlineSection[] {
  const top: OutlineSection[] = [];
  const byId = new Map<string, OutlineSection>();
  const hadPoints = new Set<string>();
  const section = (subject: OutlineBlock["subject"], at: number, into: OutlineSection[]) => {
    let found = byId.get(subject.id);
    if (!found) {
      const summary = options.summaries === false ? "" : subject.summary.trim();
      found = { id: subject.id, title: subject.title, at, summary, points: [], children: [] };
      byId.set(subject.id, found);
      into.push(found);
    }
    return found;
  };
  for (const block of blocks) {
    const root = block.parent ?? block.subject;
    if (options.sections && !options.sections.has(root.id)) continue;
    const parent = section(root, block.at ?? 0, top);
    const target = block.parent ? section(block.subject, block.at ?? 0, parent.children) : parent;
    if (block.points.length) hadPoints.add(target.id);
    // A sub-bullet whose point was left out reads as a bullet of its own, as do its siblings.
    let kept = false;
    for (const point of block.points) {
      const skip = (point.state === "discarded" && !options.includeDropped) || (options.points && !options.points.has(point.key));
      if (!point.sub) kept = !skip;
      if (skip) continue;
      target.points.push({ text: point.text.trim(), sub: !!point.sub && kept, ...(point.state ? { state: point.state } : {}) });
    }
  }
  const prune = (list: OutlineSection[]): OutlineSection[] =>
    list.flatMap((s) => {
      const children = prune(s.children);
      return s.points.length > 0 || children.length > 0 || (s.summary && !options.points && !hadPoints.has(s.id)) ? [{ ...s, children }] : [];
    });
  return prune(top);
}

/** A name to save the image as. */
export const imageFilename = (title: string) => saveName(title, ".png", "Riff notes");

/** "42 min", "1 h 5 min"; empty for a session with nothing recorded. */
function formatLength(seconds: number) {
  if (!(seconds > 0)) return "";
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export type FontWeight = 400 | 500 | 600 | 700;
/** The width of `text` set at `size` px in `weight`. */
export type Measure = (text: string, size: number, weight: FontWeight) => number;

type DrawOp =
  | { kind: "text"; x: number; y: number; text: string; size: number; weight: FontWeight; color: string; align?: "left" | "right"; strike?: boolean }
  | { kind: "dot"; x: number; y: number; r: number; color: string; hollow?: boolean }
  | { kind: "check"; x: number; y: number; size: number; color: string }
  | { kind: "rule"; x: number; y: number; w: number; h: number; color: string }
  | { kind: "mark"; x: number; y: number; size: number };

export type ImageLayout = { width: number; height: number; ops: DrawOp[] };

export type ImageMeta = {
  title: string;
  /** Milliseconds since the epoch. */
  createdAt?: number;
  /** Seconds recorded. */
  lengthS?: number;
};

export type LayoutOptions = { times?: boolean };

/** The page: a fixed light palette, so the image reads the same pasted into any chat. */
export const PAGE = {
  width: 960,
  padX: 80,
  padTop: 80,
  padBottom: 52,
  background: "#ffffff",
  ink: "#0a0a0a",
  body: "#262626",
  muted: "#737373",
  faint: "#a3a3a3",
  rule: "#e8e8e8",
  done: "#16a34a",
};

/** Past this height the image gets hard to read in a chat, so the export offers to keep to some sections. */
export const TALL_IMAGE = 8000;

const dateFormat = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });

const letters = new Intl.Segmenter();
const words = new Intl.Segmenter(undefined, { granularity: "word" });
/** Written without spaces between words. A Korean word stays whole, also with Chinese letters in it. */
const UNSPACED = /^(?!.*\p{Script=Hangul}).*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** What no line starts with (。 ） ー っ), and what none ends with (（ ¥ # @ ＃ ＠). */
const NEVER_FIRST = /^(?![#@＃＠])[\p{Pe}\p{Pf}\p{Po}\p{Lm}っゃゅょッャュョ]/u;
const NEVER_LAST = /[\p{Ps}\p{Pi}\p{Sc}#@＃＠]$/u;

/** `word`, one between spaces, in the parts a line can end after: each of its words where no spaces are written. */
function parts(word: string): string[] {
  if (!UNSPACED.test(word)) return [word];
  const out: string[] = [];
  const open = new Set<string>();
  let joinNext = false;
  for (const { segment, index } of words.segment(word)) {
    // Keep suffixes like C# and 27" together.
    const last = out.at(-1) ?? "";
    const sharp = /^[#＃]$/u.test(segment) && /\p{Script=Latin}$/u.test(last);
    const opening = /^["'＂＇]$/u.test(segment) && index + segment.length < word.length && !open.delete(segment) && !/\p{Nd}$/u.test(last);
    if (opening) open.add(segment);
    if (last && (joinNext || sharp || (!opening && NEVER_FIRST.test(segment)))) out[out.length - 1] = last + segment;
    else out.push(segment);
    joinNext = opening || (!sharp && NEVER_LAST.test(segment));
  }
  return out;
}

/** Splits text into lines no wider than `width`, breaking inside a word only when the word alone is too wide. */
function wrap(text: string, width: number, size: number, weight: FontWeight, measure: Measure): string[] {
  const lines: string[] = [];
  let line = "";
  for (const [part, gap] of text.split(/\s+/).filter(Boolean).flatMap((word) => parts(word).map((part, i) => [part, i ? "" : " "] as const))) {
    const next = line ? line + gap + part : part;
    if (measure(next, size, weight) <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    if (measure(part, size, weight) <= width) {
      line = part;
      continue;
    }
    // A word wider than the line (a URL) is broken wherever it has to be, never inside a letter.
    for (const { segment: char } of letters.segment(part)) {
      if (line && measure(line + char, size, weight) > width) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/** Where everything goes on the page, top to bottom. */
export function layoutShareImage(meta: ImageMeta, sections: readonly OutlineSection[], measure: Measure, options: LayoutOptions = {}): ImageLayout {
  const { times = true } = options;
  const P = PAGE;
  const ops: DrawOp[] = [];
  const left = P.padX;
  const right = P.width - P.padX;
  const contentWidth = right - left;
  let y = P.padTop;

  /** Wrapped text from `x`, each line `lead` px apart; `y` is the top of the first line. Returns the first baseline. */
  const paragraph = (text: string, x: number, width: number, size: number, weight: FontWeight, lead: number, color: string, strike = false) => {
    const lines = wrap(text, width, size, weight, measure);
    // The baseline sits about where the cap height centres the line box.
    const first = y + lead / 2 + size * 0.35;
    lines.forEach((line, i) => ops.push({ kind: "text", x, y: first + i * lead, text: line, size, weight, color, strike }));
    y += lines.length * lead;
    return first;
  };

  // Header: the title, then when and how long.
  paragraph(meta.title, left, contentWidth, 38, 600, 46, P.ink);
  const details = [meta.createdAt ? dateFormat.format(meta.createdAt) : "", formatLength(meta.lengthS ?? 0)].filter(Boolean).join(" · ");
  if (details) {
    y += 8;
    paragraph(details, left, contentWidth, 16, 400, 24, P.muted);
  }
  y += 36;
  ops.push({ kind: "rule", x: left, y, w: contentWidth, h: 1, color: P.rule });
  y += 44;

  const timeWidth = times ? 72 : 0;
  const points = (list: readonly OutlinePoint[], x: number) => {
    const size = 17;
    const lead = 27;
    for (const point of list) {
      const indent = point.sub ? 26 : 0;
      const textX = x + indent + 22;
      const dropped = point.state === "discarded";
      const first = paragraph(point.text, textX, right - textX, size, 400, lead, dropped ? P.faint : P.body, dropped);
      // The bullet sits on the middle of the first line's lowercase letters.
      const middle = first - size * 0.32;
      const bulletX = x + indent + 6;
      if (point.state === "done") ops.push({ kind: "check", x: bulletX, y: middle, size: 13, color: P.done });
      else ops.push({ kind: "dot", x: bulletX, y: middle, r: point.sub ? 3 : 3.25, color: dropped || point.sub ? P.faint : P.muted, hollow: point.sub });
      y += 5;
    }
  };
  const time = (at: number, baseline: number, size: number) => {
    if (times) ops.push({ kind: "text", x: right, y: baseline, text: formatOffset(at), size, weight: 400, color: P.faint, align: "right" });
  };

  sections.forEach((section, n) => {
    if (n > 0) y += 34;
    const baseline = paragraph(section.title, left, contentWidth - timeWidth, 24, 600, 32, P.ink);
    time(section.at, baseline, 15);
    if (section.summary) {
      y += 4;
      paragraph(section.summary, left, contentWidth - timeWidth, 16, 400, 25, P.muted);
    }
    y += 12;
    points(section.points, left);
    for (const child of section.children) {
      y += section.points.length > 0 ? 14 : 4;
      // A subject under another hangs off a thin rule, so it reads as part of it.
      const top = y;
      const x = left + 22;
      const childBaseline = paragraph(child.title, x, right - x - timeWidth, 19, 600, 28, P.ink);
      time(child.at, childBaseline, 14);
      if (child.summary) {
        y += 2;
        paragraph(child.summary, x, right - x - timeWidth, 15.5, 400, 24, P.muted);
      }
      y += 8;
      points(child.points, x);
      ops.push({ kind: "rule", x: left + 2, y: top + 4, w: 2, h: y - top - 11, color: P.rule });
    }
  });

  // Footer: a quiet Riff mark.
  y += 48;
  ops.push({ kind: "rule", x: left, y, w: contentWidth, h: 1, color: P.rule });
  y += 28;
  ops.push({ kind: "mark", x: left, y, size: 22 });
  ops.push({ kind: "text", x: left + 31, y: y + 16, text: "Riff", size: 16, weight: 600, color: P.ink });
  ops.push({ kind: "text", x: right, y: y + 16, text: "Notes from a live conversation", size: 14, weight: 400, color: P.faint, align: "right" });
  y += 22 + P.padBottom;

  return { width: P.width, height: Math.ceil(y), ops };
}

/** The scale that keeps a canvas within what every browser draws (iOS Safari stops at about 16.7 million pixels). */
export function canvasScale(width: number, height: number, wanted = 2) {
  const MAX_PIXELS = 16_000_000;
  const MAX_SIDE = 32_000;
  // A hair under the limit, so rounding the canvas size up never crosses it.
  return Math.min(wanted, Math.min(Math.sqrt(MAX_PIXELS / (width * height)), MAX_SIDE / height, MAX_SIDE / width) * 0.999);
}
