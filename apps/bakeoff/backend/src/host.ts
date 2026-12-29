// Bakeoff's Statewire host: the file's state for the page, its commands, and its MCP server for runners and agents,
// all one instance, served by @alto-os/sdk/statewire's statewireFile (bakeoffHost). The runs live in the file's SQLite (Store).
//
//   State      { runs: Run[], agents: Agent[] }      newest first: each run's row (store.ts); the agents the runners
//                                                    heard from lately run (each says its own at every claim)
//   Documents  ["<run id>"] (keyed, protocol "default")   a run's Detail: its output, files, commits and trace. The page asks
//              for one with open(id); it follows that run's changes from then on, for as long as it stays attached.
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
//              log { id, entries, model?, commit? }   the runner: the agent's output, as it comes: what it said, its
//                                                    tool calls and their results, and notes; the model the agent
//                                                    says it runs on; and the commit it fetched of the run's base
//                                                    repository. Answers stop: true once it's cancelled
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
//              finish { id, status, commits, error? }   the runner: the run ends
//              copy { id, run?, commits?, log?, files?, trace?, app?, end? }   the owner: a run of another file
//                                                    of theirs, as it was there, in pieces under 1 MB: first the run
//                                                    (its id, times and commits), then its output, files, trace and app's
//                                                    bundle, then end; how a file's runs move to a file on another host
//              wait_for_events { names?, cursor? }   statewire's: waits for `queued`, a new run
//              (and the event queued, which a runner follows on events/stream)
//
// A runner (runner/runner.ts) is an agent on the file like any other, signed in as its owner: it waits for `queued`,
// claims a run, runs the agent in a container, and sends what came of it.
import { DETAIL_PROTOCOL } from "../../shared/protocol";
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, getStateHost, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import type { Once } from "alto-ui/once-host";
import { useEffect, useState } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { CRAFT_LIMITS, IMAGE_NAME, MODES, OFFERED, PLACES, STEPS, imageKey, imageType, isPlace, merge, refusal, type Answer, type Check, type Craft, type Mode, type Place, type Report } from "../../shared/craft";
import { AGENTS, EFFORTS, KINDS, KINDS_OF_RUN, LIMITS, MODELS, PARTS, TESTS, TEST_NAMES, TRACE_RECORD, defaultModel, isAgent, isEffort, isModel, isTest, type Agent, type Commit, type Detail, type Entry, type File, type Kind, type Run, type RunBase, type SetupRan, type Test, type TraceChunk, type TracePart } from "../../shared/runs";
import { appKey, convertPrompt, type Store } from "./store";

/** runs: newest first. agents: what the runners heard from lately run (the page offers only those). */
export type State = { runs: Run[]; agents: Agent[] };
export type Commands = {
  /** `once`, here, in craft and in answer: the page's id for this run or card, the same when it is sent again (alto-ui/once). */
  start(prompt: string | undefined, agent?: Agent, model?: string, effort?: string, base?: RunBase, test?: Test, once?: string): { id: number };
  open(id: number): Record<string, never>;
  play(id: number): { id: number };
  cancel(id: number): Run;
  remove(id: number): Record<string, never>;
  craft(request: string, target?: string, mode?: Mode, on?: Place, once?: string): { id: number };
  /** `n`: which press on the card it is, of those with that id. The last one pressed is the answer. */
  answer(id: number, card: string, answer: Answer, once?: string, n?: number): Record<string, never>;
  claim(runner: string, agents: Agent[], kinds?: Kind[], on?: Place, ticket?: string): { run: Run | null };
  progress(id: number, report: Report): { answers: (Answer & { id: string })[]; stop?: true };
  addImage(id: number, name: string, part: number, data: string): { size: number };
  addApp(id: number, part: number, data: string, app?: { name: string; did: string }): { size: number };
  log(id: number, entries: Omit<Entry, "at">[], model?: string, ticket?: string, commit?: string, setup?: SetupRan[]): { entries: number; stop?: true };
  addFiles(id: number, files: File[], removed?: string[]): { files: number };
  addTrace(id: number, parts: TracePart[]): { chars: number };
  finish(id: number, status: "done" | "failed", commits: Commit[], error?: string): Run;
  copy(id: number, piece: Piece): { run: Run };
};

/**
 * A piece of a run copied from another file (copy): the run itself first (as `get` answers it there, with its
 * commits), then any of its output (each entry with its time), its files and its app's bundle (base64, part by part),
 * then end.
 */
export type Piece = { run?: Run; commits?: Commit[]; log?: Entry[]; files?: File[]; trace?: TraceChunk[]; app?: { part: number; data: string }; end?: boolean };

/** The LiveWorker's blob storage (env.alto.blobs), as far as the host uses it. */
export interface Blobs {
  put(key: string, bytes: Uint8Array, options?: { type?: string; append?: boolean }): Promise<{ size: number }>;
  head?(key: string): { size: number } | null | Promise<{ size: number } | null>;
  delete(key: string): Promise<boolean>;
}

/** The file as the host reads and writes it. Bakeoff (index.ts) gives it. */
interface BakeoffFile {
  runs: Store;
  once: Once;
  events: FileEvents;
  /** Where convert runs' bundles go; undefined on a host without blob storage. */
  blobs(): Blobs | undefined;
}

const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};
const writer = (ctx: StatewireHost.Ctx, what: string) => canWrite(ctx) || reject(`Only the file's owner and editors ${what}.`, "forbidden");
const owner = (ctx: StatewireHost.Ctx, what: string) => (ctx.caller.claims as AltoClaims).roles.includes("owner") || reject(`Only the file's owner ${what}.`, "forbidden");
const whole = (value: unknown, what: string) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : reject(`${what} is a whole number.`, "bad-run"));
const DID_KEY = /^did:key:z[1-9A-HJ-NP-Za-km-z]{1,100}$/;
/** A base's ref: a branch, a tag or a commit, as git fetch takes it (no option, no range, no refspec). */
const REF = /^(?![-/])(?!.*\.\.)[\w./-]{1,200}$/;
const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const text = (value: unknown, max: number, what: string) =>
  typeof value === "string" && [...value].length <= max ? value : reject(`${what} is text of at most ${max} characters.`, "bad-text");
/** A relative path with no way out of where it is. */
const relativePath = (p: unknown, where: string, code: string) => {
  text(p, LIMITS.path, "A path");
  if (!p || (p as string).startsWith("/") || (p as string).split("/").includes("..")) reject(`${JSON.stringify(p)} isn't a path in ${where}.`, code);
  return p as string;
};

const BASE = {
  type: "object",
  description: "What the run starts from instead of an empty repository: { url, ref?, path? }, a public git repository's https address, a branch, tag or commit in it (its default branch if none) and one folder of it (all of it if none); or { run }, an ended run of this file, its files.",
  properties: {
    url: { type: "string" },
    ref: { type: "string" },
    path: { type: "string" },
    run: { type: "integer" },
    setup: { type: "array", items: { type: "string" }, description: "Shell commands the runner runs in the base's files before the agent starts (npm install), in the run's sandbox; none: those of the base's own bakeoff.json ({ \"setup\": [...] }), if any. [] runs none." },
  },
} as const;
const SETUP_RAN = { type: "array", items: { type: "object", properties: { command: { type: "string" }, exit: { type: "integer" }, ms: { type: "integer" } } } } as const;

const RUN = {
  type: "object",
  properties: {
    id: { type: "integer" },
    prompt: { type: "string" },
    agent: { type: "string", enum: Object.keys(AGENTS) },
    model: { type: "string" },
    effort: { type: "string" },
    status: { type: "string", enum: ["queued", "running", "done", "failed"] },
    created: { type: "integer" },
    started: { type: "integer" },
    finished: { type: "integer" },
    runner: { type: "string" },
    error: { type: "string" },
    files: { type: "integer" },
    lines: { type: "integer" },
    from: { type: "integer" },
    app: { type: "object", properties: { name: { type: "string" }, did: { type: "string" }, size: { type: "integer" } } },
    craft: { type: "object", properties: { target: { type: "string" }, mode: { type: "string", enum: Object.keys(MODES) } } },
    on: { type: "string", enum: Object.keys(PLACES) },
    base: { ...BASE, properties: { ...BASE.properties, commit: { type: "string" }, ran: SETUP_RAN } },
    test: { type: "string", enum: Object.keys(TEST_NAMES) },
  },
  required: ["id", "prompt", "agent", "status", "created", "files", "lines"],
} as const;

const BakeoffHost = resource((file: BakeoffFile) => {
  const [state] = useStatewireState<State>(() => ({ runs: file.runs.all(), agents: file.runs.agents() }));
  /** The runs whose Detail is mounted (someone opened them), kept in step with the file as the runner reports. */
  const [mounted] = useState(() => new Map<number, Detail>());
  const queued = useMcpEvent({ description: "A new run, queued for a runner.", payload: RUN });
  const { emit } = queued;
  useEffect(() => file.events.attach({ queued: emit }), [file, emit]);

  const runOf = (id: unknown) => (Number.isSafeInteger(id) && file.runs.get(id as number)) || reject("No such run.", "not-found");
  const running = (id: unknown) => {
    const run = runOf(id);
    return run.status === "running" ? run : reject(`Run ${run.id} is ${run.status}, not running.`, "not-running");
  };
  /**
   * A running run the caller claimed: only the runner whose claim took it reports on it, though any editor may run runs.
   * A run claimed before claimants were kept has none, so the runner on it when this shipped still finishes it.
   */
  const claimed = (ctx: StatewireHost.Ctx, id: unknown) => {
    writer(ctx, "report on runs");
    const run = running(id);
    const claimant = file.runs.claimant(run.id);
    return claimant === undefined || claimant === ctx.caller.auth ? run : reject(`Run ${run.id} is another runner's.`, "forbidden");
  };
  /** The caller, with room for one more run: so many queued of theirs at once, and so many unfinished in the file. */
  const author = (ctx: StatewireHost.Ctx) => {
    const { queued, open } = file.runs.counts(ctx.caller.auth!);
    if (queued >= LIMITS.queued) reject(`You have ${LIMITS.queued} runs waiting already; let one start first.`, "full");
    if (open >= LIMITS.runs) reject(`This file has ${LIMITS.runs} runs waiting or running already; let some finish first.`, "full");
    return ctx.caller.auth!;
  };
  const show = (run: Run) => {
    const i = state.runs.findIndex((r) => r.id === run.id);
    if (i >= 0) state.runs.splice(i, 1, run);
    else state.runs.unshift(run);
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
  const remount = (id: number, detail: Detail) => {
    mounted.set(id, detail);
    getStateHost(state)!.mount(DETAIL_PROTOCOL, detail, { key: [String(id)] });
  };

  /** Output for run `id`, checked, within what a run keeps. */
  const cleanEntries = (id: number, entries: unknown): Omit<Entry, "at">[] => {
    if (!Array.isArray(entries)) reject("entries is a list.", "bad-entries");
    const clean = (entries as Entry[]).map((e): Omit<Entry, "at"> => ({
      kind: e && KINDS.includes(e.kind) ? e.kind : reject(`An entry's kind is ${KINDS.join(", ")}.`, "bad-entries"),
      text: text(e.text, LIMITS.entry, "An entry"),
      ...(e.call !== undefined && { call: text(e.call, LIMITS.call, "A call's id") }),
      ...(e.error === true && { error: true as const }),
      ...(e.title !== undefined && { title: text(e.title, LIMITS.title, "A tool call's title") }),
    }));
    if (file.runs.entries(id) + clean.length > LIMITS.entries) reject(`A run keeps at most ${LIMITS.entries} entries of output.`, "full");
    return clean;
  };

  /** Files for run `id` and the paths it loses, checked, within what a run keeps; answers how many it then has. */
  const putFiles = (id: number, files: unknown, removed: unknown = []): number => {
    if (!Array.isArray(files)) reject("files is a list.", "bad-files");
    if (!Array.isArray(removed) || removed.length > LIMITS.files) reject(`removed is a list of at most ${LIMITS.files} paths.`, "bad-files");
    const path = (p: unknown) => relativePath(p, "the repository", "bad-files");
    for (const p of removed as unknown[]) path(p);
    const clean = (files as File[]).map((f): File => {
      if (!f || typeof f !== "object") return reject("A file is { path, size, lines, text? | skipped? }.", "bad-files");
      path(f.path);
      if (!Number.isSafeInteger(f.size) || f.size < 0 || !Number.isSafeInteger(f.lines) || f.lines < 0) reject("A file's size and lines are whole numbers.", "bad-files");
      if (f.oid !== undefined && (typeof f.oid !== "string" || !/^[0-9a-f]{40,64}$/.test(f.oid))) reject("A file's oid is its git blob id.", "bad-files");
      if (f.mode !== undefined && f.mode !== "100755" && f.mode !== "120000") reject("A file's mode is 100755 or 120000, or none.", "bad-files");
      const meta = { ...(f.oid !== undefined && { oid: f.oid }), ...(f.mode !== undefined && { mode: f.mode }) };
      if (f.text !== undefined) return { path: f.path, size: f.size, lines: f.lines, text: text(f.text, LIMITS.fileText, "A file's text"), ...meta };
      if (f.skipped !== "binary" && f.skipped !== "too-large") reject("A file without text says why: skipped is binary or too-large.", "bad-files");
      return { path: f.path, size: f.size, lines: f.lines, skipped: f.skipped, ...meta };
    });
    // What stays: the run's other files, those not replaced or removed.
    const totals = file.runs.fileTotals(id, [...clean.map((f) => f.path), ...(removed as string[])]);
    if (totals.files + clean.length > LIMITS.files) reject(`A run keeps at most ${LIMITS.files} files.`, "full");
    if (totals.chars + clean.reduce((n, f) => n + (f.text?.length ?? 0), 0) > LIMITS.runText) reject(`A run keeps at most ${LIMITS.runText} characters of files.`, "full");
    file.runs.putFiles(id, clean, removed as string[]);
    return totals.files + clean.length;
  };

  /** A trace's pieces, checked: each a path in the agent's store and text within a piece's size. */
  const cleanChunks = (chunks: unknown): TraceChunk[] => {
    if (!Array.isArray(chunks)) reject("A trace is a list of parts.", "bad-trace");
    return (chunks as TraceChunk[]).map((c) => {
      if (!c || typeof c !== "object") return reject("A trace part is { path, at, text }.", "bad-trace");
      return { path: relativePath(c.path, "the agent's store", "bad-trace"), text: text(c.text, LIMITS.traceChunk, "A trace part") };
    });
  };
  /**
   * Room for `more` characters of trace past `held` of it (what stays), in the agent's files' room or in Bakeoff's
   * record's (TRACE_RECORD), each its own.
   */
  const traceRoom = (held: number, more: number, record = false) =>
    held + more <= (record ? LIMITS.traceRecord : LIMITS.trace) ||
    reject(record ? `A run keeps at most ${LIMITS.traceRecord} characters of its command record.` : `A run keeps at most ${LIMITS.trace} characters of trace.`, "full");
  const isRecord = (path: string) => path.startsWith(TRACE_RECORD);

  /**
   * Parts of run `id`'s trace files: each at the character its file holds (appended), at 0 (the file starts over), or
   * one this file has already (a resend after a lost answer: skipped). Answers the pieces added and the paths started over.
   */
  const putTrace = (id: number, parts: unknown): { added: TraceChunk[]; replaced: string[] } => {
    const chunks = cleanChunks(parts);
    const held = new Map<string, number>();
    const added: TraceChunk[] = [];
    const replaced: string[] = [];
    const recorded = file.runs.traceRecordChars(id);
    /** What each room holds: the agent's files', and the record's. */
    const total = { agent: file.runs.traceChars(id) - recorded, record: recorded };
    for (const [i, part] of chunks.entries()) {
      let c = part;
      const at = whole((parts as TracePart[])[i]!.at, "A trace part's at");
      const has = held.get(c.path) ?? file.runs.traceChars(id, c.path);
      const room = isRecord(c.path) ? "record" : "agent";
      if (at === 0) {
        if (has) replaced.push(c.path);
        total[room] -= has;
        added.splice(0, added.length, ...added.filter((a) => a.path !== c.path));
      } else if (at + c.text.length <= has) continue;
      // Partly held already (a send whose answer was lost, then read again with more): only the rest is new.
      else if (at < has) c = { ...c, text: c.text.slice(has - at) };
      else if (at !== has) reject(`${c.path} holds ${has} characters, so a part goes at ${has}, not ${at}.`, "bad-offset");
      traceRoom(total[room], c.text.length, room === "record");
      total[room] += c.text.length;
      held.set(c.path, (at === 0 ? 0 : has) + c.text.length);
      added.push(c);
    }
    file.runs.addTrace(id, added, replaced);
    return { added, replaced };
  };

  /**
   * A part of a blob, base64, of at most `max` bytes in all: the first replaces, each next appends. Answers its size so
   * far. Every part but the last is whole (LIMITS.appPart characters), so part n goes on n whole parts: one the blob
   * holds already (sent again after a lost answer) is skipped, and one with a part missing before it is refused. A key's
   * puts run one at a time (this file's one instance holds `writing`), so a resend that comes while the first send's
   * write is still going waits for it, then sees its size: the check and the append are never split by another put.
   */
  const writing = new Map<string, Promise<unknown>>();
  const putBlob = (key: string, type: string, max: number, part: unknown, data: unknown): Promise<number> => {
    const run = (writing.get(key) ?? Promise.resolve()).catch(() => {}).then(() => putBlobNow(key, type, max, part, data));
    writing.set(key, run);
    void run.catch(() => {}).finally(() => writing.get(key) === run && writing.delete(key));
    return run;
  };
  const putBlobNow = async (key: string, type: string, max: number, part: unknown, data: unknown): Promise<number> => {
    if (!Number.isSafeInteger(part) || (part as number) < 0 || (part as number) > max / ((LIMITS.appPart * 3) / 4)) reject("part counts from 0.", "bad-part");
    if (typeof data !== "string" || data.length > LIMITS.appPart || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) reject(`data is base64 of at most ${LIMITS.appPart} characters.`, "bad-part");
    const blobs = file.blobs() ?? reject("This host keeps no files for runs.", "no-blobs");
    const bytes = Uint8Array.from(atob(data as string), (c) => c.charCodeAt(0));
    if ((part as number) > 0 && blobs.head) {
      const start = (part as number) * ((LIMITS.appPart * 3) / 4);
      const has = (await blobs.head(key))?.size ?? 0;
      if (has > start) return has;
      if (has < start) reject(`It holds ${has} bytes: send the parts before part ${part as number} first.`, "bad-part");
    }
    const { size } = await blobs.put(key, bytes, { type, append: (part as number) > 0 });
    if (size > max) reject(`It is at most ${max} bytes.`, "too-big");
    return size;
  };
  /** A part of run `id`'s app bundle. */
  const putApp = (id: number, part: unknown, data: unknown) => putBlob(appKey(id), "application/octet-stream", LIMITS.app, part, data);

  /** A runner's report on a craft run, checked: Craft Anything's state, its questions waiting and its checks. */
  const cleanReport = (report: unknown): Report => {
    if (!report || typeof report !== "object") return reject("A report is { status, label, step?, note?, questions, checks }.", "bad-report");
    const r = report as Report;
    const short = (v: unknown, what: string) => text(v, 100, what);
    const long = (v: unknown, what: string) => text(v, CRAFT_LIMITS.text, what);
    if (r.step !== undefined && !Object.hasOwn(STEPS, r.step)) reject(`A step is ${Object.keys(STEPS).join(", ")}.`, "bad-report");
    if (!Array.isArray(r.questions) || r.questions.length > CRAFT_LIMITS.cards) reject(`questions is a list of at most ${CRAFT_LIMITS.cards}.`, "bad-report");
    if (!Array.isArray(r.checks) || r.checks.length > CRAFT_LIMITS.checks) reject(`checks is a list of at most ${CRAFT_LIMITS.checks}.`, "bad-report");
    const list = (v: unknown, max: number, what: string) => (Array.isArray(v) && v.length <= max ? (v as unknown[]) : reject(`${what} is a list of at most ${max}.`, "bad-report"));
    return {
      status: short(r.status, "A status"),
      label: short(r.label, "A status's label"),
      ...(r.step !== undefined && { step: r.step }),
      ...(r.note !== undefined && { note: long(r.note, "A note") }),
      questions: r.questions.map((q) => ({
        id: typeof q?.id === "string" && /^[\w.-]{1,100}$/.test(q.id) ? q.id : reject("A question's id is letters, digits, dots and dashes.", "bad-report"),
        kind: q.kind === "approval" ? ("approval" as const) : q.kind === "question" ? ("question" as const) : reject("A question's kind is question or approval.", "bad-report"),
        title: long(q.title, "A question's title"),
        ...(q.detail !== undefined && { detail: long(q.detail, "A question's detail") }),
        choices: list(q.choices, CRAFT_LIMITS.choices, "A question's choices").map((c) => short(c, "A choice")),
        text: q.text === true,
      })),
      checks: r.checks.map((c): Check => ({
        round: whole(c?.round, "A check's round"),
        check: short(c.check, "A check's name"),
        passed: c.passed === true,
        ...(c.similarity !== undefined && { similarity: typeof c.similarity === "number" && c.similarity >= 0 && c.similarity <= 100 ? c.similarity : reject("A similarity is 0 to 100.", "bad-report") }),
        note: long(c.note, "A check's note"),
        images: list(c.images, CRAFT_LIMITS.images, "A check's images").map((n) => (typeof n === "string" && IMAGE_NAME.test(n) ? n : reject("An image's name ends in .png, .jpg or .webp.", "bad-report"))),
        claims: list(c.claims, 50, "A check's claims").map((x) => {
          const claim = x as Check["claims"][number];
          return { title: long(claim?.title, "A claim"), passed: claim.passed === true, ...(claim.detail !== undefined && { detail: long(claim.detail, "A claim's detail") }) };
        }),
      })),
    };
  };

  const cleanCommits = (commits: unknown): Commit[] => {
    if (!Array.isArray(commits) || commits.length > LIMITS.commits) reject(`commits is a list of at most ${LIMITS.commits}.`, "bad-commits");
    return (commits as Commit[]).map((c) => ({
      sha: typeof c?.sha === "string" && /^[0-9a-f]{7,64}$/.test(c.sha) ? c.sha : reject("A commit's sha is hex.", "bad-commits"),
      subject: text(c.subject, LIMITS.subject, "A commit's subject"),
      by: c.by === "runner" ? ("runner" as const) : ("agent" as const),
    }));
  };

  /** A run as another file had it, checked: ended, with what a run may hold. */
  const copiedRun = (id: number, run: Run): Run => {
    if (!run || typeof run !== "object" || run.id !== id) reject("run is the run being copied, with its id.", "bad-run");
    // A copy of it that stopped partway (still copying) is the one exception: it starts over (Store.copyIn).
    if (file.runs.get(id) && !file.runs.copying(id)) reject(`This file has a run ${id} already.`, "exists");
    if (run.status !== "done" && run.status !== "failed") reject(`Run ${id} is ${String(run.status)}; only ended runs are copied.`, "not-ended");
    text(run.prompt, LIMITS.prompt, "A prompt");
    if (!isAgent(run.agent)) reject(`No agent ${String(run.agent)}. Bakeoff runs ${Object.keys(AGENTS).join(", ")}.`, "bad-agent");
    const app = run.app;
    if (app !== undefined && (typeof app !== "object" || !DID_KEY.test(String(app.did)))) reject("An app is { name, did (a did:key), size }.", "bad-app");
    return {
      id,
      prompt: run.prompt,
      agent: run.agent,
      ...(run.model !== undefined && { model: text(run.model, 100, "A model") }),
      ...(run.effort !== undefined && { effort: text(run.effort, 100, "An effort") }),
      status: run.status,
      created: whole(run.created, "created"),
      ...(run.started !== undefined && { started: whole(run.started, "started") }),
      ...(run.finished !== undefined && { finished: whole(run.finished, "finished") }),
      ...(run.runner !== undefined && { runner: text(run.runner, 100, "A runner's name") }),
      ...(run.error !== undefined && { error: text(run.error, LIMITS.error, "An error") }),
      files: whole(run.files, "files"),
      lines: whole(run.lines, "lines"),
      ...(run.from !== undefined && { from: whole(run.from, "from") }),
      ...(app !== undefined && { app: { name: text(app.name, 100, "An app's name"), did: app.did, size: whole(app.size, "An app's size") } }),
      ...(run.craft !== undefined && { craft: cleanCraft(run.craft, run.on ?? "local") }),
      ...(run.on !== undefined && { on: isPlace(run.on) ? run.on : reject(`A run runs on ${Object.keys(PLACES).join(" or ")}.`, "bad-place") }),
      ...(run.base !== undefined && { base: cleanBase(run.base, true) }),
      ...(run.test !== undefined && { test: isTest(run.test) ? run.test : reject(`A run's test is ${Object.keys(TEST_NAMES).join(" or ")}.`, "bad-test") }),
    };
  };

  /**
   * A run's base, checked: a git repository's https address with no sign-in in it, a ref and a folder in it; or an
   * ended run of this file. `copied`: a run copied from another file, whose base run is that file's, with its commit.
   */
  const cleanBase = (base: unknown, copied = false): RunBase => {
    if (!base || typeof base !== "object") return reject("A base is { url, ref?, path? } or { run }.", "bad-base");
    const b = base as Record<string, unknown>;
    const setup = b.setup == null ? undefined : cleanSetup(b.setup);
    const ran = copied && b.ran != null ? cleanRan(b.ran) : undefined;
    const extra = { ...(setup && { setup }), ...(ran && { ran }) };
    if (b.run != null) {
      if (b.url != null) reject("A base is a repository's url or a run, not both.", "bad-base");
      if (copied) return { run: whole(b.run, "A base's run"), ...extra };
      const from = runOf(b.run);
      if (from.status !== "done" && from.status !== "failed") reject(`Run ${from.id} is ${from.status}; a run starts from an ended run's files.`, "bad-base");
      if (from.copying) reject(`Run ${from.id} is still being copied in.`, "bad-base");
      return { run: from.id, ...extra };
    }
    const url = text(b.url, 2000, "A base's url").trim();
    const parsed = URL.canParse(url) ? new URL(url) : undefined;
    if (parsed?.protocol !== "https:" || parsed.username || parsed.password) reject("A base's url is a git repository's https address, with no sign-in in it.", "bad-base");
    const ref = b.ref == null ? "" : text(b.ref, 200, "A base's ref").trim();
    if (ref && !REF.test(ref)) reject(`${JSON.stringify(ref)} isn't a branch, tag or commit.`, "bad-base");
    const path = b.path == null ? "" : text(b.path, LIMITS.path, "A base's path").trim().replace(/^\/+|\/+$/g, "");
    if (path) relativePath(path, "the base repository", "bad-base");
    if (copied && b.commit != null && !(typeof b.commit === "string" && COMMIT.test(b.commit))) reject("A base's commit is a git commit id.", "bad-base");
    return { url, ...(ref && { ref }), ...(path && { path }), ...(copied && b.commit != null && { commit: b.commit as string }), ...extra };
  };
  /** A base's setup commands: at most LIMITS.setup, each a line of text. */
  const cleanSetup = (setup: unknown): string[] => {
    if (!Array.isArray(setup) || setup.length > LIMITS.setup) return reject(`A base's setup is a list of at most ${LIMITS.setup} commands.`, "bad-base");
    return setup.map((c) => text(c, LIMITS.setupCommand, "A setup command").trim()).filter(Boolean);
  };
  /** How the setup commands the runner ran ended (SetupRan). */
  const cleanRan = (ran: unknown): SetupRan[] => {
    if (!Array.isArray(ran) || ran.length > LIMITS.setup) return reject(`setup is at most ${LIMITS.setup} commands' ends.`, "bad-setup");
    return ran.map((r) => {
      const o = (r ?? {}) as Record<string, unknown>;
      return { command: text(o.command, LIMITS.setupCommand, "A setup command"), exit: whole(o.exit, "A setup command's exit status"), ms: whole(o.ms, "A setup command's time") };
    });
  };

  /** A craft job, checked (craft.ts, refusal). */
  const cleanCraft = (craft: Craft, on: Place): Craft => {
    const why = refusal(craft, on);
    if (why) reject(why, "bad-craft");
    return { ...(craft.target !== undefined && { target: craft.target }), mode: craft.mode };
  };

  const commands = useStatewireCommands({
    start(prompt: string | undefined, agent: Agent = "claude-code", model?: string, effort?: string, base?: RunBase | null, test?: Test | null, once?: string) {
      writer(this, "start runs");
      if (test != null && !isTest(test)) reject(`No test ${String(test)}: ${Object.keys(TEST_NAMES).join(", ")}.`, "bad-test");
      // A test with no prompt is the test itself: its prompt, and its base unless another is given.
      if (test != null && prompt == null) {
        prompt = TESTS[test].prompt;
        base ??= TESTS[test].base;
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
    open(id: number) {
      const run = runOf(id);
      if (!mounted.has(run.id)) remount(run.id, file.runs.detail(run.id));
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
      if (now && mounted.has(run.id)) remount(run.id, file.runs.detail(run.id));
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
      const run = running(id);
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
      if (mounted.has(run.id)) remount(run.id, file.runs.detail(run.id));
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
        if (mounted.has(run.id)) remount(run.id, file.runs.detail(run.id));
      }
      return { answers, ...(run.stopping && { stop: true as const }) };
    },
    async addImage(id: number, name: string, part: number, data: string) {
      const run = claimed(this, id);
      if (!run.craft) reject(`Run ${run.id} isn't a craft run.`, "not-craft");
      if (typeof name !== "string" || !IMAGE_NAME.test(name)) reject("An image's name is letters, digits, dots and dashes, ending in .png, .jpg or .webp.", "bad-image");
      if (!file.runs.addImage(run.id, name, CRAFT_LIMITS.images)) reject(`A run keeps at most ${CRAFT_LIMITS.images} images.`, "full");
      return { size: await putBlob(imageKey(run.id, name), imageType(name), CRAFT_LIMITS.image, part, data) };
    },
    claim(runner: string, agents: Agent[], kinds: Kind[] = ["build"], on: Place = "local", ticket?: string) {
      writer(this, "run runs");
      text(runner, 100, "A runner's name");
      if (!runner.trim()) reject("Name the runner.", "empty");
      if (!Array.isArray(agents) || !agents.every(isAgent)) reject(`agents is a list of ${Object.keys(AGENTS).join(", ")}.`, "bad-agent");
      if (!Array.isArray(kinds) || !kinds.every((k) => KINDS_OF_RUN.includes(k))) reject(`kinds is a list of ${KINDS_OF_RUN.join(", ")}.`, "bad-kind");
      if (!isPlace(on)) reject(`on is ${Object.keys(PLACES).join(" or ")}.`, "bad-place");
      if (ticket !== undefined) text(ticket, 100, "A claim's ticket");
      const { run, abandoned } = file.runs.claim(runner, this.caller.auth!, agents, kinds, on, ticket);
      const now = file.runs.agents();
      if (now.join() !== state.agents.join()) state.agents.splice(0, state.agents.length, ...now);
      for (const r of abandoned) show(r);
      if (run) show(run);
      return { run: run ?? null };
    },
    log(id: number, entries: Omit<Entry, "at">[], model?: string, ticket?: string, commit?: string, setup?: SetupRan[]) {
      let run = claimed(this, id);
      // Sent again after a lost answer: it added its entries already, so it answers as it did, before they are counted.
      const stop = run.stopping && { stop: true as const };
      if (ticket !== undefined && file.runs.logged(run.id, text(ticket, 100, "A log call's ticket"))) return { entries: mounted.get(run.id)?.log.length ?? file.runs.entries(run.id), ...stop };
      const clean = cleanEntries(run.id, entries);
      if (model !== undefined && text(model, 100, "A model").trim() && model !== run.model) show((run = file.runs.setModel(run.id, model)));
      if (commit !== undefined) {
        if (!(typeof commit === "string" && COMMIT.test(commit))) reject("commit is a git commit id.", "bad-commit");
        const base = run.base && "url" in run.base ? run.base : reject(`Run ${run.id} starts from no repository.`, "no-base");
        if (base.commit !== commit) show((run = file.runs.setBase(run.id, { ...base, commit })));
      }
      if (setup !== undefined) {
        const base = run.base ?? reject(`Run ${run.id} starts from no base.`, "no-base");
        show((run = file.runs.setBase(run.id, { ...base, ran: cleanRan(setup) })));
      }
      const added = file.runs.log(run.id, clean, ticket);
      const detail = mounted.get(run.id);
      if (detail) remount(run.id, { ...detail, log: [...detail.log, ...added] });
      return { entries: detail ? detail.log.length + added.length : file.runs.entries(run.id), ...stop };
    },
    addFiles(id: number, files: File[], removed: string[] = []) {
      const run = claimed(this, id);
      const count = putFiles(run.id, files, removed);
      if (mounted.has(run.id)) remount(run.id, file.runs.detail(run.id));
      return { files: count };
    },
    addTrace(id: number, parts: TracePart[]) {
      const run = claimed(this, id);
      const { added, replaced } = putTrace(run.id, parts);
      const detail = mounted.get(run.id);
      if (detail) remount(run.id, replaced.length ? file.runs.detail(run.id) : { ...detail, trace: [...detail.trace, ...added] });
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
    finish(id: number, status: "done" | "failed", commits: Commit[], error?: string) {
      const run = claimed(this, id);
      if (status !== "done" && status !== "failed") reject("A run finishes done or failed.", "bad-status");
      const clean = cleanCommits(commits);
      if (error !== undefined) text(error, LIMITS.error, "An error");
      const done = file.runs.finish(run.id, status, clean, error);
      show(done);
      if (mounted.has(run.id)) remount(run.id, file.runs.detail(run.id));
      return done;
    },
    async copy(id: number, piece: Piece) {
      owner(this, "copies runs in");
      if (!Number.isSafeInteger(id) || id < 1) reject("id is a run's id.", "bad-run");
      if (!piece || typeof piece !== "object") reject("A piece is { run?, commits?, log?, files?, trace?, app?, end? }.", "bad-run");
      let run: Run;
      if (piece.run !== undefined) {
        run = file.runs.copyIn(copiedRun(id, piece.run), cleanCommits(piece.commits ?? []));
        show(run);
      } else {
        run = runOf(id);
        if (!file.runs.copying(run.id)) reject(`Run ${run.id} isn't being copied in.`, "not-copying");
      }
      if (piece.log !== undefined) {
        const entries = cleanEntries(run.id, piece.log);
        file.runs.append(
          run.id,
          entries.map((e, i) => ({ ...e, at: whole(piece.log![i]!.at, "An entry's at") })),
        );
      }
      if (piece.files !== undefined) putFiles(run.id, piece.files);
      if (piece.trace !== undefined) {
        const chunks = cleanChunks(piece.trace);
        const recorded = file.runs.traceRecordChars(run.id);
        const size = (record: boolean) => chunks.reduce((n, c) => n + (isRecord(c.path) === record ? c.text.length : 0), 0);
        traceRoom(file.runs.traceChars(run.id) - recorded, size(false));
        traceRoom(recorded, size(true), true);
        file.runs.addTrace(run.id, chunks);
      }
      if (piece.app !== undefined) {
        if (!run.app) reject(`Run ${run.id} has no app.`, "no-app");
        await putApp(run.id, piece.app?.part, piece.app?.data);
      }
      if (piece.end === true) show((run = file.runs.endCopy(run.id)));
      if (mounted.has(run.id)) remount(run.id, file.runs.detail(run.id));
      return { run };
    },
  });

  const mcp = useMcpServer({
    name: "bakeoff",
    instructions:
      "Bakeoff runs coding agents on prompts, each in a fresh empty repository or on a base (a public git repository, or another run's files), and keeps what each built. start queues a run; craft queues Craft Anything on a request (rebuilding a web address, or from the request alone), and answer answers its questions; list and get read them; play makes a finished run's output an Alto app (a convert run). A runner waits for queued (wait_for_events), takes a run with claim, reports the agent's output with log, sends the repository's files with add_files, the agent's own session files with add_trace, a craft run's progress with progress and its check pictures with add_image, a convert or craft run's signed app with add_app, and ends the run with finish.",
    tools: {
      list: tool({
        description: "Every run, newest first, without output or files; and agents, the agents the file's runners run.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ runs: state.runs, agents: state.agents }),
      }),
      get: tool({
        description: "One run, with the parts include names: log (the agent's output), files (the repository's files at its end), commits, craft (a craft run's progress and cards) and trace (the agent's own session files, in pieces: a file's text is its pieces in order; often megabytes). Without include, all but trace. path answers files with only that file.",
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer" },
            include: { type: "array", items: { type: "string", enum: PARTS } },
            path: { type: "string", description: "One file of the repository, from its root." },
          },
          required: ["id"],
        },
        annotations: { readOnlyHint: true },
        execute: ({ id, include = PARTS.filter((p) => p !== "trace"), path }) => ({ run: runOf(id), ...file.runs.detail(id, path === undefined ? include : [...include, "files"], path) }),
      }),
      start: tool({
        description: `Queues a run: the agent (claude-code if none) gets exactly this prompt (up to ${LIMITS.prompt} characters) in an empty repository, or with base, in a repository whose first commit holds the base's files (a public git repository over https: url, then ref and path; or an ended run's: run), labeled test if it is one (${(Object.keys(TEST_NAMES) as Test[]).map((t) => `${t}: ${TEST_NAMES[t]}`).join("; ")}; given a test and no prompt, it runs ${(Object.keys(TESTS) as Test[]).map((t) => `${t}: ${TESTS[t].title}${TESTS[t].base ? ", from its base" : ", from an empty repository"}`).join("; ")}), on the model and effort asked for (${(Object.keys(AGENTS) as Agent[]).map((a) => `${AGENTS[a]}: ${Object.keys(MODELS[a]).join(", ")}, ${defaultModel(a)} if none; effort ${EFFORTS[a].levels.join(", ")}, ${EFFORTS[a].default} if none`).join(". ")}). A runner takes it only if it runs that agent: list's agents says which do. Answers its id.`,
        parameters: {
          type: "object",
          properties: {
            prompt: { type: "string" },
            agent: { type: "string", enum: Object.keys(AGENTS) },
            model: { type: "string", enum: [...new Set(Object.values(MODELS).flatMap(Object.keys))] },
            effort: { type: "string", enum: [...new Set(Object.values(EFFORTS).flatMap((e) => e.levels))] },
            base: BASE,
            test: { type: "string", enum: Object.keys(TEST_NAMES), description: "What the run tests: install, an agent taking the product's install path when the prompt names it; discover, whether it finds that path from a bare prompt." },
          },
        },
        execute: ({ prompt, agent, model, effort, base, test }, { caller }) => commands.as(caller).start(prompt, agent as Agent | undefined, model, effort, base as RunBase | undefined, test as Test | undefined),
      }),
      play: tool({
        description: "Makes a finished build run's output an app you can play (a convert or craft run made one already): queues a convert run, in which an agent turns the output into an Alto app and the runner packs and signs it. Answers the convert run's id; a run that has one already (not failed) answers that one.",
        parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
        execute: ({ id }, { caller }) => commands.as(caller).play(id),
      }),
      cancel: tool({
        description: "Stops a run: a queued one fails at once; a running one stops at its runner's next report (call again to fail it at once, if its runner has gone quiet). Answers the run.",
        parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
        execute: ({ id }, { caller }) => commands.as(caller).cancel(id),
      }),
      remove: tool({
        description: "Removes an ended run for good: its output, files, app and pictures. A build run's convert runs go with it.",
        parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
        annotations: { destructiveHint: true },
        execute: ({ id }, { caller }) => commands.as(caller).remove(id),
      }),
      craft: tool({
        description: `Queues a craft run: Craft Anything studies target (a web address; none: it builds from the request alone) and has Claude Code rebuild it from request. mode clean (the default, Clean room: only what a visitor sees) or deep (it reads the target's own code; only on: local). on local (the default, and for now the only place: a runner on the owner's computer). Answers its id; follow it with get, and answer its questions with answer.`,
        parameters: {
          type: "object",
          properties: {
            request: { type: "string" },
            target: { type: "string" },
            mode: { type: "string", enum: Object.keys(MODES) },
            on: { type: "string", enum: [...OFFERED] },
          },
          required: ["request"],
        },
        execute: ({ request, target, mode, on }, { caller }) => commands.as(caller).craft(request, target, mode as Mode | undefined, on as Place | undefined),
      }),
      answer: tool({
        description: "Answers a card a running craft run waits on (get's craft.cards, the open ones without an answer): a question with choice (one of its choices) or text (if it takes text), an approval with allow (and always, for the rest of the run's project).",
        parameters: {
          type: "object",
          properties: { id: { type: "integer" }, card: { type: "string" }, choice: { type: "string" }, text: { type: "string" }, allow: { type: "boolean" }, always: { type: "boolean" } },
          required: ["id", "card"],
        },
        execute: ({ id, card, ...answer }, { caller }) => commands.as(caller).answer(id, card, answer as Answer),
      }),
      claim: tool({
        description: "For a runner: takes the oldest queued run for one of its agents and kinds that runs where it does, now running there, or answers run: null. The runs this runner left running fail first.",
        parameters: {
          type: "object",
          properties: {
            runner: { type: "string", description: "This runner's name, the same at every start." },
            agents: { type: "array", items: { type: "string", enum: Object.keys(AGENTS) } },
            kinds: { type: "array", items: { type: "string", enum: [...KINDS_OF_RUN] }, description: "The kinds of run it runs: build (the default), base (a build run with base: it starts from that repository or run's files), convert (a run with from: make that run's output an Alto app) and craft (Craft Anything on a request)." },
            on: { type: "string", enum: Object.keys(PLACES), description: "Where it runs: local, a runner on the owner's computer, or cloud, Alto's." },
            ticket: { type: "string", description: "New for each claim, the same when it is sent again after a lost answer: the run that claim took comes back, not failed." },
          },
          required: ["runner", "agents"],
        },
        execute: ({ runner, agents, kinds, on, ticket }, { caller }) => commands.as(caller).claim(runner, agents as Agent[], kinds as Kind[] | undefined, on as Place | undefined, ticket as string | undefined),
      }),
      progress: tool({
        description: `For a runner, at each look at a running craft run: Craft Anything's status and its label, its step (${Object.keys(STEPS).join(", ")}), its note, the questions it waits on and its checks (each with the names of its pictures, sent with add_image). Answers the answers given to its cards since, to hand Craft Anything.`,
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer" },
            status: { type: "string" },
            label: { type: "string" },
            step: { type: "string", enum: Object.keys(STEPS) },
            note: { type: "string" },
            questions: {
              type: "array",
              items: {
                type: "object",
                properties: { id: { type: "string" }, kind: { type: "string", enum: ["question", "approval"] }, title: { type: "string" }, detail: { type: "string" }, choices: { type: "array", items: { type: "string" } }, text: { type: "boolean" } },
                required: ["id", "kind", "title", "choices", "text"],
              },
            },
            delivered: { type: "array", items: { type: "string" }, description: "The cards whose answers this runner handed Craft Anything. With it, an answer not among them comes back at every look until it is." },
            checks: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  round: { type: "integer" },
                  check: { type: "string" },
                  passed: { type: "boolean" },
                  similarity: { type: "number" },
                  note: { type: "string" },
                  images: { type: "array", items: { type: "string" } },
                  claims: { type: "array", items: { type: "object", properties: { title: { type: "string" }, passed: { type: "boolean" }, detail: { type: "string" } }, required: ["title", "passed"] } },
                },
                required: ["round", "check", "passed", "note", "images", "claims"],
              },
            },
          },
          required: ["id", "status", "label", "questions", "checks"],
        },
        execute: ({ id, delivered, ...report }, { caller }) => commands.as(caller).progress(id, report as Report, delivered),
      }),
      add_image: tool({
        description: `For a runner: a picture a running craft run's check took (.png, .jpg or .webp, up to ${CRAFT_LIMITS.image} bytes), base64 in parts of at most ${LIMITS.appPart} characters from part 0 (which replaces any before it).`,
        parameters: {
          type: "object",
          properties: { id: { type: "integer" }, name: { type: "string" }, part: { type: "integer" }, data: { type: "string" } },
          required: ["id", "name", "part", "data"],
        },
        execute: ({ id, name, part, data }, { caller }) => commands.as(caller).addImage(id, name, part, data),
      }),
      add_app: tool({
        description: `For a runner: a running convert or craft run's signed app bundle (.wbn), base64, in parts of at most ${LIMITS.appPart} characters, in order from part 0 (which replaces any before it). With the last part, app { name, did }.`,
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer" },
            part: { type: "integer" },
            data: { type: "string" },
            app: { type: "object", properties: { name: { type: "string" }, did: { type: "string" } }, required: ["name", "did"] },
          },
          required: ["id", "part", "data"],
        },
        execute: ({ id, part, data, app }, { caller }) => commands.as(caller).addApp(id, part, data, app as { name: string; did: string } | undefined),
      }),
      log: tool({
        description: `For a runner: appends the agent's output to a running run (each entry up to ${LIMITS.entry} characters), and with model, the model the agent says it runs on.`,
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer" },
            entries: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  kind: { type: "string", enum: [...KINDS] },
                  text: { type: "string", description: "What the agent said; a tool's name, a space and its main argument; what a tool answered; or a note." },
                  call: { type: "string", description: "The agent's id for a tool call, on the call and on its result." },
                  error: { type: "boolean", description: "On a result: the tool failed." },
                  title: { type: "string", description: "On a tool call: its own summary of itself, such as Bash's description." },
                },
                required: ["kind", "text"],
              },
            },
            model: { type: "string" },
            ticket: { type: "string", description: "New for each call, the same when it is sent again after a lost answer: the entries aren't added twice." },
            commit: { type: "string", description: "The commit of the run's base repository the runner fetched." },
            setup: { ...SETUP_RAN, description: "How each of the base's setup commands the runner ran ended: its exit status and its time in ms." },
          },
          required: ["id", "entries"],
        },
        execute: ({ id, entries, model, ticket, commit, setup }, { caller }) => commands.as(caller).log(id, entries as Omit<Entry, "at">[], model, ticket as string | undefined, commit as string | undefined, setup as SetupRan[] | undefined),
      }),
      add_files: tool({
        description: `For a runner: adds or replaces files of a running run's repository, and removes the paths in removed: while the agent works, its working tree so far; at its end, the repository at its last commit. A file has its text, or skipped (binary, or past ${LIMITS.fileText} characters). Send them in batches under 1 MB.`,
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer" },
            files: {
              type: "array",
              items: {
                type: "object",
                properties: { path: { type: "string" }, size: { type: "integer" }, lines: { type: "integer" }, text: { type: "string" }, skipped: { type: "string", enum: ["binary", "too-large"] }, oid: { type: "string", description: "Its git blob id." }, mode: { type: "string", enum: ["100755", "120000"], description: "An executable's or a link's git mode." } },
                required: ["path", "size", "lines"],
              },
            },
            removed: { type: "array", items: { type: "string" }, description: "Paths gone since the last send." },
          },
          required: ["id", "files"],
        },
        execute: ({ id, files, removed }, { caller }) => commands.as(caller).addFiles(id, files as File[], removed as string[] | undefined),
      }),
      add_trace: tool({
        description: `For a runner: the agent's own session files as they grow (Claude Code's, by their path under ~/.claude/projects; Antigravity's, under ~/.gemini/antigravity-cli). Each part is text at character at of its file: at is what the file holds so far, to append, or 0 to start the file over; a part the file has already is skipped. Each part up to ${LIMITS.traceChunk} characters, ${LIMITS.trace} for the agent's files together and ${LIMITS.traceRecord} for Bakeoff's record of the run's commands (paths under ${TRACE_RECORD}); send them in batches under 1 MB.`,
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer" },
            parts: { type: "array", items: { type: "object", properties: { path: { type: "string" }, at: { type: "integer" }, text: { type: "string" } }, required: ["path", "at", "text"] } },
          },
          required: ["id", "parts"],
        },
        execute: ({ id, parts }, { caller }) => commands.as(caller).addTrace(id, parts as TracePart[]),
      }),
      finish: tool({
        description: "For a runner: ends a running run, done or failed, with the repository's commits (the agent's, then the runner's of what was left uncommitted).",
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer" },
            status: { type: "string", enum: ["done", "failed"] },
            commits: { type: "array", items: { type: "object", properties: { sha: { type: "string" }, subject: { type: "string" }, by: { type: "string", enum: ["agent", "runner"] } }, required: ["sha", "subject", "by"] } },
            error: { type: "string" },
          },
          required: ["id", "status", "commits"],
        },
        execute: ({ id, status, commits, error }, { caller }) => commands.as(caller).finish(id, status as "done" | "failed", commits as Commit[], error),
      }),
      copy: tool({
        description: `For the file's owner, moving runs from another file of theirs (on another host, say): copies one ended run in as it was there, in pieces under 1 MB each. First { id, run, commits }, the run and its commits as get answers them there (its id, times, runner and app kept); then any number of { id, log } (entries with their at), { id, files }, { id, trace } (its pieces in order) and { id, app: { part, data } } (the app's bundle, base64 in parts of at most ${LIMITS.appPart} characters from part 0); then { id, end: true }. A run of that id here already is refused.`,
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer" },
            run: RUN,
            commits: { type: "array", items: { type: "object", properties: { sha: { type: "string" }, subject: { type: "string" }, by: { type: "string", enum: ["agent", "runner"] } }, required: ["sha", "subject", "by"] } },
            log: { type: "array", items: { type: "object", properties: { kind: { type: "string", enum: [...KINDS] }, text: { type: "string" }, at: { type: "integer" }, call: { type: "string" }, error: { type: "boolean" }, title: { type: "string" } }, required: ["kind", "text", "at"] } },
            files: { type: "array", items: { type: "object", properties: { path: { type: "string" }, size: { type: "integer" }, lines: { type: "integer" }, text: { type: "string" }, skipped: { type: "string", enum: ["binary", "too-large"] }, oid: { type: "string", description: "Its git blob id." }, mode: { type: "string", enum: ["100755", "120000"], description: "An executable's or a link's git mode." } }, required: ["path", "size", "lines"] } },
            trace: { type: "array", items: { type: "object", properties: { path: { type: "string" }, text: { type: "string" } }, required: ["path", "text"] } },
            app: { type: "object", properties: { part: { type: "integer" }, data: { type: "string" } }, required: ["part", "data"] },
            end: { type: "boolean" },
          },
          required: ["id"],
        },
        execute: ({ id, ...piece }, { caller }) => commands.as(caller).copy(id, piece as Piece),
      }),
    },
    events: { queued },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/** The file's Statewire host as one fetch handler: its state for the page at /sw, and its MCP server at /mcp. */
export const bakeoffHost = (file: BakeoffFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => BakeoffHost(file), env, sql);
