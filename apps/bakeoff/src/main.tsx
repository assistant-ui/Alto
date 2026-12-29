// Bakeoff's page: a prompt and an agent to run it, the runs, and each run's page, where you read what the agent built.
// The state and commands are the file's Statewire host's (backend/src/host.ts), over cloudTransport: the runs are its
// state, and a run's output, files, commits and trace are its keyed document, which open(id) asks for. A runner on a machine
// of the owner's (runner/runner.ts) takes each queued run. Drawn with alto-ui; code in color with alto-ui/highlight;
// a run's output is drawn with @assistant-ui/trajectory's transcript: its agent's trace, read as a trajectory, or for a run
// without one (a craft run, or one from before build 10), its log made into one (output.tsx). A run's files show against a base (compare.ts): the run
// it started from or last ran its prompt, or the empty repository (files.tsx). A craft run (Craft Anything rebuilding a
// web address) shows its steps, questions and checks too (craft.tsx), and opens the app it made. A build run can start
// from a base (a git repository or a run): the composer's Start from box names it, and the run's page links it.
//
// The app's name is manifest.json's (NAME below): the page says nothing else. Its id, bakeoff, stays.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Button, confirm, ConfirmButton, DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, PANEL, SEGMENT, SEGMENT_ON, SEGMENTS, cn } from "alto-ui";
import { commitFirst } from "alto-ui/keys";
import { AppWindow, ArrowUp, Bot, ChevronDown, ChevronLeft, CircleStop, Clock, Cloud, Cpu, FileCode, FlaskConical, FolderGit2, Gamepad2, Gauge, Globe, Hammer, Laptop, LoaderCircle, MessageSquare, Play as PlayIcon, RotateCcw, ScanSearch, Server, ShieldCheck, SquareTerminal, Trash2, X } from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import manifest from "../manifest.json";
import { MODES, PLACES, type Mode, type Place as RunsOn } from "../shared/craft";
import { DETAIL_PROTOCOL } from "../shared/protocol";
import type { Commands, State } from "../backend/src/host";
import { AGENTS, EFFORTS, MODELS, TESTS, TEST_NAMES, defaultModel, type Agent, type Detail, type Run, type RunBase, type Test } from "../shared/runs";
import { baseOfQuery, defaultBase, type Base } from "./compare";
import { CraftPanel } from "./craft";
import { EMPTY, Files } from "./files";
import { ago } from "alto-ui/ago";
import { errorText } from "alto-ui/error-text";
import { Offline, useCanWrite, Waiting } from "alto-ui/live";
import { ownKept, type Own } from "alto-ui/own-kept";
import { useOnce } from "alto-ui/once";
import { baseLink, baseName, baseOfText, baseText, hostOf, makerOf, plural, size, titleOf, took } from "./words";

/** A run's output (the transcript of its trace or log), loaded when a run's output is first shown. */
const Output = lazy(() => import("./output").then((m) => ({ default: m.Output })));

const NAME = manifest.name;
document.title = NAME;
/** `once`: starts a run once, however often it is tried (alto-ui/once). */
type Client = ReturnType<typeof useStatewire<State | undefined, Commands>> & { once: ReturnType<typeof useOnce> };

// --- Where the page is: / the runs, /runs/<id> one run (/runs/<id>/output its output), and ?base= the run's files are
// compared with when it isn't the default (compare.ts). Real paths, so Alto's address bar shows them and a reload or a
// copied link lands on the same run.

type Place = { run?: number; output?: boolean; base?: Base };
const placeOf = (path: string, search: string): Place => {
  const m = /^\/runs\/(\d+)(\/output)?$/.exec(path);
  if (!m) return {};
  const base = baseOfQuery(search);
  return { run: Number(m[1]), output: !!m[2], ...(base !== undefined && { base }) };
};
/** A step in history to `url` (a path and query), and the popstate the page reads its place from, as back and forward give. */
const goTo = (url: string) => {
  if (url === location.pathname + location.search) return;
  history.pushState(null, "", url);
  dispatchEvent(new PopStateEvent("popstate"));
};
const go = (place: Place) => goTo(place.run === undefined ? "/" : `/runs/${place.run}${place.output ? "/output" : ""}${place.base === undefined ? "" : `?base=${place.base}`}`);
// A click on one of the page's own links moves it in place; a new tab or window (a modifier, a middle click) as usual.
window.addEventListener("click", (e) => {
  const a = e.target instanceof Element ? e.target.closest("a") : null;
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.origin !== location.origin) return;
  e.preventDefault();
  goTo(a.pathname + a.search);
});
function usePlace(): Place {
  const url = useSyncExternalStore(
    (listen) => (addEventListener("popstate", listen), () => removeEventListener("popstate", listen)),
    () => location.pathname + location.search,
  );
  const at = new URL(url, location.origin);
  return placeOf(at.pathname, at.search);
}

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
function Status({ run }: { run: Run }) {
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

/** A craft run's mode and where it runs, each with its icon: the composer's mode picker and a run's facts show them. */
const MODE_ICONS: Record<Mode, typeof Bot> = { clean: ShieldCheck, deep: ScanSearch };
const PLACE_ICONS: Record<RunsOn, typeof Bot> = { local: Laptop, cloud: Cloud };

/** A run's facts in a row: its status, agent (a craft run: Craft Anything, its mode and where it runs), runner, time taken and age. */
function Facts({ run }: { run: Run }) {
  // A running run's time is in its status.
  const end = run.finished;
  const fact = "inline-flex items-center gap-1 [&_svg]:size-3.5 [&_svg]:shrink-0";
  const ModeIcon = MODE_ICONS[run.craft?.mode ?? "clean"];
  const Where = PLACE_ICONS[run.on ?? "local"];
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-meta text-muted-foreground">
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

// --- The runs.

/** The model name a run asked for, from the one it ran on ("claude-opus-…" asked for opus). */
const askedOf = (run: Run) => Object.keys(MODELS[run.agent]).find((m) => run.model?.includes(m)) ?? defaultModel(run.agent);

/** Prompts to start from, shown while the composer is empty. */
const EXAMPLES = [
  "Build me a tic-tac-toe game where I can play against AI",
  "A pomodoro timer with a task list",
  "Snake, playable with arrow keys and swipes",
  "A markdown notes app that keeps notes in the browser",
];

/** One of the composer's pickers: a pill with its icon and the picked value, opening a menu of the choices. */
function Picker({ label, icon: Icon, value, options, onPick }: { label: string; icon: typeof Bot; value: string; options: Record<string, string>; onPick: (value: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${label}: ${options[value] ?? value}`}
        className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-full px-2.5 text-meta font-medium text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-foreground/[0.06] data-[state=open]:text-foreground"
      >
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{options[value] ?? value}</span>
        <ChevronDown aria-hidden className="size-3 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-40">
        <DropdownMenuLabel className="text-caption text-muted-foreground">{label}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={onPick}>
          {Object.entries(options).map(([id, name]) => (
            <DropdownMenuRadioItem key={id} value={id}>
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The agents the file's runners run (state.agents), the ones the composer offers; Claude Code before any runner said. */
const offeredAgents = (said: readonly Agent[] | undefined): Partial<Record<Agent, string>> =>
  Object.fromEntries((said?.length ? said : (["claude-code"] as const)).filter((a) => a in AGENTS).map((a) => [a, AGENTS[a]]));

/** The composer's jobs: an agent building from the prompt, or Craft Anything rebuilding a web address from it. */
type Job = "build" | "craft";
const JOBS: Record<Job, { label: string; icon: typeof Bot }> = { build: { label: "Build", icon: Bot }, craft: { label: "Craft", icon: Hammer } };

/** The file open here, and the person's own (alto-ui/own-kept), for the composer's kept words: one for a new run, one per run to run again. */
let fileId = "";
let own!: Own;
/** Counts the times what is kept became somebody's else: the composer starts again with what is there. */
let turn = 0;
const turns = new Set<() => void>();
const startAgain = () => (turn++, turns.forEach((fn) => fn()));
const useTurn = () => useSyncExternalStore((fn) => (turns.add(fn), () => turns.delete(fn)), () => turn);
const composerKey = (from?: number) => `bakeoff:new-run:${fileId}:${from ?? "new"}`;
type KeptRun = { prompt: string; job: Job; target: string; base?: string; test?: Test };

/**
 * The composer: the job, the prompt, growing with it, and under it the agent, model and effort pickers (for a craft
 * run, a web address to study and the mode; it runs here, `on`) and the send button. While it's empty, Bakeoff's tests
 * (shared/runs.ts TESTS) and example prompts to start from; a test fills in its prompt and base, and the run is labeled with it.
 */
const NewRun = (props: { client: Client; from?: Run }) => <RunForm key={useTurn()} {...props} />;
function RunForm({ client, from }: { client: Client; from?: Run }) {
  const offered = offeredAgents(client.state?.agents);
  const first = (from && from.agent in offered ? from.agent : (Object.keys(offered)[0] as Agent)) ?? "claude-code";
  const same = from?.agent === first;
  // What was typed and not run yet comes back after Alto put the tab to sleep; running it drops it.
  const key = composerKey(from?.id);
  const [left] = useState(() => own.kept<KeptRun>(key));
  const [prompt, setPrompt] = useState(left?.prompt ?? from?.prompt ?? "");
  const [agent, setAgent] = useState<Agent>(first);
  const [model, setModel] = useState(same ? askedOf(from!) : defaultModel(first));
  const [effort, setEffort] = useState(same && from?.effort ? from.effort : EFFORTS[first].default);
  const [job, setJob] = useState<Job>(left?.job ?? (from?.craft ? "craft" : "build"));
  const [target, setTarget] = useState(left?.target ?? from?.craft?.target ?? "");
  // Start from: Run again starts from the same base, a repository at the very commit the run fetched. It keeps the base
  // itself while the box's words stay the same, so a ref or folder the box can't write (outside GitHub) carries over.
  const sameBase: RunBase | undefined = from?.base && ("run" in from.base ? from.base : { url: from.base.url, ...((from.base.commit ?? from.base.ref) && { ref: from.base.commit ?? from.base.ref }), ...(from.base.path && { path: from.base.path }) });
  const fromBase = sameBase ? baseText(sameBase) : "";
  const [baseWords, setBaseWords] = useState(left?.base ?? fromBase);
  // The base's setup: one shell command line, run before the agent starts; empty, the base's own (its bakeoff.json).
  const [setupWords, setSetupWords] = useState(from?.base?.setup?.join(" && ") ?? "");
  const [test, setTest] = useState<Test | undefined>(left ? left.test : from?.test);
  const [mode, setMode] = useState<Mode>(from?.craft?.mode ?? "clean");
  const on: RunsOn = "local";
  const [problem, setProblem] = useState<string>();
  const box = useRef<HTMLTextAreaElement>(null);
  // As tall as its text, up to a cap where it scrolls.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [prompt]);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    const typed = prompt !== (from?.prompt ?? "") || target !== (from?.craft?.target ?? "") || baseWords !== fromBase;
    own.keep(key, typed && (prompt.trim() || target.trim() || baseWords.trim()) ? { prompt, job, target, base: baseWords, ...(test && { test }) } : undefined);
  }, [key, prompt, job, target, baseWords, test]);
  // An agent no runner runs any more (its runner came back without it) waits for another pick, never a stuck run.
  const gone = job === "build" && !(agent in offered);
  // One run per send: a second click or ⌘↵ while it's on its way doesn't queue another.
  const [sending, setSending] = useState(false);
  const sendingNow = useRef(false);
  const ready = !!prompt.trim() && !gone && !sending;
  function start(e: FormEvent) {
    e.preventDefault();
    if (!ready || sendingNow.current) return;
    sendingNow.current = true;
    setSending(true);
    setProblem(undefined);
    // A bare host (example.com) is taken as https, as an address bar takes it.
    const address = target.trim() && !/^[a-z][\w+.-]*:\/\//i.test(target.trim()) ? `https://${target.trim()}` : target.trim();
    // The new run opens only if the page is still where it was sent from: one moved on since keeps what's open there.
    const at = location.pathname + location.search;
    const setup = setupWords.trim() ? { setup: [setupWords.trim()] } : {};
    const base = (): RunBase | undefined => {
      const b = sameBase && baseWords === fromBase ? sameBase : baseOfText(baseWords);
      return b && { ...b, ...setup };
    };
    Promise.resolve()
      .then(() => (job === "craft" ? client.once(key, (id) => client.commands.craft(prompt, address || undefined, mode, on, id)) : client.once(key, (id) => client.commands.start(prompt, agent, model, effort, base(), test, id))))
      .then(
        ({ id }) => {
          sent.current = true;
          own.keep(key, undefined);
          if (location.pathname + location.search === at) go({ run: id });
        },
        (err: unknown) => setProblem(errorText(err)),
      )
      .finally(() => {
        sendingNow.current = false;
        setSending(false);
      });
  }
  return (
    <form aria-label="New run" className="flex flex-col gap-3 py-4" onSubmit={start}>
      <div role="group" aria-label="Job" className={cn(SEGMENTS, "w-fit")}>
        {Object.entries(JOBS).map(([id, { label, icon: Icon }]) => (
          <button key={id} type="button" aria-pressed={job === id} className={cn(SEGMENT, "inline-flex items-center gap-1.5", job === id && SEGMENT_ON)} onClick={() => setJob(id as Job)}>
            <Icon aria-hidden className="size-3.5" />
            {label}
          </button>
        ))}
      </div>
      <div className="flex cursor-text flex-col rounded-bubble border border-foreground/[0.12] bg-background shadow-xs transition-[border-color,box-shadow] focus-within:border-foreground/25 focus-within:shadow-sm dark:bg-foreground/[0.04]" onClick={(e) => e.target === e.currentTarget && box.current?.focus()}>
        <textarea
          ref={box}
          aria-label="Prompt"
          placeholder={job === "craft" ? "What should Craft Anything make?" : "What should the agent build?"}
          value={prompt}
          rows={2}
          className="max-h-[40vh] min-h-16 w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-message outline-none placeholder:text-muted-foreground"
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !commitFirst(e)) start(e);
          }}
        />
        {job === "build" && (
          <label className="mx-2 mt-1 flex items-center gap-2 rounded-control bg-foreground/[0.04] px-2.5">
            <FolderGit2 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <input aria-label="Start from" inputMode="url" placeholder="Start from a git repository, a GitHub folder or a run (optional)" value={baseWords} className="h-8 min-w-0 flex-1 bg-transparent text-meta outline-none placeholder:text-muted-foreground" onChange={(e) => setBaseWords(e.target.value)} />
          </label>
        )}
        {job === "build" && baseWords.trim() && (
          <label className="mx-2 mt-1 flex items-center gap-2 rounded-control bg-foreground/[0.04] px-2.5">
            <SquareTerminal aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <input aria-label="Setup commands" placeholder="Setup commands before the agent starts (default: the base's bakeoff.json)" value={setupWords} className="h-8 min-w-0 flex-1 bg-transparent font-mono text-meta outline-none placeholder:font-sans placeholder:text-muted-foreground" onChange={(e) => setSetupWords(e.target.value)} />
          </label>
        )}
        {job === "craft" && (
          <label className="mx-2 mt-1 flex items-center gap-2 rounded-control bg-foreground/[0.04] px-2.5">
            <Globe aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <input aria-label="Web address" inputMode="url" autoComplete="url" placeholder="Web address to study (optional)" value={target} className="h-8 min-w-0 flex-1 bg-transparent text-meta outline-none placeholder:text-muted-foreground" onChange={(e) => setTarget(e.target.value)} />
          </label>
        )}
        <div className="flex items-end gap-0.5 px-2 pb-2">
          <div className="flex min-w-0 flex-wrap items-center gap-0.5">
            {job === "craft" ? (
              <Picker label="Mode" icon={MODE_ICONS[mode]} value={mode} options={MODES} onPick={(m) => setMode(m as Mode)} />
            ) : (
              <>
                {test && (
                  <button type="button" title="Not a test: drop the label" className="inline-flex h-7 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-2.5 text-meta font-medium text-foreground outline-none hover:bg-foreground/[0.1] focus-visible:ring-2 focus-visible:ring-ring/50" onClick={() => setTest(undefined)}>
                    <FlaskConical aria-hidden className="size-3.5 shrink-0" />
                    {`${TEST_NAMES[test]} test`}
                    <X aria-hidden className="size-3 shrink-0 opacity-60" />
                  </button>
                )}
                <Picker
                  label="Agent"
                  icon={Bot}
                  value={agent}
                  options={offered}
                  onPick={(id) => {
                    const next = id as Agent;
                    setAgent(next);
                    setModel(defaultModel(next));
                    setEffort(EFFORTS[next].default);
                  }}
                />
                <Picker label="Model" icon={Cpu} value={model} options={MODELS[agent]} onPick={setModel} />
                <Picker label="Effort" icon={Gauge} value={effort} options={Object.fromEntries(EFFORTS[agent].levels.map((l) => [l, `${l[0]!.toUpperCase()}${l.slice(1)} effort`]))} onPick={setEffort} />
              </>
            )}
          </div>
          <span className="flex-1" />
          <button
            type="submit"
            aria-label="Run"
            title="Run (⌘↵)"
            disabled={!ready}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background outline-none transition-[background-color,color,transform] hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-95 disabled:bg-foreground/[0.08] disabled:text-muted-foreground/60"
          >
            <ArrowUp aria-hidden className="size-4" strokeWidth={2.25} />
          </button>
        </div>
      </div>
      {problem && <p className="px-1 text-meta text-destructive">{problem}</p>}
      {gone && <p className="px-1 text-meta text-muted-foreground">{`No runner runs ${AGENTS[agent] ?? agent} now: pick an agent.`}</p>}
      {!prompt && job === "build" && (
        <ul aria-label="Tests" className="flex flex-wrap gap-2">
          {(Object.keys(TESTS) as Test[]).map((id) => (
            <li key={id}>
              <button
                type="button"
                title={TESTS[id].base ? `Starts from ${baseText(TESTS[id].base)}` : "Starts from an empty repository"}
                className="inline-flex items-center gap-1.5 rounded-full border border-foreground/[0.1] px-3 py-1.5 text-left text-meta text-muted-foreground outline-none transition-colors hover:border-foreground/20 hover:bg-foreground/[0.03] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={() => {
                  const { prompt, base } = TESTS[id];
                  setPrompt(prompt);
                  setBaseWords(base ? baseText(base) : "");
                  setSetupWords(base?.setup?.join(" && ") ?? "");
                  setTest(id);
                  box.current?.focus();
                }}
              >
                <FlaskConical aria-hidden className="size-3.5 shrink-0" />
                {TESTS[id].title}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!prompt && job === "build" && (
        <ul aria-label="Examples" className="flex flex-wrap gap-2">
          {EXAMPLES.map((text) => (
            <li key={text}>
              <button
                type="button"
                className="rounded-full border border-foreground/[0.1] px-3 py-1.5 text-left text-meta text-muted-foreground outline-none transition-colors hover:border-foreground/20 hover:bg-foreground/[0.03] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={() => {
                  setPrompt(text);
                  box.current?.focus();
                }}
              >
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

function Runs({ client, runs, canEdit }: { client: Client; runs: Run[]; canEdit: boolean }) {
  return (
    <div className="mx-auto max-w-3xl">
      {canEdit && <NewRun client={client} />}
      <ul aria-label="Runs" className="border-t">
        {runs.map((run) => (
          <li key={run.id} className="border-b">
            <a href={`/runs/${run.id}`} className="-mx-2 flex flex-col gap-1.5 rounded-control px-2 py-3 outline-none hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.05]">
              <span className="line-clamp-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{titleOf(run)}</span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted-foreground">
                <Status run={run} />
                <span>{makerOf(run)}</span>
                {run.craft?.target && <span>{hostOf(run.craft.target)}</span>}
                {run.test && <span>{`${TEST_NAMES[run.test]} test`}</span>}
                {run.base && <span>{"run" in run.base ? `from run ${run.base.run}` : `from ${hostOf(run.base.url)}`}</span>}
                {run.model && <span>{run.model}</span>}
                {(run.status === "done" || run.status === "failed") && !run.copying ? <span>{`${plural(run.files, "file")}, ${plural(run.lines, "line")}`}</span> : null}
                <span>{ago(run.created)}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {!runs.length && <p className="py-6 text-center text-muted-foreground">{canEdit ? "No runs yet. Write a prompt and an agent builds it in an empty repository." : "No runs yet."}</p>}
    </div>
  );
}

// --- A run.

/** Run `id`'s document, once the page asked for it: its output, files and commits, as the runner reports them. */
function useDetail(client: Client, id: number | undefined): Detail | undefined {
  const { documents, connection } = client;
  const live = connection.status === "connected";
  useEffect(() => {
    if (live && id !== undefined) void client.commands.open(id).catch(() => {});
  }, [client.commands, id, live]);
  return useSyncExternalStore(
    (listen) => documents?.subscribe(listen) ?? (() => {}),
    () => (id === undefined ? undefined : (documents?.get(DETAIL_PROTOCOL, [String(id)]) as Detail | undefined)),
  );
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
function Play({ client, worker, run, runs, canEdit, onProblem }: { client: Client; worker: LiveWorker; run: Run; runs: Run[]; canEdit: boolean; onProblem: (problem?: string) => void }) {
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
      onClick={() => act(async () => (made?.app ? install(worker, made) : go({ run: (await client.commands.play(run.id)).id, output: true })))}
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
function Manage({ client, run, runs, onProblem }: { client: Client; run: Run; runs: Run[]; onProblem: (problem?: string) => void }) {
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
    if (await confirm({ title: `Remove run ${run.id}?`, text, action: "Remove" })) act(() => client.commands.remove(run.id).then(() => go({})));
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
  const made = run.from === undefined && !run.craft ? conversionOf(run, runs) : undefined;
  if (run.from === undefined && !made) return null;
  const link = "font-medium text-foreground underline decoration-foreground/20 underline-offset-2 hover:decoration-foreground/60";
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-meta text-muted-foreground">
      <Gamepad2 aria-hidden className="size-3.5" />
      {run.from !== undefined ? (
        <span>
          {"Makes "}
          <a href={`/runs/${run.from}`} className={link}>{`run ${run.from}`}</a>
          {` an Alto app${run.app ? `: ${run.app.name}, ${size(run.app.size)}, signed as ${run.app.did.slice(0, 16)}…` : "."}`}
        </span>
      ) : (
        <span>
          {"Made playable in "}
          <a href={`/runs/${made!.id}`} className={link}>{`run ${made!.id}`}</a>
          {made!.app ? `: ${made!.app.name}` : ""}
        </span>
      )}
    </p>
  );
}

function RunPage({ client, worker, run, runs, output, picked, again, canEdit, problem }: { client: Client; worker: LiveWorker; run: Run; runs: Run[]; output: boolean; picked?: Base; again: boolean; canEdit: boolean; problem?: string }) {
  const detail = useDetail(client, run.id);
  // The base asked for in the URL, if it's one there is; else the run's default.
  const asked = picked === "empty" || runs.some((r) => r.id === picked && r.id !== run.id) ? picked : undefined;
  const fallback = defaultBase(run, runs);
  const base = asked ?? fallback;
  const baseRun = base === "empty" ? undefined : runs.find((r) => r.id === base);
  // The base's files, read only while the files show.
  const baseDetail = useDetail(client, output ? undefined : baseRun?.id);
  const tabs = [
    { label: "Files", icon: FileCode, on: false, count: detail?.files.length },
    { label: "Output", icon: MessageSquare, on: true, count: undefined },
  ];
  return (
    <>
      <section aria-label="Prompt" className={cn(PANEL, "mt-4 flex flex-col gap-3")}>
        {run.from === undefined ? (
          <>
            <p className="text-message whitespace-pre-wrap [overflow-wrap:anywhere]">{run.prompt}</p>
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
            <p className="mt-2 text-meta whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{run.prompt}</p>
          </details>
        )}
        <Facts run={run} />
        <Related run={run} runs={runs} />
        {run.error && <p className="text-meta text-destructive">{run.error}</p>}
        {problem && (
          <p role="alert" className="text-meta text-destructive">
            {problem}
          </p>
        )}
      </section>
      {again && <NewRun client={client} from={run} />}
      {run.craft && <CraftPanel run={run} progress={detail?.craft} loading={!detail} worker={worker} answer={canEdit ? (card, answer) => client.once(`answer:${run.id}:${card}`, (id, n) => client.commands.answer(run.id, card, answer, id, n), { lastWins: true }) : undefined} />}
      <nav aria-label="Show" className={cn(SEGMENTS, "mt-5 w-fit")}>
        {tabs.map(({ label, icon: Icon, on, count }) => (
          <button key={label} type="button" aria-pressed={output === on} className={cn(SEGMENT, "inline-flex items-center gap-1.5", output === on && SEGMENT_ON)} onClick={() => go({ run: run.id, output: on, base: asked })}>
            <Icon aria-hidden className="size-3.5" />
            {label}
            {count !== undefined && <span className="text-muted-foreground tabular-nums">{count}</span>}
          </button>
        ))}
      </nav>
      {!detail ? null : output ? (
        <Suspense>
          <Output run={run} log={detail.log} trace={detail.trace} />
        </Suspense>
      ) : (
        <Files
          run={run}
          runs={runs}
          detail={detail}
          base={base}
          fallback={fallback}
          baseRun={baseRun}
          baseFiles={base === "empty" ? EMPTY : baseDetail?.files}
          onBase={(b) => go({ run: run.id, ...(b !== fallback && { base: b }) })}
        />
      )}
    </>
  );
}

// --- The page.

function Bakeoff({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const statewire = useStatewire<State | undefined, Commands>({ transport });
  const client = { ...statewire, once: useOnce(statewire.outbox, { keepId: true }) };
  const place = usePlace();
  const canEdit = useCanWrite(worker);
  const [again, setAgain] = useState(false);
  const turn = useTurn();
  // What went wrong with the bar's Play, Open, Cancel, Stop or Remove, shown on the run's own page.
  const [problem, setProblem] = useState<string>();
  // Open again on its run when words typed into it were kept (the tab slept).
  useEffect(() => {
    setAgain(place.run !== undefined && !!own.kept(composerKey(place.run)));
    setProblem(undefined);
  }, [place.run, turn]);
  const runs = client.state?.runs;
  const run = place.run === undefined ? undefined : runs?.find((r) => r.id === place.run);
  return (
    <>
      {place.run === undefined ? (
        <Bar>
          <h1 className="text-title">{NAME}</h1>
        </Bar>
      ) : (
        <Bar>
          <Button asChild variant="ghost" size="icon" className="-ml-2 text-muted-foreground">
            <a href="/" aria-label={NAME} title={NAME}>
              <ChevronLeft />
            </a>
          </Button>
          <h1 className="min-w-0 flex-1 truncate text-title">{`Run ${place.run}`}</h1>
          {run && runs && <Play client={client} worker={worker} run={run} runs={runs} canEdit={canEdit} onProblem={setProblem} />}
          {run && run.from === undefined && canEdit && (
            <Button
              variant="outline"
              size="sm"
              aria-expanded={again}
              aria-label="Run again"
              title="Run again"
              onClick={() => {
                // Closed, what was typed in it goes, as before.
                if (again) own.keep(composerKey(run.id), undefined);
                setAgain(!again);
              }}
            >
              <RotateCcw />
              <span className="max-sm:hidden">Run again</span>
            </Button>
          )}
          {run && runs && canEdit && <Manage client={client} run={run} runs={runs} onProblem={setProblem} />}
        </Bar>
      )}
      <main className="mx-auto max-w-6xl px-gutter pb-10">
        {runs && <Offline connection={client.connection} unsaved={canEdit} className="my-3" />}
        {!runs ? (
          <Waiting connection={client.connection} worker={worker} loading="Loading the runs…" failed="The runs didn't load." />
        ) : place.run === undefined ? (
          <Runs client={client} runs={runs} canEdit={canEdit} />
        ) : run ? (
          <RunPage client={client} worker={worker} run={run} runs={runs} output={!!place.output} picked={place.base} again={again && canEdit} canEdit={canEdit} problem={problem} />
        ) : (
          <p className="py-10 text-center text-muted-foreground">No such run.</p>
        )}
      </main>
    </>
  );
}

function Bar({ children }: { children: ReactNode }) {
  return <header className="sticky top-0 z-10 flex h-bar items-center gap-2 border-b bg-background px-gutter">{children}</header>;
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  return (
    <div className="text-body">
      {worker ? (
        <Bakeoff worker={worker} />
      ) : (
        <>
          <Bar>
            <h1 className="text-title">{NAME}</h1>
          </Bar>
          <p className="py-10 text-center text-muted-foreground">{problem}</p>
        </>
      )}
    </div>
  );
}

/** The file Alto opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Bakeoff" }))?.ids[0];
  } catch (e) {
    return { problem: `Open ${NAME} from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: `Open a ${NAME} file from Alto's Home.` };
  fileId = id;
  own = ownKept({ left: startAgain, known: (before, now) => !now.size && before(composerKey(placeOf(location.pathname, location.search).run)) !== undefined && startAgain() });
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    alto.reportError("file-didnt-open", e);
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
