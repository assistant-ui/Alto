import { Loader2, Mic } from "lucide-react";
import { Button } from "appos-ui";
import type { TranscriptionStatus } from "@/hooks/use-transcription";
import { formatOffset } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * One control for recording. Idle, it says what it does; while listening it shows a red dot, the input level (so a
 * dead mic is easy to spot) and the elapsed time. The dot turns into a stop square on hover.
 */
export function RecordButton({
  status,
  level,
  clock,
  onStart,
  onStop,
}: {
  status: TranscriptionStatus;
  /** Input level, 0..1, while listening. */
  level: number;
  /** Seconds recorded in this session so far. */
  clock: number;
  onStart: () => void;
  onStop: () => void;
}) {
  const active = status === "listening" || status === "connecting";
  return (
    <Button
      onClick={active ? onStop : onStart}
      variant={active ? "outline" : "default"}
      size="sm"
      aria-pressed={active}
      aria-label={
        active ? `Stop listening (${formatOffset(clock)})` : clock > 0 ? `Resume listening (paused at ${formatOffset(clock)})` : "Start listening"
      }
      className={cn("group gap-2 rounded-full tabular-nums shadow-xs", active && "bg-background")}
    >
      {status === "connecting" ? (
        <Loader2 className="animate-spin" />
      ) : active ? (
        <span className="flex size-4 items-center justify-center" aria-hidden>
          <span className="size-2 animate-pulse rounded-full bg-destructive group-hover:hidden" />
          <span className="hidden size-2.5 rounded-[2px] bg-destructive group-hover:block" />
        </span>
      ) : (
        <Mic />
      )}
      {status === "listening" && (
        <span className="flex h-4 items-end gap-0.5" aria-hidden>
          {[0.6, 1, 0.8, 0.5].map((k, i) => (
            <span
              key={i}
              className="w-0.5 rounded-full bg-foreground/70 transition-[height] duration-75"
              style={{ height: `${Math.max(15, Math.min(100, level * k * 260))}%` }}
            />
          ))}
        </span>
      )}
      {active ? formatOffset(clock) : clock > 0 ? `Resume · ${formatOffset(clock)}` : "Start listening"}
    </Button>
  );
}
