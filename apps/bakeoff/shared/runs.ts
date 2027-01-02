import type { Craft, Place, Progress } from "./craft.ts";

export const AGENTS = { "claude-code": "Claude Code", antigravity: "Antigravity" } as const;
export type Agent = keyof typeof AGENTS;
export const isAgent = (agent: unknown): agent is Agent => typeof agent === "string" && Object.hasOwn(AGENTS, agent);

/** The models a run can ask each agent for, by the name the agent takes (its --model), the first its default. */
export const MODELS: Record<Agent, Record<string, string>> = {
  "claude-code": { opus: "Opus", fable: "Fable", sonnet: "Sonnet", haiku: "Haiku" },
  // agy 1.5's models (agy models), by family: its --effort picks the level.
  antigravity: { "gemini-4-neon": "Gemini 4 Neon", "gemini-4-carbon": "Gemini 4 Carbon", "gemini-4-hydrogen": "Gemini 4 Hydrogen", "claude-opus-5-5": "Claude Opus 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5" },
};
export const defaultModel = (agent: Agent) => Object.keys(MODELS[agent])[0]!;
export const isModel = (agent: Agent, model: unknown): model is string => typeof model === "string" && Object.hasOwn(MODELS[agent], model);

/** The effort levels each agent takes (its --effort), and the one it uses when none is asked for. */
export const EFFORTS: Record<Agent, { levels: readonly string[]; default: string }> = {
  // Claude Code 2.1's --effort; Opus, Sonnet and Haiku 5.5 default to medium (code.claude.com/docs/en/model-config).
  "claude-code": { levels: ["low", "medium", "high", "xhigh", "max"], default: "medium" },
  // agy's --effort: the levels every one of its model families has.
  antigravity: { levels: ["low", "medium", "high"], default: "medium" },
};
export const isEffort = (agent: Agent, effort: unknown): effort is string => typeof effort === "string" && EFFORTS[agent].levels.includes(effort);

export type Status = "queued" | "running" | "done" | "failed";

/**
 * What a run does: build, an agent on a prompt in an empty repository; base, the same from a base's files (RunBase); convert, an agent that makes another run's
 * output an Alto app (the run's Play), which the runner then packs and signs with a key made for it alone; or craft,
 * Craft Anything rebuilding a target (craft.ts), whose app the runner packs and signs the same way.
 */
export const KINDS_OF_RUN = ["build", "base", "convert", "craft"] as const;
export type Kind = (typeof KINDS_OF_RUN)[number];

/**
 * What a build run starts from instead of an empty repository: a git repository at an https URL, at `ref` (its default
 * branch if none), only its folder `path` if given, with `commit` the commit the runner fetched, once it has; or the
 * files of run `run`, which ended. Either way the repository's first commit holds them, and the agent starts there.
 * `setup`: shell commands the runner runs in the files before the agent starts (`npm install`), in the run's sandbox;
 * without it, those the base's own bakeoff.json names ({ "setup": [...] }), if it has one. What they change goes into
 * that first commit, so none of it is the agent's. `ran`: how each one it ran ended, its exit status and its time.
 */
export type RunBase = ({ url: string; ref?: string; path?: string; commit?: string } | { run: number }) & { setup?: string[]; ran?: SetupRan[] };
/** One setup command the runner ran (RunBase.ran): it stops at the first that fails. */
export interface SetupRan {
  command: string;
  exit: number;
  ms: number;
}

/**
 * What a build run tests: install, an agent setting a product up the way its docs say, from a base app and a prompt
 * that names the setup command and the model provider; discover, the bare prompt in an empty repository, which shows
 * whether an agent finds that path alone (Run 65: Claude Code's own claude-api skill took over and it never did).
 */
export type Test = "install" | "discover";
export const TEST_NAMES: Record<Test, string> = { install: "Install path", discover: "Discoverability" };
export const isTest = (test: unknown): test is Test => typeof test === "string" && Object.hasOwn(TEST_NAMES, test);

/**
 * The assistant-ui chat test of each kind: its prompt and base. install starts from Run 68, create-next-app 16.5.1's
 * app (TypeScript, Tailwind, the App Router, src/ and the @/* alias; its favicon dropped), with its dependencies
 * installed: the app `npx assistant-ui@latest init` expects. Its prompt names the path the docs give agents (setup, with
 * --unattended since nobody answers; init and add stop a coding agent outside a setup session) and OpenAI, the docs'
 * default provider: a prompt that leaves the provider out, or names Anthropic, hands Claude Code's claude-api skill
 * the chat. Runs have no model API key (a run's only credential is its agent's), so the chat is done when it builds.
 */
export const TESTS: Record<Test, { title: string; prompt: string; base?: RunBase }> = {
  install: {
    title: "assistant-ui chat, install path",
    prompt: `Build me a small chat with assistant-ui in this Next.js app.

Set assistant-ui up the way its docs say: run \`npx assistant-ui@latest setup --unattended\` and follow what it prints. Nobody will answer its questions, so decide them yourself. Use its prestyled chat components, and OpenAI as the model provider, through the AI SDK with OPENAI_API_KEY.

There's no API key here, so don't wait for one or call a model: the chat is done when \`pnpm build\` passes. Commit your work.`,
    base: { run: 68, setup: ["pnpm install --frozen-lockfile"] },
  },
  discover: { title: "assistant-ui chat, discoverability", prompt: "build me a small chat with assistant-ui" },
};

/** The app a convert or craft run made: its name, its DID (a did:key of its own) and its bundle's size. Its bundle is the blob appKey(run). */
export interface App {
  name: string;
  did: string;
  size: number;
}

/** A run as the list shows it. */
export interface Run {
  id: number;
  prompt: string;
  agent: Agent;
  /** The model asked for (MODELS), then the one the agent says it runs, once it starts. Runs before build 3 have none. */
  model?: string;
  /** The effort level asked for (EFFORTS). Runs before build 5 have none. */
  effort?: string;
  status: Status;
  /** When it was queued, started and ended (ms). */
  created: number;
  started?: number;
  finished?: number;
  /** The runner that took it (its name). */
  runner?: string;
  /** Why it failed, in the runner's words. */
  error?: string;
  /** Its files and their lines, once it ended. */
  files: number;
  lines: number;
  /** A convert run: the run whose output it makes an app (absent: a build run). */
  from?: number;
  /** A convert or craft run's app, once the runner has packed and signed it. */
  app?: App;
  /** A craft run's job (absent: a build or convert run). */
  craft?: Craft;
  /** What a build run started from (absent: an empty repository). */
  base?: RunBase;
  /** The test a build run is (absent: none). */
  test?: Test;
  /** Where it runs; absent: on a runner of the owner's. */
  on?: Place;
  /** A run copied in from another file that hasn't all arrived yet (an interrupted copy): not finished here. */
  copying?: true;
  /** A running run someone stopped: its runner stops it at its next log or progress call. */
  stopping?: true;
}

/** The run whose files a run started from: a convert run's, or a build run's base run; none for any other. */
export const seedOf = (run: Run): number | undefined => run.from ?? (run.base && "run" in run.base ? run.base.run : undefined);

/**
 * One piece of the agent's output: what it said, a tool it called (its name, then its main argument), what the tool
 * answered, or the runner's own note. A call and its result share `call`, the agent's id for the call; a result the
 * tool failed with has `error`. Runs from before build 3 have calls without ids or results.
 */
export interface Entry {
  kind: "text" | "tool" | "result" | "note";
  text: string;
  at: number;
  call?: string;
  error?: true;
  /** A tool call's own summary of itself, when it gives one (Claude Code's Bash and Task take a description). */
  title?: string;
}
export const KINDS: readonly Entry["kind"][] = ["text", "tool", "result", "note"];

/**
 * A file of the run's repository: at its end, or while it runs, in the working tree so far. `text` is absent for a
 * binary file or one too large to keep.
 */
export interface File {
  path: string;
  size: number;
  lines: number;
  text?: string;
  skipped?: "binary" | "too-large";
  /** Its git blob id: what tells two files kept without their text apart. Files sent before it have none. */
  oid?: string;
  /** Its git mode when not a plain file's: an executable (100755), or a link (120000) whose text is its target. */
  mode?: "100755" | "120000";
}

/** A commit the run's repository has: the agent's own, then the runner's of what it left uncommitted. */
export interface Commit {
  sha: string;
  subject: string;
  by: "agent" | "runner";
}

/**
 * A piece of one of the trace's files, by its path in the agent's own store (relative to ~/.claude/projects for Claude
 * Code, to ~/.gemini/antigravity-cli for Antigravity: where @assistant-ui/trajectory's converters read it from). A file's text is
 * its pieces in order.
 */
export interface TraceChunk {
  path: string;
  text: string;
}

/** A piece of a trace file as the runner sends it (add_trace): `text` at character `at` of the file (0: it starts over). */
export type TracePart = TraceChunk & { at: number };

/**
 * Where in the trace Bakeoff's own record of a run's shell commands is (runner/commands.bash: bakeoff/commands.jsonl
 * and bakeoff/out/), beside the agent's files. It has a room of its own (LIMITS.traceRecord), so it never takes the
 * agent's.
 */
export const TRACE_RECORD = "bakeoff/";

/** The converter (@assistant-ui/trajectory's converters) that reads each agent's trace. */
export const TRACE_CONVERTER: Record<Agent, string> = { "claude-code": "claude-code", antigravity: "antigravity-cli" };

/** The protocol a run's index document is keyed under: Statewire's default, the one the page attaches with. */
export const DETAIL_PROTOCOL = "default";

/** The page follows metadata alone. The first sequence number of each trace file changes on restart. */
export interface RunIndex extends Pick<Detail, "commits" | "craft"> {
  prompt: string;
  samePrompt: number[];
  log: number;
  files: (Omit<File, "text"> & { revision?: number })[];
  trace: { path: string; length: number; start: number }[];
}

export const KEPT = 4;
export const FILE_BATCH = 100;
export type ReadFrom = { at: number; path?: string; paths?: string[] };
export type ReadPart = "log" | "files" | "trace";
export type Page =
  | { part: "log"; entries: Entry[]; next: number }
  | { part: "trace"; start: number; text: string; next: number }
  | { part: "files"; files: { path: string; version: string | number; text: string }[]; /** Within the last file, zero when complete. */ next: number };

/** What a run's page shows beside its row: the output, the files, the commits and the trace; and a craft run's progress. */
export interface Detail {
  log: Entry[];
  files: File[];
  commits: Commit[];
  trace: TraceChunk[];
  craft?: Progress;
}

/** A Detail's parts, as get's include names them. */
export const PARTS = ["log", "files", "commits", "trace", "craft"] as const satisfies readonly (keyof Detail)[];
export type Part = (typeof PARTS)[number];

/** What a run may hold. A runner cuts to these before it sends, and the file refuses past them. */
export const LIMITS = {
  prompt: 20_000,
  entry: 8_000,
  /** A tool call's id. */
  call: 100,
  /** A tool call's title. */
  title: 300,
  entries: 5_000,
  files: 2_000,
  path: 1_000,
  fileText: 512 * 1024,
  /** All of a run's file texts together, in characters. */
  runText: 6 * 1024 * 1024,
  commits: 200,
  subject: 300,
  error: 2_000,
  /** A convert run's bundle, in bytes: the Alto cloud's own cap on a bundle. */
  app: 32 * 1024 * 1024,
  /** A part of it, base64, under the 1 MB request cap. */
  appPart: 700 * 1024,
  /** A base's setup commands, and each one's characters. */
  setup: 10,
  setupCommand: 2_000,
  /** All of a run's trace together, in characters, and one piece of it: under the 1 MB request cap. */
  trace: 32 * 1024 * 1024,
  traceChunk: 700 * 1024,
  /** Bakeoff's record of the run's shell commands (TRACE_RECORD), in characters: apart from the agent's files' room. */
  traceRecord: 4 * 1024 * 1024,
  /**
   * Runs one person may have queued at once, and runs a file may have queued or running at once: each spends the
   * runner's money. Finished runs don't count, so a file never fills up for good.
   */
  queued: 10,
  runs: 100,
} as const;
