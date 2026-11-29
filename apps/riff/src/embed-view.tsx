import { motion } from "motion/react";
import { ScrollText } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { TRANSCRIPT_COOKIE, useTranscriptPanel } from "@/hooks/use-transcript-panel";
import { useSidebar } from "@/components/ui/sidebar";
import { SubjectDialog } from "@/components/subject-dialog";
import { SubjectTimeline } from "@/components/timeline/subject-timeline";
import { TranscriptPanel } from "@/components/transcript-panel";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sidebar, SidebarProvider, SidebarRail, SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "appos-ui";
import { type EmbeddedSession, parentOrigin, readEmbedMessage } from "@/lib/embed";
import { buildTimeline, type TranscriptTarget } from "@/lib/timeline";
import { cn } from "@/lib/utils";

const PANEL_TRANSITION = { duration: 0.2, ease: "easeOut" } as const;

function SidebarHandle({ name, handle }: { name: string; handle: React.RefObject<ReturnType<typeof useSidebar> | null> }) {
  handle.current = useSidebar(name);
  return null;
}

/**
 * /embed (lib/embed.ts): another page frames Riff and sends it one finished conversation, shown read-only: the
 * timeline, subjects and transcript, with no recording, commands or model. Nothing is stored.
 */
export function EmbedApp() {
  const [session, setSession] = useState<EmbeddedSession | null>(null);
  useEffect(() => {
    const origin = parentOrigin();
    if (!origin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== origin) return;
      const read = readEmbedMessage(event.data);
      if (!read) return;
      if (read === "invalid") return window.parent.postMessage({ type: "riff:embed-failed", error: "Riff couldn't read that conversation." }, origin);
      setSession(read);
      document.title = `${read.title} · Riff`;
    };
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ type: "riff:embed-ready" }, origin);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  return session ? <EmbedView session={session} /> : null;
}

function EmbedView({ session }: { session: EmbeddedSession }) {
  const { subjects, timeline, transcript, speakerName } = session;
  const panel = useTranscriptPanel();
  const [openSubjectId, setOpenSubjectId] = useState<string | null>(null);
  const [selectionSlot, setSelectionSlot] = useState<HTMLElement | null>(null);
  const [jump, setJump] = useState<(TranscriptTarget & { n: number }) | null>(null);
  const blocks = useMemo(() => buildTimeline(subjects, timeline), [subjects, timeline]);
  const openSubject = subjects.find((s) => s.id === openSubjectId);
  const jumpTo = (target: TranscriptTarget) => {
    panel.openTranscript();
    setJump((prev) => ({ at: target.at, segmentId: target.segmentId, n: (prev?.n ?? 0) + 1 }));
  };

  return (
    <div className="flex h-dvh min-h-0" data-riff-embed>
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
            <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 p-3 max-md:bg-linear-to-b max-md:from-background max-md:from-60% max-md:to-transparent max-md:pb-6">
              <div className="pointer-events-auto flex items-center gap-2">
                <span ref={setSelectionSlot} className="contents" />
              </div>
              <span
                className={cn("pointer-events-auto flex justify-end overflow-hidden transition-[width,opacity] duration-200 ease-out", panel.open ? "w-0 opacity-0" : "w-9")}
                aria-hidden={panel.open}
                inert={panel.open}
              >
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
            </div>
            <ScrollArea className="min-h-0 flex-1" aria-label="Subjects discussed">
              <div className="px-4">
                {subjects.length === 0 ? (
                  <p className="mt-16 text-center text-sm text-muted-foreground">No subjects on this map.</p>
                ) : (
                  <SubjectTimeline
                    blocks={blocks}
                    transcript={transcript}
                    onJump={jumpTo}
                    onOpenSubject={setOpenSubjectId}
                    selectionSlot={selectionSlot}
                    inset="pt-16 pb-8"
                  />
                )}
              </div>
            </ScrollArea>
          </div>
          <Sidebar side="right" className="[&>[data-sidebar=sidebar]]:bg-background">
            <TranscriptPanel
              transcript={transcript}
              partial={null}
              processed={transcript.length}
              runs={[]}
              speakerName={speakerName}
              jump={jump}
              iconRef={panel.titleIconRef}
              iconHidden={!!panel.flight}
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
