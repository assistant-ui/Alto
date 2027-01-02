import type { Subject } from "../../shared/protocol";
import { PointText } from "./timeline/point-text";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, cn } from "alto-ui";
import { formatOffset } from "../format";
import type { TimelineBlock, TranscriptTarget } from "./timeline/build-timeline";

const statusLabel: Record<Subject["status"], string> = {
  active: "Being discussed",
  parked: "Parked",
  resolved: "Resolved",
};

/** Everything about one subject at once: its summary and every point from every time it came up. */
export function SubjectDialog({
  subject,
  blocks,
  onJump,
  onClose,
}: {
  subject: Subject | undefined;
  /** The subject's timeline blocks, in order. */
  blocks: readonly TimelineBlock[];
  onJump: (target: TranscriptTarget) => void;
  onClose: () => void;
}) {
  const live = blocks.some((block) => block.live);
  return (
    <Dialog open={!!subject} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[min(40rem,calc(100dvh-2rem))] flex-col gap-0 p-0 sm:max-w-xl">
        {subject && (
          <>
            <DialogHeader className="flex-row items-start gap-3 border-b px-5 py-4 pr-12 text-left">
              {live && (
                <span className="relative mt-2 flex size-2 shrink-0" aria-hidden>
                  <span className="absolute inset-0 animate-ping rounded-full bg-emerald-500 opacity-60" />
                  <span className="size-2 rounded-full bg-emerald-500" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                {blocks[0]?.parent && <p className="text-xs text-muted-foreground">{blocks[0].parent.title} ›</p>}
                <DialogTitle>{subject.title}</DialogTitle>
                <p className="text-xs text-muted-foreground">
                  {statusLabel[subject.status]}
                  {blocks.length > 1 && ` · came up ${blocks.length} times`}
                </p>
              </div>
            </DialogHeader>
            {/* A plain scroller: with only a max height on the dialog, a ScrollArea's viewport never gets a height to clip at. */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="space-y-4 px-5 py-4">
                {subject.summary ? (
                  <DialogDescription className="leading-relaxed">{subject.summary}</DialogDescription>
                ) : (
                  <DialogDescription className="sr-only">Key points about {subject.title}</DialogDescription>
                )}
                {blocks.map((block) => (
                  <section key={block.key}>
                    <button
                      type="button"
                      onClick={() => onJump(block)}
                      className="mb-1 text-xs font-medium text-muted-foreground tabular-nums hover:text-foreground"
                      title="Show this moment in the transcript"
                    >
                      From {formatOffset(block.at ?? 0)}
                    </button>
                    {block.points.length > 0 ? (
                      <ul className="space-y-0.5">
                        {block.points.map((point) => (
                          <li key={point.key}>
                            <button
                              type="button"
                              aria-current={point.current || undefined}
                              onClick={() => onJump(point)}
                              className="-mx-1.5 grid w-[calc(100%+0.75rem)] grid-cols-[2.75rem_1fr] gap-x-2 rounded-md px-1.5 py-0.5 text-left text-sm leading-relaxed hover:bg-muted"
                              title="Show this in the transcript"
                            >
                              <span className="pt-px text-xs leading-relaxed text-muted-foreground tabular-nums">
                                {point.at !== undefined ? formatOffset(point.at) : ""}
                              </span>
                              <span className={cn(point.sub && "pl-4")}>
                                <PointText point={point} className={cn(point.current && "font-medium")} />
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-muted-foreground">No points noted yet.</p>
                    )}
                  </section>
                ))}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
