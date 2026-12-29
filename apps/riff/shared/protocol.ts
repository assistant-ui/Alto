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

/** One finalized line of the transcript (or the words still being spoken), in seconds from the start of the session. */
export type Segment = { id: string; start: number; end: number; speaker?: number; text: string };
/** Words as transcription hands them over, before they are stored as a line with an id. */
export type Utterance = Omit<Segment, "id">;

/** The models the live updater can run on, fastest first; each session picks one. */
export const UPDATER_MODELS = [
  { id: "claude-haiku-5-5", label: "Haiku 5.5", hint: "Fastest" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", hint: "Smarter, a little slower" },
  { id: "claude-opus-5-5", label: "Opus 5.5", hint: "Smartest, slowest" },
] as const;
export const DEFAULT_UPDATER_MODEL = UPDATER_MODELS[0].id;

/**
 * Words the transcriber should listen for (names, products, jargon). The realtime transcriber
 * takes them as keyterms; it cannot learn a voice, so this is how it gets better at a person's vocabulary. They are
 * kept on this device, for all of its recordings.
 */
export const DEFAULT_VOCABULARY = ["Riff"];
/**
 * The realtime transcriber's limits, which the shell enforces by cutting keyterms to them before it connects
 * (workers/dashboard/src/runtime/capabilities/voice.ts). Riff checks them here only so the vocabulary dialog can say
 * what would be cut; on-device recognition ignores keyterms.
 */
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

/** The label of the session owner's speech (speaker 0); an embedding page may give its own. */
export const DEFAULT_SPEAKER_NAME = "You";

export const speakerLabel = (speaker: number | undefined, name: string) =>
  speaker === undefined || speaker === 0 ? name : `Speaker ${speaker}`;

export type AgentRun = {
  id: string;
  /** Its number in the recording, counting runs the log no longer keeps. */
  n: number;
  startedAt: number;
  endedAt?: number;
  reason: string;
  reasoning: string;
  edits: { command: string; ok: boolean; detail: string }[];
  status: "running" | "done" | "error";
  /** One entry per model request the run made, in order. */
  calls: ModelCall[];
  /** For an updater run that succeeded, the transcript lines it took in: from `from` up to, not including, `upTo`. */
  from?: number;
  upTo?: number;
  error?: string;
  /** The error's code, when it had one (an AI error's "not-configured", "denied", "over-limit", …). */
  errorCode?: string;
  /** How many tries this updater run stands for, when more than one: a failing streak is kept as one run, its latest try. */
  tries?: number;
  /** On the latest reorganize pass only, when it alone changed the map: the map before it and as it left it, for Undo. */
  before?: string;
  after?: string;
};

/** Everything a recording holds; Recording keeps it in this origin's IndexedDB. */
export type SessionState = {
  /** The subjects file exactly as the updater last wrote it; the timeline and subjects are read from it. */
  subjectsText: string;
  transcript: Segment[];
  /** What is being said right now and has not been finalized yet; replaced as it changes, never appended. */
  partial: Utterance | null;
  runs: AgentRun[];
  /** How many transcript segments the updater has already taken in. */
  processed: number;
  /** The model the live updater runs on (see UPDATER_MODELS). */
  updaterModel: string;
  /** Set while updater runs fail: the last error. The page shows it with Try again. */
  failing: { error: string; errorCode?: string } | null;
};
