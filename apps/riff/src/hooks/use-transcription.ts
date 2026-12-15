import { useCallback, useEffect, useRef, useState } from "react";
import { appos, type VoiceEvent } from "@assistant-ui/appos";
import type { Utterance } from "@shared/protocol";

export type TranscriptionStatus = "idle" | "connecting" | "listening" | "error";

/**
 * Live transcription through appOS (appos.voice): the shell holds the mic and the provider the user picked in
 * Settings (on this device, or ElevenLabs with their key), and hands back text. Finalized lines go to `onSegments`,
 * the words still being spoken to `onPartial` (null once committed). Stopping pauses the session clock; starting again
 * resumes it, so segment times keep counting up.
 */
export function useTranscription(
  onSegments: (segments: Utterance[]) => void,
  onPartial: (partial: Utterance | null) => void,
  /** Words to listen for; the ElevenLabs provider takes them, on-device recognition ignores them. */
  vocabulary: readonly string[] = [],
) {
  const [status, setStatus] = useState<TranscriptionStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  /** The error asks the user to set something up in appOS Settings. */
  const [needsSettings, setNeedsSettings] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Wall-clock time the session clock reads zero at, shifted forward past any paused time. */
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const elapsedRef = useRef(0);
  const [level, setLevel] = useState(0);
  const sessionRef = useRef<{ stop(): void } | null>(null);
  const onSegmentsRef = useRef(onSegments);
  onSegmentsRef.current = onSegments;
  const onPartialRef = useRef(onPartial);
  onPartialRef.current = onPartial;
  const vocabularyRef = useRef(vocabulary);
  vocabularyRef.current = vocabulary;

  const start = useCallback(async (resumeFrom = 0) => {
    if (sessionRef.current) return;
    setStatus("connecting");
    setError(null);
    setNeedsSettings(false);
    setNotice(null);
    const offset = Math.max(elapsedRef.current, resumeFrom);
    let clockStart: number | null = null;
    let failed = false;
    const onEvent = (e: VoiceEvent) => {
      switch (e.event) {
        case "listening":
          clockStart = Date.now() - offset * 1000;
          setStartedAt(clockStart);
          setStatus("listening");
          setNotice(
            e.provider !== "device" || e.onDevice
              ? null
              : e.downloading
                ? "Downloading on-device speech; your browser's speech service transcribes until it's ready."
                : "Your browser's speech service is transcribing.",
          );
          break;
        case "level":
          setLevel(e.level);
          break;
        case "partial":
          onPartialRef.current(e.text ? { start: e.start + offset, end: e.start + offset, text: e.text } : null);
          break;
        case "final":
          onSegmentsRef.current([
            { start: e.start + offset, end: e.end + offset, text: e.text, ...(e.speaker === undefined ? {} : { speaker: e.speaker }) },
          ]);
          break;
        case "error":
          failed = true;
          setError(e.message);
          setNeedsSettings(e.code === "not-configured" || e.code === "denied" || e.code === "unavailable");
          break;
        case "end":
          sessionRef.current = null;
          onPartialRef.current(null);
          if (clockStart !== null) {
            elapsedRef.current = (Date.now() - clockStart) / 1000;
            setElapsed(elapsedRef.current);
          }
          setLevel(0);
          setStatus(failed ? "error" : "idle");
          break;
      }
    };
    sessionRef.current = appos.voice.transcribe({ language: navigator.language || "en-US", keyterms: [...vocabularyRef.current] }, onEvent);
  }, []);

  const stop = useCallback(() => {
    sessionRef.current?.stop();
    setNotice(null);
  }, []);

  useEffect(() => () => sessionRef.current?.stop(), []);

  /** Clears an error without starting. */
  const dismiss = useCallback(() => {
    setError(null);
    setNeedsSettings(false);
    setStatus((current) => (current === "error" ? "idle" : current));
  }, []);

  return { status, error, needsSettings, notice, startedAt, elapsed, level, start, stop, dismiss };
}
