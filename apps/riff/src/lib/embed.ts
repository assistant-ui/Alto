// Riff embedded in another page (/embed): that page frames this app and
// sends it one finished conversation to show, read-only. Nothing is stored
// and no shell capability is used.
//   1. The app posts { type: "riff:embed-ready" } to its parent's origin.
//   2. The parent answers { type: "riff:embed", title, segments, subjectsText,
//      speakerName? }: the transcript as Riff's segments, the map as a
//      subjects file, and what speaker 0 is called.
//   3. The app shows it; a message it can't read gets
//      { type: "riff:embed-failed", error } back. A later riff:embed replaces it.
// Only the parent window, on its own origin, is heard and answered. Any site
// may embed this: it only ever shows what that site itself sent.
import { z } from "zod";
import { DEFAULT_SPEAKER_NAME, type Segment, type Subject, type TimelineEntry } from "../../shared/protocol.ts";
import { subjectsFromFile } from "../../shared/timeline.ts";
import { parse } from "../engine/subjects-file.ts";

export const EMBED_PATH = "/embed";

/** Generous for a long call, small enough that a page can't make this frame chew on anything huge. */
const MAX_SEGMENTS = 20_000;
const MAX_TEXT = 4_000;
const MAX_SUBJECTS_TEXT = 1_000_000;

const EmbedSchema = z.object({
  type: z.literal("riff:embed"),
  title: z.string().max(1_000),
  segments: z
    .array(
      z.object({
        id: z.string().max(64).optional(),
        start: z.number().nonnegative(),
        end: z.number().nonnegative(),
        speaker: z.number().int().nonnegative().max(1_000).optional(),
        text: z.string().max(MAX_TEXT),
      }),
    )
    .max(MAX_SEGMENTS),
  subjectsText: z.string().max(MAX_SUBJECTS_TEXT),
  speakerName: z.string().max(200).optional(),
});

/** One conversation as the read-only view shows it. */
export type EmbeddedSession = {
  title: string;
  speakerName: string;
  transcript: Segment[];
  subjects: Subject[];
  timeline: TimelineEntry[];
};

/**
 * The conversation in a riff:embed message, "invalid" for one that doesn't
 * check out, null for any other message.
 */
export function readEmbedMessage(data: unknown): EmbeddedSession | "invalid" | null {
  if (typeof data !== "object" || data === null || (data as { type?: unknown }).type !== "riff:embed") return null;
  const body = EmbedSchema.safeParse(data);
  if (!body.success) return "invalid";
  let file;
  try {
    file = parse(body.data.subjectsText);
  } catch {
    return "invalid";
  }
  const transcript = body.data.segments.map((s, i) => ({ ...s, id: s.id ?? String(i) }));
  const end = Math.max(0, ...transcript.map((s) => s.end));
  const speakerName = body.data.speakerName?.trim().slice(0, 60);
  return {
    title: body.data.title.trim().slice(0, 120) || "Untitled",
    speakerName: speakerName || DEFAULT_SPEAKER_NAME,
    transcript,
    subjects: subjectsFromFile(file, end),
    timeline: file.timeline,
  };
}

/** The parent's origin, by the SDK's rule. */
export { parentOrigin } from "../../../../packages/appos-client/src/parent-origin.ts";
