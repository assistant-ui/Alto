// A run's files, against its base (compare.ts): the run's files beside the snapshot they're compared with, as a tree
// beside each file's change, PR style. Which boxes start open is alto-ui/diff-counts' rule (openAtFirst), as in
// Forge; a file's line diff is made when its box opens, in a task of its own, never for a closed one.
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, cn } from "alto-ui";
import { DiffRows, LineCounts, lineDiff, type DiffLine } from "alto-ui/diff";
import { collapsedBecause, isGenerated, LONG_LINES, openAtFirst, tooLargeToDiff, type Counted } from "alto-ui/diff-counts";
import { formatSize } from "alto-ui/files";
import { highlight } from "alto-ui/highlight";
import { ChevronDown, ChevronRight, FileCode, Folder, GitCommitHorizontal, GitCompare, LoaderCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { LIMITS, seedOf, type Detail, type File, type Run } from "../shared/runs";
import { compare, isBinary, totals, type Base, type Change, type Compared } from "./compare";
import { makerOf, titleOf, took } from "./words";

/** The empty repository's files, one list for good (compare's memo keys on it). */
export const EMPTY: File[] = [];

/** Past this many rows a file's diff also offers the file as it is now: paging through it 2,000 rows at a time is long. */
const LONG_DIFF = 20_000;

/**
 * The two texts a changed or removed file's box diffs (FileDiff), or undefined when it shows none: an added or unchanged
 * file shows as it is (FileBody), and one without both texts says what's known of it (Unshown).
 */
function diffed(c: Compared): [before: string, after: string] | undefined {
  if (c.change === "added" || c.change === "same") return undefined;
  const before = c.before?.text;
  const after = c.change === "removed" ? "" : c.file.text;
  return before === undefined || after === undefined ? undefined : [before, after];
}

const loading = (file?: File) => file && !file.skipped && file.text === undefined;
const pending = (c: Compared) => c.change === "comparing" || loading(c.file) || (c.change === "changed" && loading(c.before));

/** A file's change as alto-ui/diff-counts' open rule sees it. */
const counted = (c: Compared): Counted => {
  const text = c.file.text ?? c.before?.text;
  const texts = diffed(c);
  return { path: c.path, add: c.add, del: c.del, generated: text !== undefined && isGenerated(text), tooLarge: !!texts && tooLargeToDiff(...texts) };
};

/** Why a file starts closed, shown on its box: it is unchanged, or alto-ui/diff-counts' reason. A box closed only by the cap has none. */
const reason = (c: Compared) => pending(c) ? undefined : (c.change === "same" ? "unchanged" : collapsedBecause(counted(c)));

/** A file's lines added and removed, in green and red; a binary file has none, and says it's binary. */
function Counts({ c, className }: { c: Compared; className?: string }) {
  if (c.change === "same" || c.add === undefined || c.del === undefined) return null;
  if (isBinary(c.file, c.before)) return <span className={cn("shrink-0 text-muted-foreground", className)}>binary</span>;
  return (
    <LineCounts add={c.change === "removed" ? undefined : c.add} del={c.change === "added" ? undefined : c.del} className={cn("shrink-0", className)} />
  );
}

/** The run's files as a tree beside each file's change, PR style: added whole, changed and removed as their diff. */
export function Files({ run, runs, detail, base, fallback, baseRun, baseFiles, onBase }: { run: Run; runs: Run[]; detail: Pick<Detail, "files" | "commits">; base: Base; fallback: Base; baseRun?: Run; baseFiles?: File[]; onBase: (base: Base) => void }) {
  /** The files opened or closed by hand; the rest are as openAtFirst says. */
  const [toggled, setToggled] = useState<Map<string, boolean>>(() => new Map());
  // Nothing to compare until the run has files: against a base, none would read as all of the base's removed. A done
  // run's files are its whole final tree, so a done run with none removed every file of its base.
  const seeded = seedOf(run) !== undefined && base === seedOf(run);
  const comparable = detail.files.length > 0 || run.status === "done";
  const compared = useMemo(() => (comparable && baseFiles ? compare(detail.files, baseFiles, seeded) : undefined), [comparable, detail.files, baseFiles, seeded]);
  // The boxes in the page's order, and those that start open: changed files only, by alto-ui/diff-counts' rule.
  const tree = useMemo(() => (compared ? treeOf(compared) : undefined), [compared]);
  const ordered = useMemo(() => (tree ? inOrder(tree) : []), [tree]);
  // Each says so once, as its file first shows against this base: a box somebody reads doesn't close as the agent writes more.
  const started = useRef<{ base: Base; open: ReadonlyMap<string, boolean> }>(undefined);
  const opened = useMemo(() => {
    const was = started.current?.base === base ? started.current.open : new Map<string, boolean>();
    const changed = ordered.filter((c) => c.change !== "same" && !pending(c));
    const first = openAtFirst([...changed.filter((c) => was.get(c.path)), ...changed.filter((c) => !was.has(c.path))].map(counted));
    const open = new Map([...was, ...changed.map((c) => [c.path, was.get(c.path) ?? first.has(c.path)] as const)]);
    started.current = { base, open };
    return open;
  }, [ordered, base]);
  const running = run.status === "running";
  // A done run with no files still shows its base's pick and its commits: it may have removed what another base has.
  if (!detail.files.length && run.status !== "done") {
    return (
      <p className="py-10 text-center text-muted-foreground">
        {running ? "No files yet. They show here as the agent writes them." : run.status === "queued" ? "The run waits for a runner." : "The agent left no files."}
      </p>
    );
  }
  const bar = <BaseBar run={run} runs={runs} base={base} fallback={fallback} baseRun={baseRun} compared={compared} onBase={onBase} />;
  if (!compared || !tree) {
    return (
      <>
        {bar}
        <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          {`Loading run ${String(base)}'s files…`}
        </p>
      </>
    );
  }
  const isOpen = (c: Compared) => toggled.get(c.path) ?? opened.get(c.path) ?? false;
  const set = (path: string, open: boolean) => setToggled((m) => new Map(m).set(path, open));
  const show = (c: Compared) => {
    set(c.path, true);
    requestAnimationFrame(() => document.getElementById(anchor(c.path))?.scrollIntoView({ block: "start" }));
  };
  return (
    <>
      {bar}
      {running && (
        <p role="status" className="mt-1 flex items-center gap-2 rounded-surface bg-brand/[0.07] px-3 py-2 text-meta text-foreground/80">
          <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-brand" />
          The agent is still working: these are its files so far, and they follow as it writes. Its last commit replaces them when it ends.
        </p>
      )}
      <div className="grid grid-cols-1 gap-6 py-4 md:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label="Files" className="flex flex-col gap-4 md:sticky md:top-[calc(var(--bar-h)+1rem)] md:max-h-[calc(100vh-var(--bar-h)-2rem)] md:self-start md:overflow-y-auto">
          <Tree tree={tree} onPick={show} />
          {detail.commits.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-meta text-muted-foreground">Commits</p>
              <ol className="flex flex-col gap-1.5 px-2 text-meta">
                {detail.commits.map((c) => (
                  <li key={c.sha} className="flex items-start gap-2">
                    <GitCommitHorizontal aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <span className={cn("min-w-0 flex-1 [overflow-wrap:anywhere]", c.by === "runner" && "text-muted-foreground")}>{c.subject}</span>
                    <span className="shrink-0 font-mono text-caption text-muted-foreground">{c.sha.slice(0, 7)}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </nav>
        <div className="flex min-w-0 flex-col gap-4">
          {ordered.length === 0 && <p className="py-10 text-center text-muted-foreground">The agent left no files.</p>}
          {ordered.map((c) => (
            <FileBox key={c.path} c={c} open={isOpen(c)} onToggle={() => set(c.path, !isOpen(c))} />
          ))}
        </div>
      </div>
    </>
  );
}

const CHANGE_WORDS: Record<Change, string> = { added: "added", changed: "changed", removed: "removed", same: "unchanged", comparing: "comparing" };

/**
 * What the files are compared with, and the pick of another base: the run's own starting point by default (why, in a
 * word), any other run, or the empty repository. Then the change in short, and the base run's facts, those that differ
 * from this run's in full ink.
 */
function BaseBar({ run, runs, base, fallback, baseRun, compared, onBase }: { run: Run; runs: Run[]; base: Base; fallback: Base; baseRun?: Run; compared?: Compared[]; onBase: (base: Base) => void }) {
  const others = runs.filter((r) => r.id !== run.id && r.status !== "queued");
  const why = base !== fallback ? undefined : base === "empty" ? (run.base ? "its base's files count as added" : "where every run starts") : base === seedOf(run) ? "where this run started" : "the last run of this prompt";
  const t = compared && totals(compared);
  const differs = (a: unknown, b: unknown) => (a !== b ? "text-foreground" : undefined);
  return (
    <div className="flex flex-col gap-1 pt-4 text-meta text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="inline-flex items-center gap-1">
          Compared with
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`Compared with ${base === "empty" ? "an empty repository" : `run ${base}`}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-foreground/[0.12] px-2.5 font-medium text-foreground outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-foreground/[0.06]"
            >
              <GitCompare aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              {base === "empty" ? "Empty repository" : `Run ${base}`}
              <ChevronDown aria-hidden className="size-3 shrink-0 opacity-60" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-[60vh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto">
              <DropdownMenuLabel className="text-caption text-muted-foreground">Compare with</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={String(base)} onValueChange={(v) => onBase(v === "empty" ? "empty" : Number(v))}>
                <DropdownMenuRadioItem value="empty">
                  <span className="flex min-w-0 flex-col">
                    <span>Empty repository</span>
                    <span className="truncate text-caption text-muted-foreground">Every file added</span>
                  </span>
                </DropdownMenuRadioItem>
                {others.map((r) => (
                  <DropdownMenuRadioItem key={r.id} value={String(r.id)}>
                    <span className="flex min-w-0 flex-col">
                      <span>
                        {`Run ${r.id}`}
                        {r.id === fallback && <span className="ml-1.5 text-caption text-muted-foreground">default</span>}
                      </span>
                      <span className="truncate text-caption text-muted-foreground">{titleOf(r)}</span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
        {why && <span>{why}</span>}
        {t && (
          <span className="flex flex-wrap items-center gap-x-2">
            {(["added", "changed", "removed", "same", "comparing"] as const).map((k) => t[k] > 0 && <span key={k}>{`${t[k].toLocaleString("en")} ${CHANGE_WORDS[k]}`}</span>)}
            <LineCounts add={t.add > 0 ? t.add : undefined} del={t.del > 0 ? t.del : undefined} />
            {t.uncounted > 0 && <span>{compared?.some(pending) ? "still counting lines" : "not every file's lines could be counted"}</span>}
          </span>
        )}
      </div>
      {baseRun && (
        <p className="flex flex-wrap items-center gap-x-2">
          <a href={`/runs/${baseRun.id}`} className="underline decoration-foreground/20 underline-offset-2 hover:decoration-foreground/60">{`Run ${baseRun.id}`}</a>
          <span className={differs(makerOf(baseRun), makerOf(run))}>{makerOf(baseRun)}</span>
          {baseRun.model && <span className={differs(baseRun.model, run.model)}>{baseRun.model}</span>}
          {baseRun.effort && <span className={differs(baseRun.effort, run.effort)}>{`${baseRun.effort} effort`}</span>}
          {baseRun.started && baseRun.finished && <span>{`took ${took(baseRun.started, baseRun.finished)}`}</span>}
          {baseRun.status !== "done" && <span className="text-foreground">{baseRun.status}</span>}
          {baseRun.id !== run.from && baseRun.prompt !== run.prompt && <span className="text-foreground">another prompt</span>}
        </p>
      )}
    </div>
  );
}

type Folder = { name: string; folders: Map<string, Folder>; files: Compared[] };
function treeOf(files: Compared[]): Folder {
  const root: Folder = { name: "", folders: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split("/");
    let at = root;
    for (const part of parts.slice(0, -1)) {
      let next = at.folders.get(part);
      if (!next) at.folders.set(part, (next = { name: part, folders: new Map(), files: [] }));
      at = next;
    }
    at.files.push(f);
  }
  return sorted(root);
}
/** The tree's order, in place: a folder's folders by name, then its files by path. */
function sorted(folder: Folder): Folder {
  folder.folders = new Map([...folder.folders].sort(([a], [b]) => a.localeCompare(b)).map(([name, sub]) => [name, sorted(sub)]));
  folder.files.sort((a, b) => a.path.localeCompare(b.path));
  return folder;
}
/** A folder's files in the tree's order: its folders' first, then its own. */
const inOrder = (folder: Folder): Compared[] => [...[...folder.folders.values()].flatMap(inOrder), ...folder.files];
const anchor = (path: string) => `file-${encodeURIComponent(path)}`;

function Tree({ tree, onPick }: { tree: Folder; onPick: (file: Compared) => void }) {
  const indent = (depth: number) => ({ paddingLeft: `calc(${depth} * 0.875rem + 0.5rem)` });
  const show = (folder: Folder, depth: number): ReactNode => (
    <>
      {[...folder.folders.values()].map((sub) => (
        <li key={`d:${sub.name}`}>
          <span className="flex h-7 items-center gap-1.5 truncate text-muted-foreground" style={indent(depth)}>
            <Folder aria-hidden className="size-3.5 shrink-0" />
            {sub.name}
          </span>
          <ul>{show(sub, depth + 1)}</ul>
        </li>
      ))}
      {folder.files.map((c) => (
        <li key={c.path}>
          <button
            type="button"
            title={`${c.path}: ${CHANGE_WORDS[c.change]}`}
            className={cn("flex h-7 w-full items-center gap-1.5 rounded-control pr-2 text-left outline-none hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.07]", c.change === "same" && "text-muted-foreground")}
            style={indent(depth)}
            onClick={() => onPick(c)}
          >
            <FileCode aria-hidden className={cn("size-3.5 shrink-0", MARK[c.change])} />
            <span className={cn("min-w-0 flex-1 truncate", c.change === "removed" && "line-through decoration-foreground/40")}>{c.path.slice(c.path.lastIndexOf("/") + 1)}</span>
            <Counts c={c} className="text-caption" />
          </button>
        </li>
      ))}
    </>
  );
  return <ul className="text-meta">{show(tree, 0)}</ul>;
}

/** A file's icon's color by its change. */
const MARK: Record<Change, string> = { added: "text-emerald-600 dark:text-emerald-400", changed: "text-amber-600 dark:text-amber-400", removed: "text-red-600 dark:text-red-400", same: "text-muted-foreground", comparing: "text-muted-foreground" };

/** Past this, a file shows plain: highlighting it would hold up the page. */
const HIGHLIGHT_MAX = 200_000;

function FileBox({ c, open, onToggle }: { c: Compared; open: boolean; onToggle: () => void }) {
  const because = reason(c);
  return (
    <section id={anchor(c.path)} aria-label={c.path} className="scroll-mt-[calc(var(--bar-h)+0.75rem)] overflow-hidden rounded-surface border">
      <button type="button" aria-expanded={open} className={cn("flex w-full items-center gap-2 bg-foreground/[0.025] px-3 py-2 text-left outline-none hover:bg-foreground/[0.045] focus-visible:bg-foreground/[0.06]", open && "border-b")} onClick={onToggle}>
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className={cn("min-w-0 flex-1 truncate font-mono text-meta font-medium", c.change === "removed" && "line-through decoration-foreground/40")}>{c.path}</span>
        {c.change !== "same" && c.change !== "changed" && <span className={cn("shrink-0 text-caption", MARK[c.change])}>{CHANGE_WORDS[c.change]}</span>}
        {because && <span className="shrink-0 rounded-full bg-foreground/[0.06] px-1.5 py-px text-caption text-muted-foreground">{because === "large" ? `${LONG_LINES}+ lines` : because}</span>}
        <Counts c={c} className="font-mono text-meta" />
        <span className="hidden shrink-0 text-meta text-muted-foreground sm:inline">{formatSize(c.file.size)}</span>
      </button>
      {open && (pending(c) ? <p className="px-4 py-3 text-meta text-muted-foreground">Loading file contents…</p> : c.change === "added" || c.change === "same" ? <FileBody file={c.file} /> : <FileDiff c={c} />)}
    </section>
  );
}

/**
 * A changed or removed file's line diff, made once when its box opens, in a task of its own: a page of many open boxes
 * diffs and draws one at a time, never all in one freeze. Without both texts (binary, too large to keep), what is
 * known of the change; past what lineDiff diffs, the file as it is now, on asking.
 */
function FileDiff({ c }: { c: Compared }) {
  const [before, after] = diffed(c) ?? [];
  const [made, setMade] = useState<{ diff?: DiffLine[] }>();
  useEffect(() => {
    if (before === undefined || after === undefined) return;
    // Drawn in that task too (flushSync), not with every other box's diff made before React's next render.
    const task = setTimeout(() => {
      // A diff draws after the page update. Keep the file under the reader in place here too.
      const box = document.getElementById(anchor(c.path));
      const above = box && box.getBoundingClientRect().bottom <= 0;
      const height = box?.offsetHeight ?? 0;
      const y = scrollY;
      flushSync(() => setMade({ diff: lineDiff(before, after) }));
      if (above && box && y === scrollY) scrollBy(0, box.offsetHeight - height);
    });
    return () => clearTimeout(task);
  }, [before, after, c.path]);
  const [whole, setWhole] = useState(false);
  if (c.omitted) return <Omitted c={c} />;
  if (before === undefined || after === undefined) return <Unshown c={c} />;
  if (whole) return <FileBody file={c.file} />;
  // A running run's file that changes keeps its last diff until the new one is made.
  if (!made) return <p className="px-4 py-3 text-meta text-muted-foreground">Loading…</p>;
  const diff = made.diff;
  const asNow = c.change !== "removed" && (
    <button type="button" className="font-medium text-foreground underline decoration-foreground/20 underline-offset-2 hover:decoration-foreground/60" onClick={() => setWhole(true)}>
      Show it as it is now
    </button>
  );
  if (!diff) return <p className="px-4 py-3 text-meta text-muted-foreground">Too large to diff here. {asNow}</p>;
  if (diff.length <= LONG_DIFF || !asNow) return <DiffRows lines={diff} />;
  return (
    <>
      <p className="border-b px-4 py-3 text-meta text-muted-foreground">This diff is long. {asNow}</p>
      <DiffRows lines={diff} />
    </>
  );
}

/** A base file the run may still have (compare.ts omitted): why it isn't counted as removed. */
function Omitted({ c }: { c: Compared }) {
  const text =
    c.omitted === "seed"
      ? `${isBinary(c.file) ? "A binary file" : "Too large to show here"}: ${formatSize(c.file.size)}. Kept without its text, so this conversion started without it: not a file it removed.`
      : `This run holds as many files as Bakeoff keeps (${LIMITS.files.toLocaleString("en")}), so it may still have this one past that: not counted as removed.`;
  return <p className="px-4 py-3 text-meta text-muted-foreground">{text}</p>;
}

/** A changed or removed file whose texts aren't kept on both sides (binary, too large): what is known of the change. */
function Unshown({ c }: { c: Compared }) {
  const was = c.before!;
  const what = isBinary(c.file, was) ? "A binary file" : "Too large to show here";
  const now = c.change === "removed" ? "none now" : `${formatSize(c.file.size)} now`;
  return <p className="px-4 py-3 text-meta text-muted-foreground">{`${what}: ${formatSize(was.size)} before, ${now}.`}</p>;
}

function FileBody({ file }: { file: File }) {
  const [html, setHtml] = useState<string>();
  useEffect(() => {
    let live = true;
    setHtml(undefined);
    let colored: string | undefined;
    // Drawing it takes away what is selected, so it waits until nothing is.
    const draw = () => {
      if (live && colored !== undefined && getSelection()?.isCollapsed !== false) setHtml(colored);
    };
    document.addEventListener("selectionchange", draw);
    if (file.text !== undefined && file.text.length <= HIGHLIGHT_MAX) void highlight(file.text, file.path).then((h) => {
      colored = h;
      draw();
    }, () => {});
    return () => {
      live = false;
      document.removeEventListener("selectionchange", draw);
    };
  }, [file.text, file.path]);
  if (file.text === undefined) return <p className="px-4 py-3 text-meta text-muted-foreground">{file.skipped === "binary" ? "A binary file." : "Too large to show here."}</p>;
  if (!file.text) return <p className="px-4 py-3 text-meta text-muted-foreground">This file is empty.</p>;
  // Counted from the text, as the collector counts lines: a last line without a newline is still one line.
  const numbers = Array.from({ length: file.text.replace(/\n$/, "").split("\n").length }, (_, i) => i + 1).join("\n");
  return (
    <div className="flex overflow-x-auto font-mono text-meta leading-5">
      <pre aria-hidden className="sticky left-0 shrink-0 bg-background py-3 pr-3 pl-4 text-right text-muted-foreground/60 select-none">
        {numbers}
      </pre>
      {html !== undefined ? (
        <pre className="flex-1 py-3 pr-4" dangerouslySetInnerHTML={{ __html: `<code>${html}</code>` }} />
      ) : (
        <pre className="flex-1 py-3 pr-4">
          <code>{file.text}</code>
        </pre>
      )}
    </div>
  );
}

