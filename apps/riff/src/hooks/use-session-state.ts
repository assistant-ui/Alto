import { useStatewire } from "statewire";
import { StatewireHttp } from "statewire/http";
import { type AgentRun, DEFAULT_SPEAKER_NAME, DEFAULT_UPDATER_MODEL, type Segment, type SessionState, type Subject, type TimelineEntry } from "@shared/protocol";

const NO_SUBJECTS: Subject[] = [];
const NO_TIMELINE: TimelineEntry[] = [];
const NO_RUNS: AgentRun[] = [];
const NO_SEGMENTS: Segment[] = [];

/** The session's live state, replicated from its Durable Object over StateWire. */
export function useSessionState(sessionId: string) {
  const { state } = useStatewire<SessionState | undefined>({
    transport: StatewireHttp({ url: `/api/sessions/${sessionId}` }),
  });

  return {
    /** Whether the first copy of the state has arrived. */
    loaded: state !== undefined,
    subjects: state?.subjects ?? NO_SUBJECTS,
    timeline: state?.timeline ?? NO_TIMELINE,
    runs: state?.runs ?? NO_RUNS,
    transcript: state?.transcript ?? NO_SEGMENTS,
    processed: state?.processed ?? 0,
    speakerName: state?.speakerName ?? DEFAULT_SPEAKER_NAME,
    updaterModel: state?.updaterModel ?? DEFAULT_UPDATER_MODEL,
  };
}
