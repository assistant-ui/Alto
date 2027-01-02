// Bakeoff's Statewire host: the file's state for the page, its commands, and its MCP server for runners and agents,
// all one instance, served by @alto-os/sdk/statewire's statewireFile (bakeoffHost). The runs live in the file's SQLite (Store).
//
//   State      { runs: Run[], agents: Agent[] }      newest first: each run's row (store.ts); the agents the runners
//                                                    heard from lately run (each says its own at every claim)
//   Documents  ["<run id>"] (keyed, protocol "default")   a run's prompt, commits, progress and index. The page asks
//              for one with open(id); it follows that run's changes from then on, until it has opened KEPT others.
//   Command    read(id, part, from)                 one piece of output, file texts or trace
//   Tools      list {}                               anyone on the file: the runs
//              get { id, include?, path? }           anyone: one run with the parts include names (log, files, commits,
//                                                    trace, craft; all but trace if none), path: files holds only it
//              start { prompt?, agent?, model?, effort?, base?, test? }   owner, editor: queues a run, from an empty
//                                                    repository or from base (shared/runs.ts RunBase: { url, ref?, path? }, a
//                                                    public git repository over https, or { run }, an ended run's
//                                                    files), labeled test (shared/runs.ts Test); with test and no prompt,
//                                                    TESTS' prompt and base for it; answers its id. start, craft
//                                                    and play refuse past LIMITS.queued of the caller's runs waiting,
//                                                    or LIMITS.runs queued or running in the file
//              craft { request, target?, mode?, on? }   owner, editor: queues a craft run (craft.ts): Craft Anything
//                                                    rebuilds the target from the request, on this computer's runner
//                                                    (craft.ts OFFERED); answers its id
//              answer { id, card, choice?, text?, allow?, always? }   owner, editor: answers a craft run's card; its
//                                                    runner hands the answer to Craft Anything at its next report
//              play { id }                           owner, editor: a finished run's convert run, queued now if it
//                                                    has none that hasn't failed (not for a convert or craft run,
//                                                    whose app is made already); answers its id
//              cancel { id }                         owner, editor: a queued run fails at once; a running one stops
//                                                    at its runner's next log or progress call, which answers stop;
//                                                    one stopping already (its runner gone quiet) fails at once
//              remove { id }                         owner, editor: an ended run goes, with its output, files, app
//                                                    and pictures; a build run with its convert runs
//              claim { runner, agents, kinds?, on? }   owner, editor (a runner): the oldest queued run for its agents
//                                                    and kinds (build unless it says base, convert or craft too) that runs
//                                                    where it does (on: local unless it says cloud), now running
//                                                    there, or none; the runs it left running fail first. The
//                                                    tools below, for the runner, take only runs its caller claimed
//              log { id, entries, model?, commit?, ref?, path? }
//                                                    the runner: the agent's output, as it comes: what it said, its
//                                                    tool calls and their results, and notes; the model the agent
//                                                    says it runs on; and the commit it fetched of the run's base
//                                                    repository, with the ref and folder where they aren't as asked.
//                                                    Answers stop: true once it's cancelled
//              add_files { id, files, removed? }     the runner: the run's files that are new or changed, and the
//                                                    paths gone, since its last send, in batches under 1 MB: while
//                                                    it runs, the working tree so far; at its end, its last commit
//              add_trace { id, parts }               the runner: the agent's own session files as they grow, each
//                                                    part { path, at, text } the text at character `at` of that
//                                                    file (0 starts it over), in batches under 1 MB
//              add_app { id, part, data, app? }      the runner: a convert or craft run's signed bundle, base64, part
//                                                    by part (the first replaces, each next appends); with the last,
//                                                    app { name, did }: the run's app, which its page can play
//              progress { id, status, label, step?, note?, questions, checks }   the runner: a craft run's progress
//                                                    at each look; answers the cards' answers to hand Craft Anything,
//                                                    and stop: true once it's cancelled
//              add_image { id, name, part, data }    the runner: a picture a craft run's check took, base64, part by
//                                                    part, served at /runs/<id>/images/<name>
//              finish { id, status, commits, error?, ticket? }   the runner: the run ends
//              copy { id, run?, commits?, log?, files?, trace?, app?, end? }   the owner: a run of another file
//                                                    of theirs, as it was there, in pieces under 1 MB: first the run
//                                                    (its id, times and commits), then its output, files, trace and app's
//                                                    bundle, then end; how a file's runs move to a file on another host
//              wait_for_events { names?, cursor? }   statewire's: waits for `queued`, a new run
//              (and the event queued, which a runner follows on events/stream)
//
// A runner (runner/runner.ts) is an agent on the file like any other, signed in as its owner: it waits for `queued`,
// claims a run, runs the agent in a container, and sends what came of it.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { getStateHost, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import type { Once } from "alto-ui/once-host";
import { useEffect, useState } from "react";
import { useMcpEvent, useMcpServer } from "statewire/mcp";
import { CRAFT_LIMITS, IMAGE_NAME, OFFERED, PLACES, imageKey, imageType, isPlace, merge, type Answer, type Mode, type Place, type Report } from "../../shared/craft";
import { AGENTS, DETAIL_PROTOCOL, EFFORTS, FILE_BATCH, KEPT, KINDS_OF_RUN, LIMITS, MODELS, TESTS, TEST_NAMES, defaultModel, isAgent, isEffort, isModel, isTest, type Agent, type Commit, type RunIndex, type ReadFrom, type ReadPart, type Page, type Entry, type File, type Kind, type Run, type RunBase, type SetupRan, type Test, type TraceChunk, type TracePart } from "../../shared/runs";
import { COMMIT, DID_KEY, createIngest, reject, text, whole } from "./ingest";
import { MCP_INSTRUCTIONS, RUN, bakeoffMcpTools } from "./mcp-tools";
import { appKey, convertPrompt, type Store } from "./store";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

/** runs: newest first. agents: what the runners heard from lately run (the page offers only those). */
export type State = { runs: Run[]; agents: Agent[] };
export type Commands = {
  /** `once`, here, in craft and in answer: the page's id for this run or card, the same when it is sent again (alto-ui/once). */
  start(prompt: string | undefined, agent?: Agent, model?: string, effort?: string, base?: RunBase | null, test?: Test | null, once?: string): { id: number };
  open(id: number, beside: number[], format: "pieces"): Record<string, never>;
  read(id: number, part: ReadPart, from: ReadFrom): Page;
  play(id: number): { id: number };
  cancel(id: number): Run;
  remove(id: number): Record<string, never>;
  craft(request: string, target?: string | null, mode?: Mode, on?: Place, once?: string): { id: number };
  /** `n`: which press on the card it is, of those with that id. The last one pressed is the answer. */
  answer(id: number, card: string, answer: Answer, once?: string, n?: number): Record<string, never>;
  claim(runner: string, agents: Agent[], kinds?: Kind[], on?: Place, ticket?: string): { run: Run | null };
  progress(id: number, report: Report, delivered?: unknown): { answers: (Answer & { id: string })[]; stop?: true };
  addImage(id: number, name: string, part: number, data: string): { size: number };
  addApp(id: number, part: number, data: string, app?: { name: string; did: string }): { size: number };
  log(id: number, entries: Omit<Entry, "at">[], model?: string, ticket?: string, commit?: string, setup?: SetupRan[], ref?: string, path?: string): { entries: number; stop?: true };
  addFiles(id: number, files: File[], removed?: string[]): { files: number };
  addTrace(id: number, parts: TracePart[]): { chars: number };
  finish(id: number, status: "done" | "failed", commits: Commit[], error?: string, ticket?: string): Run;
  copy(id: number, piece: Piece): { run: Run };
};

/**
 * A piece of a run copied from another file (copy): the run itself first (as `get` answers it there, with its
 * commits), then any of its output (each entry with its time), its files and its app's bundle (base64, part by part),
 * then end. `ticket`: with log, trace or end, new for each piece and the same when it is sent again.
 */
export type Piece = { ticket?: string; run?: Run; commits?: Commit[]; log?: Entry[]; files?: File[]; trace?: TraceChunk[]; app?: { part: number; data: string }; end?: boolean };

/** The LiveWorker's blob storage (env.alto.blobs), as far as the host uses it. */
export interface Blobs {
  put(key: string, bytes: Uint8Array, options?: { type?: string; append?: boolean }): Promise<{ size: number }>;
  head?(key: string): { size: number } | null | Promise<{ size: number } | null>;
  delete(key: string): Promise<boolean>;
}

/** The file as the host reads and writes it. Bakeoff (index.ts) gives it. */
export interface BakeoffFile {
  runs: Store;
  once: Once;
  events: FileEvents;
  /** Where convert runs' bundles go; undefined on a host without blob storage. */
  blobs(): Blobs | undefined;
  atomic: Atomic;
  /** In a duplicate, fails the runs that came with it still running, once, and answers them. Throws while there is no room to. */
  duplicated(): Run[];
}

const writer = (ctx: StatewireHost.Ctx, what: string) => canWrite(ctx) || reject(`Only the file's owner and editors ${what}.`, "forbidden");
const owner = (ctx: StatewireHost.Ctx, what: string) => (ctx.caller.claims as AltoClaims).roles.includes("owner") || reject(`Only the file's owner ${what}.`, "forbidden");

const reader = (ctx: StatewireHost.Ctx) => (ctx.caller.claims as AltoClaims | undefined)?.roles?.length || reject("Only people on this file can see its runs.", "forbidden");
const overview = (run: Run): Run => ({ ...run, prompt: [...run.prompt].slice(0, 300).join("") });

const BakeoffHost = resource((file: BakeoffFile) => {
  const [state, ctl] = useStatewireState<State>(() => ({ runs: file.runs.all().map(overview), agents: file.runs.agents() }));
  /** The runs whose index is mounted (someone opened them), kept in step with the file as the runner reports. */
  const [mounted] = useState(() => new Map<number, RunIndex>());
  /** The runs each page follows, the latest it opened or shows first. */
  const [follows] = useState(() => new Map<StatewireHost.Attach, number[]>());
  const queued = useMcpEvent({ description: "A new run, queued for a runner.", payload: RUN });
  const { emit } = queued;
  useEffect(() => file.events.attach({ queued: emit }), [file, emit]);

  const { runOf, cleanEntries, putFiles, cleanChunks, traceRoom, isRecord, putTrace, putBlob, putApp, cleanReport, cleanCommits, copiedRun, cleanBase, cleanRan, cleanCraft } = createIngest(file);
  const running = (run: Run) => {
    return run.status === "running" ? run : reject(`Run ${run.id} is ${run.status}, not running.`, "not-running");
  };
  /**
   * A run the caller claimed: only the runner whose claim took it reports on it, though any editor may run runs.
   * A run claimed before claimants were kept has none, so the runner on it when this shipped still finishes it.
   */
  const reported = (ctx: StatewireHost.Ctx, id: unknown) => {
    writer(ctx, "report on runs");
    const run = runOf(id);
    const claimant = file.runs.claimant(run.id);
    return claimant === undefined || claimant === ctx.caller.auth ? run : reject(`Run ${run.id} is another runner's.`, "forbidden");
  };
  const claimed = (ctx: StatewireHost.Ctx, id: unknown) => running(reported(ctx, id));
  /** The caller, with room for one more run: so many queued of theirs at once, and so many unfinished in the file. */
  const author = (ctx: StatewireHost.Ctx) => {
    const { queued, open } = file.runs.counts(ctx.caller.auth!);
    if (queued >= LIMITS.queued) reject(`You have ${LIMITS.queued} runs waiting already; let one start first.`, "full");
    if (open >= LIMITS.runs) reject(`This file has ${LIMITS.runs} runs waiting or running already; let some finish first.`, "full");
    return ctx.caller.auth!;
  };
  const show = (run: Run) => {
    const i = state.runs.findIndex((r) => r.id === run.id);
    if (i >= 0) state.runs.splice(i, 1, overview(run));
    else state.runs.unshift(overview(run));
  };
  /** Queues the run `add` makes: once for an id the page sends again (`asked`: what it asked for), as each run costs money. */
  const queue = (ctx: StatewireHost.Ctx, once: string | undefined, asked: unknown, add: () => Run): { id: number } => {
    const make = () => {
      const run = add();
      show(run);
      file.events.emit("queued", { ...run }, ctx.caller);
      return { id: run.id };
    };
    return file.once.do(once, asked, make, ({ id }) => reject(`Your last try started after all, as run ${id}, before you changed it. Press Run again to start this one too.`, "already"));
  };
  const remount = (id: number, detail: RunIndex) => {
    mounted.set(id, detail);
    getStateHost(state)!.mount(DETAIL_PROTOCOL, detail, { key: [String(id)] });
  };

  /** Lets go of the runs no page follows. */
  const sweep = () => {
    const followed = new Set([...follows.values()].flat());
    for (const id of mounted.keys()) if (!followed.has(id) && mounted.delete(id)) getStateHost(state)!.unmount(DETAIL_PROTOCOL, [String(id)]);
  };

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    start(prompt: string | undefined, agent: Agent = "claude-code", model?: string, effort?: string, base?: RunBase | null, test?: Test | null, once?: string) {
      writer(this, "start runs");
      if (test != null && !isTest(test)) reject(`No test ${String(test)}: ${Object.keys(TEST_NAMES).join(", ")}.`, "bad-test");
      // A test with no prompt is the test itself: its prompt, and its base unless another is given.
      if (test != null && prompt == null) {
        prompt = TESTS[test].prompt;
        const own = TESTS[test].base;
        if (base == null && own && "run" in own && !file.runs.get(own.run)) return reject(`The ${test} test starts from run ${own.run}, which isn't in this file: give it a base.`, "not-found");
        base ??= own;
      }
      if (prompt == null) return reject("Write a prompt, or name a test.", "empty");
      text(prompt, LIMITS.prompt, "A prompt");
      if (!prompt.trim()) reject("Write a prompt.", "empty");
      if (!isAgent(agent)) reject(`No agent ${String(agent)}. Bakeoff runs ${Object.keys(AGENTS).join(", ")}.`, "bad-agent");
      if (model !== undefined && !isModel(agent, model)) reject(`No model ${String(model)} for ${AGENTS[agent]}: ${Object.keys(MODELS[agent]).join(", ")}.`, "bad-model");
      if (effort !== undefined && !isEffort(agent, effort)) reject(`No effort ${String(effort)} for ${AGENTS[agent]}: ${EFFORTS[agent].levels.join(", ")}.`, "bad-effort");
      const from = base == null ? undefined : cleanBase(base);
      const asked = { prompt, agent, model: model ?? defaultModel(agent), effort: effort ?? EFFORTS[agent].default, base: from, test: test ?? undefined };
      return queue(this, once, asked, () => file.runs.add(asked.prompt, agent, asked.model, asked.effort, author(this), undefined, from, asked.test));
    },
    read(id: number, part: ReadPart, from: ReadFrom) {
      reader(this);
      runOf(id);
      const at = whole(from?.at, "The offset");
      if (part === "log") return file.runs.readLog(id, at);
      if (part === "trace") return file.runs.readTrace(id, text(from.path, LIMITS.path, "A trace path"), at);
      if (part === "files" && Array.isArray(from.paths) && from.paths.length <= FILE_BATCH)
        return file.runs.readFiles(id, from.paths.map((p) => text(p, LIMITS.path, "A file path")), at);
      return reject("Ask for output, file texts or a trace file.", "bad-part");
    },
    open(id: number, beside: number[], format: "pieces") {
      reader(this);
      // An older page can reach a newer backend. It would treat the index as the whole transcript.
      if (format !== "pieces") reject("Reopen Bakeoff to read runs with this version.", "old-page");
      const run = runOf(id);
      const had = follows.get(this.attach) ?? [];
      const mine = [...new Set([run.id, ...had.filter((other) => beside.includes(other)), ...had])];
      for (const other of mine.splice(KEPT)) this.attach.exclude(DETAIL_PROTOCOL, [String(other)]);
      follows.set(this.attach, mine);
      sweep();
      if (!mounted.has(run.id)) remount(run.id, file.runs.index(run));
      this.attach.include(DETAIL_PROTOCOL, [String(run.id)]);
      return {};
    },
    play(id: number) {
      writer(this, "play runs");
      const run = runOf(id);
      if (run.from !== undefined) reject(`Run ${run.id} makes an app already; play it from its page.`, "convert");
      if (run.craft !== undefined) reject(`Run ${run.id} made a signed app already; open it from its page.`, "craft");
      if (run.status !== "done") reject(`Run ${run.id} is ${run.status}; only a finished run can be played.`, "not-done");
      if (run.copying) reject(`Run ${run.id} is still being copied in; copy it again to finish it.`, "copying");
      // The build's agent converts it, unless the runners run others but not it now: then one they run, so the
      // convert run doesn't wait for good. A queued convert run its agent no runner runs moves to that one too.
      const offered = file.runs.agents();
      const agent = offered.length && !offered.includes(run.agent) ? offered[0]! : run.agent;
      const made = file.runs.conversion(run.id);
      if (made) {
        const moved = made.status === "queued" && made.agent !== agent && !offered.includes(made.agent) && file.runs.setAgent(made.id, agent, defaultModel(agent), EFFORTS[agent].default);
        if (moved) show(moved);
        return { id: made.id };
      }
      const queued = file.runs.add(convertPrompt(run), agent, defaultModel(agent), EFFORTS[agent].default, author(this), run.id);
      show(queued);
      file.events.emit("queued", { ...queued }, this.caller);
      return { id: queued.id };
    },
    cancel(id: number) {
      writer(this, "stop runs");
      const run = runOf(id);
      if (run.status !== "queued" && run.status !== "running") reject(`Run ${run.id} is ${run.status} already.`, "ended");
      // A queued run, or one its runner hasn't come back to stop: it fails now.
      const now = run.status === "queued" || run.stopping;
      const done = now ? file.runs.finish(run.id, "failed", [], run.status === "queued" ? "Cancelled." : "Stopped.") : file.runs.stop(run.id);
      show(done);
      if (now && mounted.has(run.id)) remount(run.id, file.runs.index(run));
      return done;
    },
    async remove(id: number) {
      writer(this, "remove runs");
      const run = runOf(id);
      // A build run's convert runs only make it an app: they go with it.
      const gone = [run, ...(run.from === undefined && !run.craft ? file.runs.conversions(run.id) : [])];
      const going = gone.find((r) => r.status === "queued" || r.status === "running");
      if (going) reject(`Run ${going.id} is ${going.status}: stop it first.`, "not-ended");
      // The blobs first: one that won't go leaves every run as it was, to remove again. A convert or craft run may hold
      // part of an app's bundle without an app yet (it failed while sending it).
      const keys = gone.flatMap((r) => [...(r.from !== undefined || r.craft ? [appKey(r.id)] : []), ...file.runs.images(r.id).map((name) => imageKey(r.id, name))]);
      const blobs = file.blobs();
      if (blobs) await Promise.all(keys.map((key) => blobs.delete(key)));
      for (const r of gone) {
        file.runs.remove(r.id);
        // Gone already when another remove came while this one's blobs went.
        const i = state.runs.findIndex((x) => x.id === r.id);
        if (i >= 0) state.runs.splice(i, 1);
        if (mounted.delete(r.id)) getStateHost(state)!.unmount(DETAIL_PROTOCOL, [String(r.id)]);
      }
      return {};
    },
    craft(request: string, target?: string | null, mode: Mode = "clean", on: Place = "local", once?: string) {
      writer(this, "start runs");
      // The page leaves a blank address out, which JSON carries as null.
      if (target === null) target = undefined;
      text(request, LIMITS.prompt, "A request");
      if (!request.trim()) reject("Say what to make.", "empty");
      if (!OFFERED.includes(on)) reject(`A new run runs on ${OFFERED.join(" or ")}.`, "bad-place");
      if (target !== undefined) text(target, LIMITS.prompt, "A web address");
      const craft = cleanCraft({ ...(target?.trim() && { target: target.trim() }), mode }, on);
      return queue(this, once, { request, craft, on }, () => file.runs.addCraft(request, craft, on, author(this)));
    },
    answer(id: number, card: string, answer: Answer, once?: string, n?: number) {
      writer(this, "answer runs' questions");
      if (!file.once.newest(once, n)) reject("A later answer came first.", "overtaken");
      const run = running(runOf(id));
      const progress = file.runs.progress(run.id);
      const at = progress?.cards.findIndex((c) => c.id === card) ?? -1;
      const asked = progress?.cards[at] ?? reject(`Run ${run.id} isn't waiting on ${String(card)}.`, "not-found");
      if (asked.closed) reject("Craft Anything isn't waiting on that any more.", "closed");
      if (!answer || typeof answer !== "object") reject("An answer is { choice?, text?, allow?, always? }.", "bad-answer");
      const clean: Answer =
        asked.kind === "approval"
          ? typeof answer.allow === "boolean"
            ? { allow: answer.allow, ...(answer.allow && answer.always === true && { always: true }) }
            : reject("An approval's answer is allow: true or false.", "bad-answer")
          : {
              ...(answer.choice !== undefined && { choice: asked.choices.includes(answer.choice) ? answer.choice : reject(`Pick one of ${asked.choices.join(", ")}.`, "bad-answer") }),
              ...(answer.text !== undefined && asked.text && { text: text(answer.text, CRAFT_LIMITS.text, "An answer") }),
            };
      if (asked.kind === "question" && !clean.choice && !clean.text?.trim()) reject(asked.text ? "Pick a choice or write an answer." : "Pick a choice.", "bad-answer");
      const { sent, ...waiting } = asked;
      // Answered already: only the same person's later press changes it, and anyone's Don't allow stops an Allow, as nobody
      // knows which of two pages was pressed last.
      if (asked.answer && !(typeof once === "string" && (asked.once === once || (asked.answer.allow && clean.allow === false)))) reject("That's answered already.", "answered");
      if (JSON.stringify(asked.answer) === JSON.stringify(clean)) return {};
      const cards = progress!.cards.map((c, i) => (i === at ? { ...waiting, answer: clean, once, ...(sent && { taken: asked.answer }) } : c));
      file.runs.setProgress(run.id, { ...progress!, cards });
      if (mounted.has(run.id)) remount(run.id, file.runs.index(run));
      return {};
    },
    progress(id: number, report: Report, delivered?: unknown) {
      const run = claimed(this, id);
      if (!run.craft) reject(`Run ${run.id} isn't a craft run.`, "not-craft");
      if (delivered !== undefined && !(Array.isArray(delivered) && delivered.length <= CRAFT_LIMITS.cards && delivered.every((d) => typeof d === "string"))) reject(`delivered is a list of at most ${CRAFT_LIMITS.cards} card ids.`, "bad-report");
      const before = file.runs.progress(run.id);
      const { progress, answers } = merge(before, cleanReport(report), delivered === undefined ? undefined : new Set(delivered as string[]));
      if (JSON.stringify(progress) !== JSON.stringify(before)) {
        file.runs.setProgress(run.id, progress);
        if (mounted.has(run.id)) remount(run.id, file.runs.index(run));
      }
      return { answers, ...(run.stopping && { stop: true as const }) };
    },
    async addImage(id: number, name: string, part: number, data: string) {
      const run = claimed(this, id);
      if (!run.craft) reject(`Run ${run.id} isn't a craft run.`, "not-craft");
      if (typeof name !== "string" || !IMAGE_NAME.test(name)) reject("An image's name is letters, digits, dots and dashes, ending in .png, .jpg or .webp.", "bad-image");
      const known = file.runs.hasImage(run.id, name);
      if (!known && file.runs.images(run.id).length >= CRAFT_LIMITS.images) reject(`A run keeps at most ${CRAFT_LIMITS.images} images.`, "full");
      const size = await putBlob(imageKey(run.id, name), imageType(name), CRAFT_LIMITS.image, part, data);
      if (!file.runs.addImage(run.id, name, CRAFT_LIMITS.images)) {
        if (!known && part === 0) await file.blobs()?.delete(imageKey(run.id, name)).catch(() => {});
        reject(`A run keeps at most ${CRAFT_LIMITS.images} images.`, "full");
      }
      return { size };
    },
    claim(runner: string, agents: Agent[], kinds: Kind[] = ["build"], on: Place = "local", ticket?: string) {
      writer(this, "run runs");
      text(runner, 100, "A runner's name");
      if (!runner.trim()) reject("Name the runner.", "empty");
      if (!Array.isArray(agents) || !agents.every(isAgent)) reject(`agents is a list of ${Object.keys(AGENTS).join(", ")}.`, "bad-agent");
      if (!Array.isArray(kinds) || !kinds.every((k) => KINDS_OF_RUN.includes(k))) reject(`kinds is a list of ${KINDS_OF_RUN.join(", ")}.`, "bad-kind");
      if (!isPlace(on)) reject(`on is ${Object.keys(PLACES).join(" or ")}.`, "bad-place");
      if (ticket !== undefined) text(ticket, 100, "A claim's ticket");
      // Before a run goes here: later, it would be taken for one that came with the duplicate.
      for (const r of file.duplicated()) {
        show(r);
        if (mounted.has(r.id)) remount(r.id, file.runs.index(r));
      }
      const { run, abandoned } = file.runs.claim(runner, this.caller.auth!, agents, kinds, on, ticket);
      const now = file.runs.agents();
      if (now.join() !== state.agents.join()) state.agents.splice(0, state.agents.length, ...now);
      for (const r of abandoned) show(r);
      if (run) show(run);
      return { run: run ?? null };
    },
    log(id: number, entries: Omit<Entry, "at">[], model?: string, ticket?: string, commit?: string, setup?: SetupRan[], ref?: string, path?: string) {
      let run = claimed(this, id);
      // Sent again after a lost answer: it added its entries already, so it answers as it did, before they are counted.
      const stop = run.stopping && { stop: true as const };
      if (ticket !== undefined && file.runs.logged(run.id, text(ticket, 100, "A log call's ticket"))) return { entries: mounted.get(run.id)?.log ?? file.runs.entries(run.id), ...stop };
      const clean = cleanEntries(run.id, entries);
      if (model !== undefined && text(model, 100, "A model").trim() && model !== run.model) show((run = file.runs.setModel(run.id, model)));
      if (commit !== undefined) {
        if (!(typeof commit === "string" && COMMIT.test(commit))) reject("commit is a git commit id.", "bad-commit");
        const base = run.base && "url" in run.base ? run.base : reject(`Run ${run.id} starts from no repository.`, "no-base");
        // The runner names them where a branch with a "/" in it reached further into the folder asked for (base.sh).
        const { path: _, ...rest } = base;
        const at = ref === undefined ? base : { ...rest, ...cleanBase({ url: base.url, ref, path }) };
        if (base.commit !== commit) show((run = file.runs.setBase(run.id, { ...at, commit })));
      }
      if (setup !== undefined) {
        const base = run.base ?? reject(`Run ${run.id} starts from no base.`, "no-base");
        show((run = file.runs.setBase(run.id, { ...base, ran: cleanRan(setup) })));
      }
      const added = file.runs.log(run.id, clean, ticket);
      const detail = mounted.get(run.id);
      const count = detail ? detail.log + added.length : file.runs.entries(run.id);
      if (detail && added.length) remount(run.id, { ...detail, log: count });
      return { entries: count, ...stop };
    },
    addFiles(id: number, files: File[], removed: string[] = []) {
      const run = claimed(this, id);
      const count = putFiles(run.id, files, removed);
      const detail = mounted.get(run.id);
      if (detail) remount(run.id, { ...detail, files: file.runs.fileIndex(run.id) });
      return { files: count };
    },
    addTrace(id: number, parts: TracePart[]) {
      const run = claimed(this, id);
      putTrace(run.id, parts);
      const detail = mounted.get(run.id);
      if (detail) remount(run.id, { ...detail, trace: file.runs.traceIndex(run.id) });
      return { chars: file.runs.traceChars(run.id) };
    },
    async addApp(id: number, part: number, data: string, app?: { name: string; did: string }) {
      const run = claimed(this, id);
      if (run.from === undefined && !run.craft) reject(`Run ${run.id} builds; only a convert or craft run makes an app.`, "not-convert");
      if (app !== undefined) {
        text(app?.name, 100, "An app's name");
        if (typeof app.did !== "string" || !DID_KEY.test(app.did)) reject("An app's did is a did:key.", "bad-app");
      }
      const size = await putApp(run.id, part, data);
      if (app) show(file.runs.setApp(run.id, { name: app.name.trim() || "App", did: app.did, size }));
      return { size };
    },
    finish(id: number, status: "done" | "failed", commits: Commit[], error?: string, ticket?: string) {
      const run = reported(this, id);
      if (status !== "done" && status !== "failed") reject("A run finishes done or failed.", "bad-status");
      const clean = cleanCommits(commits);
      if (error !== undefined) text(error, LIMITS.error, "An error");
      if (ticket !== undefined && !text(ticket, 100, "A finish's ticket").trim()) reject("A finish's ticket can't be empty.", "bad-ticket");
      file.once.do(
        ticket === undefined ? undefined : `finish:${run.id}:${ticket}`,
        { caller: this.caller.auth, status, commits: clean, error: error ?? null },
        () => {
          running(run);
          const done = file.runs.finish(run.id, status, clean, error);
          show(done);
          if (mounted.has(run.id)) remount(run.id, file.runs.index(run));
          return true;
        },
        () => reject("That ticket was another finish's.", "bad-ticket"),
      );
      return runOf(run.id);
    },
    async copy(id: number, piece: Piece) {
      owner(this, "copies runs in");
      if (!Number.isSafeInteger(id) || id < 1) reject("id is a run's id.", "bad-run");
      if (!piece || typeof piece !== "object") reject("A piece is { run?, commits?, log?, files?, trace?, app?, end? }.", "bad-run");
      /** Does a part of the piece, once for its ticket. */
      const once = (part: "log" | "trace" | "end", work: () => void) => file.atomic(() =>
        void file.once.do(piece.ticket === undefined ? undefined : `copy:${id}:${part}:${text(piece.ticket, 100, "A copy's ticket")}`, piece[part] ?? null, () => (work(), true), () => reject("That ticket was another piece's.", "bad-ticket")));
      let run: Run;
      if (piece.run !== undefined) {
        run = file.runs.copyIn(copiedRun(id, piece.run), cleanCommits(piece.commits ?? []));
        show(run);
      } else {
        run = runOf(id);
        if (!file.runs.copying(run.id)) {
          once("end", () => reject(`Run ${run.id} isn't being copied in.`, "not-copying"));
          return { run };
        }
      }
      if (piece.log !== undefined) {
        once("log", () => {
          const entries = cleanEntries(run.id, piece.log);
          file.runs.append(
            run.id,
            entries.map((e, i) => ({ ...e, at: whole(piece.log![i]!.at, "An entry's at") })),
          );
        });
      }
      if (piece.files !== undefined) file.atomic(() => void putFiles(run.id, piece.files!));
      if (piece.trace !== undefined) {
        once("trace", () => {
          const chunks = cleanChunks(piece.trace);
          const recorded = file.runs.traceRecordChars(run.id);
          const size = (record: boolean) => chunks.reduce((n, c) => n + (isRecord(c.path) === record ? c.text.length : 0), 0);
          traceRoom(file.runs.traceChars(run.id) - recorded, size(false));
          traceRoom(recorded, size(true), true);
          file.runs.addTrace(run.id, chunks);
        });
      }
      if (piece.app !== undefined) {
        if (!run.app) reject(`Run ${run.id} has no app.`, "no-app");
        await putApp(run.id, piece.app?.part, piece.app?.data);
      }
      if (piece.end === true) once("end", () => show((run = file.runs.endCopy(run.id))));
      if (mounted.has(run.id)) remount(run.id, file.runs.index(run));
      return { run };
    },
  }, () => {
    for (const id of mounted.keys()) {
      const run = file.runs.get(id);
      if (run) remount(id, file.runs.index(run));
    }
  }));

  const mcp = useMcpServer({
    name: "bakeoff",
    instructions: MCP_INSTRUCTIONS,
    tools: bakeoffMcpTools({ state, file, runOf, commands }),
    events: { queued },
    eventStore: file.events.store,
  });
  return {
    state, commands, mcp,
    detached: (attach: StatewireHost.Attach) => {
      follows.delete(attach);
      sweep();
    },
  };
});

/** The file's Statewire host as one fetch handler: its state for the page at /sw, and its MCP server at /mcp. */
export const bakeoffHost = (file: BakeoffFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => BakeoffHost(file), env, sql);
