import type { Span, Subject, SubjectsFile, TimelineEntry } from "./protocol.ts";

/**
 * Gathers each subject's stretches from the timeline. A stretch ends where the next one starts; the last one ends at
 * `sessionEnd` (the latest transcript time), or at its own last entry if that is later.
 */
export function subjectsFromFile(file: SubjectsFile, sessionEnd: number): Subject[] {
  const spanStarts = file.timeline.flatMap((entry, i) => (entry.kind === "span" ? [i] : []));
  const lastAt = file.timeline.at(-1)?.at ?? 0;
  return file.subjects.map((entry) => {
    const spans: Span[] = [];
    spanStarts.forEach((index, n) => {
      const span = file.timeline[index]!;
      if (span.subjectId !== entry.id) return;
      const next = spanStarts[n + 1];
      const end = next === undefined ? Math.max(sessionEnd, lastAt) : file.timeline[next]!.at;
      spans.push({ start: span.at, end: Math.max(end, span.at) });
    });
    const { id, title, summary, status, parentId } = entry;
    return { id, title, summary, status, ...(parentId ? { parentId } : {}), spans };
  });
}

/** A stretch with no points that the talk left within this many seconds is a passing mention, not a stretch of its own. */
const BLIP_SECONDS = 30;

/**
 * Tidies the stretches in a timeline: drops passing mentions (a span that got no points before the talk moved on
 * within BLIP_SECONDS, unless it is its subject's only one), then merges a span into the one before it when both are
 * on the same subject. Every edit applies it to the file; the timeline view applies it too, for files /embed is sent.
 */
export function normalizeTimeline(timeline: readonly TimelineEntry[]): TimelineEntry[] {
  const spanCount = new Map<string, number>();
  for (const e of timeline) if (e.kind === "span") spanCount.set(e.subjectId, (spanCount.get(e.subjectId) ?? 0) + 1);
  const kept = timeline.filter((entry, i) => {
    if (entry.kind !== "span" || spanCount.get(entry.subjectId)! <= 1) return true;
    let next = i + 1;
    while (next < timeline.length && timeline[next]!.kind !== "span") {
      if (timeline[next]!.subjectId === entry.subjectId) return true;
      next++;
    }
    if (next >= timeline.length || timeline[next]!.at - entry.at > BLIP_SECONDS) return true;
    spanCount.set(entry.subjectId, spanCount.get(entry.subjectId)! - 1);
    return false;
  });
  let current: string | undefined;
  return kept.filter((entry) => {
    if (entry.kind !== "span") return true;
    const same = entry.subjectId === current;
    current = entry.subjectId;
    return !same;
  });
}
