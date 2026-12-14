import type { Segment } from "@shared/protocol";
import { formatOffset } from "@/lib/format";
import { lineFor, type TimelineBlock } from "@/lib/timeline";

/**
 * The points as Markdown, under their subjects, each with the transcript line it came from quoted verbatim. As the
 * timeline and the share image show them: a done point ticked (`- [x]`), a discarded one struck through.
 */
export function pointsAsMarkdown(blocks: readonly TimelineBlock[], selected: ReadonlySet<string>, transcript: readonly Segment[]) {
  const parts: string[] = [];
  let lastSubjectId: string | undefined;
  for (const block of blocks) {
    if (!block.points.some((point) => selected.has(point.key))) continue;
    // A stretch with nothing selected in between does not start the same subject over.
    if (block.subject.id !== lastSubjectId) {
      if (lastSubjectId !== undefined) parts.push("");
      const title = block.parent ? `${escape(block.parent.title)} › ${escape(block.subject.title)}` : escape(block.subject.title);
      parts.push(`## ${title} (from ${formatOffset(block.at ?? 0)})`);
    }
    lastSubjectId = block.subject.id;
    // A sub-point goes under its point only when that point is copied too; else it reads as a point of its own.
    let parentCopied = false;
    for (const point of block.points) {
      if (!point.sub) parentCopied = selected.has(point.key);
      if (!selected.has(point.key)) continue;
      const indent = point.sub && parentCopied ? "  " : "";
      const text = point.state === "discarded" ? `~~${escape(point.text)}~~ (discarded)` : escape(point.text);
      const tick = point.state === "done" ? "[x] " : "";
      parts.push(`${indent}- ${tick}[${point.at !== undefined ? formatOffset(point.at) : "?"}] ${text}`);
      const line = transcript[lineFor(transcript, point)];
      // Found by time, the line has to cover the point's time: one said live is not a line yet, and an earlier or later
      // line is not its quote.
      const covers = (at: number, l: Segment) => l.start - 1 <= at && at <= l.end + 1;
      if (line && (line.id === point.segmentId || point.at === undefined || covers(point.at, line))) parts.push(`${indent}  > [${formatOffset(line.start)}] ${escape(line.text)}`);
    }
  }
  return parts.join("\n").trim() + "\n";
}

/** Text as Markdown shows it literally: "3*6*5" stays that, not 3, an emphasized 6, then 5. */
const escape = (text: string) => text.replace(/[\\`*_~[\]<>|#]/g, "\\$&");
