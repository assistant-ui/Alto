import { Mic, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { useCanWrite } from "alto-ui/live";
import { newFile } from "alto-ui/new-file";
import { onPageBack } from "alto-ui/on-page-away";
import { DEFAULT_SPEAKER_NAME, type Utterance } from "../shared/protocol";
import { subjectsFromFile } from "../shared/timeline";
import { useFoot } from "alto-ui/use-foot";
import { CommandBar } from "./components/command-bar";
import { ExportImageDialog } from "./components/export-image-dialog";
import { MapLayout } from "./components/map-layout";
import { ModelPicker } from "./components/model-picker";
import { RecordButton } from "./components/record-button";
import { RecordingAlert } from "./components/recording-alert";
import { RecordingMenu, UpdaterAlert } from "./components/recording-menu";
import { SaveAlert } from "./components/save-alert";
import { SubjectTimeline } from "./components/timeline/subject-timeline";
import { VocabularyDialog } from "./components/vocabulary-dialog";
import { Badge } from "./components/ui/badge";
import { ScrollArea } from "./components/ui/scroll-area";
import { useTranscription } from "./hooks/use-transcription";
import { useVocabulary } from "./hooks/use-vocabulary";
import { buildTimeline } from "./components/timeline/build-timeline";
import { parse } from "./engine/subjects-file";
import { openFile } from "./engine/move-in";
import { type Recording, useRecording, useRecordingState } from "./engine/store";

/** The subject with the most talk time names the recording. */
function mainSubjectTitle(subjects: readonly { title: string; spans: { start: number; end: number }[] }[]) {
  let best: { title: string; seconds: number } | undefined;
  for (const subject of subjects) {
    const seconds = subject.spans.reduce((sum, span) => sum + span.end - span.start, 0);
    if (!best || seconds > best.seconds) best = { title: subject.title, seconds };
  }
  return best?.title ?? null;
}

function CantOpen() {
  return (
    <div role="alert" className="flex h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <p>This recording can't be opened right now. Nothing in it was changed.</p>
      <button type="button" className="rounded-md border px-3 py-1.5 text-sm" onClick={() => location.reload()}>
        Try again
      </button>
    </div>
  );
}

/** One frame is one recording: the Alto file it was opened as. */
export default function App() {
  const [file, setFile] = useState<{ worker?: LiveWorker } | "failed">();
  useEffect(() => {
    openFile().then(setFile, (e: unknown) => {
      // Not knowing which file this is (or unable to read it), the page opens none, and writes none, until it asks again.
      console.error("[riff] couldn't open the recording:", e);
      setFile("failed");
    });
  }, []);
  if (!file) return null;
  if (file === "failed") return <CantOpen />;
  return <Opened worker={file.worker} />;
}

/** Mounted once the file is known, so the person's role is known before the recording opens, and followed while it's open. */
function Opened({ worker }: { worker?: LiveWorker }) {
  // A file on this device has no roles: it is the person's own.
  const writer = useCanWrite(worker);
  const recording = useRecording(writer);
  if (!recording) return null;
  if (recording === "failed") return <CantOpen />;
  // A read-only tab that takes over gets a new Recording, and a fresh view of it.
  return <SessionView key={String(recording.readOnly)} recording={recording} writer={writer} />;
}

const exportDate = new Intl.DateTimeFormat([], { month: "short", day: "numeric" });

function SessionView({ recording, writer }: { recording: Recording; writer: boolean }) {
  const state = useRecordingState(recording);
  const saveError = useSyncExternalStore(recording.subscribe, () => recording.saveError);
  const session = recording.session;
  const readOnly = recording.readOnly;
  const { runs, transcript, partial, processed, updaterModel, subjectsText, failing } = state;
  const file = useMemo(() => parse(subjectsText), [subjectsText]);
  // The stretch being talked about now ends at the latest thing heard.
  const heardUntil = Math.max(transcript.at(-1)?.end ?? 0, partial?.end ?? 0);
  const subjects = useMemo(() => subjectsFromFile(file, heardUntil), [file, heardUntil]);
  const pushSegments = useCallback((lines: Utterance[]) => session.addLines(lines), [session]);
  const setPartial = useCallback((value: Utterance | null) => session.setPartial(value), [session]);
  const vocabulary = useVocabulary();
  /** A new object each time it opens: a late save closes only the dialog it came from. */
  const [vocabularyOpen, setVocabularyOpen] = useState<object>();
  const { status, error, needsSettings, notice, startedAt, elapsed, level, start, stop, dismiss } = useTranscription(
    pushSegments,
    setPartial,
    vocabulary.terms,
  );
  const [now, setNow] = useState(Date.now());
  /** The export as an image, while it is open: of the whole session, or of the points selected when it was opened. */
  const [exporting, setExporting] = useState<{ points?: ReadonlySet<string> } | null>(null);
  /** The header spot the timeline puts its selection controls in. */
  const [selectionSlot, setSelectionSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (status !== "listening") return;
    // From the moment listening starts, so a resumed clock doesn't show the last tick from before the pause.
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);

  // Coming back to the page (from Alto Settings, say) tries a failing updater again at once.
  useEffect(() => onPageBack(() => session.retry()), [session]);

  // The file is named after what it is about.
  const title = mainSubjectTitle(subjects);
  useEffect(() => {
    if (!title) return;
    document.title = `${title} · Riff`;
    const timer = setTimeout(() => void alto.setTitle(title).catch(() => {}), 2000);
    return () => clearTimeout(timer);
  }, [title]);

  const blocks = useMemo(() => buildTimeline(subjects, file.timeline), [subjects, file]);
  const timeline = useRef<HTMLDivElement>(null);
  const foot = useFoot(timeline, 40);
  const updating = runs.some((run) => run.status === "running");
  const undoable = !readOnly && runs.some((run) => run.after === subjectsText);
  const active = status === "listening" || status === "connecting";
  // One page is one session: stopping pauses the clock, and starting again continues after the last thing heard.
  const recorded = Math.max(elapsed, transcript.at(-1)?.end ?? 0);
  const clock = startedAt && active ? (now - startedAt) / 1000 : recorded;
  const record = () => {
    session.retry();
    void start(recorded);
  };

  return (
    <>
      <MapLayout
        remember
        subjects={subjects}
        blocks={blocks}
        controls={
          <>
            <RecordingMenu
              onNew={() => void newFile().catch((e: unknown) => console.warn(e))}
              onVocabulary={() => setVocabularyOpen({})}
              onExport={() => setExporting({})}
              canExport={subjects.length > 0}
            />
            {updating && (
              <Badge variant="secondary" className="bg-secondary/80 backdrop-blur">
                <Sparkles className="animate-pulse" aria-hidden /> Updating
              </Badge>
            )}
            <span ref={setSelectionSlot} className="contents" />
          </>
        }
        trailing={readOnly ? undefined : <RecordButton status={status} level={level} clock={clock} onStart={record} onStop={stop} />}
        notices={
          <>
            {readOnly && (
              <p role="status" className="flex basis-full justify-end text-xs text-muted-foreground">
                {writer ? "This recording is open in another tab. This tab follows it, and takes over when that one closes." : "View only"}
              </p>
            )}
            {recording.replacedOlder && (
              <p role="status" className="flex basis-full justify-end text-xs text-muted-foreground">
                Another device saved this recording. {recording.replacedOlder.lines && "Your new lines were added to it. "}
                {recording.replacedOlder.leftMap && "This page's changes to the map weren't added."}
              </p>
            )}
            {/* Under the record button, so it is never hidden behind the controls floating over the timeline. */}
            {notice && !error && (
              <p role="status" className="flex basis-full justify-end text-xs text-muted-foreground">
                {notice}
              </p>
            )}
            {failing && !error && !readOnly && (
              <div className="pointer-events-auto flex basis-full justify-end">
                <UpdaterAlert failing={failing} onRetry={() => session.retry()} />
              </div>
            )}
            {saveError && (
              <div className="pointer-events-auto flex basis-full justify-end">
                <SaveAlert error={saveError} />
              </div>
            )}
            {error && (
              <div className="pointer-events-auto flex basis-full justify-end">
                <RecordingAlert status={status} error={error} needsSettings={needsSettings} onRetry={record} onDismiss={dismiss} />
              </div>
            )}
          </>
        }
        footer={
          <CommandBar
            runs={runs}
            disabled={readOnly || subjects.length === 0}
            onUndo={undoable ? () => session.undoReorganize() : undefined}
            onCommand={(instruction) => {
              const run = session.reorganize("a command from the person running the session.", instruction);
              if (!run) throw new Error("The agent is already reworking the map; try again when it finishes.");
              return run;
            }}
          />
        }
        panel={{
          transcript,
          partial,
          processed,
          runs,
          speakerName: DEFAULT_SPEAKER_NAME,
          actions: readOnly ? undefined : <ModelPicker onPick={(model) => session.setUpdaterModel(model)} value={updaterModel} />,
        }}
      >
        {({ jumpTo, openSubject }) => (
          <ScrollArea className="min-h-0 flex-1" viewportRef={timeline} viewportProps={foot.handlers} aria-label="Subjects discussed">
            <div className="px-4">
              {subjects.length === 0 ? (
                <div className="mt-16 mb-4 flex min-h-60 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-center">
                  <Mic className="size-6 text-muted-foreground" aria-hidden />
                  <p className="font-medium">{active ? "Listening…" : "Start talking to map your conversation"}</p>
                  <p className="max-w-sm text-sm text-muted-foreground">Subjects appear here as they come up. Open the transcript to see what was heard.</p>
                </div>
              ) : (
                <SubjectTimeline
                  blocks={blocks}
                  transcript={transcript}
                  onJump={jumpTo}
                  onOpenSubject={openSubject}
                  selectionSlot={selectionSlot}
                  onExportImage={(points) => setExporting({ points: new Set(points) })}
                />
              )}
            </div>
          </ScrollArea>
        )}
      </MapLayout>
      {exporting && (
        <ExportImageDialog
          onClose={() => setExporting(null)}
          meta={{
            title: title ?? `Notes from ${exportDate.format(recording.createdAt)}`,
            createdAt: recording.createdAt,
            lengthS: recorded,
          }}
          blocks={blocks}
          {...(exporting.points ? { points: exporting.points } : {})}
        />
      )}
      <VocabularyDialog open={!!vocabularyOpen} canEdit={writer} terms={vocabulary.terms} onSave={vocabulary.save} onClose={() => setVocabularyOpen((now) => (now === vocabularyOpen ? undefined : now))} />
    </>
  );
}
