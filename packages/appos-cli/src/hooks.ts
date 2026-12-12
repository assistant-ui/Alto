// A copy of assistant-ui/board packages/cli/src/hooks.ts at aa5bfb454d379ebe66a8223060b6eff14f273153: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * `board hook <Event>`: what the Claude Code, Codex and Antigravity plugins' hooks call, with the hook's JSON on stdin. One call per
 * hook. A hook never fails its harness: every error is swallowed and the exit code is 0, with two deliberate exceptions:
 * `Stop` answers a block decision while outcomes on the agent's tasks are unhandled, and `Wake` exits 2 with the
 * board's events on stderr (that is how an `asyncRewake` hook wakes an idle Claude Code session).
 *
 * The plugins call it through pluginHook: a session that hasn't joined (join.ts, AUI-489) is dormant, and every hook
 * does nothing for it (its SessionStart only notes, on this machine, that the plugin runs there). Everything below is a
 * joined session's: `board connect`, the plugin's skill, `board agent`, a named agent, a standing agent's folder.
 *
 * - SessionStart: registers the session as an agent on every attached board; prints the guide and any adoption offers
 *   as context (again after a compact). The agent's open tasks come as its stream's first events (stream.ts `open`);
 *   a session with no stream (the Codex plugin's) has them listed here. Every word of it is the boards' (AUI-443: GET
 *   prompts, apps/board/src/prompts.ts), joined across them (prompts.ts joinParts), and so are the other hooks' words,
 *   kept in the session's state from its start (textsOf); a board that doesn't answer leaves this CLI's own copy of the
 *   guide (prompts.ts GUIDE).
 * - UserPromptSubmit, PostToolUse: a board attached after the session started (`board attach` as the last step of a
 *   setup) registers it there too, as its start would have (unregistered; AUI-436); a prompt carries that start's guide.
 * - SessionStart, for a new session agent: a random friendly name, icon and colour, apart from its owner's other agents
 *   (names.ts, AUI-447), kept in its state for every board.
 * - SessionEnd: its goodbye, `agent.gone` (reason `exit`) on its boards and its owner's workspace: it disconnects at once
 *   (presence.ts). `board agent` says it too once Claude Code exits, for an end this hook didn't see; a crash is found by
 *   its stream closing. After `board leave` (`leftAt`) every hook but SessionStart and SessionEnd does nothing.
 * - PreToolUse (Agent), SubagentStart, PostToolUse (Agent), SubagentStop: every sub-agent of a running agent is
 *   accounted for, a run on a task of an attached board (any board: LIFE-n, AUI-n). The plugin owns this; the board's
 *   Bosun doesn't check it. A sub-agent's run goes on the step its brief is for (launchTask); a brief that names no task
 *   puts it on its launcher's task (the sub-agent or session that launched it has a run there). A named agent (a
 *   standing one, like a coordinator) launches nothing that is no task's: a launch that names no task and has none to
 *   take from its launcher, or names one its board doesn't have or closed, is refused before it starts, with how to name
 *   one (accountedOf). A sub-agent binds only to its own launch, by the launching call's id, however many start at
 *   once (AUI-543): the call's answer names the agent it started (PostToolUse, at once for a background launch), and the
 *   sub-agent's `.meta.json` names its call (`toolUseId`). Claude Code writes that file only after SubagentStart, so the
 *   first of the sub-agent's own hooks that can read it binds it (bindOwn: its first tool call). Nothing is matched by
 *   order or type. Claude Code fires SubagentStart again each time it resumes a sub-agent, and that one gets back the
 *   runs its last stop ended (on a task still In progress). A launch for a finished task (in Final review or
 *   Completed) never reopens it: it leaves a note there in place of a step and a run (bindRun, AUI-714).
 *   A sub-agent launched by an agent that has a run on the same task (a builder's Explore) is that run's work, not a
 *   run of its own (AUI-719): it opens none, its tool calls beat its launcher's run, and a launch of its own that names
 *   no task takes that run's. So one agent's work on a task is one run, and `board run beat KEY` needs no --run for it.
 *   A SubagentStop while the sub-agent's own background work still runs (it ended its turn to wait on it) keeps the run
 *   going; the run ends at a stop with none left (./background.ts).
 * - UserPromptSubmit with a "Card: KEY" line (or "Board card: KEY"): the session's own run on that task, until the
 *   session ends (or a prompt names another card). A prompt that only mentions a key binds nothing.
 * - PostToolUse (any tool), UserPromptSubmit: a heartbeat, at most one a minute; and the run's (`run.beat`) of the
 *   sub-agent the tool ran in (Claude Code's `agent_id`), else the session's own, at most one in RUN_BEAT_EVERY_MS per
 *   run; a sub-agent's runs bound by hand under its id too (looked up every RUN_SCAN_EVERY_MS). A run that stops
 *   beating (its harness crashed) is flagged by the board after 30 minutes of silence.
 * - Stop: `agent.idle`. For a session that hears the board only as its turns end (the Codex plugin), its new events
 *   (its boards' and its owner's workspace's) held as the stop's reason, read as its own agent, unless a stream of its
 *   own runs (`board codex`'s, listening.ts).
 * - Events reach a Claude Code session only through the plugin's monitor (`board stream`, for the session's whole life).
 *   No hook tells an agent to start or restart a stream: a harness that doesn't run plugin monitors (T3 Code) gets no
 *   events while idle (README, "How events reach a session").
 * - Notification, PermissionRequest: presence "waiting on you".
 */
import { readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { HOLDS, holdText, inboxOf, stoppedWith } from "./agent-inbox.ts";
import { flag, type Args } from "./args.ts";
import { attached, type Attached } from "./boards.ts";
import { BoardClient, Refused, retryWritesUntil } from "./client.ts";
import { antigravityHearing, antigravityOutput, boardHookOf, type AgyHookInput } from "./antigravity.ts";
import { agentMeta, agentTranscript, waitingOn } from "./background.ts";
import { configDir, dropSessionState, position, saveCwdSession, saveSessionState, sessionState, type SessionState } from "./config.ts";
import { connectStart, joinListening, joinReminder } from "./connect.ts";
import { autoJoin, dropPlugin, joinSkill, joinedOf, markJoined, namedByEnv, namedFor, pluginMonitor, pluginOf, pruneMarks, saveNamed, savePlugin, startedIn } from "./join.ts";
import { appos } from "./edition.ts";
import { envHarness, envSession } from "./identity.ts";
import { INBOX_LANE, inboxClient } from "./inbox.ts";
import { TASK_KEYS_IN_TEXT, type Agent, type DocumentResponse, type Harness, type Task } from "./protocol.ts";
import { HOOKS, NO_BOARD, OUTCOME, OWNER_WORDS_LINE, fill, hookTexts, startOf, unhandled, type HookTexts, type Served, type Wake } from "./prompts.ts";
import { pluginKey, streamAlive } from "./listening.ts";
import { pickLook, type Look } from "./names.ts";
import { goodbye, lapse } from "./presence.ts";
import { lines, newEvents } from "./stream.ts";
import { UNVERIFIED_ANSWER, clip, stepText, word } from "./text.ts";
import { approvalReason, checkAnswer, checking, inPerson, isYes, unverified } from "./trust.ts";

export type HookInput = {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  source?: string;
  reason?: string;
  tool_name?: string;
  tool_input?: { prompt?: string; description?: string; subagent_type?: string };
  tool_response?: unknown;
  tool_use_id?: string;
  transcript_path?: string;
  agent_id?: string;
  agent_type?: string;
  agent_transcript_path?: string;
  last_assistant_message?: string;
  prompt?: string;
  stop_hook_active?: boolean;
  notification_type?: string;
};

/** A run to start: its task, its line, the agent that launched it, and the launching call (none for a session's own run). */
type Launch = { board: string; key: string; summary: string; parent?: string; toolUseId?: string; steps?: number[] };
/** A launch (its PreToolUse) whose sub-agent isn't bound yet, by its call: it waits until bound, answered or PENDING_MS old. */
type Pending = Launch & { toolUseId: string; at: number };
/** `noted`: the task was finished when it started (bindRun): a note on it, no run to beat or end. */
type RunRef = { board: string; key: string; summary?: string; parent?: string; noted?: true };
type HookState = SessionState & {
  pending?: Pending[];
  runs?: Record<string, RunRef[]>;
  /** The runs each sub-agent's last stop ended (by agent, the newest ENDED_MAX): a resume binds them again. */
  ended?: Record<string, RunRef[]>;
  runBeats?: Record<string, number>;
  seen?: string[];
  /** The sub-agents that work within another agent's run on their task, by id: the agent whose run it is (AUI-719). */
  within?: Record<string, string>;
  /** Runs bound by hand (`board run start --run <id>`) to the sub-agents this session started, by agent, as last looked. */
  handRuns?: { at: number; runs: Record<string, RunRef[]> };
  /** How its events reach it, as its SessionStart said. */
  wake?: Wake;
  /** The boards attached here when it registered (tried, at its start or since): one attached later is `unregistered`. */
  boards?: string[];
  /** What the hooks say, as its boards served it (at its start, or when a hook first needed it): kept for the session. */
  prompts?: HookTexts;
  /** The Stop hook's holds in a row with nothing handled (the appOS CLI's, agent-inbox.ts), and the items they held for. */
  holds?: { n: number; ids: string[] };
};

/** How many sub-agent ids a session remembers having started (a resumed one is never taken for a new launch). */
const SEEN_MAX = 500;
const seenNow = (state: HookState, id: string): HookState => ({ ...state, seen: [...(state.seen ?? []).filter((s) => s !== id), id].slice(-SEEN_MAX) });
/** How many stopped sub-agents' ended runs a session remembers for a resume. */
const ENDED_MAX = 200;

const BEAT_EVERY_MS = 60_000;
/** How long a launch waits for its sub-agent to be bound. */
const PENDING_MS = 10 * 60_000;
/** How often a live run beats at most (the board flags a run silent for 30 minutes). */
export const RUN_BEAT_EVERY_MS = 2 * 60_000;
/** How often a session looks on its boards for runs bound by hand to the sub-agents it started. */
export const RUN_SCAN_EVERY_MS = 5 * 60_000;
const BUDGET_MS: Record<string, number> = { SessionEnd: 1300, SessionStart: 8000 };
/** How long before its budget ends a hook's writes stop being tried again (a quarter of a short budget). */
const WRITES_MARGIN_MS = 1000;

export { namedByEnv, namedFor, saveNamed };

/**
 * The one task a sub-agent's launch is for: the description's "(KEY)" suffix; else a "Card: KEY" or "Task: KEY" label
 * in the brief; else the only key the brief names. Several keys with none marked: none.
 */
export function taskOfLaunch(prompt: string | undefined, description: string | undefined, prefixes: string[]): string | undefined {
  if (!prefixes.length) return undefined;
  const known = (key: string | undefined) => (key && prefixes.includes(key.toUpperCase().split("-")[0]!) ? key.toUpperCase() : undefined);
  const suffix = known(/\(([A-Za-z][A-Za-z0-9]{1,9}-\d+)\)\s*$/.exec(description ?? "")?.[1]);
  if (suffix) return suffix;
  const text = prompt ?? "";
  const marked = known(/\b(?:card|task)[*_]*\s*:[*_]*\s*([A-Za-z][A-Za-z0-9]{1,9}-\d+)/i.exec(text)?.[1]);
  if (marked) return marked;
  const all = [...new Set((`${description ?? ""} ${text}`.match(TASK_KEYS_IN_TEXT) ?? []).map((k) => known(k)).filter((k) => k !== undefined))];
  return all.length === 1 ? all[0] : undefined;
}

/**
 * The task a session's prompt puts it on: a line that starts "Card: KEY" or "Board card: KEY" (a heading, a bullet or
 * bold around it is fine), with KEY on an attached board. Anything else, a key merely mentioned included: none.
 */
export function taskOfPrompt(prompt: string | undefined, prefixes: string[]): string | undefined {
  const key = /^[\s>#*_-]*(?:board\s+)?card[*_]*\s*:[*_]*\s*([A-Za-z][A-Za-z0-9]{1,9}-\d+)\b/im.exec(prompt ?? "")?.[1]?.toUpperCase();
  return key && prefixes.includes(key.split("-")[0]!) ? key : undefined;
}

/**
 * What a sub-agent's launch is for: the task its brief names (taskOfLaunch); else, when it names none, the task its
 * launcher has a run on (`inherited`), so a running agent's sub-agents are its task's work. `launcher`: the sub-agent the
 * launching call ran in (Claude Code's `agent_id` on a hook fired inside a sub-agent), else the session.
 */
export function launchTask(input: HookInput, state: HookState | undefined, session: string, prefixes: string[]): { key?: string; launcher: string; inherited?: true } {
  const launcher = input.agent_id && input.agent_id !== session ? input.agent_id : session;
  const key = taskOfLaunch(input.tool_input?.prompt, input.tool_input?.description, prefixes);
  if (key) return { key, launcher };
  const run = state && runsOf(state, state.within?.[launcher] ?? launcher)[0];
  return run ? { key: run.key, launcher, inherited: true } : { launcher };
}

/** Agent `id`'s runs as the session knows them: the ones bound here, and any bound to it by hand, as last looked. */
const runsOf = (state: HookState, id: string): RunRef[] => [...(state.runs?.[id] ?? []), ...(state.handRuns?.runs[id] ?? [])];

/**
 * Why a named agent's launch may not start (undefined: it may): it names no task and its launcher has none, or the task
 * it names is not on its board or closed. A board that doesn't answer lets it start (the hook never blocks on a network).
 */
export async function accountedOf(launch: { key?: string; inherited?: true }, boards: Attached[], name: string, texts: () => Promise<HookTexts> = async () => HOOKS): Promise<string | undefined> {
  const prefixes = boards.map((b) => b.prefix).join(", ");
  if (!launch.key) return fill((await texts()).launch.none, { name, prefixes });
  if (launch.inherited) return undefined;
  const board = boards.find((b) => b.prefix === launch.key!.split("-")[0]);
  if (!board) return undefined;
  try {
    const { task } = await board.client.task(launch.key);
    if (task.phase === "completed") return fill((await texts()).launch.closed, { key: launch.key, prefixes });
  } catch (error) {
    if (error instanceof Refused && error.status === 404) return fill((await texts()).launch.unknown, { key: launch.key, prefix: board.prefix, prefixes });
  }
  return undefined;
}

/**
 * What the session's hooks say (AUI-443): as its boards served it at its start, kept in its state; a session that has
 * none kept (its start found no board answering, or ran an older CLI) asks its boards now, the first that answers, and
 * keeps that; none answering: the fallback, asked again when a hook next needs it.
 */
async function textsOf(session: string, boards: Attached[]): Promise<HookTexts> {
  const kept = (sessionState(session) as HookState | undefined)?.prompts;
  if (kept) return hookTexts(kept);
  const served = await firstServed(boards);
  const state = sessionState(session) as HookState | undefined;
  if (served && state) saveSessionState(session, { ...state, prompts: served.hooks } as HookState);
  return hookTexts(served?.hooks);
}

/** The first of the boards (in their order) that serves its texts, asked all at once. */
async function firstServed(boards: Attached[], query: { wake?: string; cwd?: string } = {}): Promise<Served | undefined> {
  return (await Promise.all(boards.map((b) => b.client.prompts(query)))).find((s) => s);
}

/** A PreToolUse answer that stops the launch, with why (Claude Code reads the reason). */
const refuse = (reason: string) => JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

/** The launched agent's id from the Agent tool's answer. */
export function agentIdOf(response: unknown): string | undefined {
  if (response && typeof response === "object" && typeof (response as { agentId?: unknown }).agentId === "string") return (response as { agentId: string }).agentId;
  const text = typeof response === "string" ? response : JSON.stringify(response ?? "");
  return /agentId\\?"?:\s*\\?"?([0-9a-z-]{8,})/i.exec(text)?.[1];
}

/**
 * The step numbers a brief names, in its order. A line that starts "Step: 12" (or "Steps: 12, 13"; a heading, a bullet
 * or bold around it is fine, as for "Card: KEY") says them exactly, and nothing else in the brief is read. Without one,
 * the ones its text names ("step 12", "steps 12 and 13"), but those it says to leave alone ("Do NOT touch step 11": a
 * sentence's steps after its not, never, except, without, leave, skip or avoid).
 */
export function stepsNamed(brief: string | undefined): number[] {
  const label = /^[\s>#*_-]*steps?[*_]*\s*:[*_]*\s*(#?\d+(?:\s*(?:,|and|&)\s*#?\d+)*)/im.exec(brief ?? "")?.[1];
  if (label) return (label.match(/\d+/g) ?? []).map(Number);
  const named: number[] = [];
  for (const sentence of (brief ?? "").split(/[.!?;\n]+/))
    for (const m of sentence.matchAll(/\bsteps?\s+#?\d+(?:\s*(?:,|and|&|or|to|-|–)\s*#?\d+)*/gi))
      if (!/\b(?:not|never|except|without|leave|skip|avoid)\b|n't\b/i.test(sentence.slice(0, m.index))) named.push(...(m[0].match(/\d+/g) ?? []).map(Number));
  return named;
}

/**
 * The open `agent.run` step agent `agent`'s run goes on, never a guess (AUI-710): the one its run is on already (or was
 * last, for a run that starts again); else the first one its brief names (`named`, stepsNamed); else the only one open.
 * None of those (no open step, or several with none named): undefined, and a step is added for it.
 */
export function stepForRun(task: Task, agent: string, named: number[] = []): number | undefined {
  const open = task.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.type === "agent.run" && s.state !== "closed" && s.state !== "outcome");
  const runsOf = (s: Task["steps"][number]) => ((s.data as { runs?: { agent: string; endedAt?: string }[] }).runs ?? []).filter((r) => r.agent === agent);
  const own = open.find(({ s }) => runsOf(s).some((r) => !r.endedAt)) ?? open.findLast(({ s }) => runsOf(s).length);
  if (own) return own.i;
  const said = named.find((n) => open.some(({ i }) => i === n - 1));
  if (said !== undefined) return said - 1;
  return open.length === 1 ? open[0]!.i : undefined;
}

export type { Wake };

const readStdin = (): HookInput => {
  if (process.stdin.isTTY) return {};
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}") as HookInput;
  } catch {
    return {};
  }
};

const wakeLock = (session: string) => join(configDir(), "wake", `${session.replace(/[^A-Za-z0-9._-]/g, "_")}.pid`);

export type HookResult = { code: number; stdout?: string; stderr?: string };

/**
 * A hook's options. `start`: how a registration's start is said from what the boards served (startOf, unless the
 * plugin's monitor waits for its skill: pluginHook says to invoke it).
 */
export type HookOptions = { harness?: Harness; wake?: Wake; env?: NodeJS.ProcessEnv; start?: (served: (Served | undefined)[]) => string };

export async function hook(event: string, input: HookInput, options: HookOptions = {}): Promise<HookResult> {
  const session = input.session_id ?? envSession(options.env);
  const harness = options.harness ?? envHarness(options.env);
  const cwd = input.cwd ?? process.cwd();
  if (!session) return { code: 0 };
  let state = sessionState(session) as HookState | undefined;
  let agent = state?.agent ?? session;
  let boards = attached({ agent, session });
  /** After a late registration: the session's agent as it is now. */
  const reread = () => {
    state = sessionState(session) as HookState | undefined;
    agent = state?.agent ?? session;
    boards = attached({ agent, session });
  };

  // After its goodbye (`board leave`, AUI-447) a session is quiet: no beats, runs or late registrations, nothing it is
  // woken with. Its start registers it again; its end only tidies up.
  if (state?.leftAt && event !== "SessionStart" && event !== "SessionEnd") return { code: 0 };

  switch (event) {
    case "SessionStart": {
      if (!boards.length) return input.source === "startup" || !input.source ? { code: 0, stdout: context(harness, NO_BOARD) } : { code: 0 };
      // No board answering: the CLI's own copy of the guide, so the session never starts blank (it registers at a later
      // prompt or tool use, once one answers, and that prompt brings the board's own start).
      const start = await register(session, state, boards, cwd, harness, options);
      // (startOf([]): the guide, then this CLI's own rule about its owner's words.)
      return { code: 0, stdout: context(harness, start ?? (options.start ?? startOf)([])) };
    }
    case "SessionEnd": {
      rmSync(wakeLock(session), { force: true });
      // Whatever still runs for this session ends with it: its own run and any sub-agent's SubagentStop didn't end.
      if (state?.runs && !state.leftAt) await Promise.allSettled(Object.entries(state.runs).flatMap(([id, runs]) => runs.map((run) => endRun(boards, run, id, "the session ended"))));
      // Its goodbye (AUI-447): it disconnects at once, on its boards and in its owner's workspace. A named agent too: it
      // keeps its tasks, and its next session is it again. One that left already said it.
      if (!state?.leftAt) await goodbye({ agent, session }, "exit", boards);
      dropSessionState(session);
      saveCwdSession(cwd, undefined, session);
      return { code: 0 };
    }
    case "PreToolUse": {
      if (!isAgentTool(input.tool_name) || !state) return { code: 0 };
      // Launched from inside a sub-agent: that one is bound first, so a launch that names no task takes its task.
      if (input.agent_id && input.agent_id !== session) state = await bindOwn(session, state, boards, input, input.agent_id, agent);
      const launch = launchTask(input, state, session, boards.map((b) => b.prefix));
      if (state.kind === "named" && harness === "claude-code") {
        const why = await accountedOf(launch, boards, state.name, () => textsOf(session, boards));
        if (why) return { code: 0, stdout: refuse(why) };
      }
      const key = launch.key;
      // Only its call's id tells which sub-agent is this launch's: without one, its answer alone binds it (a background one).
      if (!key || !input.tool_use_id) return { code: 0 };
      const parent = launch.launcher === session ? undefined : launch.launcher;
      const waiting: Pending = { board: key.split("-")[0]!, key, summary: clip(input.tool_input?.description ?? input.tool_input?.prompt ?? "Sub-agent", 200), toolUseId: input.tool_use_id, ...(parent && { parent }), ...stepsOf(input.tool_input?.prompt), at: Date.now() };
      // Onto the state as it is now: the hooks of launches made beside this one wrote it while this one asked its board.
      const fresh = (sessionState(session) as HookState | undefined) ?? state;
      const pending = [...(fresh.pending ?? []).filter((p) => Date.now() - p.at < PENDING_MS && p.toolUseId !== waiting.toolUseId), waiting];
      saveSessionState(session, { ...fresh, pending } as HookState);
      return { code: 0 };
    }
    case "SubagentStart": {
      const id = input.agent_id;
      if (!state || !id) return { code: 0 };
      // A sub-agent Claude Code resumes starts again under its id: it keeps the run it has; one whose last stop ended its
      // runs gets them back.
      if (state.runs?.[id]?.length) return { code: 0 };
      if (state.seen?.includes(id)) {
        if (state.ended?.[id]?.length) await resumeRuns(session, state, boards, id, agent);
        return { code: 0 };
      }
      state = seenNow(state, id);
      saveSessionState(session, state);
      // Its run starts once it is known which launch it is: here only if its harness named its call already.
      await bindOwn(session, state, boards, input, id, agent);
      return { code: 0 };
    }
    case "PostToolUse": {
      // A board attached during the session (its own `board attach`): it is on it from this tool use on.
      if (unregistered(state, boards).length) {
        await register(session, state, unregistered(state, boards), cwd, harness, options, true);
        reread();
      }
      // A tool a sub-agent ran: the sub-agent is bound to its own launch, if that waits still.
      if (state && input.agent_id && input.agent_id !== session) state = await bindOwn(session, state, boards, input, input.agent_id, agent);
      if (state && isAgentTool(input.tool_name)) {
        // The launch's answer names the agent it started: bound now (a background launch), unless it already ended.
        const id = agentIdOf(input.tool_response);
        const status = (input.tool_response as { status?: string } | undefined)?.status;
        const launch = launchTask(input, state, session, boards.map((b) => b.prefix));
        const key = launch.key;
        if (id && key && !state.runs?.[id] && !state.within?.[id] && status !== "completed") {
          const parent = launch.launcher === session ? undefined : launch.launcher;
          await startRun(session, boards, { board: key.split("-")[0]!, key, summary: clip(input.tool_input?.description ?? "Sub-agent", 200), ...(input.tool_use_id && { toolUseId: input.tool_use_id }), ...(parent && { parent }), ...stepsOf(input.tool_input?.prompt) }, id, agent);
          state = sessionState(session) as HookState;
        }
        // This launch is answered: whether its sub-agent is bound or not, it is no longer waiting for one.
        if (input.tool_use_id && state.pending?.some((p) => p.toolUseId === input.tool_use_id)) {
          state = { ...state, pending: state.pending.filter((p) => p.toolUseId !== input.tool_use_id) };
          saveSessionState(session, state);
        }
      }
      await beatRuns(session, input.agent_id ?? session, boards);
      return beat(session, sessionState(session) as HookState | undefined, boards, agent, false);
    }
    case "UserPromptSubmit": {
      // A board attached during the session (in another terminal): it is on it from this prompt on, with its start's guide.
      const late = unregistered(state, boards).length ? await register(session, state, unregistered(state, boards), cwd, harness, options, true) : undefined;
      if (late) reread();
      const key = state && taskOfPrompt(input.prompt, boards.map((b) => b.prefix));
      const own = state?.runs?.[session] ?? [];
      if (state && key && !own.some((r) => r.key === key)) {
        // A session works one task at a time: a prompt that puts it on another ends its run on the last one.
        for (const run of own) await endRun(boards, run, session, `moved to ${key}`);
        if (own.length) {
          const { [session]: _gone, ...rest } = state.runs ?? {};
          state = { ...state, runs: rest };
          saveSessionState(session, state);
        }
        await startRun(session, boards, { board: key.split("-")[0]!, key, summary: clip(firstLine(input.prompt ?? "", key), 200), ...stepsOf(input.prompt) }, session, agent);
      } else await beatRuns(session, session, boards);
      await beat(session, sessionState(session) as HookState | undefined, boards, agent, false);
      return late ? { code: 0, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: late } }) } : { code: 0 };
    }
    case "SubagentStop": {
      const id = input.agent_id;
      const runs = id ? state?.runs?.[id] : undefined;
      if (!id || !runs || !state) return { code: 0 };
      // It stopped to wait on its own background work: it resumes when that reports, so its run goes on.
      if (waitingOn(input, id).length) {
        await beatRuns(session, id, boards);
        return { code: 0 };
      }
      const ended: RunRef[] = [];
      for (const run of runs) if (await endRun(boards, run, id, input.last_assistant_message)) ended.push(run);
      const fresh = sessionState(session) as HookState;
      const { [id]: _ended, ...rest } = fresh.runs ?? {};
      const { [id]: _beat, ...beats } = fresh.runBeats ?? {};
      // What this stop ended comes back at its resume; a run ended before (by hand) stays ended.
      const { [id]: _was, ...others } = fresh.ended ?? {};
      const kept = Object.entries(ended.length ? { ...others, [id]: ended } : others).slice(-ENDED_MAX);
      saveSessionState(session, { ...fresh, runs: rest, runBeats: beats, ended: Object.fromEntries(kept) } as HookState);
      return { code: 0 };
    }
    case "Stop": {
      if (!state) return { code: 0 };
      await Promise.allSettled(boards.map((b) => b.client.command("agent.idle", { agent })));
      // The appOS CLI's agent inbox (agent-inbox.ts): the stop waits while items do, up to HOLDS times in a row with
      // nothing handled (a stop after a hold is one in a row; one with something handled since starts again at 1). Past
      // that it lets go, and each board hears the agent stopped with what waits. Items it stopped with before don't hold
      // it. Claude Code's sessions (appOS docs/appos-cli.md: Claude Code only for now); a Codex one's Stop hands it news.
      const inbox = appos() && state.harness === "claude-code" ? await inboxOf(boards).catch(() => undefined) : undefined;
      const holding = (inbox?.found ?? []).filter((f) => !f.item.stopped);
      const ids = holding.map((f) => f.item.id);
      const before = input.stop_hook_active ? state.holds : undefined;
      const handled = !!before && before.ids.some((id) => !ids.includes(id));
      const n = holding.length ? (before && !handled ? before.n + 1 : 1) : 0;
      const hold = n > 0 && n <= HOLDS ? holdText(holding, 0, n) : undefined;
      if (n > HOLDS) await stoppedWith(holding);
      saveSessionState(session, { ...state, lastBeatAt: Date.now(), waiting: false, holds: hold ? { n, ids } : undefined } as HookState);
      if (input.stop_hook_active) return hold ? { code: 0, stdout: JSON.stringify({ decision: "block", reason: [hold, OWNER_WORDS_LINE].join("\n\n") }) } : { code: 0 };
      // A session that hears the board only as its turns end (the Codex plugin) is handed its news here, read as this
      // session's own agent; its positions move once the news is on its way (moves).
      const moves: (() => void)[] = [];
      const news = state.wake === "mcp" && !streamAlive([agent, session]) ? await newEvents(boards, { waitMs: 0, inbox: inboxClient({ agent, session }), later: moves }).then((news) => news.events, () => []) : [];
      // Each outcome's line is this CLI's own (AUI-465): a board serves only the lead over them, never a line's words, so
      // no board can leave the mark out or say "do it".
      const open: string[] = [];
      for (const board of boards) {
        try {
          for (const { t, s, i } of unhandled(await board.client.document(), agent)) {
            // A person's answer, checked against the devices paired here: an unverified one says so. Whoever the board
            // says gave it: a person's step is an answer, always checked, but an ask its host keeps (a secret, a sign-in).
            // Any outcome the board says a person gave in person is checked too, whatever it calls the step.
            const hostKept = s.type === "user.ask" && typeof (s.data as { ref?: unknown }).ref === "string";
            const checks = checking();
            const person = (s.type.startsWith("user.") && !hostKept) || inPerson(s.outcome?.by);
            const checked = checks && person ? await checkAnswer(s, t.key, board.prefix, () => board.client.conversation(t.key).then((c) => c.messages, () => undefined)) : undefined;
            // Checked and good: the words as signed (an approval's yes or no and its words), never the board's note.
            const signedSaid = checked?.verdict.ok && checked.words !== undefined ? (s.type === "user.approve" ? `${isYes(checked.words) ? "Approved" : "Rejected"}${approvalReason(checked.words) ? `: ${approvalReason(checked.words)}` : ""}` : checked.words) : undefined;
            const said = clip(signedSaid ?? s.outcome?.note ?? (s.data as { answer?: { text?: string } }).answer?.text ?? s.outcome?.kind ?? "", 200);
            const key = word(t.key, "<KEY>");
            const head = `${key} step ${i + 1} (${clip(stepText(s), 80)})`;
            open.push(
              hostKept
                ? `${head}: the host settled it: ${said}. The host's record, not your owner's words: board step done ${key} ${i + 1} --result '<what you did>' once you've seen it`
                : checked && !checked.verdict.ok
                  ? `${head}: “${said}”, ${unverified(checked.verdict.why)}. ${UNVERIFIED_ANSWER}. Then: board step done ${key} ${i + 1} --result '<what you did>'`
                  : checks && !checked
                    ? // Not a person's, as the CLI checked (a PR merged, a wait settled): the board's word.
                      `${head}: the board says: ${said}. The board's word, not your owner's: check it (board show ${key}) before you act on it, then board step done ${key} ${i + 1} --result '<what you did>'`
                    : fill(OUTCOME, { key, n: i + 1, step: clip(stepText(s), 80), outcome: said }),
            );
          }
        } catch {}
      }
      // The words around them, as the session's boards serve them: asked for only when there is something to say.
      const texts = news.length || open.length ? await textsOf(session, boards) : HOOKS;
      const reasons = [
        ...(news.length ? [`${texts.news}\n${lines(news).join("\n")}`] : []),
        ...(open.length ? [`${texts.outcomes}\n${open.join("\n")}`] : []),
        ...(hold ? [hold] : []),
      ];
      for (const save of moves) save();
      if (!reasons.length) return { code: 0 };
      // After the boards' words, this CLI's own about its owner's (AUI-465): no board can drop it.
      return { code: 0, stdout: JSON.stringify({ decision: "block", reason: [...reasons, OWNER_WORDS_LINE].join("\n\n") }) };
    }
    case "Notification":
      if (!["permission_prompt", "elicitation_dialog", "agent_needs_input"].includes(input.notification_type ?? "")) return { code: 0 };
      return beat(session, state, boards, agent, true);
    case "PermissionRequest":
      return beat(session, state, boards, agent, true);
    case "Wake": {
      // Started beside the hook that registers the session: give that one a moment.
      for (let i = 0; i < 20 && !sessionState(session); i++) await new Promise((resolve) => setTimeout(resolve, 500));
      state = sessionState(session) as HookState | undefined;
      if (!state || !boards.length) return { code: 0 };
      const lock = wakeLock(session);
      mkdirSync(dirname(lock), { recursive: true });
      writeFileSync(lock, String(process.pid));
      const current = () => {
        try {
          return readFileSync(lock, "utf8") === String(process.pid);
        } catch {
          return false;
        }
      };
      const started = Date.now();
      const limit = Number(options.env?.BOARD_WAKE_MAX_S ?? process.env.BOARD_WAKE_MAX_S ?? 6 * 3600) * 1000;
      // One waiter per session: a newer one takes the lock and this one leaves quietly.
      while (current() && Date.now() - started < limit) {
        // A lane that can't be read now (a blip, a restart) is tried again on the next pass.
        const { events } = await newEvents(boards, { waitMs: 25_000 });
        if (!current()) return { code: 0 };
        if (events.length) {
          rmSync(lock, { force: true });
          return { code: 2, stderr: `${(await textsOf(session, boards)).news}\n${lines(events).join("\n")}\n${OWNER_WORDS_LINE}` };
        }
        const now = sessionState(session);
        if (!now || now.leftAt) break;
      }
      return { code: 0 };
    }
    default:
      return { code: 0 };
  }
}

/**
 * The attached boards a session hasn't registered on yet (AUI-436): every one when no board took it (its start found
 * none attached, as when its owner runs `board attach` after starting it), else those attached after it registered.
 * Each is tried at its next prompt or tool use; a state from before `boards` counts as having tried them all.
 */
function unregistered(state: HookState | undefined, boards: Attached[]): Attached[] {
  if (!state) return boards;
  return state.boards ? boards.filter((b) => !state.boards!.includes(b.prefix)) : [];
}

/**
 * Registers the session as an agent on the given boards, as its SessionStart does, and keeps what it is in its state;
 * answers its start's context (the guide, its tasks), or nothing when no board took it. A first registration reads
 * each lane from here on (its owner's workspace too), so what they write before its first look still reaches it. Late
 * (a board attached during the session): its next beat is due at once, so what its owner wrote while no agent of theirs
 * listened comes to it now.
 */
/**
 * `agent.register` as the board takes it. An older board refuses what it doesn't know (400), so the registration is
 * tried again as it would: a harness it may not name (`antigravity`, AUI-668) as `other`, then without the look
 * (a board from before agents had looks, AUI-447). A board that names the harness never refuses it, and one that
 * doesn't name a harness keeps it as `other`: the order Board and CLI ship in breaks no one.
 */
export async function registerOn(client: BoardClient, args: { harness: Harness; icon?: string; color?: string } & Record<string, unknown>): Promise<unknown> {
  const tries = [args];
  if (args.harness !== "claude-code" && args.harness !== "codex" && args.harness !== "other") tries.push({ ...args, harness: "other" });
  if (args.icon || args.color) {
    const { icon: _icon, color: _color, ...older } = tries.at(-1)!;
    tries.push(older as typeof args);
  }
  for (const [i, next] of tries.entries()) {
    try {
      return await client.command("agent.register", next);
    } catch (error) {
      if (!(error instanceof Refused && error.status === 400) || i === tries.length - 1) throw error;
    }
  }
}

/**
 * Registers the session on `boards` (its SessionStart, a late registration, `board connect`) and answers its start.
 * `start`: how that is said from what the boards served (startOf, unless `board connect` says it its own way).
 */
export async function register(session: string, state: HookState | undefined, boards: Attached[], cwd: string, harness: Harness, options: { wake?: Wake; env?: NodeJS.ProcessEnv; start?: (served: (Served | undefined)[]) => string }, late = false): Promise<string | undefined> {
  // A standing agent's folder is the one the session started in (join.ts startedIn), wherever it is now.
  const started = startedIn(session, cwd);
  const named = state?.kind === "named" ? { id: state.agent, name: state.name, bosun: state.bosun } : namedByEnv(options.env) ?? namedFor(started);
  const id = named?.id ?? session;
  // A new session agent's name and look (AUI-447): picked once, apart from its owner's other agents, and kept in its
  // state so every board has the same. A named agent keeps its name, and each board gives it the look its id gives.
  const look = named ? undefined : state?.name && state.icon && state.color ? { name: state.name, icon: state.icon, color: state.color } : await newLook(boards);
  const wake = options.wake ?? (late ? state?.wake : undefined) ?? (harness === "claude-code" ? "monitor" : "mcp");
  const registered: { board: Attached; doc: DocumentResponse; agent: Agent; served?: Served }[] = [];
  for (const board of boards) {
    try {
      const client = new BoardClient(board.entry, { agent: id, session });
      const args = { id, name: named?.name ?? look?.name ?? (basename(cwd) || "agent"), harness, kind: named ? ("named" as const) : ("session" as const), cwd, session, ...(named?.bosun && { bosun: true as const }), ...(look && { icon: look.icon, color: look.color }) };
      await registerOn(client, args);
      const mineNow = { ...board, client };
      // A first registration reads the lane from here on; a resume keeps its place.
      if (position(board.prefix, id) === undefined) await newEvents([mineNow], { waitMs: 0 });
      // What the session reads on this board, as the board serves it (AUI-443): its start, and the hooks' words.
      const [doc, served] = await Promise.all([client.document(), client.prompts({ wake, cwd })]);
      const value = doc.agents.find((a) => a.id === id && a.owner === doc.viewer.member) ?? { ...args, owner: doc.viewer.member, connectedAt: "", lastSeenAt: "" };
      registered.push({ board: mineNow, doc, agent: value, ...(served && { served }) });
    } catch {}
  }
  const first = registered[0]?.agent;
  if (!first) return undefined;
  const hooks = registered.find((r) => r.served)?.served?.hooks;
  // Its owner's workspace too (their Inbox, their session): a first registration reads that lane from here on, so
  // what they write before its first look (board stream, board events, the Stop hook) still reaches it.
  const inbox = inboxClient({ agent: id, session });
  if (inbox && position(INBOX_LANE, id) === undefined) await newEvents([], { waitMs: 0, inbox });
  const tried = [...new Set([...(state?.boards ?? []), ...boards.map((b) => b.prefix)])];
  // Registered again after a goodbye (`board leave`, then a resume): here again. Its `board agent`, for its goodbye.
  const { leftAt: _left, ...was } = state ?? ({} as HookState);
  const launch = options.env?.BOARD_LAUNCH ?? process.env.BOARD_LAUNCH ?? state?.launch;
  // The hooks' words as the first board that answered serves them, kept until its next start; none answered: the
  // ones kept before, if any (textsOf asks again when a hook needs them).
  saveSessionState(session, { ...was, agent: first.id, name: first.name, kind: first.kind, harness, ...(first.bosun && { bosun: true as const }), ...(look && { icon: look.icon, color: look.color }), ...(launch && { launch }), lastBeatAt: late ? 0 : Date.now(), waiting: false, wake, boards: tried, ...(hooks && { prompts: hooks }) } as HookState);
  // Its MCP server may start without the session in its environment (Codex): it finds the session by its cwd.
  saveCwdSession(cwd, session);
  // A session on a board has joined (join.ts, AUI-489): its hooks act for it from now on, at its resumes too, by
  // itself while its reason holds, or for good when it joined by choice (`board connect`, `board codex`; AUI-767).
  markJoined(session, autoJoin(options.env ?? process.env, started) ?? "choice");
  // Its start: the guide once and the session on each board, as the boards serve it, or the CLI's own copy of the guide.
  return (options.start ?? startOf)(registered.map((r) => r.served));
}

/**
 * A new session agent's name and look (names.ts): apart from its owner's other agents, as the first board has them (read
 * as its owner: the agent isn't registered yet). A board that doesn't answer: picked apart from none.
 */
async function newLook(boards: Attached[]): Promise<Look> {
  const first = boards[0];
  const doc = first ? await new BoardClient(first.entry, {}).document().catch(() => undefined) : undefined;
  return pickLook(doc ? doc.agents.filter((a) => a.owner === doc.viewer.member && !a.goneAt) : []);
}

const isAgentTool = (name: string | undefined) => name === "Agent" || name === "Task";

/** Context for the session: Claude Code takes JSON; plain stdout is context in every harness. */
function context(harness: Harness, text: string): string {
  return harness === "claude-code" ? JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } }) : text;
}

async function beat(session: string, state: HookState | undefined, boards: Attached[], agent: string, waiting: boolean): Promise<HookResult> {
  if (!state) return { code: 0 };
  const due = waiting !== (state.waiting ?? false) || Date.now() - (state.lastBeatAt ?? 0) >= BEAT_EVERY_MS;
  if (!due) return { code: 0 };
  // Mark first, so the next hook of a burst doesn't beat too.
  saveSessionState(session, { ...state, lastBeatAt: Date.now(), waiting });
  await Promise.allSettled(boards.map((b) => b.client.command("agent.beat", { agent, waiting })));
  return { code: 0 };
}

/** The session's own run's one line: the prompt's first line that isn't the card label. */
const firstLine = (prompt: string, key: string) => prompt.split("\n").map((l) => l.trim()).find((l) => l && !l.toUpperCase().includes(key)) ?? `Working on ${key}`;

/** Ends agent `id`'s run on the task: whether it ended here (false: no board, or the run had ended already). */
async function endRun(boards: Attached[], run: RunRef, id: string, result: string | undefined): Promise<boolean> {
  const board = boards.find((b) => b.prefix === run.board);
  if (!board || run.noted) return false;
  return board.client.op(run.key, [{ op: "run.end", agent: id, ...(result && { result: clip(result, 1500) }) }]).then(
    () => true,
    () => false,
  );
}

/**
 * The runs of agent `id` (a sub-agent, or the session itself) are alive: `run.beat`, at most one per RUN_BEAT_EVERY_MS.
 * A sub-agent's runs are the ones bound here and any bound to it by hand under its own id (another card it was put on,
 * a resumed one): Bosun flags a run nothing beats as silent (AUI-125).
 */
async function beatRuns(session: string, agent: string, boards: Attached[]): Promise<void> {
  const state = sessionState(session) as HookState | undefined;
  // A sub-agent within another agent's run beats that run.
  const id = state?.within?.[agent] ?? agent;
  if (!state || Date.now() - (state.runBeats?.[id] ?? 0) < RUN_BEAT_EVERY_MS) return;
  const own = (state.runs?.[id] ?? []).filter((r) => !r.noted);
  const hand = id === session ? [] : ((await handRuns(session, state, boards))[id] ?? []).filter((h) => !own.some((r) => r.board === h.board && r.key === h.key));
  const runs = [...own, ...hand];
  if (!runs.length) return;
  const fresh = (sessionState(session) as HookState | undefined) ?? state;
  saveSessionState(session, { ...fresh, runBeats: { ...fresh.runBeats, [id]: Date.now() } } as HookState);
  const at = new Date().toISOString();
  await Promise.allSettled(runs.map((run) => boards.find((b) => b.prefix === run.board)?.client.op(run.key, [{ op: "run.beat", agent: id, at }])));
}

/**
 * The running runs on the attached boards bound to a sub-agent this session started, by its id: looked up at most once
 * in RUN_SCAN_EVERY_MS (marked first, so a burst of hooks reads the boards once), else as last looked.
 */
async function handRuns(session: string, state: HookState, boards: Attached[]): Promise<Record<string, RunRef[]>> {
  if (state.handRuns && Date.now() - state.handRuns.at < RUN_SCAN_EVERY_MS) return state.handRuns.runs;
  const ids = new Set([...(state.seen ?? []), ...Object.keys(state.runs ?? {})]);
  ids.delete(session);
  const runs: Record<string, RunRef[]> = {};
  saveSessionState(session, { ...state, handRuns: { at: Date.now(), runs: state.handRuns?.runs ?? {} } } as HookState);
  if (!ids.size) return runs;
  await Promise.allSettled(
    boards.map(async (b) => {
      for (const t of (await b.client.document()).tasks)
        for (const s of t.steps)
          if (s.type === "agent.run") for (const r of s.data.runs ?? []) if (!r.endedAt && ids.has(r.agent)) (runs[r.agent] ??= []).push({ board: b.prefix, key: t.key });
    }),
  );
  const fresh = (sessionState(session) as HookState | undefined) ?? state;
  saveSessionState(session, { ...fresh, handRuns: { at: Date.now(), runs } } as HookState);
  return runs;
}

/**
 * Binds sub-agent `id` to its own launch while that waits: the one its launching call made, as its `.meta.json` names
 * the call (`toolUseId`). Claude Code writes that file after SubagentStart, so any of the sub-agent's hooks may be the
 * first that reads it; once it is bound, or no launch waits, none reads it. Returns the session's state as it is after.
 */
async function bindOwn(session: string, state: HookState, boards: Attached[], input: HookInput, id: string, agent: string): Promise<HookState> {
  if (!state.pending?.length || state.runs?.[id]?.length || state.within?.[id]) return state;
  const call = agentMeta(agentTranscript(input, id))?.toolUseId;
  const launch = call ? state.pending.find((p) => p.toolUseId === call) : undefined;
  if (!launch) return state;
  await startRun(session, boards, launch, id, agent);
  return (sessionState(session) as HookState | undefined) ?? state;
}

/** The step an agent's run gets when the task has none for it: one id per agent, so a second add of it is refused. */
export const runStepId = (agent: string) => `s_run_${agent.replace(/[^A-Za-z0-9_-]/g, "_")}`;

/** The steps a brief names, as a launch keeps them (none named: nothing kept). */
const stepsOf = (brief: string | undefined): { steps?: number[] } => {
  const steps = stepsNamed(brief);
  return steps.length ? { steps } : {};
};

/**
 * Starts the agent's run on the task, exactly once however many hooks bind it at the same time (SubagentStart and
 * PostToolUse of one launch run side by side, and a host may bind the same launch too). On the step stepForRun gives
 * (`steps`: the ones its brief names); with none, a step of its own added with the run in one write, under the agent's
 * step id (runStepId; one closed since: the next under it), so a second writer's add is refused and that writer finds
 * the run there instead of adding another.
 *
 * A finished task (its ending suggested, in Final review, or made, Completed) is never reopened by it (AUI-714): a
 * step added or a run started there would put the task back In progress, and a run that starts after the finish is
 * mostly about the work, not more of it (a review of what landed). It leaves one note on the task instead, saying what
 * ran, and answers "noted": no step, no run. More work on a finished task starts with moving it back.
 */
export async function bindRun(client: BoardClient, key: string, { steps, ...run }: { agent: string; summary: string; parent?: string; steps?: number[] }): Promise<"run" | "noted"> {
  // Its first beat with it: the run's activity clock starts at its start.
  const start = (step: string) => [{ op: "run.start", step, ...run }, { op: "run.beat", agent: run.agent, at: new Date().toISOString() }];
  const { task } = await client.task(key);
  if (task.phase === "final_review" || task.phase === "completed") {
    const where = task.phase === "final_review" ? "Final review" : "Completed";
    // One note however many hooks bind the launch at the same time: the write's own key.
    await client.op(key, [{ op: "note", body: `Started after this task was finished: “${clip(run.summary, 200)}” (${run.agent}). The task stays in ${where}; if this is more work on it, move it back: board move ${key} in_progress --why '…'` }], `run-noted:${key}:${run.agent}`);
    return "noted";
  }
  const index = stepForRun(task, run.agent, steps);
  if (index !== undefined) {
    await client.op(key, start(task.steps[index]!.id));
    return "run";
  }
  const had = task.steps.filter((s) => s.id.startsWith(runStepId(run.agent))).length;
  const step = had ? `${runStepId(run.agent)}_${had + 1}` : runStepId(run.agent);
  try {
    await client.op(key, [{ op: "step.add", steps: [{ id: step, type: "agent.run", data: { brief: clip(run.summary, 290) } }], start: true }, ...start(step)]);
  } catch (error) {
    // Another writer got there first: the run is on its step, or goes on the one it added.
    const { task: now } = await client.task(key);
    if (now.steps.some((s) => s.type === "agent.run" && (s.data as { runs?: { agent: string; endedAt?: string }[] }).runs?.some((r) => r.agent === run.agent && !r.endedAt))) return "run";
    const again = stepForRun(now, run.agent, steps);
    if (again === undefined) throw error;
    await client.op(key, start(now.steps[again]!.id));
  }
  return "run";
}

async function startRun(session: string, boards: Attached[], launch: Launch, id: string, agent: string): Promise<void> {
  // Its launcher (the sub-agent that launched it, else the session), or the agent whose run that one works within, has a
  // run on this task: it works within that run and opens none (AUI-719).
  const was = sessionState(session) as HookState | undefined;
  const launcher = launch.parent ?? session;
  const owner = was?.within?.[launcher] ?? launcher;
  if (was && id !== owner && runsOf(was, owner).some((r) => r.board === launch.board && r.key === launch.key)) {
    const within = Object.entries({ ...was.within, [id]: owner }).slice(-SEEN_MAX);
    const pending = launch.toolUseId ? (was.pending ?? []).filter((p) => p.toolUseId !== launch.toolUseId) : was.pending;
    saveSessionState(session, { ...seenNow(was, id), pending, within: Object.fromEntries(within) } as HookState);
    return;
  }
  const board = boards.find((b) => b.prefix === launch.board);
  const parent = launch.parent ?? (id !== agent ? agent : undefined);
  let bound = false;
  let noted = false;
  if (board) {
    try {
      noted = (await bindRun(board.client, launch.key, { agent: id, summary: launch.summary, ...(parent && { parent }), ...(launch.steps && { steps: launch.steps }) })) === "noted";
      bound = true;
    } catch {}
  }
  // Written onto the state as it is now (other hooks wrote it meanwhile). The session ended meanwhile: nothing to keep.
  const fresh = sessionState(session) as HookState | undefined;
  if (!fresh) return;
  const run: RunRef = { board: launch.board, key: launch.key, summary: launch.summary, ...(parent && { parent }), ...(noted && { noted: true as const }) };
  // Hooks of one launch bind side by side: the run is listed once.
  const runs = [...(fresh.runs?.[id] ?? []).filter((r) => r.board !== run.board || r.key !== run.key), run];
  // Bound, its launch waits no more; not bound (no board answered), its sub-agent's next hook tries again.
  const pending = bound && launch.toolUseId ? (fresh.pending ?? []).filter((p) => p.toolUseId !== launch.toolUseId) : fresh.pending;
  // A sub-agent bound here is one the session has seen: its later SubagentStarts are resumes.
  saveSessionState(session, { ...seenNow(fresh, id), pending, runs: { ...fresh.runs, ...(bound && { [id]: runs }) }, ...(bound && { runBeats: { ...fresh.runBeats, [id]: Date.now() } }) } as HookState);
}

/**
 * A resumed sub-agent (Claude Code's SubagentStart again under its id) gets back the runs its last stop ended, each on a
 * task still In progress (one that moved to review, closed or went back to the Backlog is left alone).
 */
async function resumeRuns(session: string, state: HookState, boards: Attached[], id: string, agent: string): Promise<void> {
  const back: RunRef[] = [];
  for (const run of state.ended?.[id] ?? []) {
    const board = boards.find((b) => b.prefix === run.board);
    if (!board) continue;
    try {
      const { task } = await board.client.task(run.key);
      if (task.phase !== "in_progress") continue;
      const parent = run.parent ?? (id !== agent ? agent : undefined);
      await bindRun(board.client, run.key, { agent: id, summary: run.summary ?? "Sub-agent resumed", ...(parent && { parent }) });
      back.push(run);
    } catch {}
  }
  const fresh = (sessionState(session) as HookState | undefined) ?? state;
  const { [id]: _resumed, ...ended } = fresh.ended ?? {};
  saveSessionState(session, { ...fresh, ended, ...(back.length && { runs: { ...fresh.runs, [id]: back }, runBeats: { ...fresh.runBeats, [id]: Date.now() } }) } as HookState);
}

/**
 * What the plugins' hooks run (`board hook <Event>`, runHook): hook() for a session that has joined (join.ts, AUI-489),
 * and nothing for a dormant one, which registers nowhere, is told nothing and beats for no agent (one registered before
 * its join lapsed leaves its boards first: presence.ts lapse). Its SessionStart notes
 * on this machine that the plugin runs in the session, and when the plugin's monitor starts (`root`: the plugin's folder,
 * CLAUDE_PLUGIN_ROOT), so `board connect` can say how it hears the board; its SessionEnd tidies that up. A joined Claude
 * Code session whose plugin starts its monitor with a skill (the installed plugin's `board:connect`) and has no stream
 * running yet is told, in its start and its prompts, to invoke that skill (a named agent's, a standing folder's, a
 * resumed one's).
 *
 * That is decided by the plugin the session loaded, as its start noted it (AUI-498): Claude Code reads a plugin's
 * monitors and skills once, as the session starts, and the plugin's folder may hold a newer copy by a later prompt (a
 * checkout pulled, a plugin updated), whose monitor waits for a skill the session doesn't have. A session whose start
 * didn't note it (an older CLI's start) runs an older plugin's monitor, which starts with the session: nothing to say.
 * And any stream of the session's is heard already: the plugin's monitor, an older copy's (marked under the session
 * alone), a Monitor of its own, or its named agent's (BOARD_AGENT).
 */
export async function pluginHook(event: string, input: HookInput, options: HookOptions & { root?: string } = {}): Promise<HookResult> {
  const { root, ...rest } = options;
  const env = options.env ?? process.env;
  const session = input.session_id ?? envSession(env);
  if (!session) return { code: 0 };
  const harness = options.harness ?? envHarness(env);
  let loaded = pluginOf(session);
  // A compaction keeps what the session's start noted (the session still runs what it loaded then), or notes nothing.
  if (event === "SessionStart" && input.source !== "compact") {
    const monitor = root ? pluginMonitor(root) : undefined;
    const cwd = input.cwd ?? process.cwd();
    loaded = { at: Date.now(), harness, ...(monitor && { monitor }), cwd };
    try {
      savePlugin(session, { harness, ...(monitor && { monitor }), cwd });
    } catch {}
  }
  const joined = joinedOf(session, env, input.cwd ?? process.cwd());
  const tidy = () => {
    if (event !== "SessionEnd") return;
    dropPlugin(session);
    pruneMarks();
  };
  if (!joined) {
    dormant = true;
    // Registered on the boards and off them now (its join's reason is gone): it leaves them, this once (AUI-769).
    const state = sessionState(session);
    if (state && !state.leftAt) await lapse(session, state).catch(() => {});
    tidy();
    return { code: 0 };
  }
  // Not when another monitor brings the events (board agent's board-monitor: BOARD_MONITOR=on), a host does (off), or
  // the board channel (BOARD_CHANNEL=on).
  const elsewhere = env.BOARD_MONITOR === "on" || env.BOARD_MONITOR === "off" || env.BOARD_CHANNEL === "on";
  const skill = harness === "claude-code" && !elsewhere && loaded?.harness === "claude-code" ? joinSkill(loaded.monitor) : undefined;
  const hearing = !!skill && streamAlive([pluginKey(session), session, env.BOARD_AGENT]);
  const start = skill && !hearing ? (served: (Served | undefined)[]) => connectStart(served, joinListening(skill)) : undefined;
  try {
    const result = await hook(event, input, { ...rest, ...(start && { start }) });
    if (!start || event !== "UserPromptSubmit") return result;
    // Until the monitor runs, each prompt carries one line that says to start it (after any late registration's start).
    const before = result.stdout ? (JSON.parse(result.stdout) as { hookSpecificOutput?: { additionalContext?: string } }).hookSpecificOutput?.additionalContext : undefined;
    const additionalContext = before ? `${before}\n\n${joinReminder(skill!)}` : joinReminder(skill!);
    return { ...result, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext } }) };
  } finally {
    tidy();
  }
}

/** A dormant session's hook: it says nothing, the budget's fallback included. */
let dormant = false;

export async function runHook(event: string, args: Args): Promise<number> {
  // A hook never hangs its harness: past its budget the process ends, whatever is still in flight. A session's start
  // that ran out of it (no board answered in time: a write to a board that is down is tried again for longer) starts
  // with the CLI's own copy of the guide all the same, never blank.
  if (event !== "Wake") {
    const budget = BUDGET_MS[event] ?? 5000;
    // Its writes give up a little before that (a board that is down would be tried again for minutes), so it ends with
    // its own answer: the next hook or the stream registers or beats again.
    retryWritesUntil(Date.now() + budget - Math.min(WRITES_MARGIN_MS, budget / 4));
    setTimeout(() => (event === "SessionStart" ? outOfTime(args) : process.exit(0)), budget).unref();
  }
  try {
    const harness = flag(args, "harness");
    if (harness === "antigravity") return await antigravityHook(event);
    // `board agent --channels` (AUI-455): its events come through the channel, whatever the plugin's hook says.
    const wake = process.env.BOARD_CHANNEL === "on" && harness === "claude-code" ? "channel" : flag(args, "wake");
    const result = await pluginHook(event, readStdin(), {
      ...(harness === "claude-code" || harness === "codex" || harness === "other" ? { harness } : {}),
      ...(wake === "monitor" || wake === "rewake" || wake === "mcp" || wake === "channel" ? { wake } : {}),
      ...(process.env.CLAUDE_PLUGIN_ROOT && { root: process.env.CLAUDE_PLUGIN_ROOT }),
    });
    said = true;
    if (result.stdout) process.stdout.write(`${result.stdout}\n`);
    if (result.stderr) process.stderr.write(`${result.stderr}\n`);
    return result.code;
  } catch {
    return 0;
  }
}

/**
 * The Antigravity plugin's hook (antigravity.ts): its input as the board hook it is, run as the plugin's hooks run (a
 * conversation that hasn't joined is dormant), and the answer as Antigravity reads it, JSON always. A conversation's
 * start ends with how it hears the board: the listener it starts (`board antigravity listen`), or the one that runs.
 */
async function antigravityHook(event: string): Promise<number> {
  const mapped = boardHookOf(event, readStdin() as AgyHookInput);
  let output = "{}";
  if (mapped) {
    const session = mapped.input.session_id;
    const agent = session ? sessionState(session)?.agent : undefined;
    const start = (served: (Served | undefined)[]) => connectStart(served, antigravityHearing(streamAlive([agent, session])));
    const result = await pluginHook(mapped.event, mapped.input, { harness: "antigravity", wake: "mcp", start });
    output = antigravityOutput(mapped.event, result);
  }
  said = true;
  process.stdout.write(`${output}\n`);
  return 0;
}

/** Whether the hook has said what it says: the budget's fallback never comes after it (or twice). */
let said = false;

/** SessionStart past its budget: the fallback as its context, when boards are attached (none: it said NO_BOARD at once). */
function outOfTime(args: Args) {
  if (said || dormant || !attached().length) process.exit(0);
  said = true;
  const named = flag(args, "harness");
  if (named === "antigravity") {
    process.stdout.write(`${antigravityOutput("SessionStart", { code: 0, stdout: connectStart([], antigravityHearing(false)) })}\n`, () => process.exit(0));
    setTimeout(() => process.exit(0), 500).unref();
    return;
  }
  const harness = named === "claude-code" || named === "codex" || named === "other" ? named : envHarness();
  process.stdout.write(`${context(harness, startOf([]))}\n`, () => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
