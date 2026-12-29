// How two versions of a text differ, line by line, and those lines drawn as a code diff (DiffRows): both line numbers,
// added lines green and removed red, a changed line's changed words darker. For apps that show code or text changing
// (Forge's commits, Bakeoff's runs against a base, Blueprints' changes: the unified diff its LiveWorker makes, and
// the Board's pull requests: a patch GitHub made, patchLines, side by side too, splitRows). The `diff` package does the
// diffing. What a page knows of a change before it diffs it is alto-ui/diff-counts'.
import { diffWordsWithSpace, structuredPatch } from "diff";
import { memo, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "./cn";
import { tooLargeToDiff } from "./diff-counts";
import { hasMarks, MARKS_NOTE, showMarks } from "./hidden-marks";

export interface DiffLine {
  kind: "hunk" | "add" | "del" | "same";
  text: string;
  old?: number;
  new?: number;
  /** A removed line's place in the new text: the number the line after it has there. */
  at?: number;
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
    // Written, and numbered, as a patch writes it (the diff package's formatPatch, git), so patchLines reads it back the
    // same: a side with no lines starts at the line before.
    const o = h.oldLines ? h.oldStart : h.oldStart - 1;
    const n = h.newLines ? h.newStart : h.newStart - 1;
    out.push({ kind: "hunk", text: `@@ -${o},${h.oldLines} +${n},${h.newLines} @@` });
    hunkLines(h.lines, o, n, out);
  }
  return out;
}

/**
 * A hunk's lines (each with its sign: `+`, `-` or a space) onto `out`, numbered from the hunk's starts: old for a
 * removed or unchanged line, new for an added or unchanged one, and a removed one's place in the new text (at).
 * Anything else ("\ No newline at end of file") is left out. lineDiff and patchLines both read hunks with it.
 */
function hunkLines(lines: readonly string[], oldStart: number, newStart: number, out: DiffLine[]) {
  let o = oldStart;
  let n = newStart;
  for (const line of lines) {
    const text = line.slice(1);
    if (line[0] === "+") out.push({ kind: "add", text, new: n++ });
    else if (line[0] === "-") out.push({ kind: "del", text, old: o++, at: n });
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
type SplitRow = { hunk: string } | { left?: DiffLine; right?: DiffLine };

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
      const { dels, adds, end } = runAt(lines, i);
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
        const [d, a] = [dels[k], adds[k]];
        out.push({ ...(d !== undefined && { left: lines[d] }), ...(a !== undefined && { right: lines[a] }) });
      }
      i = end;
    }
  }
  return out;
}

/**
 * The removed lines (their indexes) from `i`, then the added lines after them: one run that changed, which ends at an
 * unchanged line, a hunk's header, or a removed line after added ones. splitRows and wordsIn pair lines by it.
 */
function runAt(lines: readonly DiffLine[], i: number): { dels: number[]; adds: number[]; end: number } {
  const dels: number[] = [];
  const adds: number[] = [];
  while (i < lines.length && lines[i]!.kind === "del") dels.push(i++);
  while (i < lines.length && lines[i]!.kind === "add") adds.push(i++);
  return { dels, adds, end: i };
}

/**
 * How long DiffRows may spend on one chunk's changed words, in milliseconds; the chunk's lines past it are drawn
 * tinted, without their words. Words take time in a line's length times its changes: in Node, 1,000 pairs of 80
 * characters took 9 ms, of 300 characters with nothing in common 320 ms, and two 20,000-character lines 2.6 s.
 */
const WORDS_MS = 50;

/**
 * Each paired line's words (lines `from` to `to`; a pair is a run's i-th removed line and its i-th added one, as
 * splitRows pairs them), the words only its side has marked; a pair keeping too little in common to help is left out.
 * Pairs are worked through in order until WORDS_MS is spent, each given only what's left of it.
 */
function wordsIn(lines: readonly DiffLine[], from: number, to: number): Map<number, ReactNode[]> {
  const out = new Map<number, ReactNode[]>();
  const started = performance.now();
  // The run the chunk starts in may start before it.
  let i = from;
  while (i > 0 && lines[i - 1]!.kind !== "same" && lines[i - 1]!.kind !== "hunk") i--;
  while (i < to) {
    const { dels, adds, end } = runAt(lines, i);
    if (end === i) {
      i++;
      continue;
    }
    for (let k = 0; k < Math.min(dels.length, adds.length); k++) {
      const [d, a] = [dels[k]!, adds[k]!];
      if (a < from || d >= to) continue;
      const left = WORDS_MS - (performance.now() - started);
      if (left <= 0) return out;
      const w = words(lines[d]!.text, lines[a]!.text, left);
      if (w) out.set(d, w.old).set(a, w.new);
    }
    i = end;
  }
  return out;
}

/**
 * Lines a and b as the words that stayed and changed, each side marking its own; null when under 40% of the longer
 * line stayed (too little for marks to help), or when diffing them took past `ms`.
 */
function words(a: string, b: string, ms: number): { old: ReactNode[]; new: ReactNode[] } | null {
  const parts = diffWordsWithSpace(a, b, { timeout: ms });
  if (!parts) return null;
  const kept = parts.filter((p) => !p.added && !p.removed).reduce((n, p) => n + p.value.trim().length, 0);
  if (kept < 0.4 * Math.max(a.trim().length, b.trim().length)) return null;
  const side = (drop: "added" | "removed", tint: string) =>
    parts
      .filter((p) => !p[drop])
      .map((p, i) =>
        p.added || p.removed ? (
          <mark key={i} className={`rounded-sm text-inherit ${tint}`}>
            {p.value}
          </mark>
        ) : (
          p.value
        ),
      );
  return { old: side("added", "bg-rose-500/[0.18] dark:bg-rose-400/[0.22]"), new: side("removed", "bg-emerald-500/[0.18] dark:bg-emerald-400/[0.22]") };
}

/**
 * Lines added and removed, as every Alto page shows them (a changed file's box, a run's or a change's total): +n green,
 * −n red, thousands separated. A side left undefined isn't shown: a file added has nothing removed to say.
 */
export function LineCounts({ add, del, className }: { add?: number; del?: number; className?: string }) {
  return (
    <span className={cn("tabular-nums", className)}>
      {add !== undefined && <span className="text-emerald-600 dark:text-emerald-400">{`+${add.toLocaleString("en")}`}</span>}
      {add !== undefined && del !== undefined && " "}
      {del !== undefined && <span className="text-red-600 dark:text-red-400">{`−${del.toLocaleString("en")}`}</span>}
    </span>
  );
}

/** Lines added and removed among a diff's rows (LineCounts shows them). */
export function tally(lines: readonly DiffLine[]): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const l of lines) {
    if (l.kind === "add") add++;
    else if (l.kind === "del") del++;
  }
  return { add, del };
}

/**
 * A hunk's header in words: the line of the new text it starts at ("New text" when there was none before, "All of it
 * removed" when none is left), then any context the header carries (a git host's function name).
 */
function heading(text: string): string {
  const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(text);
  if (!h) return text;
  const where = h[1] === "0" ? "New text" : h[2] === "0" ? "All of it removed" : `Line ${h[2]}`;
  return h[3] ? `${where} · ${h[3]}` : where;
}

/** A line's tint and ink, nomOS's code block's (apps/web/src/components/code-block.tsx there). */
const TINT = { add: "bg-emerald-500/[0.08] dark:bg-emerald-400/[0.09]", del: "bg-rose-500/[0.07] dark:bg-rose-400/[0.09]", same: "" };
const INK = { add: "text-emerald-800 dark:text-emerald-200", del: "text-rose-800 dark:text-rose-200", same: "" };

/**
 * How many rows DiffRows draws at first, and more each time it's asked: drawing is the cost past the diff itself (in
 * Chromium, all 30,000 rows of a diff took 0.9 s and 131,000 took 16 s), and a page may draw several diffs at once. A
 * row is a line or a hunk's header, and the button counts rows both times. A page drawing its own rows (the Board's
 * diff viewer, side by side and highlighted) draws as many at a time.
 */
export const DIFF_ROWS = 2000;

/**
 * A diff's rows, the one way Alto draws a code diff (Forge's commits, Bakeoff's runs, Blueprints' changes): each
 * hunk under a header saying where it starts, each line with both its numbers, tinted, a changed line's changed words
 * marked (wordsIn), long lines wrapped. Every row says its kind (data-kind: hunk, add, del, same); a line says its place
 * in the new text (data-line; a removed line, the place it left), which Blueprints quotes a selection by. No rows at all
 * say "No line changes." Hidden direction marks are shown (alto-ui/hidden-marks), and a line above says so.
 */
export function DiffRows({ lines: given }: { lines: readonly DiffLine[] }) {
  const marked = useMemo(() => given.some((l) => hasMarks(l.text)), [given]);
  const lines = useMemo(() => (marked ? given.map((l) => ({ ...l, text: showMarks(l.text) })) : given), [given, marked]);
  const [chunks, setChunks] = useState(1);
  // Another diff opens at its first chunk again.
  const [shownLines, setShownLines] = useState(lines);
  if (shownLines !== lines) {
    setShownLines(lines);
    setChunks(1);
  }
  // Both number columns as wide as the largest number.
  const width = useMemo(() => {
    let most = 0;
    for (const l of lines) most = Math.max(most, l.old ?? 0, l.new ?? 0);
    return `${Math.max(2, String(most).length)}ch`;
  }, [lines]);
  if (!lines.length) return <p className="px-3 py-2 text-meta text-muted-foreground">No line changes.</p>;
  const shown = Math.min(lines.length, chunks * DIFF_ROWS);
  const left = lines.length - shown;
  return (
    <div className="font-mono text-meta leading-5" style={{ "--diff-num": width } as CSSProperties}>
      {marked && <p className="border-b px-3 py-2 font-sans text-muted-foreground">{MARKS_NOTE}</p>}
      {Array.from({ length: Math.ceil(shown / DIFF_ROWS) }, (_, c) => (
        <Rows key={c} lines={lines} from={c * DIFF_ROWS} />
      ))}
      {shown < lines.length && (
        <button type="button" className="w-full border-t px-3 py-2 text-left font-sans text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground" onClick={() => setChunks((n) => n + 1)}>
          {left > DIFF_ROWS ? `Show ${DIFF_ROWS.toLocaleString("en")} more (${left.toLocaleString("en")} left)` : `Show the last ${left.toLocaleString("en")}`}
        </button>
      )}
    </div>
  );
}

/** One chunk of DIFF_ROWS rows from `from`, drawn once: showing the next chunk leaves the earlier ones alone. */
const Rows = memo(function Rows({ lines, from }: { lines: readonly DiffLine[]; from: number }) {
  const to = Math.min(lines.length, from + DIFF_ROWS);
  const marked = wordsIn(lines, from, to);
  return lines.slice(from, to).map((l, j) => {
    const i = from + j;
    if (l.kind === "hunk")
      return (
        <div key={i} data-kind="hunk" className="border-b bg-muted/60 px-3 py-1 font-sans text-muted-foreground not-first:border-t">
          {heading(l.text)}
        </div>
      );
    return (
      <div key={i} data-kind={l.kind} data-line={l.new ?? l.at} className={cn("grid grid-cols-[var(--diff-num)_var(--diff-num)_1.5ch_1fr] gap-x-1.5 pr-3 pl-1.5", TINT[l.kind])}>
        <span aria-hidden className="text-right text-muted-foreground/70 select-none">{l.old ?? ""}</span>
        <span aria-hidden className="text-right text-muted-foreground/70 select-none">{l.new ?? ""}</span>
        <span aria-label={l.kind === "add" ? "added" : l.kind === "del" ? "removed" : undefined} className={cn("select-none", INK[l.kind])}>
          {l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}
        </span>
        <span className={cn("min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]", INK[l.kind])}>{marked.get(i) ?? (l.text || " ")}</span>
      </div>
    );
  });
});
