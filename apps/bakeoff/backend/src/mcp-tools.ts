import { tool, type StatewireMcp } from "statewire/mcp";
import type { McpCommands } from "../../../shared/mcp";
import { CRAFT_LIMITS, MODES, OFFERED, PLACES, STEPS, type Answer, type Mode, type Place, type Report } from "../../shared/craft";
import { AGENTS, EFFORTS, KINDS, KINDS_OF_RUN, LIMITS, MODELS, PARTS, TESTS, TEST_NAMES, TRACE_RECORD, defaultModel, type Agent, type Commit, type Entry, type File, type Kind, type Run, type RunBase, type SetupRan, type Test, type TracePart } from "../../shared/runs";
import type { BakeoffFile, Commands, Piece, State } from "./host";
import { reject } from "./ingest";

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
  additionalProperties: false,
} as const;

/** What a runner, or another file through one, sends may say more than this app knows: it can be the newer of the two.
 *  Only for reported data, never for a tool's filters: an unknown filter is refused, or its caller takes every run for the answer. */
const SENT = { additionalProperties: true } as const;

const SETUP_RAN = { type: "array", items: { type: "object", ...SENT, properties: { command: { type: "string" }, exit: { type: "integer" }, ms: { type: "integer" } } } } as const;
export const RUN = {
  type: "object",
  ...SENT,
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
    app: { type: "object", ...SENT, properties: { name: { type: "string" }, did: { type: "string" }, size: { type: "integer" } } },
    craft: { type: "object", ...SENT, properties: { target: { type: "string" }, mode: { type: "string", enum: Object.keys(MODES) } } },
    on: { type: "string", enum: Object.keys(PLACES) },
    base: { ...BASE, ...SENT, properties: { ...BASE.properties, commit: { type: "string" }, ran: SETUP_RAN } },
    test: { type: "string", enum: Object.keys(TEST_NAMES) },
  },
  required: ["id", "prompt", "agent", "status", "created", "files", "lines"],
} as const;

export const MCP_INSTRUCTIONS =
  "Bakeoff runs coding agents on prompts, each in a fresh empty repository or on a base (a public git repository, or another run's files), and keeps what each built. start queues a run; craft queues Craft Anything on a request (rebuilding a web address, or from the request alone), and answer answers its questions; list and get read them; play makes a finished run's output an Alto app (a convert run). A runner waits for queued (wait_for_events), takes a run with claim, reports the agent's output with log, sends the repository's files with add_files, the agent's own session files with add_trace, a craft run's progress with progress and its check pictures with add_image, a convert or craft run's signed app with add_app, and ends the run with finish.";

interface BakeoffMcpDeps {
  state: State;
  file: BakeoffFile;
  runOf: (id: unknown) => Run;
  commands: McpCommands<Commands, Exclude<keyof Commands, "open" | "read">>;
}

export const bakeoffMcpTools = ({ state, file, runOf, commands }: BakeoffMcpDeps) =>
  ({
  list: tool({
    description: "Every run, newest first, without output or files; and agents, the agents the file's runners run.",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    execute: () => ({ runs: file.runs.all(), agents: state.agents }),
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
    execute: ({ id, include = PARTS.filter((p) => p !== "trace"), path }) => {
      const run = runOf(id);
      const detail = file.runs.detail(id, path === undefined ? include : [...include, "files"], path);
      if (path !== undefined && !detail.files?.length) {
        const { paths, of } = file.runs.paths(id, path.split("/").at(-1)!, 50);
        reject(`Run ${id} has no file at ${path}. ${of ? `It has ${paths.join(", ")}${of > paths.length ? `, and ${of - paths.length} more` : ""}.` : "It has no files."}`, "not-found");
      }
      return { run, ...detail };
    },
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
      additionalProperties: false,
    },
    execute: ({ prompt, agent, model, effort, base, test }, { caller }) => commands.as(caller).start(prompt, agent as Agent | undefined, model, effort, base as RunBase | undefined, test as Test | undefined),
  }),
  play: tool({
    description: "Makes a finished build run's output an app you can play (a convert or craft run made one already): queues a convert run, in which an agent turns the output into an Alto app and the runner packs and signs it. Answers the convert run's id; a run that has one already (not failed) answers that one.",
    parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"], additionalProperties: false },
    execute: ({ id }, { caller }) => commands.as(caller).play(id),
  }),
  cancel: tool({
    description: "Stops a run: a queued one fails at once; a running one stops at its runner's next report (call again to fail it at once, if its runner has gone quiet). Answers the run.",
    parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"], additionalProperties: false },
    execute: ({ id }, { caller }) => commands.as(caller).cancel(id),
  }),
  remove: tool({
    description: "Removes an ended run for good: its output, files, app and pictures. A build run's convert runs go with it.",
    parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"], additionalProperties: false },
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
      additionalProperties: false,
    },
    execute: ({ request, target, mode, on }, { caller }) => commands.as(caller).craft(request, target, mode as Mode | undefined, on as Place | undefined),
  }),
  answer: tool({
    description: "Answers a card a running craft run waits on (get's craft.cards, the open ones without an answer): a question with choice (one of its choices) or text (if it takes text), an approval with allow (and always, for the rest of the run's project).",
    parameters: {
      type: "object",
      properties: { id: { type: "integer" }, card: { type: "string" }, choice: { type: "string" }, text: { type: "string" }, allow: { type: "boolean" }, always: { type: "boolean" } },
      required: ["id", "card"],
      additionalProperties: false,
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
      ...SENT,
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
            ...SENT,
            properties: { id: { type: "string" }, kind: { type: "string", enum: ["question", "approval"] }, title: { type: "string" }, detail: { type: "string" }, choices: { type: "array", items: { type: "string" } }, text: { type: "boolean" } },
            required: ["id", "kind", "title", "choices", "text"],
          },
        },
        delivered: { type: "array", items: { type: "string" }, description: "The cards whose answers this runner handed Craft Anything. With it, an answer not among them comes back at every look until it is." },
        checks: {
          type: "array",
          items: {
            type: "object",
            ...SENT,
            properties: {
              round: { type: "integer" },
              check: { type: "string" },
              passed: { type: "boolean" },
              similarity: { type: "number" },
              note: { type: "string" },
              images: { type: "array", items: { type: "string" } },
              claims: { type: "array", items: { type: "object", ...SENT, properties: { title: { type: "string" }, passed: { type: "boolean" }, detail: { type: "string" } }, required: ["title", "passed"] } },
            },
            required: ["round", "check", "passed", "note", "images", "claims"],
          },
        },
      },
      required: ["id", "status", "label", "questions", "checks"],
      ...SENT,
    },
    execute: ({ id, delivered, ...report }, { caller }) => commands.as(caller).progress(id, report as Report, delivered),
  }),
  add_image: tool({
    description: `For a runner: a picture a running craft run's check took (.png, .jpg or .webp, up to ${CRAFT_LIMITS.image} bytes), base64 in parts of at most ${LIMITS.appPart} characters from part 0 (which replaces any before it).`,
    parameters: {
      type: "object",
      properties: { id: { type: "integer" }, name: { type: "string" }, part: { type: "integer" }, data: { type: "string" } },
      required: ["id", "name", "part", "data"],
      ...SENT,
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
        app: { type: "object", ...SENT, properties: { name: { type: "string" }, did: { type: "string" } }, required: ["name", "did"] },
      },
      required: ["id", "part", "data"],
      ...SENT,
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
            ...SENT,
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
        ref: { type: "string", description: "With commit, where the base's ref isn't the one asked for: a branch with a / in it, read from a link as a ref and a folder." },
        path: { type: "string", description: "With ref: the folder that is left of the one asked for." },
        setup: { ...SETUP_RAN, description: "How each of the base's setup commands the runner ran ended: its exit status and its time in ms." },
      },
      required: ["id", "entries"],
      ...SENT,
    },
    execute: ({ id, entries, model, ticket, commit, setup, ref, path }, { caller }) => commands.as(caller).log(id, entries as Omit<Entry, "at">[], model, ticket as string | undefined, commit as string | undefined, setup as SetupRan[] | undefined, ref as string | undefined, path as string | undefined),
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
            ...SENT,
            properties: { path: { type: "string" }, size: { type: "integer" }, lines: { type: "integer" }, text: { type: "string" }, skipped: { type: "string", enum: ["binary", "too-large"] }, oid: { type: "string", description: "Its git blob id." }, mode: { type: "string", enum: ["100755", "120000"], description: "An executable's or a link's git mode." } },
            required: ["path", "size", "lines"],
          },
        },
        removed: { type: "array", items: { type: "string" }, description: "Paths gone since the last send." },
      },
      required: ["id", "files"],
      ...SENT,
    },
    execute: ({ id, files, removed }, { caller }) => commands.as(caller).addFiles(id, files as File[], removed as string[] | undefined),
  }),
  add_trace: tool({
    description: `For a runner: the agent's own session files as they grow (Claude Code's, by their path under ~/.claude/projects; Antigravity's, under ~/.gemini/antigravity-cli). Each part is text at character at of its file: at is what the file holds so far, to append, or 0 to start the file over; a part the file has already is skipped. Each part up to ${LIMITS.traceChunk} characters, ${LIMITS.trace} for the agent's files together and ${LIMITS.traceRecord} for Bakeoff's record of the run's commands (paths under ${TRACE_RECORD}); send them in batches under 1 MB.`,
    parameters: {
      type: "object",
      properties: {
        id: { type: "integer" },
        parts: { type: "array", items: { type: "object", ...SENT, properties: { path: { type: "string" }, at: { type: "integer" }, text: { type: "string" } }, required: ["path", "at", "text"] } },
      },
      required: ["id", "parts"],
      ...SENT,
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
        commits: { type: "array", items: { type: "object", ...SENT, properties: { sha: { type: "string" }, subject: { type: "string" }, by: { type: "string", enum: ["agent", "runner"] } }, required: ["sha", "subject", "by"] } },
        error: { type: "string" },
        ticket: { type: "string", description: "New for each finish, the same when it is sent again after a lost answer: the same end comes back." },
      },
      required: ["id", "status", "commits"],
      ...SENT,
    },
    execute: ({ id, status, commits, error, ticket }, { caller }) => commands.as(caller).finish(id, status as "done" | "failed", commits as Commit[], error, ticket as string | undefined),
  }),
  copy: tool({
    description: `For the file's owner, moving runs from another file of theirs (on another host, say): copies one ended run in as it was there, in pieces under 1 MB each. First { id, run, commits }, the run and its commits as get answers them there (its id, times, runner and app kept); then any number of { id, log } (entries with their at), { id, files }, { id, trace } (its pieces in order) and { id, app: { part, data } } (the app's bundle, base64 in parts of at most ${LIMITS.appPart} characters from part 0); then { id, end: true }. A run of that id here already is refused.`,
    parameters: {
      type: "object",
      properties: {
        id: { type: "integer" },
        run: RUN,
        commits: { type: "array", items: { type: "object", ...SENT, properties: { sha: { type: "string" }, subject: { type: "string" }, by: { type: "string", enum: ["agent", "runner"] } }, required: ["sha", "subject", "by"] } },
        log: { type: "array", items: { type: "object", ...SENT, properties: { kind: { type: "string", enum: [...KINDS] }, text: { type: "string" }, at: { type: "integer" }, call: { type: "string" }, error: { type: "boolean" }, title: { type: "string" } }, required: ["kind", "text", "at"] } },
        files: { type: "array", items: { type: "object", ...SENT, properties: { path: { type: "string" }, size: { type: "integer" }, lines: { type: "integer" }, text: { type: "string" }, skipped: { type: "string", enum: ["binary", "too-large"] }, oid: { type: "string", description: "Its git blob id." }, mode: { type: "string", enum: ["100755", "120000"], description: "An executable's or a link's git mode." } }, required: ["path", "size", "lines"] } },
        trace: { type: "array", items: { type: "object", ...SENT, properties: { path: { type: "string" }, text: { type: "string" } }, required: ["path", "text"] } },
        app: { type: "object", ...SENT, properties: { part: { type: "integer" }, data: { type: "string" } }, required: ["part", "data"] },
        end: { type: "boolean" },
        ticket: { type: "string", description: "With log, trace or end: new for each call, the same when it is sent again after a lost answer, so nothing is added twice." },
      },
      required: ["id"],
      ...SENT,
    },
    execute: ({ id, ...piece }, { caller }) => commands.as(caller).copy(id, piece as Piece),
  }),
}) satisfies StatewireMcp.Tools;
