import type { PointState, Segment, Subject, TimelineEntry } from "@shared/protocol";
import { normalizeTimeline } from "@shared/timeline";

/** A place in the transcript: `at` is seconds from the start of the session, `segmentId` the line said there. */
export type TranscriptTarget = { at?: number; segmentId?: string };

/** One bullet under a subject, with where in the transcript it was said when that is known. */
export type TimelinePoint = TranscriptTarget & {
  /** From its text (see pointKeys), so a selection and a row stay on the point while entries around it change. */
  key: string;
  /** Its place in the timeline, so points on different subjects can be put back in the order they were made. */
  index: number;
  subjectId: string;
  text: string;
  current: boolean;
  /** A sub-bullet of the point before it in its block. */
  sub?: boolean;
  state?: PointState;
  /** Earlier wordings, oldest first. */
  history?: string[];
};

/** One stretch of the conversation spent on a subject; a subject the talk came back to has a block per stretch. */
export type TimelineBlock = TranscriptTarget & {
  key: string;
  /** Its place in the timeline (see TimelinePoint). */
  index: number;
  subject: Subject;
  /** The top-level subject this block's subject sits under, which puts the block in a lane of its own. */
  parent?: Subject;
  /** This block is the stretch being talked about right now. */
  live: boolean;
  points: TimelinePoint[];
};

/**
 * Every stretch spent on a subject as its own block, in the order the conversation got to them, with the points made
 * on that subject during it. The latest stretch is live while its subject is active, and its latest point is current.
 */
export function buildTimeline(subjects: readonly Subject[], timeline: readonly TimelineEntry[]): TimelineBlock[] {
  const keys = pointKeys();
  const byId = new Map(subjects.map((subject) => [subject.id, subject]));
  const blocks: TimelineBlock[] = [];
  // The block each subject's points currently go to: its latest stretch so far.
  const openBlock = new Map<string, TimelineBlock>();
  // Passing mentions and back-to-back stretches of one subject are merged: /embed is sent files that may not be.
  normalizeTimeline(timeline).forEach((entry, i) => {
    const subject = byId.get(entry.subjectId);
    if (!subject) return;
    const parent = subject.parentId ? byId.get(subject.parentId) : undefined;
    if (entry.kind === "span") {
      const block: TimelineBlock = { key: `span-${i}`, index: i, subject, parent, at: entry.at, segmentId: entry.segmentId, live: false, points: [] };
      blocks.push(block);
      openBlock.set(subject.id, block);
      return;
    }
    let block = openBlock.get(subject.id);
    if (!block) {
      // A point on a subject the timeline never turned to: give it a stretch of its own from there.
      block = { key: `span-${i}`, index: i, subject, parent, at: entry.at, segmentId: entry.segmentId, live: false, points: [] };
      blocks.push(block);
      openBlock.set(subject.id, block);
    }
    block.points.push({
      key: keys(entry.text),
      index: i,
      subjectId: subject.id,
      text: entry.text,
      at: entry.at,
      segmentId: entry.segmentId,
      current: false,
      // A sub-bullet needs a bullet above it in the same block; one that lost it reads as a bullet of its own.
      ...(entry.sub && block.points.length > 0 ? { sub: true } : {}),
      ...(entry.state ? { state: entry.state } : {}),
      ...(entry.history?.length ? { history: entry.history } : {}),
    });
  });
  markLive(blocks);
  return blocks;
}

/** FNV-1a over the text, as 8 hex characters. */
function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Keys for points, from their text, since points carry no ids and their place in the timeline shifts as entries are
 * added and reordered. A point keeps its key when it moves to another subject or is marked, and gets a new one when
 * reworded. A second point with the same text gets `-2`, and so on.
 */
function pointKeys() {
  const seen = new Map<string, number>();
  return (text: string) => {
    const base = `point-${hash(text)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  };
}

function markLive(blocks: TimelineBlock[]) {
  const last = blocks.at(-1);
  if (!last || last.subject.status !== "active") return;
  last.live = true;
  const point = last.points.at(-1);
  if (point) point.current = true;
}

/** The transcript line a target lands on: the one with its segment id, else the one being said at its time; -1 if none. */
export function lineFor(transcript: readonly Segment[], target: TranscriptTarget) {
  if (target.segmentId) {
    const index = transcript.findIndex((segment) => segment.id === target.segmentId);
    if (index !== -1) return index;
  }
  if (target.at === undefined || transcript.length === 0) return -1;
  let index = 0;
  transcript.forEach((segment, i) => {
    if (segment.start <= target.at!) index = i;
  });
  return index;
}
