// A change as a plain file diff: the unified diff the LiveWorker makes (backend/src/diff.ts), its lines tinted green and
// red with both line numbers, like a code diff (nomOS's code block's tints). A line that changed shows its changed words
// darker (the `diff` package).
import { diffWordsWithSpace } from "diff";
import type { ReactNode, RefObject } from "react";

/** A diff line, with its numbers in the old and new text; `at`: a removed line's place in the new one (the line after it). */
type Row = { mark: " " | "-" | "+"; text: string; old?: number; new?: number; at?: number };
type Hunk = { head: string; rows: { row: Row; words?: ReactNode[] }[] };

/** Lines a and b as words that stayed and changed, or null when too little stayed for that to help. */
function words(a: string, b: string): { old: ReactNode[]; new: ReactNode[] } | null {
  const parts = diffWordsWithSpace(a, b);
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

/** The unified diff's hunks, each removed run paired with the added run after it, word by word. */
function hunksOf(unified: string): Hunk[] {
  const hunks: Hunk[] = [];
  let hunk: Hunk | undefined;
  let old = 0;
  let neu = 0;
  let run: Row[] = [];
  const flush = () => {
    // A run of removed lines then added ones: pair them in order, each pair's words diffed.
    const dels = run.filter((r) => r.mark === "-");
    const adds = run.filter((r) => r.mark === "+");
    const pairs = new Map<Row, ReactNode[]>();
    for (let i = 0; i < Math.min(dels.length, adds.length); i++) {
      const w = words(dels[i]!.text, adds[i]!.text);
      if (w) {
        pairs.set(dels[i]!, w.old);
        pairs.set(adds[i]!, w.new);
      }
    }
    for (const row of run) hunk!.rows.push({ row, words: pairs.get(row) });
    run = [];
  };
  for (const text of unified.split("\n")) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (head) {
      if (hunk) flush();
      old = Number(head[1]);
      neu = Number(head[2]);
      hunk = { head: old === 0 && neu === 1 ? "New text" : `Line ${neu}`, rows: [] };
      hunks.push(hunk);
      continue;
    }
    // "\ No newline at end of file" is about the line before it, not a line.
    if (!hunk || !text || text.startsWith("\\")) continue;
    const mark = text[0] as Row["mark"];
    const r: Row = { mark, text: text.slice(1) };
    if (mark === "-") (r.old = old++), (r.at = neu);
    else if (mark === "+") r.new = neu++;
    else {
      r.old = old++;
      r.new = neu++;
      flush();
      hunk.rows.push({ row: r });
      continue;
    }
    // A removed line after added ones starts a new run.
    if (mark === "-" && run.some((x) => x.mark === "+")) flush();
    run.push(r);
  }
  if (hunk) flush();
  return hunks;
}

const LINE = { "+": "bg-emerald-500/[0.08] dark:bg-emerald-400/[0.09]", "-": "bg-rose-500/[0.07] dark:bg-rose-400/[0.09]", " ": "" };
const INK = { "+": "text-emerald-800 dark:text-emerald-200", "-": "text-rose-800 dark:text-rose-200", " ": "" };

/** The diff; `hunks` gets each hunk's element (where "Next change" goes). An empty diff says so. */
export function DiffView({ unified, hunks }: { unified: string; hunks?: RefObject<HTMLElement[]> }) {
  const all = hunksOf(unified);
  if (hunks) hunks.current = [];
  if (!all.length) return <p className="text-muted-foreground">No line changes.</p>;
  return (
    <div className="overflow-hidden rounded-surface border font-mono text-meta leading-5">
      {all.map((h, i) => (
        <div key={i} ref={(node) => void (node && hunks && (hunks.current[i] = node))} className="not-first:border-t">
          <div className="border-b bg-muted/60 px-3 py-1 font-sans text-meta text-muted-foreground">{h.head}</div>
          {h.rows.map(({ row: r, words }, j) => (
            // Its line in the new text, which a selection here is quoted by (page.tsx reportSelection).
            <div key={j} data-line={r.new ?? r.at} className={`grid grid-cols-[3ch_3ch_1.5ch_1fr] gap-x-1.5 pr-3 pl-1.5 ${LINE[r.mark]}`}>
              <span aria-hidden className="text-right text-muted-foreground/70 select-none">{r.old ?? ""}</span>
              <span aria-hidden className="text-right text-muted-foreground/70 select-none">{r.new ?? ""}</span>
              <span aria-label={r.mark === "+" ? "added" : r.mark === "-" ? "removed" : undefined} className={`select-none ${INK[r.mark]}`}>
                {r.mark === " " ? "" : r.mark}
              </span>
              <span className={`min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] ${INK[r.mark]}`}>{words ?? (r.text || " ")}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Lines added and removed in a unified diff. */
export function tally(unified: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of unified.split("\n")) {
    if (l.startsWith("+")) added++;
    else if (l.startsWith("-")) removed++;
  }
  return { added, removed };
}
