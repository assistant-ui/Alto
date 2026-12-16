// A run's trace: the agent's own session files (the run's Detail.trace) read as ATIF by packages/atif's converter for
// its agent, as Tracelake reads them, and drawn as Bakeoff's own. At the top, what the run was asked (the trace's first
// user message), then the run at a glance as chips, then a row for each thing the agent did, on one time axis: the tool
// as a badge, its command or path on one line, its bar and its time. A sub-agent's rows sit under the call that started
// it. A row opens to the call whole and what came back. While the run runs, its newest row's bar grows and the page
// follows the newest row, unless you scrolled up.
import { converters } from "atif";
import { atifActionFailed, atifActionKey, atifActionLabel, atifCwd, atifLineage, atifModels, atifStepFailed, atifTime, atifTotals, atifTrajectoryName, type Action, type AtifTrajectoriesDocument, type ContentPart, type Step, type TrajectoryWithSteps } from "atif-ui/atif";
import { cn } from "appos-ui";
import { DiffRows, lineDiff } from "appos-ui/diff";
import { Markdown } from "appos-ui/markdown";
import { Bot, ChevronRight, Clock, Coins, Cpu, GitBranch, ListTree, MessageSquareText, Minimize2, TriangleAlert, User, type LucideIcon } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TRACE_CONVERTER, type Run, type TraceChunk } from "../backend/src/store";
import { Command, Pre, local, toolIcon } from "./code";
import { plural } from "./words";

/** The trace as ATIF, or why it can't be read. */
function traceDocument(agent: Run["agent"], trace: TraceChunk[]): { document: AtifTrajectoriesDocument; problem?: undefined } | { document?: undefined; problem: string } {
  const files = new Map<string, string>();
  for (const c of trace) files.set(c.path, (files.get(c.path) ?? "") + c.text);
  try {
    const converter = converters[TRACE_CONVERTER[agent]];
    if (!converter) throw new Error(`Bakeoff can't read ${agent}'s trace.`);
    return { document: converter.convert(files) };
  } catch (e) {
    return { problem: e instanceof Error ? e.message : String(e) };
  }
}

// --- The rows.

type State = "done" | "running" | "failed";

interface Row {
  id: string;
  depth: number;
  /** What the badge says: the tool's name, or Said, User, Compacted, Error, a branch's reason. */
  badge: string;
  icon: LucideIcon;
  /** The command, path, query or words, on one line. */
  line: string;
  /** When it started, ended and the model call that led to it started (ms since the epoch). */
  start?: number;
  end?: number;
  lead?: number;
  /** Its end is the next row's start: the trace didn't say. */
  estimated?: boolean;
  state: State;
  action?: Action;
  /** What a said, user or note row says whole. */
  text?: string;
}

const textOf = (parts: ContentPart[] | undefined) =>
  (parts ?? [])
    .filter((p) => p.action_id === undefined && typeof p.text === "string" && (p.type === undefined || p.type === "text"))
    .map((p) => p.text!)
    .join("\n\n")
    .trim();

const firstLine = (text: string) => text.trimStart().split("\n", 1)[0]!;

/** What came back from a call, as text. */
function outputOf(action: Action): string | undefined {
  if (!action.output) return undefined;
  return action.output
    .map((p) => {
      if (typeof p.text === "string") return p.text;
      if (p.data) {
        const content = p.data["content"];
        return typeof content === "string" ? content : JSON.stringify(content ?? p.data, null, 2);
      }
      return `[${p.type ?? "part"}${p.source?.filename ? `: ${p.source.filename}` : ""}]`;
    })
    .join("\n");
}

const REASONS: Record<string, string> = { fork: "Fork", rewind: "Rewind", retry: "Retry", candidate: "Candidate", compaction: "Compaction", continuation: "Continuation" };

/** The trace's prompt (its first user message) and a row for everything after it. */
function rowsOf(document: AtifTrajectoriesDocument, live: boolean): { prompt?: string; rows: Row[]; start?: number } {
  const lineage = atifLineage(document);
  const rows: Row[] = [];
  let prompt: string | undefined;

  const walk = (entry: TrajectoryWithSteps, depth: number) => {
    const steps: Step[] = lineage.ownSteps.get(entry.trajectory_id) ?? entry.steps;
    const cwd = atifCwd(entry);
    let asked = false;
    for (const [n, step] of steps.entries()) {
      const id = `${entry.trajectory_id}/${step.step_id ?? `i${n}`}`;
      const at = atifTime(step.start_time);
      const until = atifTime(step.end_time);
      if (step.source === "user") {
        const text = textOf(step.content);
        // A trajectory's first message is its prompt: the run's shows at the top; a sub-agent's is its call's.
        if (!asked) {
          asked = true;
          if (depth === 0 && prompt === undefined) prompt = text;
          continue;
        }
        if (text) rows.push({ id, depth, badge: "User", icon: User, line: firstLine(text), text, start: at, end: until ?? at, state: "done" });
        continue;
      }
      if (step.source === "system") {
        if (step.compaction) rows.push({ id, depth, badge: "Compacted", icon: Minimize2, line: firstLine(step.compaction.summary ?? "The conversation so far, summarized."), ...(step.compaction.summary && { text: step.compaction.summary }), start: at, end: until ?? at, state: "done" });
        else if (step.error) rows.push({ id, depth, badge: "Error", icon: TriangleAlert, line: firstLine(step.error.message ?? step.error.code ?? "An error"), text: step.error.message ?? step.error.code ?? "", start: at, end: until ?? at, state: "failed" });
        continue;
      }
      const actions = step.actions ?? [];
      const said = textOf(step.content);
      const firstCall = actions.map((a) => atifTime(a.start_time)).find((t) => t !== undefined);
      if (said) {
        rows.push({ id, depth, badge: "Said", icon: MessageSquareText, line: firstLine(said), text: said, start: at, end: firstCall ?? until ?? at, state: atifStepFailed(step) ? "failed" : "done" });
      } else if (!actions.length && step.error) {
        rows.push({ id, depth, badge: "Error", icon: TriangleAlert, line: firstLine(step.error.message ?? "The model call failed."), text: step.error.message ?? "", start: at, end: until ?? at, state: "failed" });
      }
      for (const [i, action] of actions.entries()) {
        const label = atifActionLabel(action, cwd);
        const start = atifTime(action.start_time) ?? until ?? at;
        const end = atifTime(action.end_time);
        rows.push({
          id: `${entry.trajectory_id}/${action.action_id}`,
          depth,
          badge: label.name,
          icon: toolIcon(label.name),
          line: firstLine(label.subject ?? label.description ?? ""),
          start,
          end,
          // The model call that decided on the step's first call leads its bar, unless the step said something first.
          ...(i === 0 && !said && at !== undefined && start !== undefined && at < start && { lead: at }),
          state: atifActionFailed(action) ? "failed" : live && end === undefined && action.output === undefined ? "running" : "done",
          action,
        });
        for (const child of lineage.byAction.get(atifActionKey(entry.trajectory_id, action.action_id)) ?? []) walk(child, depth + 1);
      }
    }
    for (const child of lineage.byTrajectory.get(entry.trajectory_id) ?? []) {
      const reason = child.trajectory.parent_reason;
      const at = atifTime(child.trajectory.start_time ?? child.steps[0]?.start_time);
      rows.push({ id: child.trajectory_id, depth: depth + 1, badge: (reason && REASONS[reason]) ?? "Branch", icon: GitBranch, line: atifTrajectoryName(child), start: at, end: atifTime(child.trajectory.end_time) ?? at, state: child.trajectory.status === "failed" ? "failed" : "done" });
      walk(child, depth + 2);
    }
  };
  for (const root of lineage.roots) walk(root, 0);

  // An end the trace didn't record is where the next row starts.
  for (const [i, row] of rows.entries()) {
    if (row.end !== undefined || row.state === "running" || row.start === undefined) continue;
    const next = rows.slice(i + 1).find((r) => r.start !== undefined && r.start >= row.start!)?.start;
    row.end = next ?? row.start;
    row.estimated = true;
  }
  const root = lineage.roots[0];
  const start = atifTime(root?.trajectory.start_time ?? root?.steps[0]?.start_time);
  return { ...(prompt && { prompt }), rows, ...(start !== undefined && { start }) };
}

// --- Words.

/** A span of time: `840ms`, `1.8s`, `2m 05s`, `1h 04m`. */
function duration(ms: number): string {
  const d = Math.max(0, Math.floor(ms));
  if (d < 1000) return `${d}ms`;
  if (d < 60_000) return `${Math.min(Math.round(d / 100), 599) / 10}s`;
  const pad = (n: number) => String(n).padStart(2, "0");
  const m = Math.floor(d / 60_000);
  return m < 60 ? `${m}m ${pad(Math.floor((d % 60_000) / 1000))}s` : `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}

/** A token count at a glance: `950`, `3.4k`, `470k`, `1.2M`. */
function tokens(n: number): string {
  if (n < 1000) return `${n}`;
  if (n < 10_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** The time now, again every second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

// --- The page.

/** How many rows show at once: the newest, and more on asking. */
const PAGE = 300;

export function Trace({ run, trace }: { run: Run; trace: TraceChunk[] }) {
  const live = run.status === "running";
  const parsed = useMemo(() => traceDocument(run.agent, trace), [run.agent, trace]);
  const { prompt, rows, start } = useMemo(() => (parsed.document ? rowsOf(parsed.document, live) : { rows: [] as Row[] }), [parsed, live]);
  const now = useNow(live);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const toggle = useCallback((id: string, open: boolean) => setOpened((o) => ({ ...o, [id]: !open })), []);
  const [shown, setShown] = useState(PAGE);

  // Follow the newest row while the run runs, until the person scrolls up; back at the bottom, follow again.
  const follow = useRef(true);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!live) return;
    let last = scrollY;
    const onScroll = () => {
      const bottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 48;
      if (bottom) follow.current = true;
      else if (scrollY < last - 1) follow.current = false;
      last = scrollY;
    };
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, [live]);
  useLayoutEffect(() => {
    if (live && follow.current) end.current?.scrollIntoView({ block: "nearest" });
  }, [rows.length, live]);

  if (!parsed.document) return <p className="py-10 text-center text-destructive">{`The trace couldn't be read: ${parsed.problem}`}</p>;

  // The time axis: from the trace's start to its last end, or to now while it runs.
  const starts = rows.flatMap((r) => [r.lead ?? r.start ?? Infinity]);
  const origin = Math.min(start ?? Infinity, ...starts);
  const finish = live ? Math.max(now, origin) : Math.max(origin, ...rows.map((r) => r.end ?? r.start ?? origin));
  const span = Number.isFinite(origin) ? finish - origin : 0;

  // The run's last words, open once it's over: usually its answer.
  let answer: string | undefined;
  for (let i = rows.length - 1; !live && i >= 0; i--) {
    if (rows[i]!.depth === 0 && rows[i]!.badge === "Said") {
      answer = rows[i]!.id;
      break;
    }
  }
  const from = Math.max(0, rows.length - shown);
  return (
    <article aria-label="Trace" className="flex max-w-4xl min-w-0 flex-col gap-4 py-5">
      {prompt && <Prompt text={prompt} />}
      <Chips document={parsed.document} run={run} steps={rows.length} took={live ? (Number.isFinite(origin) ? now - origin : undefined) : undefined} />
      <section aria-label="Steps" className="flex min-w-0 flex-col">
        {from > 0 && (
          <button type="button" className="mb-1 w-fit rounded-control px-2 py-1 text-meta text-muted-foreground outline-none hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" onClick={() => setShown((n) => n + PAGE)}>
            {`Show ${plural(Math.min(from, PAGE), "earlier step")}`}
          </button>
        )}
        {rows.slice(from).map((row) => (
          <RowView key={row.id} row={row} origin={origin} span={span} now={row.state === "running" ? now : 0} open={opened[row.id] ?? row.id === answer} onToggle={toggle} />
        ))}
        {!rows.length && <p className="py-6 text-center text-meta text-muted-foreground">{live ? "The agent is starting." : "The agent did nothing."}</p>}
        <div ref={end} />
      </section>
    </article>
  );
}

/** What the run was asked, as a quote, cut to a few lines until opened. */
function Prompt({ text }: { text: string }) {
  const quote = useRef<HTMLQuoteElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const q = quote.current;
    if (q && !open) setLong(q.scrollHeight > q.clientHeight + 1);
  }, [text, open]);
  return (
    <figure className="flex flex-col gap-1 rounded-e-lg border-s-2 border-brand/50 bg-foreground/[0.03] py-2.5 ps-3.5 pe-3">
      <figcaption className="text-caption font-medium text-muted-foreground">Prompt</figcaption>
      <blockquote ref={quote} className={cn("text-message whitespace-pre-wrap [overflow-wrap:anywhere]", !open && "line-clamp-4")}>
        {text}
      </blockquote>
      {(long || open) && (
        <button type="button" aria-expanded={open} className="-ms-1 w-fit rounded-control px-1 text-meta font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" onClick={() => setOpen((o) => !o)}>
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </figure>
  );
}

const STATUS: Record<Run["status"], { label: string; chip: string; dot: string }> = {
  queued: { label: "Queued", chip: "bg-foreground/[0.06] text-muted-foreground", dot: "bg-muted-foreground/60" },
  running: { label: "Running", chip: "bg-brand/10 text-brand", dot: "bg-brand" },
  done: { label: "Done", chip: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400", dot: "bg-emerald-500" },
  failed: { label: "Failed", chip: "bg-destructive/10 text-destructive", dot: "bg-destructive" },
};

const Chip = ({ icon: Icon, title, children }: { icon: LucideIcon; title?: string; children: ReactNode }) => (
  <li title={title} className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-foreground/[0.08] px-2 py-0.5 text-meta text-muted-foreground tabular-nums">
    <Icon aria-hidden className="size-3.5 shrink-0" />
    <span className="min-w-0 truncate">{children}</span>
  </li>
);

/** The run at a glance: its agent, model, status, time, steps and tokens. */
function Chips({ document, run, steps, took }: { document: AtifTrajectoriesDocument; run: Run; steps: number; took: number | undefined }) {
  const totals = useMemo(() => atifTotals(document), [document]);
  const models = useMemo(() => atifModels(document), [document]);
  const agent = atifLineage(document).roots[0]?.trajectory.agent;
  const status = STATUS[run.status];
  const time = took ?? totals.total_duration_ms;
  const input = totals.total_input_tokens;
  const output = totals.total_output_tokens;
  const cached = totals.total_cache_read_tokens;
  const tokenWords = [input === undefined ? undefined : `${tokens(input)} in${cached ? ` (${tokens(cached)} cached)` : ""}`, output === undefined ? undefined : `${tokens(output)} out`].filter(Boolean).join(" · ");
  const exact = [
    input !== undefined && `${input.toLocaleString("en")} tokens in, ${(cached ?? 0).toLocaleString("en")} of them read from cache${totals.total_cache_write_tokens ? ` and ${totals.total_cache_write_tokens.toLocaleString("en")} written to it` : ""}`,
    output !== undefined && `${output.toLocaleString("en")} out`,
  ]
    .filter(Boolean)
    .join("; ");
  return (
    <ul aria-label="The run" className="flex flex-wrap items-center gap-1.5">
      {agent && <Chip icon={Bot}>{agent.version ? `${agent.name} ${agent.version}` : agent.name}</Chip>}
      {models.length > 0 && <Chip icon={Cpu}>{models.join(", ")}</Chip>}
      <li className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-meta font-medium", status.chip)}>
        <span aria-hidden className="relative flex size-1.5">
          {run.status === "running" && <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-75", status.dot)} />}
          <span className={cn("relative inline-flex size-1.5 rounded-full", status.dot)} />
        </span>
        {status.label}
      </li>
      {time !== undefined && <Chip icon={Clock}>{duration(time)}</Chip>}
      <Chip icon={ListTree}>{plural(steps, "step")}</Chip>
      {tokenWords && (
        <Chip icon={Coins} title={exact}>
          {tokenWords}
        </Chip>
      )}
      {totals.total_cost_usd !== undefined && <Chip icon={Coins}>{totals.total_cost_usd > 0 && totals.total_cost_usd < 0.01 ? "<$0.01" : `$${totals.total_cost_usd.toFixed(2)}`}</Chip>}
    </ul>
  );
}

const BAR: Record<State, string> = {
  done: "bg-foreground/30",
  running: "bg-brand animate-pulse",
  failed: "bg-destructive/80",
};

/** One row: its badge, its line, its bar on the run's time axis and its time; open, the whole of it. */
const RowView = memo(function RowView({ row, origin, span, now, open, onToggle }: { row: Row; origin: number; span: number; now: number; open: boolean; onToggle: (id: string, open: boolean) => void }) {
  const Icon = row.icon;
  const end = row.state === "running" ? Math.max(now, row.start ?? now) : row.end;
  const at = (t: number) => (span > 0 ? ((t - origin) / span) * 100 : 0);
  const left = row.start === undefined ? undefined : at(row.start);
  const width = row.start === undefined || end === undefined ? undefined : Math.max(0, at(end) - at(row.start));
  const lead = row.lead === undefined || row.start === undefined ? undefined : { left: at(row.lead), width: at(row.start) - at(row.lead) };
  // Its time counts the model call that led to it: the step, from deciding on it to its result.
  const took = row.start === undefined || end === undefined ? undefined : end - (row.lead ?? row.start);
  const failed = row.state === "failed";
  const quiet = row.badge === "Said" || row.badge === "User";
  return (
    <div className="flex min-w-0 flex-col [contain-intrinsic-size:auto_2rem] [content-visibility:auto]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onToggle(row.id, open)}
        className="group grid min-h-8 w-full grid-cols-[minmax(0,1fr)_3.5rem_3rem] items-center gap-x-2.5 rounded-md px-1.5 text-left outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/50 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,14rem)_3.5rem] sm:gap-x-3"
      >
        <span className="flex min-w-0 items-center gap-2" style={{ paddingInlineStart: `${row.depth * 1.25}rem` }}>
          <ChevronRight aria-hidden className={cn("size-3 shrink-0 text-muted-foreground/60 transition-transform group-hover:text-muted-foreground", open && "rotate-90")} />
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-caption font-medium sm:w-[6.5rem]",
              failed ? "bg-destructive/10 text-destructive" : row.state === "running" ? "bg-brand/10 text-brand" : "bg-foreground/[0.05] text-muted-foreground",
            )}
          >
            <Icon aria-hidden className="size-3 shrink-0" />
            <span className="max-sm:sr-only truncate">{row.badge}</span>
          </span>
          <span className={cn("min-w-0 truncate text-meta", quiet ? "text-muted-foreground" : "font-mono", failed && "text-destructive")} title={row.line}>
            {row.line || <span className="text-muted-foreground">{row.badge}</span>}
          </span>
        </span>
        <span aria-hidden className="relative h-1.5 w-full rounded-full bg-foreground/[0.04]">
          {lead && <span className="absolute inset-y-0 rounded-s-full bg-foreground/15" style={{ left: `${lead.left}%`, width: `${lead.width}%` }} />}
          {left !== undefined && width !== undefined && <span className={cn("absolute inset-y-0 min-w-1 rounded-full", quiet ? "bg-foreground/15" : BAR[row.state])} style={{ left: `min(${left}%, calc(100% - 0.25rem))`, width: `${width}%` }} />}
        </span>
        <span className={cn("text-right text-caption text-muted-foreground tabular-nums", row.state === "running" && "text-brand", failed && "text-destructive")}>
          {took === undefined ? "" : `${row.estimated ? "~" : ""}${duration(took)}`}
        </span>
      </button>
      {open && (
        <div className="mt-0.5 mb-2 flex min-w-0 flex-col gap-2 rounded-lg border bg-foreground/[0.02] p-2.5 text-meta" style={{ marginInlineStart: `${row.depth * 1.25 + 1.25}rem` }}>
          <Opened row={row} />
        </div>
      )}
    </div>
  );
});

/** What an opened row shows: what was said, or the call whole and what came back. */
function Opened({ row }: { row: Row }) {
  const { action } = row;
  if (!action) return row.badge === "Said" || row.badge === "User" ? <Markdown text={row.text ?? ""} /> : <Pre error={row.state === "failed"}>{row.text || row.line}</Pre>;
  const args = action.arguments ?? {};
  const why = typeof args["description"] === "string" ? args["description"] : undefined;
  const output = outputOf(action);
  const exit = action.canonical?.shell_command?.exit_code;
  return (
    <>
      {why && <p className="text-muted-foreground">{why}</p>}
      <Call name={row.badge} args={args} />
      {action.error?.message && <p className="text-destructive">{action.error.message}</p>}
      {output !== undefined ? (
        <div className="flex flex-col gap-1">
          <span className={cn("text-caption font-medium text-muted-foreground", row.state === "failed" && "text-destructive")}>{row.state === "failed" ? (exit ? `Failed, exit ${exit}` : "Failed") : "Result"}</span>
          <Pre error={row.state === "failed"}>{output || "(no output)"}</Pre>
        </div>
      ) : (
        <p className={cn("text-muted-foreground", row.state === "running" && "text-brand")}>{row.state === "running" ? "Running…" : "Its result wasn't kept."}</p>
      )}
    </>
  );
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** A tool call's arguments, as fits the tool: a shell command laid out, an edit as a diff, anything else as JSON. */
function Call({ name, args }: { name: string; args: Record<string, unknown> }) {
  const command = str(args["command"]);
  if (name === "Bash" && command !== undefined) return <Command command={command} />;
  const path = str(args["file_path"]);
  const edits = name === "Edit" ? [args] : name === "MultiEdit" && Array.isArray(args["edits"]) ? (args["edits"] as Record<string, unknown>[]) : undefined;
  if (path && edits) {
    return (
      <div className="flex flex-col gap-1">
        <span className="font-mono text-caption text-muted-foreground">{local(path)}</span>
        {edits.map((e, i) => {
          const diff = lineDiff(str(e["old_string"]) ?? "", str(e["new_string"]) ?? "");
          return diff ? (
            <div key={i} className="max-h-96 overflow-auto rounded-md border">
              <DiffRows lines={diff} />
            </div>
          ) : (
            <Pre key={i}>{str(e["new_string"]) ?? ""}</Pre>
          );
        })}
      </div>
    );
  }
  const content = str(args["content"]);
  if (name === "Write" && path && content !== undefined) {
    return (
      <div className="flex flex-col gap-1">
        <span className="font-mono text-caption text-muted-foreground">{local(path)}</span>
        <Pre>{content}</Pre>
      </div>
    );
  }
  const { description: _, ...rest } = args;
  return Object.keys(rest).length ? <Pre>{JSON.stringify(rest, null, 2)}</Pre> : null;
}
