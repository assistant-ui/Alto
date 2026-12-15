import { motion } from "motion/react";
import { ScrollText } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import type { Subject } from "@shared/protocol";
import { useTranscriptPanel } from "@/hooks/use-transcript-panel";
import { SubjectDialog } from "@/components/subject-dialog";
import { type Jump, TranscriptPanel } from "@/components/transcript-panel";
import { Sidebar, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "appos-ui";
import type { TimelineBlock, TranscriptTarget } from "@/lib/timeline";
import { cn } from "@/lib/utils";

/** Matches the sidebar's slide (see Sidebar in ui/sidebar.tsx). */
const PANEL_TRANSITION = { duration: 0.2, ease: "easeOut" } as const;

type PanelProps = Omit<ComponentProps<typeof TranscriptPanel>, "jump" | "onJumped" | "iconRef" | "iconHidden">;

/**
 * The page around a map, for a recording and for /embed alike: controls floating over the top of the map, the
 * transcript in a sidebar on the right (a sheet on a phone) with its floating toggle, and the subject dialog.
 * `children` draws the map, given the way to jump to a transcript line and to open a subject.
 */
export function MapLayout({
  remember,
  controls,
  trailing,
  notices,
  footer,
  panel: panelProps,
  subjects,
  blocks,
  children,
}: {
  /** Whether the transcript's open state and width are kept for the next visit. */
  remember: boolean;
  /** The top left controls. */
  controls: ReactNode;
  /** Top right, before the transcript toggle. */
  trailing?: ReactNode;
  /** Under the top controls, full width. */
  notices?: ReactNode;
  /** Under the map. */
  footer?: ReactNode;
  panel: PanelProps;
  subjects: readonly Subject[];
  blocks: TimelineBlock[];
  children: (actions: { jumpTo: (target: TranscriptTarget) => void; openSubject: (id: string) => void }) => ReactNode;
}) {
  const panel = useTranscriptPanel(remember);
  return (
    <div className="flex h-dvh min-h-0">
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <SidebarProvider
          keyboardShortcut="j"
          open={panel.open}
          onOpenChange={panel.onOpenChange}
          width={panel.width}
          onWidthChange={panel.setWidth}
          minWidth={280}
          maxWidth={() => Math.max(280, window.innerWidth * 0.6)}
          className="h-full min-h-0"
        >
          <MapBody {...{ panel, controls, trailing, notices, footer, panelProps, subjects, blocks, children }} />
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
    </div>
  );
}

/** Inside the sidebar's provider, so jumping to a line can open the transcript on a phone too. */
function MapBody({
  panel,
  controls,
  trailing,
  notices,
  footer,
  panelProps,
  subjects,
  blocks,
  children,
}: {
  panel: ReturnType<typeof useTranscriptPanel>;
  controls: ReactNode;
  trailing?: ReactNode;
  notices?: ReactNode;
  footer?: ReactNode;
  panelProps: PanelProps;
  subjects: readonly Subject[];
  blocks: TimelineBlock[];
  children: Parameters<typeof MapLayout>[0]["children"];
}) {
  const sidebar = useSidebar();
  // On a phone the transcript is a sheet with its own open state; the desktop panel's doesn't fold the toggle there.
  const folded = sidebar.isMobile ? sidebar.openMobile : panel.open;
  const [openSubjectId, setOpenSubjectId] = useState<string | null>(null);
  // Bumped on every pick, so picking the same point twice scrolls to it again.
  const [jump, setJump] = useState<Jump | null>(null);
  const jumpTo = (target: TranscriptTarget) => {
    if (sidebar.isMobile) sidebar.setOpenMobile(true);
    else sidebar.setOpen(true);
    setJump((prev) => ({ at: target.at, segmentId: target.segmentId, n: (prev?.n ?? 0) + 1 }));
  };
  return (
    <>
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/*
          Controls float over the top of the timeline, which leaves room above its first subject for them. On a phone
          the timeline runs right under them, so it fades out behind them.
        */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 p-3 max-md:bg-linear-to-b max-md:from-background max-md:from-60% max-md:to-transparent max-md:pb-6">
          <div className="pointer-events-auto flex items-center gap-2">{controls}</div>
          <div className="pointer-events-auto flex items-center">
            {trailing}
            {/*
              Folds away while the transcript is open, in step with the panel, so what sits before it slides over into
              its place instead of leaving a gap. Folded, the toggle overflows to the left of the empty slot, which keeps
              it measurable at the spot it reappears in. It also fades while folding, so its hover background isn't left
              as a sliver.
            */}
            <span
              className={cn("flex justify-end overflow-hidden transition-[width,opacity] duration-200 ease-out", folded ? "w-0 opacity-0" : "w-9")}
              aria-hidden={folded}
              inert={folded}
            >
              <span className="shrink-0 pl-2">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <SidebarTrigger className="rounded-full bg-background/80 backdrop-blur" aria-label="Show the transcript">
                      <span ref={panel.toggleIconRef} className={cn("flex", panel.flight && "invisible")}>
                        <ScrollText />
                      </span>
                    </SidebarTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Show the transcript (Ctrl/Cmd+J)</TooltipContent>
                </Tooltip>
              </span>
            </span>
          </div>
          {notices}
        </div>
        {children({ jumpTo, openSubject: setOpenSubjectId })}
        {footer}
      </div>
      <Sidebar className="[&>[data-sidebar=sidebar]]:bg-background">
        <TranscriptPanel
          {...panelProps}
          jump={jump}
          onJumped={() => setJump((prev) => prev && { ...prev, done: true })}
          iconRef={panel.titleIconRef}
          iconHidden={!!panel.flight}
        />
        <SidebarRail />
      </Sidebar>
      <SubjectDialog
        subject={subjects.find((s) => s.id === openSubjectId)}
        blocks={blocks.filter((block) => block.subject.id === openSubjectId)}
        onJump={(target) => {
          setOpenSubjectId(null);
          jumpTo(target);
        }}
        onClose={() => setOpenSubjectId(null)}
      />
    </>
  );
}
