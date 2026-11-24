import { motion } from "motion/react";
import { Mic, ScrollText, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { appos } from "appos-client";
import type { Segment } from "@shared/protocol";
import { useStickToBottom } from "@/hooks/use-stick-to-bottom";
import { TRANSCRIPT_COOKIE, useTranscriptPanel } from "@/hooks/use-transcript-panel";
import { CommandBar } from "@/components/command-bar";
import { ExportImageDialog } from "@/components/export-image-dialog";
import { ModelPicker } from "@/components/model-picker";
import { RecordButton } from "@/components/record-button";
import { RecordingAlert } from "@/components/recording-alert";
import { AiAlert, RecordingMenu } from "@/components/recording-menu";
import { TranscriptPanel } from "@/components/transcript-panel";
import { SubjectDialog } from "@/components/subject-dialog";
import { SubjectTimeline } from "@/components/timeline/subject-timeline";
import { VocabularyDialog } from "@/components/vocabulary-dialog";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sidebar, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useTranscription } from "@/hooks/use-transcription";
import { useVocabulary } from "@/hooks/use-vocabulary";
import { cn } from "@/lib/utils";
import { buildTimeline, type TranscriptTarget } from "@/lib/timeline";
import { type Recording, useRecording, useRecordingState } from "@/engine/store";

/** The subject with the most talk time names the recording (as Riff's server named its sessions). */
function mainSubjectTitle(subjects: readonly { title: string; spans: { start: number; end: number }[] }[]) {
  let best: { title: string; seconds: number } | undefined;
  for (const subject of subjects) {
    const seconds = subject.spans.reduce((sum, span) => sum + span.end - span.start, 0);
    if (!best || seconds > best.seconds) best = { title: subject.title, seconds };
  }
  return best?.title ?? null;
}

/** One frame is one recording: the appOS file it was opened as. */
export default function App() {
  const recording = useRecording();
  if (!recording) return null;
  return <SessionView recording={recording} />;
}

const exportDate = new Intl.DateTimeFormat([], { month: "short", day: "numeric" });

/** Matches the sidebars' slide (see Sidebar in ui/sidebar.tsx). */
const PANEL_TRANSITION = { duration: 0.2, ease: "easeOut" } as const;

/** Hands the transcript sidebar's controls to the view, which sits outside that sidebar's provider. */
function SidebarHandle({ name, handle }: { name: string; handle: React.RefObject<ReturnType<typeof useSidebar> | null> }) {
  handle.current = useSidebar(name);
  return null;
}

function SessionView({ recording }: { recording: Recording }) {
  const state = useRecordingState(recording);
  const session = recording.session;
  const { runs, transcript, partial, processed, speakerName, updaterModel, subjects, timeline } = state;
  const pushSegments = useCallback(
    (segments: Segment[]) => session.receive({ segments: segments.map((s) => ({ ...s, id: s.id ?? crypto.randomUUID() })) }),
    [session],
  );
  const setPartial = useCallback((value: Segment | null) => session.receive({ segments: [], partial: value }), [session]);
  const vocabulary = useVocabulary();
  const [vocabularyOpen, setVocabularyOpen] = useState(false);
  const { status, error, needsSettings, notice, startedAt, elapsed, level, start, stop, dismiss } = useTranscription(
    pushSegments,
    setPartial,
    vocabulary.terms,
  );
  const [now, setNow] = useState(Date.now());
  const panel = useTranscriptPanel();
  const [openSubjectId, setOpenSubjectId] = useState<string | null>(null);
  /** The export as an image, while it is open: of the whole session, or of the points selected when it was opened. */
  const [exporting, setExporting] = useState<{ points?: ReadonlySet<string> } | null>(null);
  /** The header spot the timeline puts its selection controls in. */
  const [selectionSlot, setSelectionSlot] = useState<HTMLElement | null>(null);
  // Bumped on every click, so clicking the same point twice scrolls to it again.
  const [jump, setJump] = useState<(TranscriptTarget & { n: number }) | null>(null);

  useEffect(() => {
    if (status !== "listening") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);

  // The file is named after what it is about, like Riff's session list did.
  const title = mainSubjectTitle(subjects);
  useEffect(() => {
    if (!title) return;
    document.title = `${title} · Riff`;
    const timer = setTimeout(() => void appos.setTitle(title).catch(() => {}), 2000);
    return () => clearTimeout(timer);
  }, [title]);

  const blocks = useMemo(
    () => buildTimeline(subjects, timeline),
    [subjects, timeline],
  );
  const openSubject = subjects.find((s) => s.id === openSubjectId);
  const timelineScroll = useStickToBottom<HTMLDivElement>(blocks);
  const jumpTo = (target: TranscriptTarget) => {
    panel.openTranscript();
    setJump((prev) => ({ at: target.at, segmentId: target.segmentId, n: (prev?.n ?? 0) + 1 }));
  };
  const updating = runs.some((run) => run.status === "running" || run.status === "queued");
  // A run that failed for want of AI (no key, or turned off for Riff) says so, with the way to fix it.
  const lastRun = runs.at(-1);
  const aiProblem = lastRun?.status === "error" && /appOS Settings/.test(lastRun.error ?? "") ? lastRun.error! : null;
  const active = status === "listening" || status === "connecting";
  // One page is one session: stopping pauses the clock, and starting again continues after the last thing heard.
  const recorded = Math.max(elapsed, transcript.at(-1)?.end ?? 0);
  const clock = startedAt && active ? (now - startedAt) / 1000 : recorded;

  return (
    <div className="flex h-dvh min-h-0">
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <SidebarProvider
          name="transcript"
          cookieName={TRANSCRIPT_COOKIE}
          keyboardShortcut="j"
          open={panel.open}
          onOpenChange={panel.onOpenChange}
          width={panel.width}
          onWidthChange={panel.setWidth}
          minWidth={280}
          maxWidth={() => Math.max(280, window.innerWidth * 0.6)}
          className="h-full min-h-0"
        >
          <SidebarHandle name="transcript" handle={panel.sidebar} />
          <div className="relative flex min-w-0 flex-1 flex-col">
            {/*
              Controls float over the top of the timeline, which leaves room above its first subject for them. On a phone
              the timeline runs right under them, so it fades out behind them.
            */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 p-3 max-md:bg-linear-to-b max-md:from-background max-md:from-60% max-md:to-transparent max-md:pb-6">
              <div className="pointer-events-auto flex items-center gap-2">
                <RecordingMenu
                  onNew={() => void appos.newLiveFile().catch((e: unknown) => console.warn(e))}
                  onVocabulary={() => setVocabularyOpen(true)}
                  onExport={() => setExporting({})}
                  canExport={subjects.length > 0}
                />
                {updating && (
                  <Badge variant="secondary" className="bg-secondary/80 backdrop-blur">
                    <Sparkles className="animate-pulse" aria-hidden /> Updating
                  </Badge>
                )}
                <span ref={setSelectionSlot} className="contents" />
              </div>
              <div className="pointer-events-auto flex items-center">
                <RecordButton status={status} level={level} clock={clock} onStart={() => void start(recorded)} onStop={stop} />
                {/*
                  Folds away while the transcript is open, in step with the panel, so the record pill slides over into
                  its place instead of leaving a gap. Folded, the toggle overflows to the left of the empty slot, which
                  keeps it measurable at the spot it reappears in.
                */}
                {/* It also fades while folding, so its hover background isn't left as a sliver under the record pill. */}
                <span
                  className={cn(
                    "flex justify-end overflow-hidden transition-[width,opacity] duration-200 ease-out",
                    panel.open ? "w-0 opacity-0" : "w-9",
                  )}
                  aria-hidden={panel.open}
                  inert={panel.open}
                >
                  <span className="shrink-0 pl-2">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <SidebarTrigger sidebar="transcript" className="rounded-full bg-background/80 backdrop-blur" aria-label="Show the transcript">
                          <span ref={panel.toggleIconRef} className={cn("flex", panel.flight && "invisible")}>
                            <ScrollText />
                          </span>
                        </SidebarTrigger>
                      </TooltipTrigger>
                      <TooltipContent>Show the transcript (⌘J)</TooltipContent>
                    </Tooltip>
                  </span>
                </span>
              </div>
              {/* Under the record button, so it is never hidden behind the controls floating over the timeline. */}
              {notice && !error && (
                <p role="status" className="flex basis-full justify-end text-xs text-muted-foreground">
                  {notice}
                </p>
              )}
              {aiProblem && !error && (
                <div className="pointer-events-auto flex basis-full justify-end">
                  <AiAlert message={aiProblem} />
                </div>
              )}
              {error && (
                <div className="pointer-events-auto flex basis-full justify-end">
                  <RecordingAlert
                    status={status}
                    error={error}
                    needsSettings={needsSettings}
                    onRetry={() => void start(recorded)}
                    onDismiss={dismiss}
                  />
                </div>
              )}
            </div>
            <ScrollArea
              className="min-h-0 flex-1"
              viewportRef={timelineScroll.ref}
              onViewportScroll={timelineScroll.onScroll}
              aria-label="Subjects discussed"
            >
              <div className="px-4">
                {subjects.length === 0 ? (
                  <div className="mt-16 mb-4 flex min-h-60 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-center">
                    <Mic className="size-6 text-muted-foreground" aria-hidden />
                    <p className="font-medium">{active ? "Listening…" : "Start talking to map your conversation"}</p>
                    <p className="max-w-sm text-sm text-muted-foreground">
                      Subjects appear here as they come up. Open the transcript to see what was heard.
                    </p>
                  </div>
                ) : (
                  <SubjectTimeline
                    blocks={blocks}
                    transcript={transcript}
                    onJump={jumpTo}
                    onOpenSubject={setOpenSubjectId}
                    selectionSlot={selectionSlot}
                    onExportImage={(points) => setExporting({ points: new Set(points) })}
                  />
                )}
              </div>
            </ScrollArea>
            <CommandBar
              runs={runs}
              disabled={subjects.length === 0}
              onCommand={(instruction, id) => {
                if (!session.reorganize("a command from the person running the session.", instruction, id)) {
                  throw new Error("The agent is already reworking the map; try again when it finishes.");
                }
              }}
            />
          </div>
          <Sidebar side="right" className="[&>[data-sidebar=sidebar]]:bg-background">
            <TranscriptPanel
              transcript={transcript}
              partial={partial}
              processed={processed}
              runs={runs}
              speakerName={speakerName}
              jump={jump}
              iconRef={panel.titleIconRef}
              iconHidden={!!panel.flight}
              actions={<ModelPicker onPick={(model) => session.setUpdaterModel(model)} value={updaterModel} />}
            />
            <SidebarRail />
          </Sidebar>
        </SidebarProvider>
      </div>
      {panel.flight && (
        <motion.span
          key={panel.flight.id}
          ref={panel.flyingIconRef}
          className="pointer-events-none fixed z-50 flex text-muted-foreground"
          initial={{ left: panel.flight.from.left, top: panel.flight.from.top, width: panel.flight.from.width }}
          animate={{ left: panel.flight.to.left, top: panel.flight.to.top, width: panel.flight.to.width }}
          transition={PANEL_TRANSITION}
          onAnimationComplete={panel.endFlight}
          aria-hidden
        >
          <ScrollText className="size-full" />
        </motion.span>
      )}
      <ExportImageDialog
        open={!!exporting}
        onClose={() => setExporting(null)}
        meta={{
          title: title ?? `Notes from ${exportDate.format(recording.createdAt)}`,
          createdAt: recording.createdAt,
          lengthS: recorded,
        }}
        blocks={blocks}
        {...(exporting?.points ? { points: exporting.points } : {})}
      />
      <VocabularyDialog open={vocabularyOpen} terms={vocabulary.terms} onSave={vocabulary.save} onClose={() => setVocabularyOpen(false)} />
      <SubjectDialog
        subject={openSubject}
        blocks={blocks.filter((block) => block.subject.id === openSubjectId)}
        onJump={(target) => {
          setOpenSubjectId(null);
          jumpTo(target);
        }}
        onClose={() => setOpenSubjectId(null)}
      />
    </div>
  );
}
