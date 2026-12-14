import type { LanguageModelPromptOptions, LanguageModelTool } from "@assistant-ui/appos";

/** One step of a prompt's tool loop, as stopWhen gets it. */
export type LanguageModelStep = Parameters<NonNullable<LanguageModelPromptOptions["stopWhen"]>>[0];
import { z } from "zod";
import type { Session } from "./session.ts";
import { applyEdit, EditError, type FileEdit, tidyText, unescapeQuotesIn } from "./subjects-file.ts";

/** A response whose edits fail is rolled back and retried; after this many failed responses the run gives up. */
const MAX_FAILED_BATCHES = 3;
/** Points older than this (seconds before the latest transcript) are part of the record and can no longer be edited. */
const EDITABLE_POINT_SECONDS = 45;

const atField = z.number().nonnegative().optional().describe("Seconds from the session start, from the t= of the line it was said in.");

/**
 * A tool whose input is checked inside the tool rather than by the SDK, so a malformed call fails like any other edit:
 * its whole response is rolled back and the model sees the error. Its strings lose the backslashes models leave before
 * quotes, unless they are `raw` file text, where a backslash-quote is JSON's own escape.
 */
function checkedTool<T extends z.ZodType>(
  description: string,
  schema: T,
  run: (input: z.infer<T>) => string,
  reject: (message: string) => string,
  raw = false,
): Omit<LanguageModelTool, "name"> {
  return {
    description,
    inputSchema: z.toJSONSchema(schema) as Record<string, unknown>,
    execute: (input: unknown) => {
      const parsed = schema.safeParse(raw ? input : unescapeQuotesIn(input));
      return parsed.success ? run(parsed.data) : reject(z.prettifyError(parsed.error).replace(/^✖ /, ""));
    },
  };
}

/** A name-to-tool map as LanguageModel's list. */
export const toolList = (tools: Record<string, Omit<LanguageModelTool, "name">>): LanguageModelTool[] =>
  Object.entries(tools).map(([name, t]) => ({ name, ...t }));

/**
 * The tools the updater and the reorganize pass edit the file with, plus a stop condition that treats each model
 * response as one batch: if any call in it fails, every edit the response made is rolled back, the model gets the
 * errors, and it tries again, up to MAX_FAILED_BATCHES times. Entries without an `at` are placed at `fallbackAt`;
 * `onEdit` sees each change to the file.
 */
export function editTools(session: Session, runId: string, fallbackAt: number, onEdit?: (text: string) => void, reorganize = false) {
  let snapshot: string | null = null;
  let failed = false;
  let failedBatches = 0;
  let gaveUp = false;
  /** A batch was rolled back and the model asked to send it again; a later response resolves it. */
  let retrying = false;

  const reject = (message: string) => {
    failed = true;
    session.addEdit(runId, { command: "error", ok: false, detail: message });
    return `Error: ${message} Every edit in this response is rolled back, including any that reported success; send them all again with the fix.`;
  };
  const apply = (edit: FileEdit, detail: string) => {
    if (failed) return "Not applied: an earlier call in this response failed, so every edit in it is rolled back. Send this again along with the fix.";
    snapshot ??= session.subjectsText;
    try {
      const next = applyEdit(session.subjectsText, edit, false);
      session.setSubjects(next.text);
      onEdit?.(next.text);
      session.addEdit(runId, { command: edit.op === "subject" ? "update_subject" : edit.op === "replace" ? "edit_file" : edit.op, ok: true, detail: detail.slice(0, 80) });
      return next.output;
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      return reject(error.message);
    }
  };
  const stamp = (at: number | undefined, text?: string) => session.stamp(at, fallbackAt, text);
  /**
   * Closes one response's batch, rolling it back if any call failed; true when it failed. A batch that went through has
   * its stretches tidied now that all of it is in (see tidy).
   */
  const endBatch = () => {
    const bad = failed;
    if (bad && snapshot !== null && session.subjectsText !== snapshot) {
      session.setSubjects(snapshot);
      onEdit?.(snapshot);
      session.addEdit(runId, { command: "rollback", ok: false, detail: "Rolled back this response's edits; the model is retrying." });
    } else if (!bad && snapshot !== null) {
      const tidied = tidyText(session.subjectsText);
      if (tidied !== session.subjectsText) {
        session.setSubjects(tidied);
        onEdit?.(tidied);
      }
    }
    snapshot = null;
    failed = false;
    return bad;
  };
  /** Stops when `done` says so, but never right after a failed batch, unless it has failed too often. */
  const stopWhen =
    (done: (step: LanguageModelStep) => boolean) =>
    (step: LanguageModelStep) => {
      if (!endBatch()) {
        retrying = false;
        return done(step);
      }
      retrying = true;
      failedBatches++;
      gaveUp = failedBatches >= MAX_FAILED_BATCHES;
      return gaveUp;
    };
  /**
   * Throws when the run ended on failed edits, or with a rolled-back batch the model never sent again, so its transcript
   * stays unprocessed and the next run retries it.
   */
  const assertApplied = () => {
    if (gaveUp) throw new Error(`Edits were rejected ${failedBatches} times in a row; the transcript is left for the next run.`);
    if (retrying) throw new Error("The model ended without resending its rolled-back edits; the transcript is left for the next run.");
  };

  const tools = {
    update_subject: checkedTool(
      "Creates a subject, or changes an existing one's title, summary or status. Give only the fields that change.",
      z.object({
        id: z.string().min(1).describe("Short kebab-case slug; a new id creates a subject."),
        title: z.string().optional(),
        summary: z.string().optional(),
        status: z.enum(["active", "parked", "resolved"]).optional(),
        parentId: z.string().min(1).nullable().optional().describe("The top-level subject this one sits under; null makes it top-level."),
        at: atField.describe("For a new subject: where the talk turned to it."),
        remove: z.boolean().optional().describe("Deletes the subject and its entries, e.g. after merging it into another."),
      }),
      ({ at, ...input }) =>
        apply({ op: "subject", ...input, stamp: stamp(at) }, `${input.id}: ${Object.keys(input).filter((k) => k !== "id").join(", ") || "created"}`),
      reject,
    ),
    start_span: checkedTool(
      "Marks the talk turning to an existing subject, such as returning to an earlier one.",
      z.object({ subjectId: z.string().min(1), at: atField }),
      ({ subjectId, at }) => apply({ op: "span", subjectId, stamp: stamp(at) }, subjectId),
      reject,
    ),
    add_point: checkedTool(
      "Adds a key point to a subject: the idea itself in a few words, never framed around a person.",
      z.object({
        subjectId: z.string().min(1),
        text: z.string().min(1),
        sub: z.boolean().optional().describe("A sub-bullet elaborating the subject's previous point."),
        at: atField,
      }),
      ({ subjectId, text, sub, at }) =>
        apply({ op: "point", subjectId, text, sub, stamp: stamp(at, text) }, `${subjectId}: ${sub ? "  " : ""}${text}`),
      reject,
    ),
    mark_point: checkedTool(
      "Marks a point, however old, as done (completed, answered) or discarded (dropped, rejected), or open again. Found by its exact current text.",
      z.object({ subjectId: z.string().min(1), text: z.string(), state: z.enum(["done", "discarded", "open"]) }),
      (input) => apply({ op: "mark_point", ...input }, `${input.subjectId}: ${input.state}: ${input.text}`),
      reject,
    ),
    edit_point: checkedTool(
      "Corrects or removes a point added moments ago, found by its exact current text. Older points are the record; add a new point instead.",
      z.object({ subjectId: z.string().min(1), oldText: z.string(), text: z.string().min(1).optional(), remove: z.boolean().optional() }),
      (input) =>
        apply(
          { op: "edit_point", ...input, editableFrom: (session.transcript.at(-1)?.end ?? 0) - EDITABLE_POINT_SECONDS },
          `${input.subjectId}: ${input.remove ? "removed" : input.text ?? ""}`,
        ),
      reject,
    ),
    read_file: {
      description: "Returns the file exactly as it is now, to copy oldText for edit_file from.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => session.subjectsText,
    },
    edit_file: checkedTool(
      "Replaces exact text in the file with new text, like editing it by hand: for anything the other tools can't do, such as merging points, deleting or rewording older ones, fixing a misheard name everywhere (with all), or removing several entries at once. Copy oldText from the file exactly; keep the at and segmentId of entries you keep. Calls apply in order, so a later call's oldText must match the file as the earlier calls left it.",
      z.object({
        oldText: z.string().min(1).describe("Exact text from the file, enough to match once (unless all is set)."),
        newText: z.string().describe("What replaces it; empty deletes it."),
        all: z.boolean().optional().describe("Replace every match instead of exactly one."),
      }),
      (input) => apply({ op: "replace", ...input }, `${input.all ? "every " : ""}${input.oldText.slice(0, 30)} → ${input.newText.slice(0, 30)}`),
      reject,
      true,
    ),
  };
  if (!reorganize) return { tools: toolList(tools), stopWhen, assertApplied };

  // The reorganize pass may rework any point, but never moves it in time or off its transcript line.
  const reorganizeTools = {
    ...tools,
    edit_point: checkedTool(
      "Rewords or removes a point, found by its exact current text; it keeps its time and transcript line.",
      z.object({ subjectId: z.string().min(1), oldText: z.string(), text: z.string().min(1).optional(), remove: z.boolean().optional() }),
      (input) =>
        apply({ op: "edit_point", ...input, editableFrom: -Infinity }, `${input.subjectId}: ${input.remove ? "removed" : input.text ?? ""}`),
      reject,
    ),
    move_point: checkedTool(
      "Moves a point to the subject it belongs to; it keeps its time and transcript line.",
      z.object({ subjectId: z.string().min(1), text: z.string(), toSubjectId: z.string().min(1) }),
      (input) => apply({ op: "move_point", ...input }, `${input.subjectId} → ${input.toSubjectId}: ${input.text}`),
      reject,
    ),
    merge_subjects: checkedTool(
      "Folds one subject into another: its stretches and points move over with their times, and it is removed.",
      z.object({ from: z.string().min(1), into: z.string().min(1) }),
      (input) => apply({ op: "merge_subjects", ...input }, `${input.from} → ${input.into}`),
      reject,
    ),
  };
  return { tools: toolList(reorganizeTools), stopWhen, assertApplied };
}
