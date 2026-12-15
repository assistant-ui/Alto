import { z } from "zod";
import { normalizeTimeline } from "../../shared/timeline.ts";
import { type PointEntry, type PointState, type SubjectEntry, type SubjectsFile, SubjectsFileSchema, type TimelineEntry } from "../../shared/protocol.ts";

export const SUBJECTS_PATH = "/subjects.json";

export class EditError extends Error {}

export const emptyFile = (): SubjectsFile => ({ subjects: [], timeline: [] });

/**
 * Drops backslashes models sometimes leave in front of quotes, escaping them twice ("Song similar to \"Boo Hoo\""):
 * the text is never JSON inside JSON, so a backslash before a quote is never meant.
 */
const unescapeQuotes = (text: string) => text.replace(/\\+(["'])/g, "$1");

/** The same, for every string in a value: a tool call's input, or a file an edit_file call produced. */
export function unescapeQuotesIn<T>(value: T): T {
  if (typeof value === "string") return unescapeQuotes(value) as T;
  if (Array.isArray(value)) return value.map(unescapeQuotesIn) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unescapeQuotesIn(v)])) as T;
  return value;
}

/**
 * Writes the file as JSON with one subject or timeline entry per line: still valid JSON, but about half the tokens
 * of fully indented output, which matters because the updater reads it.
 */
export function serialize(file: SubjectsFile) {
  const list = (items: unknown[]) => (items.length === 0 ? "[]" : `[\n${items.map((item) => `    ${JSON.stringify(item)}`).join(",\n")}\n  ]`);
  return `{\n  "subjects": ${list(file.subjects)},\n  "timeline": ${list(file.timeline)}\n}\n`;
}

/** Schema-checks a file and the links inside it; a failed check rejects the edit and leaves the file unchanged. */
function check(file: unknown): SubjectsFile {
  const result = SubjectsFileSchema.safeParse(file);
  if (!result.success) {
    throw new EditError(`Edit rejected: the result does not match the schema. The file was left unchanged.\n${z.prettifyError(result.error)}`);
  }
  const data = result.data;
  const ids = data.subjects.map((s) => s.id);
  const dupe = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dupe) throw new EditError(`Edit rejected: duplicate subject id "${dupe}". The file was left unchanged.`);
  const stray = data.timeline.find((e) => !ids.includes(e.subjectId));
  if (stray) throw new EditError(`Edit rejected: the timeline names "${stray.subjectId}", which is not a subject. The file was left unchanged.`);
  for (const s of data.subjects) {
    if (s.parentId === undefined) continue;
    const parent = data.subjects.find((p) => p.id === s.parentId);
    if (!parent || parent.id === s.id) throw new EditError(`Edit rejected: "${s.id}" has parentId "${s.parentId}", which is not another subject. The file was left unchanged.`);
    if (parent.parentId !== undefined) {
      throw new EditError(`Edit rejected: "${s.parentId}" is itself under "${parent.parentId}"; subjects nest only one level, so put "${s.id}" under a top-level subject. The file was left unchanged.`);
    }
  }
  return data;
}

export function parse(text: string): SubjectsFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new EditError(`Edit rejected: the result is not valid JSON (${(error as Error).message}). The file was left unchanged.`);
  }
  return check(parsed);
}

const titleKey = (title: string) => title.trim().toLowerCase();

/** Orders by time; at the same moment a span comes before the points made in it, otherwise insertion order holds. */
function sortTimeline(timeline: TimelineEntry[]) {
  return timeline
    .map((entry, i) => ({ entry, i }))
    .sort((a, b) => a.entry.at - b.entry.at || (a.entry.kind === b.entry.kind ? 0 : a.entry.kind === "span" ? -1 : 1) || a.i - b.i)
    .map(({ entry }) => entry);
}

/**
 * Puts the timeline in time order and tidies its stretches (see normalizeTimeline), after anything moved an entry.
 * Without `stretches`, only the order: a batch of edits tidies its stretches once it is all in, so a span added just
 * before its point isn't dropped as a passing mention in between.
 */
export function tidy(file: SubjectsFile, stretches = true) {
  const sorted = sortTimeline(file.timeline);
  file.timeline = stretches ? normalizeTimeline(sorted) : sorted;
}

/** The file with its stretches tidied, as one batch of edits leaves it. */
export function tidyText(text: string) {
  const file = parse(text);
  tidy(file);
  return serialize(file);
}

/**
 * The sub-points right after a point on its subject, which elaborate it. Removing or moving the point alone leaves them
 * on their own rather than under whichever point comes before them now.
 */
function subPointsOf(timeline: TimelineEntry[], point: PointEntry) {
  const subs: PointEntry[] = [];
  for (const e of timeline.slice(timeline.indexOf(point) + 1)) {
    if (e.kind !== "point" || e.subjectId !== point.subjectId) continue;
    if (!e.sub) break;
    subs.push(e);
  }
  return subs;
}

/**
 * Each sub-point of a subject with the point it reads under, in time order: the nearest point before it on the subject
 * that isn't a sub-point (the timeline and Markdown export nest it so).
 */
function parentsOn(timeline: TimelineEntry[], subjectId: string) {
  const parents = new Map<PointEntry, PointEntry | undefined>();
  let last: PointEntry | undefined;
  for (const e of sortTimeline(timeline)) {
    if (e.kind !== "point" || e.subjectId !== subjectId) continue;
    if (e.sub) parents.set(e, last);
    else last = e;
  }
  return parents;
}

/** Where an entry goes on the timeline: `at` in seconds, and the transcript segment it came from when known. */
export type Stamp = { at: number; segmentId?: string };

/** One edit the updater or a reorganize pass makes to the file. */
export type FileEdit =
  | {
      op: "subject";
      id: string;
      title?: string | undefined;
      summary?: string | undefined;
      status?: SubjectEntry["status"] | undefined;
      /** The broader subject this one sits under; null makes it top-level again. */
      parentId?: string | null | undefined;
      /** Deletes the subject and its timeline entries, e.g. after merging it into another. */
      remove?: boolean | undefined;
      /** For a new subject: where the talk turned to it. */
      stamp: Stamp;
    }
  | { op: "span"; subjectId: string; stamp: Stamp }
  | { op: "point"; subjectId: string; text: string; sub?: boolean | undefined; stamp: Stamp }
  /** Marks what became of any point, however old: done, discarded, or back to open. */
  | { op: "mark_point"; subjectId: string; text: string; state: PointState | "open" }
  | {
      op: "edit_point";
      subjectId: string;
      oldText: string;
      text?: string | undefined;
      remove?: boolean | undefined;
      /** Points are a record of what was said when; only ones made at or after this time can still be changed. */
      editableFrom: number;
    }
  /** Reorganizing: moves a point to another subject, keeping its time and transcript link. */
  | { op: "move_point"; subjectId: string; text: string; toSubjectId: string }
  /** Reorganizing: folds one subject into another; its stretches and points move over, keeping their times. */
  | { op: "merge_subjects"; from: string; into: string }
  /** Replaces exact text in the file, for anything the other edits can't do; every match with `all`, else exactly one. */
  | { op: "replace"; oldText: string; newText: string; all?: boolean | undefined };

/**
 * Mends the commas an edit to the one-entry-per-line JSON tends to break: a line deleted from the end of a list leaves
 * a trailing comma, and one added at the end lacks the comma before it. Both patterns span a line break, which a JSON
 * string can't hold, so a point's own text ("[0-9]{6,}") is never touched.
 */
const mendCommas = (text: string) => text.replace(/,([^\S\n]*\n\s*[\]}])/g, "$1").replace(/}([^\S\n]*\n\s*){/g, "},$1{");

/** Applies a replace edit to the file's text; the caller checks and tidies the result like any other edit. */
function replaceText(current: string, edit: FileEdit & { op: "replace" }) {
  if (!edit.oldText) throw new EditError("oldText is empty; give the exact text to replace.");
  const count = current.split(edit.oldText).length - 1;
  if (count === 0) throw new EditError(`oldText is not in the file. It must match exactly, including spacing. The file is:\n${current}`);
  if (count > 1 && !edit.all) {
    throw new EditError(`oldText appears ${count} times; include more of the surrounding text so it matches once, or set all to replace every one.`);
  }
  const replaced = edit.all ? current.split(edit.oldText).join(edit.newText) : current.replace(edit.oldText, () => edit.newText);
  // Mend only a broken result: the mending patterns could also match inside a point's text.
  try {
    JSON.parse(replaced);
    return replaced;
  } catch {
    return mendCommas(replaced);
  }
}

/** The point on a subject with exactly this text. */
function findPoint(timeline: TimelineEntry[], subjectId: string, text: string) {
  const entry = timeline.find((e): e is PointEntry => e.kind === "point" && e.subjectId === subjectId && e.text === text);
  if (!entry) throw new EditError(`"${subjectId}" has no point with exactly that text.`);
  return entry;
}

/**
 * Applies one edit and returns the new file; the result is checked, and a rejected edit leaves the file unchanged.
 * `stretches` tidies the stretches too (see tidy); one edit of a batch leaves that to the end of the batch.
 */
export function applyEdit(current: string, edit: FileEdit, stretches = true): { output: string; text: string; data: SubjectsFile } {
  // edit_file's text is taken as written, so it can match the file's own escapes; the result loses stray ones.
  const data = edit.op === "replace" ? unescapeQuotesIn(parse(replaceText(current, edit))) : parse(current);
  const subject = (id: string) => {
    const found = data.subjects.find((s) => s.id === id);
    if (!found) throw new EditError(`No subject has the id "${id}". Create it with update_subject first.`);
    return found;
  };
  let output = "Done.";
  switch (edit.op) {
    case "subject": {
      const existing = data.subjects.find((s) => s.id === edit.id);
      if (edit.remove) {
        if (!existing) throw new EditError(`No subject has the id "${edit.id}".`);
        data.subjects = data.subjects.filter((s) => s.id !== edit.id);
        data.timeline = data.timeline.filter((e) => e.subjectId !== edit.id);
        for (const s of data.subjects) if (s.parentId === edit.id) delete s.parentId;
        break;
      }
      // Two subjects with one title read as the same subject shown twice; send the model back to the existing one.
      const title = edit.title;
      const namesake = title === undefined ? undefined : data.subjects.find((s) => s.id !== edit.id && titleKey(s.title) === titleKey(title));
      if (namesake) {
        throw new EditError(
          `"${namesake.id}" is already titled "${namesake.title}". If the talk is back on it, use start_span with "${namesake.id}" and add points there; otherwise pick a title that says how this subject differs.`,
        );
      }
      if (existing) {
        if (edit.title !== undefined) existing.title = edit.title;
        if (edit.summary !== undefined) existing.summary = edit.summary;
        if (edit.status !== undefined) existing.status = edit.status;
        if (edit.parentId === null) delete existing.parentId;
        else if (edit.parentId !== undefined) existing.parentId = edit.parentId;
      } else {
        if (edit.title === undefined) throw new EditError(`"${edit.id}" is a new subject, so it needs a title.`);
        data.subjects.push({
          id: edit.id,
          title: edit.title,
          summary: edit.summary ?? "",
          status: edit.status ?? "active",
          ...(edit.parentId ? { parentId: edit.parentId } : {}),
        });
        data.timeline.push({ kind: "span", subjectId: edit.id, ...edit.stamp });
        output = `Created "${edit.id}" with a span at ${Math.round(edit.stamp.at)}s.`;
      }
      break;
    }
    case "span": {
      subject(edit.subjectId);
      // The talk is already on this subject when the latest span before this moment is its own: nothing to add.
      const before = data.timeline.filter((e) => e.kind === "span" && e.at <= edit.stamp.at).at(-1);
      if (before?.subjectId === edit.subjectId) {
        output = `The talk was already on "${edit.subjectId}" at ${Math.round(edit.stamp.at)}s; no span added.`;
        break;
      }
      data.timeline.push({ kind: "span", subjectId: edit.subjectId, ...edit.stamp });
      break;
    }
    case "point": {
      subject(edit.subjectId);
      data.timeline.push({ kind: "point", subjectId: edit.subjectId, text: edit.text, ...(edit.sub ? { sub: true as const } : {}), ...edit.stamp });
      break;
    }
    case "mark_point": {
      const entry = findPoint(data.timeline, edit.subjectId, edit.text);
      if (edit.state === "open") delete entry.state;
      else entry.state = edit.state;
      break;
    }
    case "move_point": {
      subject(edit.toSubjectId);
      // A point moved after its own point already took it along.
      const already = data.timeline.find((e) => e.kind === "point" && e.subjectId === edit.toSubjectId && e.text === edit.text);
      if (already && !data.timeline.some((e) => e.kind === "point" && e.subjectId === edit.subjectId && e.text === edit.text)) {
        output = `"${edit.toSubjectId}" has that point already.`;
        break;
      }
      const entry = findPoint(data.timeline, edit.subjectId, edit.text);
      const parents = new Map([...parentsOn(data.timeline, edit.subjectId), ...parentsOn(data.timeline, edit.toSubjectId)]);
      // Its sub-points go with it; a sub-point moved alone stands on its own there.
      for (const sub of entry.sub ? [] : subPointsOf(data.timeline, entry)) sub.subjectId = edit.toSubjectId;
      delete entry.sub;
      entry.subjectId = edit.toSubjectId;
      // A sub-point that would now read under another point (one of the subject's falls between, by time) stands on its
      // own instead: its own point's or the moved one's.
      for (const [sub, parent] of parentsOn(data.timeline, edit.toSubjectId)) if (parents.has(sub) && parents.get(sub) !== parent) delete sub.sub;
      break;
    }
    case "merge_subjects": {
      subject(edit.from);
      subject(edit.into);
      if (edit.from === edit.into) throw new EditError("A subject cannot be merged into itself.");
      for (const entry of data.timeline) if (entry.subjectId === edit.from) entry.subjectId = edit.into;
      data.subjects = data.subjects.filter((s) => s.id !== edit.from);
      // Subjects under the merged one move under its target, unless that is the target itself or nested elsewhere. A
      // target that was under the merged one is top-level now, so its siblings go under it.
      const into = subject(edit.into);
      const intoTopLevel = into.parentId === undefined || into.parentId === edit.from;
      for (const s of data.subjects) {
        if (s.parentId !== edit.from) continue;
        if (s.id === edit.into || !intoTopLevel) delete s.parentId;
        else s.parentId = edit.into;
      }
      break;
    }
    case "replace":
      break;
    case "edit_point": {
      const index = data.timeline.findIndex((e) => e.kind === "point" && e.subjectId === edit.subjectId && e.text === edit.oldText);
      if (index === -1) throw new EditError(`"${edit.subjectId}" has no point with exactly the text given in oldText.`);
      const madeAt = data.timeline[index]!.at;
      if (madeAt < edit.editableFrom) {
        throw new EditError(
          `That point was made at ${Math.round(madeAt)}s and is part of the record now. For news about it (done, fixed, dropped, changed), add a new point at the time it was said instead.`,
        );
      }
      const point = data.timeline[index] as PointEntry;
      if (edit.remove) {
        if (!point.sub) for (const sub of subPointsOf(data.timeline, point)) delete sub.sub;
        data.timeline.splice(index, 1);
      }
      // A rewording keeps the old text, so the timeline can show how a point read before.
      else if (edit.text !== undefined && edit.text !== point.text) {
        point.history = [...(point.history ?? []), point.text];
        point.text = edit.text;
      }
      break;
    }
  }
  tidy(data, stretches);
  const text = serialize(data);
  return { output, text, data: parse(text) };
}
