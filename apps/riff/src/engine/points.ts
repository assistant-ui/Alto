import type { PointEntry, PointState, Segment, SessionState, SubjectEntry } from "@shared/protocol.ts";

/** A point as an outside agent sees it: what it says, what became of it, and when it was said. */
type MapPoint = {
  /** Stays the same while the point keeps its wording; see pointIds. */
  id: string;
  text: string;
  state: PointState | "open";
  /** Seconds from the start of the session. */
  at: number;
  /** A sub-bullet of the point before it. */
  sub?: true;
  /** The transcript line the point came from, when it is linked to one. */
  said?: string;
};

/** A subject with its points in the order they were made. */
type MapSubject = Pick<SubjectEntry, "id" | "title" | "summary" | "status" | "parentId"> & { points: MapPoint[] };

/** FNV-1a over the text, as 8 hex characters: short enough to pass around, and points are only a few hundred at most. */
function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * An id for each point entry, from its text, since points carry no ids of their own and their place in the timeline
 * shifts as entries are added and reordered. A point keeps its id when it moves to another subject or is marked, and
 * gets a new one when it is reworded. A second point with the same text gets `-2`, and so on.
 */
function pointIds(timeline: SessionState["timeline"]) {
  const seen = new Map<string, number>();
  const ids = new Map<PointEntry, string>();
  for (const entry of timeline) {
    if (entry.kind !== "point") continue;
    const base = hash(entry.text);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    ids.set(entry, n === 1 ? base : `${base}-${n}`);
  }
  return ids;
}

/** Every subject with its points, in the order the subjects file lists them. */
export function sessionMap(state: Pick<SessionState, "subjects" | "timeline" | "transcript">): MapSubject[] {
  const ids = pointIds(state.timeline);
  const lines = new Map(state.transcript.flatMap((s: Segment) => (s.id ? [[s.id, s.text] as const] : [])));
  return state.subjects.map(({ id, title, summary, status, parentId }) => ({
    id,
    title,
    summary,
    status,
    ...(parentId ? { parentId } : {}),
    points: [...ids].flatMap(([entry, pointId]) => {
      if (entry.subjectId !== id) return [];
      const said = entry.segmentId ? lines.get(entry.segmentId) : undefined;
      return [{ id: pointId, text: entry.text, state: entry.state ?? "open", at: entry.at, ...(entry.sub ? { sub: true as const } : {}), ...(said ? { said } : {}) }];
    }),
  }));
}

/** The point entry with this id, if the timeline still has one. */
export function findPointById(timeline: SessionState["timeline"], pointId: string) {
  for (const [entry, id] of pointIds(timeline)) if (id === pointId) return entry;
  return undefined;
}
