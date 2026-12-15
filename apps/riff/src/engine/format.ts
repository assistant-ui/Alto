import { DEFAULT_SPEAKER_NAME, speakerLabel, type Utterance } from "@shared/protocol.ts";
import { formatOffset } from "../lib/format.ts";

export function formatSegments(segments: Utterance[]) {
  if (segments.length === 0) return "(none)";
  return segments
    .map((s) => `[${formatOffset(s.start)}, t=${Math.floor(s.start)}s] ${speakerLabel(s.speaker, DEFAULT_SPEAKER_NAME)}: ${s.text}`)
    .join("\n");
}
