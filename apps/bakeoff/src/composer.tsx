// Bakeoff's composer: a prompt, job (build or craft), agent/model/effort or craft mode pickers, Start from base and
// setup commands, tests and examples, plus the per-file draft kept across tab sleep (alto-ui/own-kept).
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, SEGMENT, SEGMENT_ON, SEGMENTS, cn } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { commitFirst, composing } from "alto-ui/keys";
import { keys } from "alto-ui/kit/tip";
import { rewritten, shown, type Texts } from "alto-ui/window-texts";
import { ownKept, type Own } from "alto-ui/own-kept";
import { ArrowUp, Bot, ChevronDown, Cpu, FlaskConical, FolderGit2, Gauge, Globe, Hammer, ScanSearch, ShieldCheck, SquareTerminal, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { MODES, type Mode, type Place as RunsOn } from "../shared/craft";
import { AGENTS, EFFORTS, MODELS, TESTS, TEST_NAMES, defaultModel, isEffort, isModel, type Agent, type Run, type RunBase, type Test } from "../shared/runs";
import { openPlace, placeOf, type Client } from "./place";
import { baseOfText, baseText } from "./words";

/** A craft run's mode, each with its icon: the composer's mode picker and a run's facts show them. */
export const MODE_ICONS: Record<Mode, typeof Bot> = { clean: ShieldCheck, deep: ScanSearch };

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

/** The file open here, and the person's own (alto-ui/own-kept), for kept words: the composer's (one for a new run, one per run to run again) and a craft card's answer. */
let fileId = "";
let own!: Own;
/** Counts the times what is kept became somebody's else: the composer starts again with what is there. */
let turn = 0;
const turns = new Set<() => void>();
const startAgain = () => (turn++, turns.forEach((fn) => fn()));
export const useTurn = () => useSyncExternalStore((fn) => (turns.add(fn), () => turns.delete(fn)), () => turn);
const composerKey = (from?: number) => `bakeoff:new-run:${fileId}:${from ?? "new"}`;
const answersKey = (run?: number) => `bakeoff:answer:${fileId}:${run}:`;
type Picks = { agent: Agent; model: string; effort: string; mode: Mode };
type KeptRun = { prompt: string; /** Each window's, where somebody wrote one. Without them `prompt` says what the box does: the run's own, or nothing where it was emptied. */ prompts?: Texts; job: Job; target: string; base?: string; /** The run's own base, which `base` and `setup` started as. */ was?: RunBase; setup?: string; test?: Test } & Partial<Picks>;

export function initDrafts(id: string) {
  fileId = id;
  own = ownKept({
    left: startAgain,
    known: (before, now) => {
      const { run } = placeOf(location.pathname, location.search);
      if (!now.size && (before(composerKey(run)) !== undefined || own.keys(answersKey(run)).length)) startAgain();
    },
  });
}
export const hasDraft = (run: number) => !!own.kept(composerKey(run));
export const dropDraft = (run: number) => own.keep(composerKey(run), undefined);
export const keptAnswer = (run: number, card: string) => own.kept<string>(answersKey(run) + card) ?? "";
export const keepAnswer = (run: number, card: string, words: string) => own.keep(answersKey(run) + card, words || undefined);

/**
 * The composer: the job, the prompt, growing with it, and under it the agent, model and effort pickers (for a craft
 * run, a web address to study and the mode; it runs here, `on`) and the send button. While it's empty, Bakeoff's tests
 * (shared/runs.ts TESTS) and example prompts to start from; a test fills in its prompt and base, and the run is labeled with it.
 */
export const NewRun = (props: { client: Client; from?: Run; /** A removed run's id: what was kept of its Run again. */ gone?: number }) => <RunForm key={`${useTurn()} ${props.from?.id}`} {...props} />;
function RunForm({ client, from, gone: removed }: { client: Client; from?: Run; gone?: number }) {
  const offered = offeredAgents(client.state?.agents);
  // What was typed and not run yet comes back after Alto put the tab to sleep; running it drops it.
  const key = composerKey(from?.id ?? removed);
  /** The prompts somebody wrote: the one of the run to run again is nobody's. A build from before Dec 31, 2026, kept one in `prompt`. */
  const textsOf = (kept?: KeptRun): Texts => kept?.prompts ?? (kept && kept.prompt !== from?.prompt ? { "": kept.prompt } : {});
  /** What this window read of them. */
  const [read] = useState(() => textsOf(own.kept<KeptRun>(key)));
  const [left] = useState(() => {
    const kept = own.kept<KeptRun>(key);
    return kept && { ...kept, prompt: shown(read) || kept.prompt };
  });
  const [prompt, setPrompt] = useState(left?.prompt ?? from?.prompt ?? "");
  // The pickers: as the run to run again had them, or the first agent offered with its defaults, until others are picked.
  const [usual] = useState<Picks>(() => {
    const agent = (from && from.agent in offered ? from.agent : (Object.keys(offered)[0] as Agent)) ?? "claude-code";
    const same = from?.agent === agent;
    return { agent, model: same ? askedOf(from) : defaultModel(agent), effort: (same && from.effort) || EFFORTS[agent].default, mode: from?.craft?.mode ?? "clean" };
  });
  // Picked ones come back too, as far as they are still offered.
  const [picks, setPicks] = useState<Picks>(() => {
    const { agent, model, effort, mode = usual.mode } = left ?? {};
    if (!agent || !(agent in offered)) return { ...usual, mode };
    return { agent, model: isModel(agent, model) ? model : defaultModel(agent), effort: isEffort(agent, effort) ? effort : EFFORTS[agent].default, mode };
  });
  const { agent, model, effort, mode } = picks;
  const [job, setJob] = useState<Job>(left?.job ?? (from?.craft ? "craft" : "build"));
  const [target, setTarget] = useState(left?.target ?? from?.craft?.target ?? "");
  // Start from: Run again starts from the same base, a repository at the very commit the run fetched. It keeps the base
  // itself while the box's words stay the same, so a ref or folder the box can't write (outside GitHub) carries over.
  const was = from?.base ?? left?.was;
  const sameBase: RunBase | undefined = was && ("run" in was ? { run: was.run } : { url: was.url, ...((was.commit ?? was.ref) && { ref: was.commit ?? was.ref }), ...(was.path && { path: was.path }) });
  const fromBase = sameBase ? baseText(sameBase) : "";
  const [baseWords, setBaseWords] = useState(left?.base ?? fromBase);
  // The base's setup: one shell command line, run before the agent starts; empty, the base's own (its bakeoff.json), or
  // none at all where the run to run again, on the same base, asked for none, as an agent can.
  const noSetup = baseWords === fromBase && was?.setup?.length === 0;
  const fromSetup = was?.setup?.join(" && ") ?? "";
  const [setupWords, setSetupWords] = useState(left?.setup ?? fromSetup);
  const [test, setTest] = useState<Test | undefined>(left ? left.test : from?.test);
  /** Nothing typed or picked. */
  const untouched: KeptRun = { prompt: from?.prompt ?? "", job: from?.craft ? "craft" : "build", target: from?.craft?.target ?? "", base: fromBase, was, setup: fromBase.trim() ? fromSetup : undefined, test: from?.test, ...usual };
  const said = useRef(left ?? untouched);
  /** Keeps what was typed and picked here, or nothing. What this window didn't change stays as another one has it, and that one's prompt beside this one's. */
  function keep(typed?: KeptRun) {
    const had = said.current;
    const now = (said.current = typed ?? untouched);
    own.change<KeptRun>(key, (kept) => {
      const mine = Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== had[k as keyof KeptRun]));
      const before = textsOf(kept);
      const prompts = typed && !("prompt" in mine) ? before : rewritten(before, read, now.prompt === untouched.prompt ? "" : now.prompt);
      const some = Object.values(prompts).some(Boolean);
      const all: KeptRun = { ...now, ...kept, ...mine, prompts };
      if (!some) delete all.prompts;
      // To run again, picks alone are worth keeping, and so is a prompt emptied to write another.
      const worth = from || some || all.prompt.trim() || all.target.trim() || all.base?.trim();
      return worth && (typed || JSON.stringify(all) !== JSON.stringify(untouched)) ? all : undefined;
    });
  }
  // A test that starts from a run is offered where that run is: in any other file it can't start.
  const tests = (Object.keys(TESTS) as Test[]).filter((id) => {
    const base = TESTS[id].base;
    return !base || !("run" in base) || client.state?.runs.some((r) => r.id === base.run);
  });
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
    // Without a base its box isn't shown, and it goes with no run.
    const setup = baseWords.trim() && setupWords !== fromSetup ? { setup: setupWords } : undefined;
    const typed = !!removed || prompt !== (from?.prompt ?? "") || target !== (from?.craft?.target ?? "") || baseWords !== fromBase || !!setup || (Object.keys(usual) as (keyof Picks)[]).some((k) => picks[k] !== usual[k]);
    keep(typed ? { prompt, job, target, base: baseWords, was, setup: baseWords.trim() ? setupWords : undefined, test, ...picks } : undefined);
  }, [key, prompt, job, target, baseWords, setupWords, test, picks]);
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
    const setup = setupWords.trim() ? { setup: [setupWords.trim()] } : noSetup && { setup: [] };
    const base = (): RunBase | undefined => {
      const b = sameBase && baseWords === fromBase ? sameBase : baseOfText(baseWords);
      return b && { ...b, ...setup };
    };
    Promise.resolve()
      .then(() => (job === "craft" ? client.once(key, (id) => client.commands.craft(prompt, address || undefined, mode, on, id)) : client.once(key, (id) => client.commands.start(prompt, agent, model, effort, base(), test, id))))
      .then(
        ({ id }) => {
          sent.current = true;
          keep();
          if (location.pathname + location.search === at) openPlace({ run: id });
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
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composing(e) && !commitFirst(e)) start(e);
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
            <input aria-label="Setup commands" placeholder={`Setup commands before the agent starts (default: ${noSetup ? "none" : "the base's bakeoff.json"})`} value={setupWords} className="h-8 min-w-0 flex-1 bg-transparent font-mono text-meta outline-none placeholder:font-sans placeholder:text-muted-foreground" onChange={(e) => setSetupWords(e.target.value)} />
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
              <Picker label="Mode" icon={MODE_ICONS[mode]} value={mode} options={MODES} onPick={(m) => setPicks({ ...picks, mode: m as Mode })} />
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
                    setPicks({ ...picks, agent: next, model: defaultModel(next), effort: EFFORTS[next].default });
                  }}
                />
                <Picker label="Model" icon={Cpu} value={model} options={MODELS[agent]} onPick={(m) => setPicks({ ...picks, model: m })} />
                <Picker label="Effort" icon={Gauge} value={effort} options={Object.fromEntries(EFFORTS[agent].levels.map((l) => [l, `${l[0]!.toUpperCase()}${l.slice(1)} effort`]))} onPick={(l) => setPicks({ ...picks, effort: l })} />
              </>
            )}
          </div>
          <span className="flex-1" />
          <button
            type="submit"
            aria-label="Run"
            title={`Run (${keys("mod+enter")})`}
            disabled={!ready}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background outline-none transition-[background-color,color,transform] hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-95 disabled:bg-foreground/[0.08] disabled:text-muted-foreground/60"
          >
            <ArrowUp aria-hidden className="size-4" strokeWidth={2.25} />
          </button>
        </div>
      </div>
      {problem && <ErrorLine className="px-1 text-meta">{problem}</ErrorLine>}
      {gone && <p className="px-1 text-meta text-muted-foreground">{`No runner runs ${AGENTS[agent] ?? agent} now: pick an agent.`}</p>}
      {!prompt && job === "build" && (
        <ul aria-label="Tests" className="flex flex-wrap gap-2">
          {tests.map((id) => (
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
