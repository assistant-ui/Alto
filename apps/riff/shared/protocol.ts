import { z } from "zod";

/**
 * A subject as the updater's file lists it. Where and when it was discussed lives in the timeline. A subject can sit
 * under one broader, top-level subject (`parentId`); nesting goes one level deep.
 */
const SubjectEntrySchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    summary: z.string(),
    status: z.enum(["active", "parked", "resolved"]),
    parentId: z.string().min(1).optional(),
  })
  .strict();

const at = z.number().nonnegative().describe("Seconds from the start of the session.");
const segmentId = z.string().optional().describe("The transcript segment this came from, when known.");

/** What became of a point: an action item that got done (shown checked off), or an idea that was dropped (struck through). */
const PointStateSchema = z.enum(["done", "discarded"]);

/**
 * One entry of the session timeline, ordered by `at`. A "span" entry marks the talk turning to a subject (the first
 * time, or a revisit); the stretch lasts until the next span entry. A "point" entry is a key point made on a subject;
 * a `sub` point elaborates the point before it on the same subject, and `history` keeps its earlier wordings.
 */
const TimelineEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("span"), at, segmentId, subjectId: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal("point"),
      at,
      segmentId,
      subjectId: z.string().min(1),
      text: z.string().min(1),
      sub: z.literal(true).optional(),
      state: PointStateSchema.optional(),
      history: z.array(z.string()).optional().describe("Earlier wordings of this point, oldest first."),
    })
    .strict(),
]);

/** The file the updater edits: a small registry of subjects, plus the timeline of what was said when. */
export const SubjectsFileSchema = z
  .object({ subjects: z.array(SubjectEntrySchema), timeline: z.array(TimelineEntrySchema) })
  .strict();

/** A stretch of the conversation, in seconds from the start of the session. */
export type Span = { start: number; end: number };
export type SubjectEntry = z.infer<typeof SubjectEntrySchema>;
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>;
export type PointEntry = TimelineEntry & { kind: "point" };
export type PointState = z.infer<typeof PointStateSchema>;
export type SubjectsFile = z.infer<typeof SubjectsFileSchema>;

/** A subject with the stretches of the conversation spent on it, gathered from the timeline. */
export type Subject = SubjectEntry & {
  /** Stretches of the conversation spent on this subject, in order. */
  spans: Span[];
};

const SegmentSchema = z.object({
  /** Set by the client, so a segment retried after a lost response is not stored twice. */
  id: z.string().max(64).optional(),
  start: z.number(),
  end: z.number(),
  speaker: z.number().optional(),
  text: z.string(),
});
export type Segment = z.infer<typeof SegmentSchema>;

/** One upload from the browser: newly finalized segments, plus the in-progress text that replaces the previous one. */
const SegmentUploadSchema = z.object({
  segments: z.array(SegmentSchema).max(200),
  /** Omitted: leave the stored partial alone. null: nothing is in progress. */
  partial: SegmentSchema.nullable().optional(),
});
export type SegmentUpload = z.infer<typeof SegmentUploadSchema>;

/** The models the live updater can run on, fastest first; each session picks one. */
export const UPDATER_MODELS = [
  { id: "claude-haiku-5-5", label: "Haiku 5.5", hint: "Fastest" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", hint: "Smarter, a little slower" },
  { id: "claude-opus-5-5", label: "Opus 5.5", hint: "Smartest, slowest" },
] as const;
export const DEFAULT_UPDATER_MODEL = UPDATER_MODELS[0].id;

export const SessionSettingsSchema = z.object({ updaterModel: z.string().min(1).max(64) });

/**
 * Words the transcriber should listen for (names, products, jargon), one list per account. The realtime transcriber
 * takes them as keyterms; it cannot learn a voice, so this is how it gets better at a person's vocabulary.
 */
export const DEFAULT_VOCABULARY = ["Riff"];
/** The realtime transcriber's own limits: it refuses the connection past 50 keyterms or 20 characters in one. */
export const MAX_VOCABULARY_TERMS = 50;
export const MAX_VOCABULARY_TERM_LENGTH = 20;
export const VocabularySchema = z.array(z.string().trim().min(1).max(MAX_VOCABULARY_TERM_LENGTH)).max(MAX_VOCABULARY_TERMS);

/** Token usage and price of one model request. */
export type ModelCall = {
  /** The model that answered, which can differ from the one asked for when a fallback kicks in. */
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** In US dollars; absent when the model has no known price. */
  costUsd?: number;
};

/** The name shown for the session owner's speech until their account name is known. */
export const DEFAULT_SPEAKER_NAME = "You";

export const speakerLabel = (speaker: number | undefined, name: string) =>
  speaker === undefined || speaker === 0 ? name : `Speaker ${speaker}`;

export type AgentRun = {
  id: string;
  startedAt: number;
  endedAt?: number;
  reason: string;
  reasoning: string;
  edits: { command: string; ok: boolean; detail: string }[];
  status: "queued" | "running" | "done" | "error";
  /** One entry per model request the run made, in order. */
  calls: ModelCall[];
  /** How many transcript segments existed when the run started; it took in everything before this index. */
  upTo?: number;
  error?: string;
};

/** Everything a session holds: the state its Durable Object stores and StateWire replicates to the browser. */
export type SessionState = {
  /** The subjects file exactly as the updater last wrote it; `timeline` and `subjects` come from it. */
  subjectsText: string;
  /** Everything the map records, in time order: where the talk turned to each subject, and each key point. */
  timeline: TimelineEntry[];
  /** Each subject with its stretches and key points gathered from the timeline (see subjectsFromFile). */
  subjects: Subject[];
  transcript: Segment[];
  /** What is being said right now and has not been finalized yet; replaced on every upload, never appended. */
  partial: Segment | null;
  runs: AgentRun[];
  /** How many transcript segments the updater has already taken in. */
  processed: number;
  /** Who is talking; labels the transcript and is given to the models. */
  speakerName: string;
  /** The model the live updater runs on (see UPDATER_MODELS). */
  updaterModel: string;
};
