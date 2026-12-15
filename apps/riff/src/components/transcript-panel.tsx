import { Check, ScrollText, Sparkles, X } from "lucide-react";
import { motion } from "motion/react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { type AgentRun, type ModelCall, type Segment, speakerLabel, type Utterance } from "@shared/protocol";
import { useStickToBottom } from "@/hooks/use-stick-to-bottom";
import { Button, Tooltip, TooltipContent, TooltipTrigger } from "appos-ui";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useSidebar } from "@/components/ui/sidebar";
import { formatCost, formatDuration, formatOffset, formatTokens } from "@/lib/format";
import { lineFor, type TranscriptTarget } from "@/lib/timeline";
import { cn } from "@/lib/utils";

const speakerColor = ["text-sky-600 dark:text-sky-400", "text-violet-600 dark:text-violet-400", "text-amber-600 dark:text-amber-400", "text-emerald-600 dark:text-emerald-400"];

const runStatusLabel: Record<AgentRun["status"], string> = {
  running: "Reading…",
  done: "Done",
  error: "Error",
};

/** Total price of some calls, or undefined when none of them has a known price. */
const totalCost = (calls: ModelCall[]) =>
  calls.some((c) => c.costUsd !== undefined) ? calls.reduce((sum, c) => sum + (c.costUsd ?? 0), 0) : undefined;

/** A transcript line: its time on the left, who said what on the right. */
const LINE = "grid grid-cols-[3.25rem_1fr] gap-x-2 px-4 py-1 text-sm";

/** A transcript line picked to scroll to; `done` once the panel has. */
export type Jump = TranscriptTarget & { n: number; done?: boolean };

/**
 * The transcript with a marker at the point the agent has caught up to; lines below it are still waiting to be read.
 * Hovering (or tapping) a line shows what the run that read it did.
 */
export function TranscriptPanel({
  transcript,
  partial,
  processed,
  runs,
  speakerName,
  jump,
  onJumped,
  iconRef,
  iconHidden,
  actions,
}: {
  transcript: readonly Segment[];
  /** The words being spoken right now, shown last until they are finalized. */
  partial: Utterance | null;
  /** How many transcript lines the agent has taken in. */
  processed: number;
  runs: AgentRun[];
  speakerName: string;
  /** A line to scroll to and flash, picked elsewhere; `n` changes on every pick. */
  jump: Jump | null;
  /** Called once `jump` has been scrolled to, so the panel opening again later doesn't scroll back to it. */
  onJumped: () => void;
  /** The title's icon, which App flies in from the floating toggle; hidden while it is in flight. */
  iconRef: React.Ref<HTMLSpanElement>;
  iconHidden: boolean;
  /** Extra controls in the title bar, before the close button. */
  actions?: ReactNode;
}) {
  const sidebar = useSidebar();
  const close = () => (sidebar.isMobile ? sidebar.setOpenMobile(false) : sidebar.setOpen(false));
  const [hoveredRun, setHoveredRun] = useState<string | null>(null);
  const caughtUp = Math.min(processed, transcript.length);
  const reading = runs.some((run) => run.status === "running");

  // An updater run that succeeded records the lines it read; failed runs and reorganize passes read none.
  const lineRuns = useMemo(() => {
    const byLine: (AgentRun | undefined)[] = [];
    for (const run of runs) {
      if (run.from === undefined || run.upTo === undefined) continue;
      for (let line = run.from; line < Math.min(run.upTo, transcript.length); line++) byLine[line] = run;
    }
    return byLine;
  }, [runs, transcript.length]);

  const { ref, onScroll } = useStickToBottom<HTMLDivElement>(`${transcript.length}:${caughtUp}:${partial?.text.length ?? 0}`);
  const waiting = transcript.length - caughtUp;

  const [flashed, setFlashed] = useState<{ index: number; n: number } | null>(null);
  useEffect(() => {
    if (!jump || jump.done) return;
    onJumped();
    const index = lineFor(transcript, jump);
    if (index === -1) return;
    ref.current?.querySelector(`[data-line="${index}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlashed({ index, n: jump.n });
    // Only a new pick scrolls; the transcript growing afterwards must not pull the view back.
  }, [jump?.n]);
  useEffect(() => {
    if (!flashed) return;
    const timer = setTimeout(() => setFlashed(null), 2500);
    return () => clearTimeout(timer);
  }, [flashed]);

  return (
    // Fills the transcript sidebar, which slides in and out at its full width.
    <aside className="flex h-full min-h-0 flex-col" aria-label="Transcript">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b pr-3 pl-4">
        <span ref={iconRef} className={cn("flex size-4 text-muted-foreground", iconHidden && "invisible")} aria-hidden>
          <ScrollText className="size-4" />
        </span>
        <h2 className="text-sm font-medium whitespace-nowrap">Transcript</h2>
        <div className="ml-auto">{actions}</div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={close} aria-label="Close the transcript">
              <X />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Close the transcript</TooltipContent>
        </Tooltip>
      </div>
      <ScrollArea className="min-h-0 flex-1" viewportRef={ref} onViewportScroll={onScroll}>
        {transcript.length === 0 && !partial ? (
          <p className="p-4 text-sm text-muted-foreground">
            What you say appears here as it is transcribed, with a marker on the last line the agent has read. Hover a
            line to see what the agent did with it.
          </p>
        ) : (
          <ol className="py-2" aria-live="polite">
            {transcript.map((segment, i) => {
              const lineRun = lineRuns[i];
              return (
                <li key={i} data-line={i}>
                  <Line
                    segment={segment}
                    index={i}
                    newSpeaker={i === 0 || transcript[i - 1]!.speaker !== segment.speaker}
                    pending={i >= caughtUp}
                    speakerName={speakerName}
                    lineRun={lineRun}
                    highlighted={!!lineRun && lineRun.id === hoveredRun}
                    flashed={i === flashed?.index}
                    onHover={setHoveredRun}
                  />
                  {i === caughtUp - 1 && <AgentMarker reading={reading} waiting={waiting} />}
                </li>
              );
            })}
            {partial && (
              <li className={LINE}>
                <span className="pt-0.5 text-right text-xs text-muted-foreground tabular-nums">{formatOffset(partial.start)}</span>
                <p className="leading-relaxed text-muted-foreground italic">
                  {partial.text}
                  <span className="ml-1 inline-block size-1.5 animate-pulse rounded-full bg-muted-foreground align-middle" aria-hidden />
                </p>
              </li>
            )}
          </ol>
        )}
      </ScrollArea>
    </aside>
  );
}

/** One transcript line. Lines a run has read open a card about that run on hover, or on tap on touch screens. */
function Line({
  segment,
  index,
  newSpeaker,
  pending,
  speakerName,
  lineRun,
  highlighted,
  flashed,
  onHover,
}: {
  segment: Segment;
  index: number;
  newSpeaker: boolean;
  pending: boolean;
  speakerName: string;
  lineRun: AgentRun | undefined;
  /** Another line read by the same run is hovered. */
  highlighted: boolean;
  /** Just jumped to from the subject map. */
  flashed: boolean;
  onHover: (runId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const edited = !!lineRun && lineRun.edits.some((e) => e.ok);

  const row = (
    <div
      className={cn(
        LINE,
        "transition-colors",
        newSpeaker && index > 0 && "mt-2",
        lineRun && "cursor-default hover:bg-muted/60",
        (highlighted || open) && "bg-muted/60",
        flashed && "bg-amber-400/25 duration-700",
      )}
      onPointerEnter={(event) => event.pointerType === "mouse" && lineRun && onHover(lineRun.id)}
      onPointerLeave={(event) => event.pointerType === "mouse" && onHover(null)}
      // Hover cards don't open on touch, so a tap toggles it.
      onClick={() => lineRun && setOpen((o) => !o)}
    >
      <span className="relative pt-0.5 text-right text-xs text-muted-foreground tabular-nums">
        {edited && (
          <span className="absolute top-[0.625rem] -left-2 size-1.5 -translate-y-1/2 rounded-full bg-primary/70" title="The agent edited the map after reading this" aria-hidden />
        )}
        {formatOffset(segment.start)}
      </span>
      <div className="min-w-0">
        {newSpeaker && (
          <span className={cn("block text-xs font-medium", speakerColor[(segment.speaker ?? 0) % speakerColor.length])}>
            {speakerLabel(segment.speaker, speakerName)}
          </span>
        )}
        <p className={cn("leading-relaxed", pending && "text-muted-foreground")}>{segment.text}</p>
      </div>
    </div>
  );
  if (!lineRun) return row;

  return (
    <HoverCard open={open} onOpenChange={setOpen} openDelay={250} closeDelay={150}>
      <HoverCardTrigger asChild>{row}</HoverCardTrigger>
      <HoverCardContent side="left" align="start" sideOffset={8} collisionPadding={12} className="w-80 max-w-[calc(100vw-24px)] p-3">
        <RunDetails run={lineRun} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** What one run did: its edits to the map, its thinking when there was any, and what it cost. */
function RunDetails({ run }: { run: AgentRun }) {
  const calls = run.calls;
  const cost = totalCost(calls);
  const applied = run.edits.filter((e) => e.ok).length;
  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">Run {run.n}</span>
        <span className="text-muted-foreground">
          {run.status !== "done" ? runStatusLabel[run.status] : applied > 0 ? `${applied} edit${applied === 1 ? "" : "s"}` : "No change"}
          {run.tries && run.tries > 1 && ` · try ${run.tries}`}
        </span>
        <span className="ml-auto text-muted-foreground tabular-nums">
          {cost !== undefined && formatCost(cost)}
          {cost !== undefined && run.endedAt && " · "}
          {run.endedAt && formatDuration(run.endedAt - run.startedAt)}
        </span>
      </div>
      {run.edits.length > 0 ? (
        <ul className="space-y-1">
          {run.edits.map((edit, i) => (
            <li key={i} className="flex items-start gap-2 rounded-md bg-muted px-2 py-1.5">
              {edit.ok ? (
                <Check className="mt-0.5 size-3 shrink-0 text-emerald-600" aria-label="applied" />
              ) : (
                <X className="mt-0.5 size-3 shrink-0 text-destructive" aria-label="rejected" />
              )}
              <span className="min-w-0 flex-1 break-words font-mono text-[11px] leading-relaxed">{edit.detail}</span>
            </li>
          ))}
        </ul>
      ) : (
        run.status === "done" && <p className="text-muted-foreground">Read these lines and left the map as it was.</p>
      )}
      {run.reasoning.trim() && (
        <p className="max-h-40 overflow-y-auto border-l-2 pl-3 whitespace-pre-wrap leading-relaxed text-muted-foreground">
          {run.reasoning.trim()}
        </p>
      )}
      {run.error && <p className="text-destructive">{run.error}</p>}
      {calls.length > 0 && (
        <p className="text-muted-foreground tabular-nums">
          {calls
            .map(
              (call) =>
                `${formatTokens(call.inputTokens)} in${call.cacheReadTokens > 0 ? ` (${formatTokens(call.cacheReadTokens)} cached)` : ""} · ${formatTokens(call.outputTokens)} out`,
            )
            .join("; ")}
        </p>
      )}
    </div>
  );
}

/** Sits beside the last line the agent has read, and glides down as it reads on. */
function AgentMarker({ reading, waiting }: { reading: boolean; waiting: number }) {
  const label = reading
    ? "The agent is reading the lines below"
    : waiting > 0
      ? `The agent has read up to here; ${waiting} line${waiting === 1 ? "" : "s"} waiting`
      : "The agent has read everything";
  // Like a chat's "seen" receipt: under the last line read, on the right, sliding down as the agent reads on.
  return (
    <div className="flex justify-end px-4 pb-1">
      <motion.span
        layoutId="agent-marker"
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="flex size-4 items-center justify-center rounded-full border border-primary/30 bg-background text-primary"
        title={label}
        aria-label={label}
        role="img"
      >
        <Sparkles className={cn("size-2.5", reading && "animate-pulse")} aria-hidden />
      </motion.span>
    </div>
  );
}
