// How two versions of a text differ, line by line, and those lines drawn as a code diff: both line numbers, added lines
// green and removed red. For apps that show code changing (CodeStorage's commits, Bakeoff's runs against a base, the
// Board's pull requests: a patch GitHub made, patchLines, side by side too, splitRows). The `diff` package does the diffing. What a page knows of a change before it diffs it is appos-ui/diff-counts'.
import { structuredPatch } from "diff";
import { memo, useState } from "react";
import { cn } from "./cn";
import { tooLargeToDiff } from "./diff-counts";

export interface DiffLine {
  kind: "hunk" | "add" | "del" | "same";
  text: string;
  old?: number;
  new?: number;
}


/**
 * How long lineDiff may work before it gives up, in milliseconds. Size alone doesn't bound it: diffing takes time in
 * lines times differences, so two 334 KB lockfiles that differ on every line took 21 s, and froze the page.
 */
const DIFF_MS = 200;

/** A unified diff of two texts, three lines of context; undefined when they're too large to diff (tooLargeToDiff) or past DIFF_MS. */
export function lineDiff(before: string, after: string): DiffLine[] | undefined {
  if (tooLargeToDiff(before, after)) return undefined;
  const patch = structuredPatch("a", "b", before, after, "", "", { context: 3, timeout: DIFF_MS });
  if (!patch) return undefined;
  const out: DiffLine[] = [];
  for (const h of patch.hunks) {
    out.push({ kind: "hunk", text: `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@` });
    hunkLines(h.lines, h.oldStart, h.newStart, out);
  }
  return out;
}

/**
 * A hunk's lines (each with its sign: `+`, `-` or a space) onto `out`, numbered from the hunk's starts: old for a
 * removed or unchanged line, new for an added or unchanged one. Anything else ("\ No newline at end of file") is left
 * out. lineDiff and patchLines both read hunks with it.
 */
function hunkLines(lines: readonly string[], oldStart: number, newStart: number, out: DiffLine[]) {
  let o = oldStart;
  let n = newStart;
  for (const line of lines) {
    const text = line.slice(1);
    if (line[0] === "+") out.push({ kind: "add", text, new: n++ });
    else if (line[0] === "-") out.push({ kind: "del", text, old: o++ });
    else if (line[0] === " ") out.push({ kind: "same", text, old: o++, new: n++ });
  }
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * A unified patch already made (a git host's, as GitHub gives a pull request's file: its hunks, no file headers) as
 * the rows lineDiff gives: each hunk's header as written, then its lines. Anything before the first hunk is left out.
 */
export function patchLines(patch: string): DiffLine[] {
  const out: DiffLine[] = [];
  const lines = patch.split("\n");
  for (let i = 0; i < lines.length; ) {
    const h = HUNK.exec(lines[i]!);
    if (!h) {
      i++;
      continue;
    }
    out.push({ kind: "hunk", text: lines[i]! });
    let end = i + 1;
    while (end < lines.length && !HUNK.test(lines[end]!)) end++;
    hunkLines(lines.slice(i + 1, end), Number(h[1]), Number(h[2]), out);
    i = end;
  }
  return out;
}

/** One row of a side-by-side diff: a hunk's header across both sides, or a line before (left), after (right) or both. */
export type SplitRow = { hunk: string } | { left?: DiffLine; right?: DiffLine };

/**
 * The rows side by side: an unchanged line on both sides; a run of removed lines beside the run of added lines that
 * follows it, paired in order, the longer run's rest beside nothing.
 */
export function splitRows(lines: readonly DiffLine[]): SplitRow[] {
  const out: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const r = lines[i]!;
    if (r.kind === "hunk") {
      out.push({ hunk: r.text });
      i++;
    } else if (r.kind === "same") {
      out.push({ left: r, right: r });
      i++;
    } else {
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (i < lines.length && lines[i]!.kind === "del") dels.push(lines[i++]!);
      while (i < lines.length && lines[i]!.kind === "add") adds.push(lines[i++]!);
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) out.push({ ...(dels[k] && { left: dels[k] }), ...(adds[k] && { right: adds[k] }) });
    }
  }
  return out;
}

const TINT = { add: "bg-emerald-500/10", del: "bg-red-500/10", same: "" };

/**
 * How many rows DiffRows draws at first, and more each time it's asked: drawing is the cost past the diff itself (in
 * Chromium, all 30,000 rows of a diff took 0.9 s and 131,000 took 16 s), and a page may draw several diffs at once. A
 * row is a line or a hunk's header, and the button counts rows both times. A page drawing its own rows (the Board's
 * diff viewer, side by side and highlighted) draws as many at a time.
 */
export const DIFF_ROWS = 2000;

export function DiffRows({ lines }: { lines: readonly DiffLine[] }) {
  const [chunks, setChunks] = useState(1);
  const shown = Math.min(lines.length, chunks * DIFF_ROWS);
  const left = lines.length - shown;
  return (
    <div className="overflow-x-auto font-mono text-meta leading-5">
      <div className="min-w-max">
        {Array.from({ length: Math.ceil(shown / DIFF_ROWS) }, (_, c) => (
          <Rows key={c} lines={lines} from={c * DIFF_ROWS} />
        ))}
      </div>
      {shown < lines.length && (
        <button type="button" className="sticky left-0 w-full px-4 py-2 text-left font-sans text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground" onClick={() => setChunks((n) => n + 1)}>
          {`Show ${Math.min(DIFF_ROWS, left).toLocaleString("en")} more rows, of ${left.toLocaleString("en")} left`}
        </button>
      )}
    </div>
  );
}

/** One chunk of DIFF_ROWS rows from `from`, drawn once: showing the next chunk leaves the earlier ones alone. */
const Rows = memo(function Rows({ lines, from }: { lines: readonly DiffLine[]; from: number }) {
  return lines.slice(from, from + DIFF_ROWS).map((l, i) =>
    l.kind === "hunk" ? (
      <div key={i} className="bg-brand/[0.06] px-4 py-1 text-muted-foreground">
        {l.text}
      </div>
    ) : (
      <div key={i} data-line={l.kind} className={cn("grid grid-cols-[3rem_3rem_1.25rem_1fr]", TINT[l.kind])}>
        <span className="pr-2 text-right text-muted-foreground/70 select-none">{l.old ?? ""}</span>
        <span className="pr-2 text-right text-muted-foreground/70 select-none">{l.new ?? ""}</span>
        <span aria-hidden className="text-center text-muted-foreground select-none">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
        <span className="pr-4 whitespace-pre">{l.text || " "}</span>
      </div>
    ),
  );
});
