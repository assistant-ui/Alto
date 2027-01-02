// A run's page: its status, facts, Play/Open and Cancel/Stop/Remove controls, base and related links, craft progress,
// and its Files and Output tabs.
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { Button, confirm, ConfirmButton, PANEL, SEGMENT, SEGMENT_ON, SEGMENTS, cn } from "alto-ui";
import { ago } from "alto-ui/ago";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { formatSize } from "alto-ui/files";
import { useMinute } from "alto-ui/use-minute";
import { AppWindow, Bot, CircleStop, Clock, Cloud, Cpu, FileCode, FlaskConical, FolderGit2, Gamepad2, Gauge, Globe, Hammer, Laptop, LoaderCircle, MessageSquare, Play as PlayIcon, Server, SquareTerminal, Trash2 } from "lucide-react";
import { Component, lazy, type ReactNode, Suspense, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { MODES, PLACES, type Place as RunsOn } from "../shared/craft";
import { AGENTS, DETAIL_PROTOCOL, TEST_NAMES, type RunIndex, type Run, type RunBase } from "../shared/runs";
import { defaultBase, type Base } from "./compare";
import { MODE_ICONS, NewRun } from "./composer";
import { CraftPanel } from "./craft";
import { EMPTY, Files } from "./files";
import { go, isOn, openPlace, type Client } from "./place";
import { baseLink, baseName, makerOf, took } from "./words";

/** A run's output (the transcript of its trace or log), loaded when a run's output is first shown. */
const Output = lazy(() => import("./output").then((m) => ({ default: m.Output })));

const STATUS: Record<Run["status"], { label: string; pill: string; dot: string }> = {
  queued: { label: "Queued", pill: "bg-foreground/[0.06] text-muted-foreground", dot: "bg-muted-foreground/60" },
  running: { label: "Running", pill: "bg-brand/10 text-brand", dot: "bg-brand animate-pulse" },
  done: { label: "Done", pill: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400", dot: "bg-emerald-500" },
  failed: { label: "Failed", pill: "bg-destructive/10 text-destructive", dot: "bg-destructive" },
};
/** The time now, again every second while `on`: for a clock that runs while a run does. */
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

/** A run's status; a running one says how long it has run, to the second. */
export function Status({ run }: { run: Run }) {
  // A copy that stopped partway is no finished run here: it says so until a copy finishes it.
  const s = run.copying ? { ...STATUS.queued, label: "Copy unfinished" } : run.stopping ? { ...STATUS.running, label: "Stopping" } : STATUS[run.status];
  const now = useNow(run.status === "running");
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-meta font-medium", s.pill)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", s.dot)} />
      {s.label}
      {run.status === "running" && run.started !== undefined && <span className="tabular-nums">{took(run.started, Math.max(now, run.started))}</span>}
    </span>
  );
}

/** Where a craft run runs, with its icon. */
const PLACE_ICONS: Record<RunsOn, typeof Bot> = { local: Laptop, cloud: Cloud };

/** A run's facts in a row: its status, agent (a craft run: Craft Anything, its mode and where it runs), runner, time taken and age. */
function Facts({ run }: { run: Run }) {
  useMinute();
  // A running run's time is in its status.
  const end = run.finished;
  const fact = "inline-flex items-center gap-1 [&_svg]:size-3.5 [&_svg]:shrink-0";
  const ModeIcon = MODE_ICONS[run.craft?.mode ?? "clean"];
  const Where = PLACE_ICONS[run.on ?? "local"];
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-meta text-muted-foreground [overflow-wrap:anywhere]">
      <Status run={run} />
      {run.craft ? (
        <>
          <span className={fact}>
            <Hammer aria-hidden />
            {makerOf(run)}
          </span>
          <span className={fact}>
            <ModeIcon aria-hidden />
            {MODES[run.craft.mode]}
          </span>
          <span className={fact}>
            <Where aria-hidden />
            {PLACES[run.on ?? "local"]}
          </span>
        </>
      ) : (
        <>
          <span className={fact}>
            <Bot aria-hidden />
            {AGENTS[run.agent]}
          </span>
          {run.model && (
            <span className={fact}>
              <Cpu aria-hidden />
              {run.model}
            </span>
          )}
          {run.effort && (
            <span className={fact}>
              <Gauge aria-hidden />
              {`${run.effort} effort`}
            </span>
          )}
          {run.test && (
            <span className={fact}>
              <FlaskConical aria-hidden />
              {`${TEST_NAMES[run.test]} test`}
            </span>
          )}
        </>
      )}
      {run.runner && (
        <span className={fact}>
          <Server aria-hidden />
          {run.runner}
        </span>
      )}
      {run.started && end && (
        <span className={fact}>
          <Clock aria-hidden />
          {took(run.started, end)}
        </span>
      )}
      <span>{ago(run.created)}</span>
    </span>
  );
}

/** Follow the index again on reconnect. A read can outlive the attach that asked for it. */
function useDetail({ commands, connection, documents }: Client, id: number | undefined, beside?: number) {
  const live = connection.status === "connected";
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!live || id === undefined) return;
    let current = true;
    setFailed(false);
    void commands.open(id, beside === undefined ? [] : [beside], "pieces").catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, [commands, id, beside, live, attempt]);
  const index = useSyncExternalStore(
    (listen) => documents?.subscribe(listen) ?? (() => {}),
    () => (id === undefined ? undefined : (documents?.get(DETAIL_PROTOCOL, [String(id)]) as RunIndex | undefined)),
  );
  return { index, failed, retry: () => retry(attempt + 1) };
}

// --- Play: a finished run's output as an Alto app. A convert run (from: the run) has an agent make it one, and the
// runner packs and signs it with a key made for that run alone; Play hands its bundle to Alto, which opens it in
// a tab, to add or not (alto.install).

/** The convert run that makes `run` playable: the newest that hasn't failed. */
const conversionOf = (run: Run, runs: Run[]) => runs.find((r) => r.from === run.id && r.status !== "failed");

/** Fetches a convert run's app from the file and hands it to Alto to install and open. */
async function install(worker: LiveWorker, run: Run): Promise<void> {
  const res = await worker.fetch(`/runs/${run.id}/app.wbn`);
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? `The app didn't load (${res.status}).`);
  await alto.install(await res.arrayBuffer());
}

/**
 * The run's Play button. A finished build run: Play starts its convert run, or follows it while it goes, or installs
 * the app it made. A convert run: plays its app once it has one. A craft run made its own app: Open installs it.
 */
export function Play({ client, worker, run, runs, canEdit, onProblem }: { client: Client; worker: LiveWorker; run: Run; runs: Run[]; canEdit: boolean; onProblem: (problem?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const made = run.from === undefined && !run.craft ? conversionOf(run, runs) : run;
  // A copy still arriving (Copy unfinished), or whose app run is, has nothing to play yet.
  if (run.status !== "done" || run.copying || made?.copying) return null;
  const act = (work: () => Promise<unknown>) => {
    setBusy(true);
    onProblem(undefined);
    work()
      .catch((e: unknown) => {
        if (!(e instanceof CloudError && e.code === "declined")) onProblem(errorText(e));
      })
      .finally(() => setBusy(false));
  };
  // A queued convert run whose agent no runner runs now waits for good: Play again moves it to one they run (play).
  const said = client.state?.agents ?? [];
  const stuck = made !== undefined && made !== run && made.status === "queued" && said.length > 0 && !said.includes(made.agent);
  if (made && made !== run && made.status !== "done" && !stuck) {
    return (
      <Button asChild variant="outline" size="sm">
        <a href={`/runs/${made.id}/output`}>
          <LoaderCircle className="animate-spin" />
          Making it playable
        </a>
      </Button>
    );
  }
  if (made === run && !run.app) return null;
  // A viewer opens an app made already; making one queues a run, which only the owner and editors do.
  if (!made?.app && !canEdit) return null;
  return (
    <Button
      size="sm"
      disabled={busy}
      title={made?.app ? `Install ${made.app.name} in Alto and open it` : "Have an agent make this an Alto app you can play"}
      onClick={() =>
        act(async () => {
          if (made?.app) return install(worker, made);
          const { id } = await client.commands.play(run.id);
          if (isOn(run.id)) openPlace({ run: id, output: true });
        })
      }
    >
      {busy ? <LoaderCircle className="animate-spin" /> : run.craft ? <AppWindow aria-hidden /> : <PlayIcon aria-hidden />}
      {run.craft ? "Open" : "Play"}
    </Button>
  );
}

/**
 * A queued run's Cancel, a running one's Stop (its runner stops it at its next report; pressed again, Stop now fails it
 * at once, for a runner gone quiet), or an ended one's Remove, which takes a build run's convert runs with it.
 */
export function Manage({ client, run, runs, onProblem }: { client: Client; run: Run; runs: Run[]; onProblem: (problem?: string) => void }) {
  const act = (work: () => Promise<unknown>) => {
    onProblem(undefined);
    work().catch((e: unknown) => onProblem(errorText(e)));
  };
  if (run.status === "queued" || run.status === "running") {
    const label = run.status === "queued" ? "Cancel" : run.stopping ? "Stop now" : "Stop";
    return (
      <ConfirmButton variant="outline" ask={`${label}?`} onConfirm={() => act(() => client.commands.cancel(run.id))}>
        <CircleStop />
        {label}
      </ConfirmButton>
    );
  }
  const made = run.from === undefined && !run.craft ? runs.filter((r) => r.from === run.id).map((r) => r.id) : [];
  const remove = async () => {
    const text = made.length ? `Its output, files and the app made from it (${made.length === 1 ? "run" : "runs"} ${made.join(", ")}) go for everyone on the file.` : "Its output and files go for everyone on the file.";
    if (await confirm({ title: `Remove run ${run.id}?`, text, action: "Remove" })) act(() => client.commands.remove(run.id).then(() => isOn(run.id) && openPlace({})));
  };
  return (
    <Button variant="outline" size="sm" aria-label="Remove" title="Remove" onClick={() => void remove()}>
      <Trash2 />
      <span className="max-sm:hidden">Remove</span>
    </Button>
  );
}

/** What a build run started from: its repository (at the commit it fetched) or its run, as a link; and its setup. */
function BaseLine({ base }: { base: RunBase }) {
  const link = "underline decoration-foreground/20 underline-offset-2 hover:text-foreground hover:decoration-foreground/60";
  return (
    <>
    <p className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
      <FolderGit2 aria-hidden className="size-3.5 shrink-0" />
      {"run" in base ? (
        <span>
          {"Starts from "}
          <a href={`/runs/${base.run}`} className={link}>{`run ${base.run}`}</a>
          {"'s files"}
        </span>
      ) : (
        <span className="min-w-0 truncate">
          {"Starts from "}
          <a href={baseLink(base)} target="_blank" rel="noopener noreferrer" className={link}>
            {baseName(base)}
          </a>
          {base.commit ? ` at ${base.commit.slice(0, 7)}` : ""}
        </span>
      )}
    </p>
    {!!base.ran?.length && (
      <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted-foreground">
        <SquareTerminal aria-hidden className="size-3.5 shrink-0" />
        <span>Setup:</span>
        {base.ran.map((r, i) => (
          <span key={i} className={cn("min-w-0 truncate", r.exit !== 0 && "text-destructive")}>
            <code className="font-mono">{r.command}</code> {r.exit === 0 ? "✓" : `✗ exit ${r.exit}`} {took(0, r.ms)}
          </span>
        ))}
      </p>
    )}
    </>
  );
}

/** Where a build run and its convert run point at each other. */
function Related({ run, runs }: { run: Run; runs: Run[] }) {
  const made = run.from === undefined && !run.craft ? (conversionOf(run, runs) ?? runs.find((r) => r.from === run.id)) : undefined;
  if (run.from === undefined && !made) return null;
  const link = "font-medium text-foreground underline decoration-foreground/20 underline-offset-2 hover:decoration-foreground/60";
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-meta text-muted-foreground">
      <Gamepad2 aria-hidden className="size-3.5" />
      {run.from !== undefined ? (
        <span>
          {"Makes "}
          <a href={`/runs/${run.from}`} className={link}>{`run ${run.from}`}</a>
          {` an Alto app${run.app ? `: ${run.app.name}, ${formatSize(run.app.size)}, signed as ${run.app.did.slice(0, 16)}…` : "."}`}
        </span>
      ) : (
        <span>
          {made!.status === "failed" ? "Couldn't be made playable in " : "Made playable in "}
          <a href={`/runs/${made!.id}`} className={link}>{`run ${made!.id}`}</a>
          {made!.app ? `: ${made!.app.name}` : ""}
          {made!.error && <span className="text-destructive">{`: ${made!.error}`}</span>}
        </span>
      )}
    </p>
  );
}

/** Let the network keep going during a selection, but leave the selected nodes alone until it clears.
 * Keep the same line in view when an earlier file opens above it, including in Safari without scroll anchoring. */
class Reading extends Component<{ children: ReactNode }> {
  private paused = false;
  private resume = () => {
    if (this.paused && getSelection()?.isCollapsed !== false) {
      this.paused = false;
      this.forceUpdate();
    }
  };
  componentDidMount() {
    document.addEventListener("selectionchange", this.resume);
  }
  componentWillUnmount() {
    document.removeEventListener("selectionchange", this.resume);
  }
  shouldComponentUpdate() {
    this.paused = getSelection()?.isCollapsed === false;
    return !this.paused;
  }
  getSnapshotBeforeUpdate() {
    const node = scrollY > 0 && document.elementFromPoint(innerWidth * 0.6, Math.min(120, innerHeight / 2));
    return node ? { node, top: node.getBoundingClientRect().top, y: scrollY } : null;
  }
  componentDidUpdate(_: unknown, __: unknown, anchor: ReturnType<Reading["getSnapshotBeforeUpdate"]>) {
    if (anchor?.node.isConnected && scrollY === anchor.y) {
      const delta = anchor.node.getBoundingClientRect().top - anchor.top;
      if (delta) scrollBy(0, delta);
    }
  }
  render() {
    return this.props.children;
  }
}

export function RunPage({ client, worker, run, runs, output, picked, again, canEdit, problem }: { client: Client; worker: LiveWorker; run: Run; runs: Run[]; output: boolean; picked?: Base; again: boolean; canEdit: boolean; problem?: string }) {
  // The base asked for in the URL, if it's one there is; else the run's default.
  const asked = picked === "empty" || runs.some((r) => r.id === picked && r.id !== run.id) ? picked : undefined;
  const current = useDetail(client, run.id, typeof asked === "number" ? asked : undefined);
  const index = current.index;
  const fallback = defaultBase(run, runs, index?.samePrompt ?? []);
  const base = asked ?? fallback;
  const baseRun = base === "empty" ? undefined : runs.find((r) => r.id === base);
  const other = useDetail(client, output ? undefined : baseRun?.id, run.id);
  const { pieces } = client;
  const revision = useSyncExternalStore(pieces.subscribe, pieces.snapshot);
  const [needLog, setNeedLog] = useState(false);
  const files = useMemo(() => index && !output ? pieces.files(run.id, index) : undefined, [pieces, revision, run.id, index, output]);
  const before = useMemo(() => other.index && baseRun ? pieces.files(baseRun.id, other.index) : undefined, [pieces, revision, baseRun, other.index]);
  const transcript = useMemo(() => index && output ? pieces.output(run.id, index) : undefined, [pieces, revision, run.id, index, output]);
  const fileRequest = pieces.last === run.id ? before?.request ?? files?.request : files?.request ?? before?.request;
  // A readable trace is the transcript. The log can be another 40 MB, so read it only as a fallback.
  const outputRequest = transcript?.request?.part === "log" && transcript.trace.length && !needLog ? undefined : transcript?.request;
  const request = output ? outputRequest : fileRequest;
  const live = client.connection.status === "connected";
  useEffect(() => {
    pieces.keep(baseRun && !output ? [baseRun.id, run.id] : [run.id]);
    if (index) pieces.prune(run.id, index);
    if (baseRun && other.index) pieces.prune(baseRun.id, other.index);
  }, [pieces, run.id, baseRun, output, index, other.index]);
  useEffect(() => {
    if (!request || !live) return;
    void pieces.load(request, (id, part, from) => client.commands.read(id, part, from));
  }, [request, live, pieces, client.commands]);
  const left = (files?.remaining ?? 0) + (before?.remaining ?? 0);
  const waiting = !index || (!output && baseRun && !other.index);
  const failed = current.failed || (!output && baseRun && other.failed) || (request && pieces.failed(request));
  const full = useMemo(() => index ? { ...run, prompt: index.prompt } : run, [run, index?.prompt]);
  const tabs = [
    { label: "Files", icon: FileCode, on: false, count: index?.files.length },
    { label: "Output", icon: MessageSquare, on: true, count: undefined },
  ];
  return (
    <>
      <section aria-label="Prompt" className={cn(PANEL, "mt-4 flex flex-col gap-3")}>
        {run.from === undefined ? (
          <>
            <p className="text-message whitespace-pre-wrap [overflow-wrap:anywhere]">{full.prompt}</p>
            {run.base && <BaseLine base={run.base} />}
            {run.craft?.target && (
              <a href={run.craft.target} target="_blank" rel="noopener noreferrer" className="flex w-fit max-w-full items-center gap-1.5 text-meta text-muted-foreground underline decoration-foreground/20 underline-offset-2 hover:text-foreground hover:decoration-foreground/60">
                <Globe aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{run.craft.target.replace(/^https?:\/\//, "")}</span>
              </a>
            )}
          </>
        ) : (
          <details className="group">
            <summary className="cursor-pointer list-none text-message marker:hidden [&::-webkit-details-marker]:hidden">
              {`Make run ${run.from}'s output an Alto app`}
              <span className="ml-2 text-meta text-muted-foreground group-open:hidden">What the agent was told</span>
            </summary>
            <p className="mt-2 text-meta whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{full.prompt}</p>
          </details>
        )}
        <Facts run={run} />
        <Related run={run} runs={runs} />
        {run.error && <p className="text-meta text-destructive">{run.error}</p>}
        {problem && (
          <ErrorLine className="text-meta">
            {problem}
          </ErrorLine>
        )}
      </section>
      {again && index && <NewRun client={client} from={full} />}
      {run.craft && <CraftPanel run={run} progress={index?.craft} loading={!index} worker={worker} answer={canEdit ? (card, answer) => client.once(`answer:${run.id}:${card}`, (id, n) => client.commands.answer(run.id, card, answer, id, n), { lastWins: true }) : undefined} />}
      <nav aria-label="Show" className={cn(SEGMENTS, "mt-5 w-fit")}>
        {tabs.map(({ label, icon: Icon, on, count }) => (
          <button key={label} type="button" aria-pressed={output === on} className={cn(SEGMENT, "inline-flex items-center gap-1.5", output === on && SEGMENT_ON)} onClick={() => go({ run: run.id, output: on, base: asked })}>
            <Icon aria-hidden className="size-3.5" />
            {label}
            {count !== undefined && <span className="text-muted-foreground tabular-nums">{count}</span>}
          </button>
        ))}
      </nav>
      <div role="status" className="mt-2 min-h-5 text-meta text-muted-foreground tabular-nums">
        {failed ? (
          <ErrorLine>
            Part of this run didn’t load.{" "}
            <button className="underline" onClick={() => {
              if (current.failed) current.retry();
              if (other.failed) other.retry();
              pieces.retry();
            }}>Try again</button>
          </ErrorLine>
        ) : waiting ? "Loading run details…" : left ? `Loading contents of ${left.toLocaleString("en")} more ${left === 1 ? "file" : "files"}…` : null}
      </div>
      <Reading key={output ? "output" : base}>
        {!index ? null : transcript ? (
          <Suspense>
            <Output run={full} {...transcript} onNeedLog={setNeedLog} />
          </Suspense>
        ) : files && (
          <Files
            run={full}
            runs={runs}
            detail={{ ...index, files: files.files }}
            base={base}
            fallback={fallback}
            baseRun={baseRun && { ...baseRun, prompt: other.index?.prompt ?? full.prompt }}
            baseFiles={base === "empty" ? EMPTY : before?.files}
            onBase={(b) => go({ run: run.id, ...(b !== fallback && { base: b }) })}
          />
        )}
      </Reading>
    </>
  );
}
