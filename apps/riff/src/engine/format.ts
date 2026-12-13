import { DEFAULT_SPEAKER_NAME, type Segment, speakerLabel } from "@shared/protocol.ts";

/** Seconds as m:ss, or h:mm:ss past an hour. */
const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60) % 60);
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
};

export function formatSegments(segments: Segment[], speakerName = DEFAULT_SPEAKER_NAME) {
  if (segments.length === 0) return "(none)";
  return segments
    .map((s) => `[${clock(s.start)}, t=${Math.floor(s.start)}s] ${speakerLabel(s.speaker, speakerName)}: ${s.text}`)
    .join("\n");
}
