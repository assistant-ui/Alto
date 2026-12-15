import { type CSSProperties, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Segment } from "@shared/protocol";
import { copyText } from "appos-ui/clipboard";
import { pointsAsMarkdown } from "@/lib/export";
import { formatOffset } from "@/lib/format";
import { buildLanes, type LaneRow } from "@/lib/lanes";
import type { TimelineBlock, TranscriptTarget } from "@/lib/timeline";
import { cn } from "@/lib/utils";
import { fadeUnlessHovered, LANE, LaneGraph, type Lanes, ROW } from "./lane-graph";
import { PointRow } from "./point-row";
import { SelectionBar } from "./selection-bar";
import { ARRIVING, useArrivals } from "./use-arrivals";
import { usePointSelection } from "./use-point-selection";

/**
 * The conversation from 0:00 onwards, as lanes (see buildLanes): each subject's heading and points on its own lane,
 * every row in the order it was said. Clicking a point shows it in the transcript; selected points (see
 * usePointSelection) can be copied as Markdown with the Copy button or Ctrl/Cmd+C.
 */
export function SubjectTimeline({
  blocks,
  transcript,
  onJump,
  onOpenSubject,
  selectionSlot,
  onExportImage,
  inset = "py-[30dvh]",
}: {
  blocks: readonly TimelineBlock[];
  transcript: readonly Segment[];
  onJump: (target: TranscriptTarget) => void;
  onOpenSubject: (subjectId: string) => void;
  /** Where in the header the selected points' count and Copy button go. */
  selectionSlot: HTMLElement | null;
  /** Exports the selected points as an image. */
  onExportImage?: (points: ReadonlySet<string>) => void;
  /** Room above the first row and below the latest; by default a third of the view each. */
  inset?: string;
}) {
  const { rows, columns } = useMemo(() => buildLanes(blocks), [blocks]);
  // Many lanes at once sit closer together, so the graph never takes more than about seven lanes' room.
  const gap = Math.max(8, Math.min(LANE, (7 * LANE) / columns));
  /** The lane under the mouse, which stands out while the others fade. */
  const [hovered, setHovered] = useState<string | null>(null);
  const lanes: Lanes = { gap, hovered, setHovered };
  // In the order they were said, which is how they are shown, so drags and shift-clicks select what lies between.
  const points = useMemo(() => rows.flatMap((row) => (row.point ? [row.point] : [])), [rows]);
  const order = useMemo(() => new Map(points.map((point, i) => [point.key, i])), [points]);
  const parentOf = useMemo(() => new Map(blocks.flatMap((block) => (block.parent ? [[block.subject.id, block.parent.id] as const] : []))), [blocks]);
  const arrived = useArrivals(useMemo(() => rows.map((row) => row.key), [rows]));
  const list = useRef<HTMLOListElement>(null);
  const [copy, setCopy] = useState<{ copied: boolean; error?: string }>({ copied: false });
  const copySelected = () =>
    copyText(pointsAsMarkdown(blocks, selected, transcript)).then(
      () => {
        setCopy({ copied: true });
        setTimeout(() => setCopy({ copied: false }), 1500);
      },
      (error: unknown) => setCopy({ copied: false, error: error instanceof Error ? error.message : String(error) }),
    );
  const { selected, clear, onPointDown, onPointClick, onEmptyDown } = usePointSelection(points, parentOf, list, onJump, () => void copySelected());

  return (
    <div onPointerDown={onEmptyDown}>
      {selected.size > 0 &&
        selectionSlot &&
        createPortal(
          <SelectionBar count={selected.size} copied={copy.copied} error={copy.error} onCopy={copySelected} onImage={onExportImage && (() => onExportImage(selected))} onClear={clear} />,
          selectionSlot,
        )}
      <div className="mx-auto max-w-3xl">
        {/* A third of the view of room above and below, so the first and latest subjects sit nearer the middle. */}
        <ol
          ref={list}
          className={cn(inset, "select-none [-webkit-touch-callout:none]")}
          style={{ "--graph": `${columns * gap + 6}px` } as CSSProperties}
        >
          {rows.map((row, r) => {
            if (row.kind === "subject") {
              const { block } = row;
              // A new top-level subject gets more room above it; coming back to one, or branching off it, a little.
              const top = r === 0 ? 0 : row.opens && !block.parent ? 24 : 12;
              return (
                <li key={row.key} className={cn(ROW, fadeUnlessHovered(hovered, row), arrived(row.key) && ARRIVING)} style={{ paddingTop: top }}>
                  <button
                    type="button"
                    onClick={() => onJump(block)}
                    className="pr-3 text-right text-xs leading-5 text-muted-foreground tabular-nums hover:text-foreground"
                    title="Show this moment in the transcript"
                  >
                    {formatOffset(block.at ?? 0)}
                  </button>
                  <LaneGraph row={row} top={top} bottom={0} lanes={lanes} />
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 pl-2">
                    {/* Coming back to a subject repeats its title as a quiet reminder, in parentheses. */}
                    <button
                      type="button"
                      onClick={() => onOpenSubject(block.subject.id)}
                      className={cn(
                        "text-left text-sm leading-5 underline-offset-4 hover:underline",
                        row.opens ? "font-semibold" : "font-medium text-muted-foreground",
                        block.subject.status === "resolved" && !block.live && "text-muted-foreground",
                      )}
                      title="See everything about this subject"
                    >
                      {row.opens ? block.subject.title : `(${block.subject.title})`}
                    </button>
                  </div>
                </li>
              );
            }
            const index = order.get(row.point.key)!;
            const isSelected = (other?: LaneRow) => !!other?.point && selected.has(other.point.key);
            return (
              <PointRow
                key={row.key}
                row={row}
                lanes={lanes}
                arriving={arrived(row.key)}
                selected={selected.has(row.point.key)}
                joinedAbove={isSelected(rows[r - 1])}
                joinedBelow={isSelected(rows[r + 1])}
                index={index}
                onPointerDown={(event) => onPointDown(index, event)}
                onClick={(event) => onPointClick(index, event)}
              />
            );
          })}
        </ol>
      </div>
    </div>
  );
}
