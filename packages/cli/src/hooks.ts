/**
 * `alto inbox hook <Event>`: what the Claude Code, Codex and Antigravity plugins' hooks call, with the hook's JSON on stdin. One call per
 * hook. A hook never fails its harness: every error is swallowed and the exit code is 0, with two deliberate exceptions:
 * `Stop` answers a block decision while outcomes on the agent's tasks are unhandled.
 *
 * The plugins call it through pluginHook: a session that hasn't joined (join.ts, AUI-489) is dormant, and every hook
 * does nothing for it (its SessionStart only notes, on this machine, that the plugin runs there). Everything below is a
 * joined session's: `alto inbox connect`, the plugin's skill, `alto inbox agent`, a named agent, a standing agent's folder.
 *
 * - SessionStart: registers the session as an agent on every attached inbox; prints the guide and any adoption offers
 *   as context (again after a compact). The agent's open tasks come as its stream's first events (stream.ts `open`);
 *   a session with no stream (the Codex plugin's) has them listed here. Every word of it is the inboxes' (AUI-443: GET
 *   prompts, apps/inbox/src/prompts.ts), joined across them (prompts.ts joinParts), and so are the other hooks' words,
 *   kept in the session's state from its start (textsOf); an inbox that doesn't answer leaves this CLI's own copy of the
 *   guide (prompts.ts GUIDE).
 * - UserPromptSubmit, PostToolUse: an inbox attached after the session started (`alto inbox attach` as the last step of a
 *   setup) registers it there too, as its start would have (unregistered; AUI-436); a prompt carries that start's guide.
 * - SessionStart, for a new session agent: a random friendly name, icon and colour, apart from its owner's other agents
 *   (names.ts, AUI-447), kept in its state for every inbox.
 * - SessionEnd: its goodbye, `agent.gone` (reason `exit`) on its inboxes and its owner's workspace: it disconnects at once
 *   (presence.ts). `alto inbox agent` says it too once Claude Code exits, for an end this hook didn't see; a crash is found by
 *   its stream closing. After `alto inbox leave` (`leftAt`) every hook but SessionStart and SessionEnd does nothing.
 * - PreToolUse (Agent), SubagentStart, PostToolUse (Agent), SubagentStop: every sub-agent of a running agent is
 *   accounted for, a run on a task of an attached inbox (any inbox: LIFE-n, AUI-n). The plugin owns this; the inbox's
 *   Bosun doesn't check it. A sub-agent's run goes on the step its brief is for (launchTask); a brief that names no task
 *   puts it on its launcher's task (the sub-agent or session that launched it has a run there). A named agent (a
 *   standing one, like a coordinator) launches nothing that is no task's: a launch that names no task and has none to
 *   take from its launcher, or names one its inbox doesn't have or closed, is refused before it starts, with how to name
 *   one (accountedOf). A sub-agent binds only to its own launch, by the launching call's id, however many start at
 *   once (AUI-543): the call's answer names the agent it started (PostToolUse, at once for a background launch), and the
 *   sub-agent's `.meta.json` names its call (`toolUseId`). Claude Code writes that file only after SubagentStart, so the
 *   first of the sub-agent's own hooks that can read it binds it (bindOwn: its first tool call). Nothing is matched by
 *   order or type. Claude Code fires SubagentStart again each time it resumes a sub-agent, and that one gets back the
 *   runs its last stop ended (on a task still In progress). A launch for a finished task (in Final review or
 *   Completed) never reopens it: it leaves a note there in place of a step and a run (runs.ts bindRun, AUI-714).
 *   A sub-agent launched by an agent that has a run on the same task (a builder's Explore) is that run's work, not a
 *   run of its own (AUI-719): it opens none, its tool calls beat its launcher's run, and a launch of its own that names
 *   no task takes that run's. So one agent's work on a task is one run, and `alto inbox run beat KEY` needs no --run for it.
 *   A SubagentStop while the sub-agent's own background work still runs (it ended its turn to wait on it) keeps the run
 *   going; the run ends at a stop with none left (./background.ts).
 * - UserPromptSubmit with a "Card: KEY" line (or "Board card: KEY"): the session's own run on that task, until the
 *   session ends (or a prompt names another task). A prompt that only mentions a key, or is an event's, binds nothing.
 * - PostToolUse (any tool), UserPromptSubmit: a heartbeat, at most one a minute; and the run's (`run.beat`) of the
 *   sub-agent the tool ran in (Claude Code's `agent_id`), else the session's own, at most one in RUN_BEAT_EVERY_MS per
 *   run; a sub-agent's runs bound by hand under its id too (looked up every RUN_SCAN_EVERY_MS). A run that stops
 *   beating (its harness crashed) is flagged by the inbox after 30 minutes of silence.
 * - Stop: `agent.idle`. For a session that hears the inbox only as its turns end (the Codex plugin), its new events
 *   (its inboxes' and its owner's workspace's) held as the stop's reason, read as its own agent, unless a stream of its
 *   own runs (`alto inbox codex`'s, listening.ts).
 * - Events reach a Claude Code session only through the plugin's monitor (`alto inbox stream`, for the session's whole life).
 *   No hook tells an agent to start or restart a stream: a harness that doesn't run plugin monitors (T3 Code) gets no
 *   events while idle (README, "How events reach a session").
 * - Notification, PermissionRequest: presence "waiting on you".
 *
 * What a hook decides, it decides here, from the session's state on this machine (config.ts, HookFields: its pending
 * launches, runs, beats and Stop holds) and its harness's files (a sub-agent's transcript, background.ts). Each call it
 * then makes on an inbox is one of the inbox's MCP tools where the Alto CLI calls them (client.ts `hook`: hook.register,
 * hook.run, hook.outcomes, …, which run the inbox's own routes) and the REST call otherwise, this CLI's way. Any
 * logic an inbox's hook tool runs on top of those routes lives in a node-free module both sides import (runs.ts, and
 * prompts.ts unhandled), never in a copy, so the two CLIs' hooks can't disagree.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { HOLDS, HOLDS_IN_ALL, holdText, inboxOf, stoppedWith } from "./agent-inbox.ts";
import { flag, type Args } from "./args.ts";
import { anyAttached, attached, type Attached } from "./boards.ts";
import { BoardClient, Refused, retryWritesUntil, servedOf } from "./client.ts";
import { antigravityHearing, antigravityOutput, boardHookOf, type AgyHookInput } from "./antigravity.ts";
import { agentMeta, agentTranscript, waitingOn } from "./background.ts";
import { dropSessionState, position, sessionState, updateSessionState, type SessionState } from "./config.ts";
import { connectStart, joinListening, joinReminder, skillOf } from "./connect.ts";
import { autoJoin, dropPlugin, joinedOf, markJoined, namedByEnv, namedFor, pluginMonitor, pluginOf, pruneMarks, savePlugin, startedIn } from "./join.ts";
import { cmd } from "./edition.ts";
import { envHarness, envSession } from "./identity.ts";
import { TRIAGE_LANE, triageClient } from "./triage.ts";
import { TASK_KEYS_IN_TEXT, type Agent, type Harness, type Message, type Step } from "./protocol.ts";
import { HOOKS, OUTCOME, OWNER_WORDS_LINE, fill, hookTexts, saidBy, startOf, unhandled, type HookTexts, type Served, type Wake } from "./prompts.ts";
import { pluginKey, streamAlive } from "./listening.ts";
import { pickLook, type Look } from "./names.ts";
import { agentIn, bindRun, liveLooks, openRuns } from "./runs.ts";
import { goodbye, lapse } from "./presence.ts";
import { checksFor } from "./own.ts";
import { linkOf, readLinks } from "./places.ts";
import { printable } from "./printable.ts";
import { lines, newEvents } from "./stream.ts";
import { answerAdvice, clip, stepLine, word } from "./text.ts";
import { approvalReason, checkAnswer, inPerson, isYes, unverified } from "./trust.ts";

export type HookInput = {
  session_id?: string;
  cwd?: string;
  source?: string;
  reason?: string;
  tool_name?: string;
  tool_input?: { prompt?: string; description?: string };
  tool_response?: unknown;
  tool_use_id?: string;
  transcript_path?: string;
  agent_id?: string;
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
/** What the hooks keep in a session's file beside its identity (config.ts SessionState). */
export type HookFields = {
  pending?: Pending[];
  runs?: Record<string, RunRef[]>;
  /** The runs each sub-agent's last stop ended (by agent, the newest ENDED_MAX): a resume binds them again. */
  ended?: Record<string, RunRef[]>;
  runBeats?: Record<string, number>;
  seen?: string[];
  /** The sub-agents that work within another agent's run on their task, by id: the agent whose run it is (AUI-719). */
  within?: Record<string, string>;
  /** Runs bound by hand (`alto inbox run start --run <id>`) to the sub-agents this session started, by agent, as last looked. */
  handRuns?: { at: number; runs: Record<string, RunRef[]> };
  /** How its events reach it, as its SessionStart said. */
  wake?: Wake;
  /** The inboxes attached here when it registered (tried, at its start or since): one attached later is `unregistered`. */
  boards?: string[];
  /** What the hooks say, as its inboxes served it (at its start, or when a hook first needed it): kept for the session. */
  prompts?: HookTexts;
  /** The Stop hook's holds in a row with nothing handled (the Alto CLI's, agent-inbox.ts), the items they held for, and all in a row. */
  holds?: { n: number; ids: string[]; all?: number };
};

/** How many sub-agent ids a session remembers having started (a resumed one is never taken for a new launch). */
const SEEN_MAX = 500;
const seenNow = (state: SessionState, id: string): SessionState => ({ ...state, seen: [...(state.seen ?? []).filter((s) => s !== id), id].slice(-SEEN_MAX) });
/** How many stopped sub-agents' ended runs a session remembers for a resume. */
const ENDED_MAX = 200;

const BEAT_EVERY_MS = 60_000;
/** How long a launch waits for its sub-agent to be bound. */
const PENDING_MS = 10 * 60_000;
/** How often a live run beats at most (the inbox flags a run silent for 30 minutes). */
const RUN_BEAT_EVERY_MS = 2 * 60_000;
/** How often a session looks on its inboxes for runs bound by hand to the sub-agents it started. */
export const RUN_SCAN_EVERY_MS = 5 * 60_000;
/** Each hook's own budget, under its timeout in plugin/hooks/hooks.json (Stop's 7 s: its hold reads every inbox). */
const BUDGET_MS: Record<string, number> = { SessionEnd: 1300, SessionStart: 8000, Stop: 6000 };
/** How long before its budget ends a hook's writes stop being tried again (a quarter of a short budget). */
const WRITES_MARGIN_MS = 1000;


/**
 * The one task a sub-agent's launch is for: the description's "(KEY)" suffix; else a "Card: KEY" or "Task: KEY" label
 * in the brief; else the only key the brief names. Several keys with none marked: none.
 */
function taskOfLaunch(prompt: string | undefined, description: string | undefined, prefixes: string[]): string | undefined {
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
 * bold around it is fine), with KEY on an attached inbox. Anything else, a key merely mentioned included: none. Claude
 * Code runs this hook for a channel's event and a background task's news too, as a prompt in their tag: an inbox wrote
 * those words, not the session's person, so they put it on no task.
 */
function taskOfPrompt(prompt: string | undefined, prefixes: string[]): string | undefined {
  if (/<(?:channel|task-notification)\b/i.test(prompt ?? "")) return undefined;
  const key = /^[\s>#*_-]*(?:board\s+)?card[*_]*\s*:[*_]*\s*([A-Za-z][A-Za-z0-9]{1,9}-\d+)\b/im.exec(prompt ?? "")?.[1]?.toUpperCase();
  return key && prefixes.includes(key.split("-")[0]!) ? key : undefined;
}

/**
 * What a sub-agent's launch is for: the task its brief names (taskOfLaunch); else, when it names none, the task its
 * launcher has a run on (`inherited`), so a running agent's sub-agents are its task's work. `launcher`: the sub-agent the
 * launching call ran in (Claude Code's `agent_id` on a hook fired inside a sub-agent), else the session.
 */
function launchTask(input: HookInput, state: SessionState | undefined, session: string, prefixes: string[]): { key?: string; launcher: string; inherited?: true } {
  const launcher = input.agent_id && input.agent_id !== session ? input.agent_id : session;
  const key = taskOfLaunch(input.tool_input?.prompt, input.tool_input?.description, prefixes);
  if (key) return { key, launcher };
  const run = state && runsOf(state, state.within?.[launcher] ?? launcher)[0];
  return run ? { key: run.key, launcher, inherited: true } : { launcher };
}

/** The prefixes a key may name its inbox by: not one that means, or may mean, another inbox too (places.ts linkOf). */
const prefixesOf = (boards: Attached[]) => boards.filter((b) => linkOf(b.prefix, b.entry.url).is === "one").map((b) => b.prefix);

/** Agent `id`'s runs as the session knows them: the ones bound here, and any bound to it by hand, as last looked. */
const runsOf = (state: SessionState, id: string): RunRef[] => [...(state.runs?.[id] ?? []), ...(state.handRuns?.runs[id] ?? [])];

/**
 * Why a named agent's launch may not start (undefined: it may): it names no task and its launcher has none, or the task
 * it names is not on its inbox or closed. An inbox that doesn't answer lets it start (the hook never blocks on a network).
 */
async function accountedOf(launch: { key?: string; inherited?: true }, boards: Attached[], name: string, texts: () => Promise<HookTexts> = async () => HOOKS): Promise<string | undefined> {
  const prefixes = boards.map((b) => b.prefix).join(", ");
  if (!launch.key) return fill((await texts()).launch.none, { name, prefixes });
  if (launch.inherited) return undefined;
  const board = boards.find((b) => b.prefix === launch.key!.split("-")[0]);
  if (!board) return undefined;
  try {
    const key = launch.key;
    const { phase } = await board.client.hook("hook.task", { key }, () => board.client.task(key).then(({ task }) => ({ phase: task.phase })));
    if (phase === "completed") return fill((await texts()).launch.closed, { key: launch.key, prefixes });
  } catch (error) {
    if (error instanceof Refused && error.status === 404) return fill((await texts()).launch.unknown, { key: launch.key, prefix: board.prefix, prefixes });
  }
  return undefined;
}

/**
 * What the session's hooks say (AUI-443): as its inboxes served it at its start, kept in its state; a session that has
 * none kept (its start found no inbox answering, or ran an older CLI) asks its inboxes now, the first that answers, and
 * keeps that; none answering: the fallback, asked again when a hook next needs it.
 */
async function textsOf(session: string, boards: Attached[]): Promise<HookTexts> {
  const kept = sessionState(session)?.prompts;
  if (kept) return hookTexts(kept);
  const served = await firstServed(boards);
  if (served) updateSessionState(session, (now) => now && { ...now, prompts: served.hooks });
  return hookTexts(served?.hooks);
}

/** The first of the inboxes (in their order) that serves its texts, asked all at once. */
async function firstServed(boards: Attached[], query: { wake?: string; cwd?: string } = {}): Promise<Served | undefined> {
  return (await Promise.all(boards.map((b) => b.client.prompts(query)))).find((s) => s);
}

/** A PreToolUse answer that stops the launch, with why (Claude Code reads the reason). */
const refuse = (reason: string) => JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

/** The launched agent's id from the Agent tool's answer. */
function agentIdOf(response: unknown): string | undefined {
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

export type { Wake };

const readStdin = (): HookInput => {
  if (process.stdin.isTTY) return {};
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}") as HookInput;
  } catch {
    return {};
  }
};

export type HookResult = { code: number; stdout?: string; stderr?: string };

/**
 * A hook's options. `start`: how a registration's start is said from what the inboxes served (startOf, unless the
 * plugin's monitor waits for its skill: pluginHook says to invoke it).
 */
type HookOptions = { harness?: Harness; wake?: Wake; env?: NodeJS.ProcessEnv; start?: (served: (Served | undefined)[]) => string };

export async function hook(event: string, input: HookInput, options: HookOptions = {}): Promise<HookResult> {
  const session = input.session_id ?? envSession(options.env);
  const harness = options.harness ?? envHarness(options.env);
  const cwd = input.cwd ?? process.cwd();
  if (!session) return { code: 0 };
  let state = sessionState(session);
  let agent = state?.agent ?? session;
  let boards = attached("quiet", { agent, session });
  /** After a late registration: the session's agent as it is now. */
  const reread = () => {
    state = sessionState(session);
    agent = state?.agent ?? session;
    boards = attached("quiet", { agent, session });
  };

  // After its goodbye (`alto inbox leave`, AUI-447) a session is quiet: no beats, runs or late registrations, nothing it is
  // woken with. Its start registers it again; its end only tidies up.
  if (state?.leftAt && event !== "SessionStart" && event !== "SessionEnd") return { code: 0 };

  // Which inbox a key names needs the workspace's links: read once on a machine that never did.
  if (event === "UserPromptSubmit" || ((event === "PreToolUse" || event === "PostToolUse") && isAgentTool(input.tool_name))) await readLinks({ agent, session }, 2000);

  switch (event) {
    case "SessionStart": {
      // The Alto CLI's sessions all join by themselves (join.ts autoJoin), most with no inbox in mind: nothing to say.
      if (!boards.length) return { code: 0 };
      // No inbox answering: the CLI's own copy of the guide, so the session never starts blank (it registers at a later
      // prompt or tool use, once one answers, and that prompt brings the inbox's own start).
      const start = await register(session, state, boards, cwd, harness, options);
      // (startOf([]): the guide, then this CLI's own rule about its owner's words.)
      return { code: 0, stdout: context(harness, start ?? (options.start ?? startOf)([])) };
    }
    case "SessionEnd": {
      // Whatever still runs for this session ends with it: its own run and any sub-agent's SubagentStop didn't end.
      if (state?.runs && !state.leftAt) await Promise.allSettled(Object.entries(state.runs).flatMap(([id, runs]) => runs.map((run) => endRun(boards, run, id, "the session ended"))));
      // Its goodbye (AUI-447): it disconnects at once, on its inboxes and in its owner's workspace. A named agent too: it
      // keeps its tasks, and its next session is it again. One that left already said it.
      if (!state?.leftAt) await goodbye({ agent, session }, "exit", boards);
      dropSessionState(session);
      return { code: 0 };
    }
    case "PreToolUse": {
      if (!isAgentTool(input.tool_name) || !state) return { code: 0 };
      // Launched from inside a sub-agent: that one is bound first, so a launch that names no task takes its task.
      if (input.agent_id && input.agent_id !== session) state = await bindOwn(session, state, boards, input, input.agent_id, agent);
      const launch = launchTask(input, state, session, prefixesOf(boards));
      if (state.kind === "named" && harness === "claude-code") {
        const why = await accountedOf(launch, boards, state.name, () => textsOf(session, boards));
        if (why) return { code: 0, stdout: refuse(why) };
      }
      const key = launch.key;
      // Only its call's id tells which sub-agent is this launch's: without one, its answer alone binds it (a background one).
      if (!key || !input.tool_use_id) return { code: 0 };
      const parent = launch.launcher === session ? undefined : launch.launcher;
      const waiting: Pending = { board: key.split("-")[0]!, key, summary: clip(input.tool_input?.description ?? input.tool_input?.prompt ?? "Sub-agent", 200), toolUseId: input.tool_use_id, ...(parent && { parent }), ...stepsOf(input.tool_input?.prompt), at: Date.now() };
      // Onto the state as it is now: the hooks of launches made beside this one wrote it while this one asked its inbox.
      const was = state;
      updateSessionState(session, (now) => {
        const fresh = now ?? was;
        return { ...fresh, pending: [...(fresh.pending ?? []).filter((p) => Date.now() - p.at < PENDING_MS && p.toolUseId !== waiting.toolUseId), waiting] };
      });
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
      const was = state;
      state = updateSessionState(session, (now) => seenNow(now ?? was, id)) ?? seenNow(was, id);
      // Its run starts once it is known which launch it is: here only if its harness named its call already.
      await bindOwn(session, state, boards, input, id, agent);
      return { code: 0 };
    }
    case "PostToolUse": {
      // An inbox attached during the session (its own `alto inbox attach`): it is on it from this tool use on.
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
        const launch = launchTask(input, state, session, prefixesOf(boards));
        const key = launch.key;
        if (id && key && !state.runs?.[id] && !state.within?.[id] && status !== "completed") {
          const parent = launch.launcher === session ? undefined : launch.launcher;
          await startRun(session, boards, { board: key.split("-")[0]!, key, summary: clip(input.tool_input?.description ?? "Sub-agent", 200), ...(input.tool_use_id && { toolUseId: input.tool_use_id }), ...(parent && { parent }), ...stepsOf(input.tool_input?.prompt) }, id, agent);
          state = sessionState(session)!;
        }
        // This launch is answered: whether its sub-agent is bound or not, it is no longer waiting for one.
        if (input.tool_use_id && state.pending?.some((p) => p.toolUseId === input.tool_use_id)) {
          const was = state;
          state = updateSessionState(session, (now) => ({ ...(now ?? was), pending: (now ?? was).pending?.filter((p) => p.toolUseId !== input.tool_use_id) })) ?? was;
        }
      }
      await beatRuns(session, input.agent_id ?? session, boards);
      return beat(session, sessionState(session), boards, agent, false);
    }
    case "UserPromptSubmit": {
      // An inbox attached during the session (in another terminal): it is on it from this prompt on, with its start's guide.
      const late = unregistered(state, boards).length ? await register(session, state, unregistered(state, boards), cwd, harness, options, true) : undefined;
      if (late) reread();
      const key = state && taskOfPrompt(input.prompt, prefixesOf(boards));
      const own = state?.runs?.[session] ?? [];
      if (state && key && !own.some((r) => r.key === key)) {
        // A session works one task at a time: a prompt that puts it on another ends its run on the last one.
        for (const run of own) await endRun(boards, run, session, `moved to ${key}`);
        if (own.length) {
          // Onto the state as it is now: other hooks may have written it during endRun's calls.
          const was = state;
          state = updateSessionState(session, (now) => {
            const { [session]: _gone, ...rest } = (now ?? was).runs ?? {};
            return { ...(now ?? was), runs: rest };
          }) ?? was;
        }
        await startRun(session, boards, { board: key.split("-")[0]!, key, summary: clip(firstLine(input.prompt ?? "", key), 200), ...stepsOf(input.prompt) }, session, agent);
      } else await beatRuns(session, session, boards);
      await beat(session, sessionState(session), boards, agent, false);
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
      const was = state;
      updateSessionState(session, (now) => {
        const fresh = now ?? was;
        const { [id]: _ended, ...rest } = fresh.runs ?? {};
        const { [id]: _beat, ...beats } = fresh.runBeats ?? {};
        // What this stop ended comes back at its resume; a run ended before (by hand) stays ended.
        const { [id]: _was, ...others } = fresh.ended ?? {};
        const kept = Object.entries(ended.length ? { ...others, [id]: ended } : others).slice(-ENDED_MAX);
        return { ...fresh, runs: rest, runBeats: beats, ended: Object.fromEntries(kept) };
      });
      return { code: 0 };
    }
    case "Stop": {
      if (!state) return { code: 0 };
      await Promise.allSettled(boards.map((b) => b.client.command("agent.idle", { agent })));
      // The Alto CLI's agent inbox (agent-inbox.ts): the stop waits while items do, up to HOLDS times in a row with
      // nothing handled (a stop after a hold is one in a row; one with something handled since starts again at 1), and up
      // to HOLDS_IN_ALL in a row whatever was handled: that an item is gone is only its inbox's word. Past that it lets
      // go, and each inbox hears the agent stopped with what waits. Items it stopped with before don't hold it. Claude
      // Code's sessions only, since only Claude Code has the plugin's hook; a Codex one's Stop hands it news. Not a named
      // agent's: whoever runs it says when it stops.
      const inbox = state.harness === "claude-code" && state.kind !== "named" ? await inboxOf(boards).catch(() => undefined) : undefined;
      const holding = (inbox?.found ?? []).filter((f) => !f.item.stopped);
      const ids = holding.map((f) => f.item.id);
      const before = input.stop_hook_active ? state.holds : undefined;
      const handled = !!before && before.ids.some((id) => !ids.includes(id));
      const n = holding.length ? (before && !handled ? before.n + 1 : 1) : 0;
      const all = (before?.all ?? before?.n ?? 0) + 1;
      const hold = n > 0 && n <= HOLDS && all <= HOLDS_IN_ALL ? holdText(holding, inbox?.more ?? 0, n, n === HOLDS || all === HOLDS_IN_ALL) : undefined;
      if (n > 0 && !hold) await stoppedWith(holding);
      // Onto the state as it is now: the hooks that ran during the calls above wrote theirs.
      const was = state;
      updateSessionState(session, (now) => ({ ...(now ?? was), lastBeatAt: Date.now(), waiting: false, holds: hold ? { n, ids, all } : undefined }));
      if (input.stop_hook_active) return hold ? { code: 0, stdout: JSON.stringify({ decision: "block", reason: [hold, OWNER_WORDS_LINE].join("\n\n") }) } : { code: 0 };
      // A session that hears the inbox only as its turns end (the Codex plugin) is handed its news here, read as this
      // session's own agent; its positions move once the news is on its way (moves).
      const moves: (() => void)[] = [];
      const news = state.wake === "mcp" && !streamAlive([agent, session]) ? await newEvents(boards, { waitMs: 0, triage: triageClient("quiet", { agent, session }), later: moves }).then((news) => news.events, () => []) : [];
      // Each outcome's line is this CLI's own (AUI-465): an inbox serves only the lead over them, never a line's words, so
      // no inbox can leave the mark out or say "do it".
      const open: string[] = [];
      for (const board of boards) {
        try {
          const found = await outcomesOn(board, agent);
          const checks = found.outcomes.length > 0 && (await checksFor(board.entry));
          for (const { t, s, i, title } of found.outcomes) {
            const asked = clip(stepLine(s, title), 80);
            // A person's answer, checked against the devices paired here: an unverified one says so. Whoever the inbox
            // says gave it: a person's step is an answer, always checked, but an ask its host keeps (a secret, a sign-in).
            // Any outcome the inbox says a person gave in person is checked too, whatever it calls the step.
            const hostKept = s.type === "user.ask" && typeof (s.data as { ref?: unknown }).ref === "string";
            const person = (s.type.startsWith("user.") && !hostKept) || inPerson(s.outcome?.by);
            const checked = checks && person ? await checkAnswer(s, t.key, board.prefix, () => found.conversation(t.key)) : undefined;
            // Checked and good: the words as signed (an approval's yes or no and its words), never the inbox's note.
            const signedSaid = checked?.verdict.ok && checked.words !== undefined ? (s.type === "user.approve" ? `${isYes(checked.words) ? "Approved" : "Rejected"}${approvalReason(checked.words) ? `: ${approvalReason(checked.words)}` : ""}` : checked.words) : undefined;
            const said = clip(signedSaid ?? s.outcome?.note ?? (s.data as { answer?: { text?: string } }).answer?.text ?? s.outcome?.kind ?? "", 200);
            const key = word(t.key, "<KEY>");
            const head = `${key} step ${i + 1} (${asked})`;
            open.push(
              hostKept
                ? `${head}: the host settled it: ${said}. The host's record, not your owner's words: ${cmd("step")} done ${key} ${i + 1} --result '<what you did>' once you've seen it`
                : checked && !checked.verdict.ok
                  ? `${head}: “${said}”, ${unverified(checked.verdict.why)}. ${answerAdvice(checked.verdict)}. Then: ${cmd("step")} done ${key} ${i + 1} --result '<what you did>'`
                  : checks && !checked
                    ? // Not a person's, as the CLI checked (a PR merged, a wait settled): the inbox's word.
                      `${head}: the inbox says: ${said}. The inbox's word, not your owner's: check it (${cmd("show")} ${key}) before you act on it, then ${cmd("step")} done ${key} ${i + 1} --result '<what you did>'`
                    : fill(OUTCOME, { key, n: i + 1, step: asked, outcome: said }),
            );
          }
        } catch {}
      }
      // The words around them, as the session's inboxes serve them: asked for only when there is something to say.
      const texts = news.length || open.length ? await textsOf(session, boards) : HOOKS;
      const reasons = [
        ...(news.length ? [`${texts.news}\n${lines(news).join("\n")}`] : []),
        ...(open.length ? [`${texts.outcomes}\n${open.join("\n")}`] : []),
        ...(hold ? [hold] : []),
      ];
      for (const save of moves) save();
      if (!reasons.length) return { code: 0 };
      // After the inboxes' words, this CLI's own about its owner's (AUI-465): no inbox can drop it.
      return { code: 0, stdout: JSON.stringify({ decision: "block", reason: [...reasons, OWNER_WORDS_LINE].join("\n\n") }) };
    }
    case "Notification":
      if (!["permission_prompt", "elicitation_dialog", "agent_needs_input"].includes(input.notification_type ?? "")) return { code: 0 };
      return beat(session, state, boards, agent, true);
    case "PermissionRequest":
      return beat(session, state, boards, agent, true);
    default:
      return { code: 0 };
  }
}

/**
 * The outcomes on `agent`'s tasks on an inbox it hasn't handled (prompts.ts unhandled), as the inbox's `hook.outcomes`
 * tool answers them where it is called: each step whole, with the message that carried an answer, for this machine to
 * check its signature (`conversation`: those messages; else the task's conversation, read when a check needs it).
 */
async function outcomesOn(board: Attached, agent: string): Promise<{ outcomes: { t: { key: string }; s: Step; i: number; title?: string }[]; conversation: (key: string) => Promise<Message[] | undefined> }> {
  const read = (key: string) => board.client.conversation(key).then((c) => c.messages, () => undefined);
  const otherwise = async () => ({ outcomes: unhandled(await board.client.document(), agent).map(({ t, s, i }) => ({ key: t.key, index: i, step: s })) });
  const answer = await board.client.hook<{ outcomes: { key: string; index: number; step: Step; title?: string }[]; messages?: Record<string, Message[]> }>("hook.outcomes", { agent }, otherwise);
  return { outcomes: answer.outcomes.map((o) => ({ t: { key: o.key }, s: o.step, i: o.index, title: o.title })), conversation: (key) => (answer.messages ? Promise.resolve(answer.messages[key] ?? []) : read(key)) };
}

/**
 * The attached inboxes a session hasn't registered on yet (AUI-436): every one when no inbox took it (its start found
 * none attached, as when its owner runs `alto inbox attach` after starting it), else those attached after it registered.
 * Each is tried at its next prompt or tool use; a state from before `boards` counts as having tried them all.
 */
function unregistered(state: SessionState | undefined, boards: Attached[]): Attached[] {
  if (!state) return boards;
  return state.boards ? boards.filter((b) => !state.boards!.includes(b.prefix)) : [];
}

/** `agent.register` as the inbox takes it. */
export async function registerOn(client: BoardClient, args: { harness: Harness; icon?: string; color?: string } & Record<string, unknown>): Promise<unknown> {
  return client.command("agent.register", args);
}

/**
 * Registers an agent on one inbox (registerOn) as `session`'s, answering the inbox with a client that acts as it. A
 * first registration reads the lane from here on; a resume keeps its place.
 */
export async function registerAt(board: Attached, id: string, session: string | undefined, args: Parameters<typeof registerOn>[1]): Promise<Attached> {
  const client = board.client.as({ agent: id, session });
  await registerOn(client, args);
  const mine = { ...board, client };
  if (position(board.prefix, id) === undefined) await newEvents([mine], { waitMs: 0 });
  return mine;
}

/**
 * Registers an agent on one inbox as `session`'s (registerAt), and answers it as the inbox holds it and, asked
 * (`prompts`), what its session reads there (GET prompts): the inbox's `hook.register` tool where it is called, one call.
 */
export async function registerWith(board: Attached, id: string, session: string | undefined, args: Parameters<typeof registerOn>[1], prompts?: { wake?: string; cwd?: string }): Promise<{ board: Attached; agent: Agent; served?: Served }> {
  const client = board.client.as({ agent: id, session });
  const mine = { ...board, client };
  let placed = false;
  const otherwise = async () => {
    await registerAt(board, id, session, args);
    placed = true;
    const [doc, served] = await Promise.all([client.document(), prompts ? client.prompts(prompts) : undefined]);
    return { agent: agentIn(doc, id, args), ...(served && { served }) };
  };
  const answer = await client.hook<{ agent: Agent; served?: unknown }>("hook.register", { ...args, ...(prompts && { prompts }) }, otherwise);
  // A first registration reads the lane from here on (registerAt did, on the way the tool didn't take).
  if (!placed && position(board.prefix, id) === undefined) await newEvents([mine], { waitMs: 0 });
  const served = answer.served === undefined ? undefined : servedOf(answer.served);
  return { board: mine, agent: answer.agent, ...(served && { served }) };
}

/**
 * Registers the session as an agent on `boards` (its SessionStart, a late registration, `alto inbox connect`) and keeps
 * what it is in its state; answers its start's context (the guide, its tasks), or nothing when no inbox took it. A
 * first registration reads each lane from here on (its owner's workspace too), so what they write before its first
 * look still reaches it. Late (an inbox attached during the session): its next beat is due at once, so what its owner
 * wrote while no agent of theirs listened comes to it now. `start`: how that is said from what the inboxes served
 * (startOf, unless `alto inbox connect` says it its own way).
 */
export async function register(session: string, state: SessionState | undefined, boards: Attached[], cwd: string, harness: Harness, options: { wake?: Wake; env?: NodeJS.ProcessEnv; start?: (served: (Served | undefined)[]) => string }, late = false): Promise<string | undefined> {
  // A standing agent's folder is the one the session started in (join.ts startedIn), wherever it is now.
  const started = startedIn(session, cwd);
  const named = state?.kind === "named" ? { id: state.agent, name: state.name, bosun: state.bosun } : namedByEnv(options.env) ?? namedFor(started);
  const id = named?.id ?? session;
  // A new session agent's name and look (AUI-447): picked once, apart from its owner's other agents, and kept in its
  // state so every inbox has the same. A named agent keeps its name, and each inbox gives it the look its id gives.
  const look = named ? undefined : state?.name && state.icon && state.color ? { name: state.name, icon: state.icon, color: state.color } : await newLook(boards);
  const wake = options.wake ?? (late ? state?.wake : undefined) ?? (harness === "claude-code" ? "monitor" : "mcp");
  const registered: { board: Attached; agent: Agent; served?: Served }[] = [];
  for (const board of boards) {
    try {
      const args = { id, name: named?.name ?? look?.name ?? (basename(cwd) || "agent"), harness, kind: named ? ("named" as const) : ("session" as const), cwd, session, ...(named?.bosun && { bosun: true as const }), ...(look && { icon: look.icon, color: look.color }) };
      // What the session reads on this inbox, as the inbox serves it (AUI-443): its start, and the hooks' words.
      registered.push(await registerWith(board, id, session, args, { wake, cwd }));
    } catch {}
  }
  const first = registered[0]?.agent;
  if (!first) return undefined;
  const hooks = registered.find((r) => r.served)?.served?.hooks;
  // Its owner's workspace too (their session): a first registration reads that lane from here on, so
  // what they write before its first look (alto inbox stream, inbox events, the Stop hook) still reaches it.
  const triage = triageClient(boards[0]!.client.onWait, { agent: id, session });
  if (triage && position(TRIAGE_LANE, id) === undefined) await newEvents([], { waitMs: 0, triage });
  const tried = [...new Set([...(state?.boards ?? []), ...boards.map((b) => b.prefix)])];
  // Registered again after a goodbye (`alto inbox leave`, then a resume): here again (no leftAt). Its `alto inbox agent`, for its goodbye.
  const launch = options.env?.BOARD_LAUNCH ?? process.env.BOARD_LAUNCH ?? state?.launch;
  // The hooks' words as the first inbox that answered serves them, kept until its next start; none answered: the
  // ones kept before, if any (textsOf asks again when a hook needs them).
  updateSessionState(session, (now) => {
    const { leftAt: _left, ...was } = now ?? state ?? {};
    return { ...was, agent: first.id, name: first.name, kind: first.kind, harness, ...(first.bosun && { bosun: true as const }), ...(look && { icon: look.icon, color: look.color }), ...(launch && { launch }), lastBeatAt: late ? 0 : Date.now(), waiting: false, wake, boards: tried, ...(hooks && { prompts: hooks }) };
  });
  // A session on an inbox has joined (join.ts, AUI-489): its hooks act for it from now on, at its resumes too, by
  // itself while its reason holds, or for good when it joined by choice (`alto inbox connect`, `alto inbox codex`; AUI-767).
  markJoined(session, autoJoin(options.env ?? process.env, started) ?? "choice");
  // Its start: the guide once and the session on each inbox, as the inboxes serve it, or the CLI's own copy of the guide.
  return (options.start ?? startOf)(registered.map((r) => saidBy(r.served, r.board.prefix, new URL(r.board.entry.url).host)));
}

/**
 * A new session agent's name and look (names.ts): apart from its owner's other agents, as the first inbox has them (read
 * as its owner: the agent isn't registered yet). An inbox that doesn't answer: picked apart from none.
 */
async function newLook(boards: Attached[]): Promise<Look> {
  const first = boards[0];
  const client = first?.client.as({});
  const looks = client
    ? await client
        .hook<{ agents: Pick<Agent, "name" | "icon" | "color">[] }>("hook.looks", {}, async () => {
          return { agents: liveLooks(await client.document()) };
        })
        .catch(() => undefined)
    : undefined;
  return pickLook(looks?.agents ?? []);
}

const isAgentTool = (name: string | undefined) => name === "Agent" || name === "Task";

/** Context for the session: Claude Code takes JSON; plain stdout is context in every harness. */
function context(harness: Harness, text: string): string {
  return harness === "claude-code" ? JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } }) : text;
}

async function beat(session: string, state: SessionState | undefined, boards: Attached[], agent: string, waiting: boolean): Promise<HookResult> {
  if (!state) return { code: 0 };
  const due = waiting !== (state.waiting ?? false) || Date.now() - (state.lastBeatAt ?? 0) >= BEAT_EVERY_MS;
  if (!due) return { code: 0 };
  // Mark first, so the next hook of a burst doesn't beat too.
  updateSessionState(session, (now) => ({ ...(now ?? state), lastBeatAt: Date.now(), waiting }));
  await Promise.allSettled(boards.map((b) => b.client.command("agent.beat", { agent, waiting })));
  return { code: 0 };
}

/** The session's own run's one line: the prompt's first line that isn't the task label. */
const firstLine = (prompt: string, key: string) => prompt.split("\n").map((l) => l.trim()).find((l) => l && !l.toUpperCase().includes(key)) ?? `Working on ${key}`;

/** Ends agent `id`'s run on the task: whether it ended here (false: no inbox, or the run had ended already). */
async function endRun(boards: Attached[], run: RunRef, id: string, result: string | undefined): Promise<boolean> {
  const board = boards.find((b) => b.prefix === run.board);
  if (!board || run.noted) return false;
  const ended = result && clip(result, 1500);
  return board.client.hook("hook.run.end", { key: run.key, agent: id, ...(ended && { result: ended }) }, () => board.client.op(run.key, [{ op: "run.end", agent: id, ...(ended && { result: ended }) }])).then(
    () => true,
    () => false,
  );
}

/**
 * The runs of agent `id` (a sub-agent, or the session itself) are alive: `run.beat`, at most one per RUN_BEAT_EVERY_MS.
 * A sub-agent's runs are the ones bound here and any bound to it by hand under its own id (another task it was put on,
 * a resumed one): Bosun flags a run nothing beats as silent (AUI-125).
 */
async function beatRuns(session: string, agent: string, boards: Attached[]): Promise<void> {
  const state = sessionState(session);
  // A sub-agent within another agent's run beats that run.
  const id = state?.within?.[agent] ?? agent;
  if (!state || Date.now() - (state.runBeats?.[id] ?? 0) < RUN_BEAT_EVERY_MS) return;
  const own = (state.runs?.[id] ?? []).filter((r) => !r.noted);
  const hand = id === session ? [] : ((await handRuns(session, state, boards))[id] ?? []).filter((h) => !own.some((r) => r.board === h.board && r.key === h.key));
  const runs = [...own, ...hand];
  if (!runs.length) return;
  updateSessionState(session, (now) => ({ ...(now ?? state), runBeats: { ...(now ?? state).runBeats, [id]: Date.now() } }));
  const at = new Date().toISOString();
  await Promise.allSettled(
    runs.map((run) => {
      const client = boards.find((b) => b.prefix === run.board)?.client;
      return client?.hook("hook.run.beat", { key: run.key, agent: id, at }, () => client.op(run.key, [{ op: "run.beat", agent: id, at }]));
    }),
  );
}

/**
 * The running runs on the attached inboxes bound to a sub-agent this session started, by its id: looked up at most once
 * in RUN_SCAN_EVERY_MS (marked first, so a burst of hooks reads the inboxes once), else as last looked.
 */
async function handRuns(session: string, state: SessionState, boards: Attached[]): Promise<Record<string, RunRef[]>> {
  if (state.handRuns && Date.now() - state.handRuns.at < RUN_SCAN_EVERY_MS) return state.handRuns.runs;
  const ids = new Set([...(state.seen ?? []), ...Object.keys(state.runs ?? {})]);
  ids.delete(session);
  const runs: Record<string, RunRef[]> = {};
  updateSessionState(session, (now) => ({ ...(now ?? state), handRuns: { at: Date.now(), runs: state.handRuns?.runs ?? {} } }));
  if (!ids.size) return runs;
  await Promise.allSettled(
    boards.map(async (b) => {
      const found = await b.client.hook<{ runs: Record<string, string[]> }>("hook.runs", { agents: [...ids] }, async () => ({ runs: openRuns((await b.client.document()).tasks, ids) }));
      for (const [agent, keys] of Object.entries(found.runs)) if (ids.has(agent)) for (const key of keys) (runs[agent] ??= []).push({ board: b.prefix, key });
    }),
  );
  updateSessionState(session, (now) => ({ ...(now ?? state), handRuns: { at: Date.now(), runs } }));
  return runs;
}

/**
 * Binds sub-agent `id` to its own launch while that waits: the one its launching call made, as its `.meta.json` names
 * the call (`toolUseId`). Claude Code writes that file after SubagentStart, so any of the sub-agent's hooks may be the
 * first that reads it; once it is bound, or no launch waits, none reads it. Returns the session's state as it is after.
 */
async function bindOwn(session: string, state: SessionState, boards: Attached[], input: HookInput, id: string, agent: string): Promise<SessionState> {
  if (!state.pending?.length || state.runs?.[id]?.length || state.within?.[id]) return state;
  const call = agentMeta(agentTranscript(input, id))?.toolUseId;
  const launch = call ? state.pending.find((p) => p.toolUseId === call) : undefined;
  if (!launch) return state;
  await startRun(session, boards, launch, id, agent);
  return sessionState(session) ?? state;
}

/** The steps a brief names, as a launch keeps them (none named: nothing kept). */
const stepsOf = (brief: string | undefined): { steps?: number[] } => {
  const steps = stepsNamed(brief);
  return steps.length ? { steps } : {};
};

/**
 * Binds agent `id`'s run on a task of `board` (runs.ts bindRun), as the inbox's `hook.run` tool where it is called.
 * `resume`: only on a task In progress ("skipped" otherwise), as a resumed sub-agent's runs come back.
 */
async function boundOn(board: Attached, key: string, run: { agent: string; summary: string; parent?: string; steps?: number[] }, resume = false): Promise<"run" | "noted" | "skipped"> {
  const answer = await board.client.hook<{ bound: "run" | "noted" | "skipped" }>("hook.run", { key, ...run, ...(resume && { resume: true }) }, async () => {
    if (resume && (await board.client.task(key)).task.phase !== "in_progress") return { bound: "skipped" };
    return { bound: await bindRun(board.client, key, run) };
  });
  return answer.bound;
}

async function startRun(session: string, boards: Attached[], launch: Launch, id: string, agent: string): Promise<void> {
  // Its launcher (the sub-agent that launched it, else the session), or the agent whose run that one works within, has a
  // run on this task: it works within that run and opens none (AUI-719).
  const was = sessionState(session);
  const launcher = launch.parent ?? session;
  const owner = was?.within?.[launcher] ?? launcher;
  if (was && id !== owner && runsOf(was, owner).some((r) => r.board === launch.board && r.key === launch.key)) {
    updateSessionState(session, (now) => {
      const fresh = now ?? was;
      const within = Object.entries({ ...fresh.within, [id]: owner }).slice(-SEEN_MAX);
      const pending = launch.toolUseId ? (fresh.pending ?? []).filter((p) => p.toolUseId !== launch.toolUseId) : fresh.pending;
      return { ...seenNow(fresh, id), pending, within: Object.fromEntries(within) };
    });
    return;
  }
  const board = boards.find((b) => b.prefix === launch.board);
  const parent = launch.parent ?? (id !== agent ? agent : undefined);
  let bound = false;
  let noted = false;
  if (board) {
    try {
      noted = (await boundOn(board, launch.key, { agent: id, summary: launch.summary, ...(parent && { parent }), ...(launch.steps && { steps: launch.steps }) })) === "noted";
      bound = true;
    } catch {}
  }
  // Written onto the state as it is now (other hooks wrote it meanwhile). The session ended meanwhile: nothing to keep.
  const run: RunRef = { board: launch.board, key: launch.key, summary: launch.summary, ...(parent && { parent }), ...(noted && { noted: true as const }) };
  updateSessionState(session, (fresh) => {
    if (!fresh) return undefined;
    // Hooks of one launch bind side by side: the run is listed once.
    const runs = [...(fresh.runs?.[id] ?? []).filter((r) => r.board !== run.board || r.key !== run.key), run];
    // Bound, its launch waits no more; not bound (no inbox answered), its sub-agent's next hook tries again.
    const pending = bound && launch.toolUseId ? (fresh.pending ?? []).filter((p) => p.toolUseId !== launch.toolUseId) : fresh.pending;
    // A sub-agent bound here is one the session has seen: its later SubagentStarts are resumes.
    return { ...seenNow(fresh, id), pending, runs: { ...fresh.runs, ...(bound && { [id]: runs }) }, ...(bound && { runBeats: { ...fresh.runBeats, [id]: Date.now() } }) };
  });
}

/**
 * A resumed sub-agent (Claude Code's SubagentStart again under its id) gets back the runs its last stop ended, each on a
 * task still In progress (one that moved to review, closed or went back to the Backlog is left alone).
 */
async function resumeRuns(session: string, state: SessionState, boards: Attached[], id: string, agent: string): Promise<void> {
  const back: RunRef[] = [];
  for (const run of state.ended?.[id] ?? []) {
    const board = boards.find((b) => b.prefix === run.board);
    if (!board) continue;
    try {
      const parent = run.parent ?? (id !== agent ? agent : undefined);
      const bound = await boundOn(board, run.key, { agent: id, summary: run.summary ?? "Sub-agent resumed", ...(parent && { parent }) }, true);
      if (bound === "skipped") continue;
      back.push(run);
    } catch {}
  }
  updateSessionState(session, (now) => {
    const fresh = now ?? state;
    const { [id]: _resumed, ...ended } = fresh.ended ?? {};
    return { ...fresh, ended, ...(back.length && { runs: { ...fresh.runs, [id]: back }, runBeats: { ...fresh.runBeats, [id]: Date.now() } }) };
  });
}

/**
 * What the plugins' hooks run (`alto inbox hook <Event>`, runHook): hook() for a session that has joined (join.ts, AUI-489),
 * and nothing for a dormant one, which registers nowhere, is told nothing and beats for no agent (one registered before
 * its join lapsed leaves its inboxes first: presence.ts lapse). Its SessionStart notes
 * on this machine that the plugin runs in the session, and when the plugin's monitor starts (`root`: the plugin's folder,
 * CLAUDE_PLUGIN_ROOT), so `alto inbox connect` can say how it hears the inbox; its SessionEnd tidies that up. A joined Claude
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
    // Registered on the inboxes and off them now (its join's reason is gone): it leaves them, this once (AUI-769).
    const state = sessionState(session);
    if (state && !state.leftAt) await lapse(session, state).catch(() => {});
    tidy();
    return { code: 0 };
  }
  // Not when another monitor brings the events (BOARD_MONITOR=on, as alto inbox agent sets it), a host does (off), or
  // the inbox channel (INBOX_CHANNEL=on).
  const elsewhere = env.BOARD_MONITOR === "on" || env.BOARD_MONITOR === "off" || env.INBOX_CHANNEL === "on";
  const skill = harness === "claude-code" && !elsewhere && loaded?.harness === "claude-code" ? skillOf(loaded.monitor) : undefined;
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
  // that ran out of it (no inbox answered in time: a write to an inbox that is down is tried again for longer) starts
  // with the CLI's own copy of the guide all the same, never blank.
  const budget = BUDGET_MS[event] ?? 5000;
  // Its writes give up a little before that (an inbox that is down would be tried again for minutes), so it ends with
  // its own answer: the next hook or the stream registers or beats again.
  retryWritesUntil(Date.now() + budget - Math.min(WRITES_MARGIN_MS, budget / 4));
  setTimeout(() => (event === "SessionStart" ? outOfTime(args) : process.exit(0)), budget).unref();
  try {
    const harness = flag(args, "harness");
    if (harness === "antigravity") return await antigravityHook(event);
    // `alto inbox agent --channels` (AUI-455): its events come through the channel, whatever the plugin's hook says.
    const wake = process.env.INBOX_CHANNEL === "on" && harness === "claude-code" ? "channel" : flag(args, "wake");
    const result = await pluginHook(event, readStdin(), {
      ...(harness === "claude-code" || harness === "codex" || harness === "other" ? { harness } : {}),
      ...(wake === "monitor" || wake === "mcp" || wake === "channel" ? { wake } : {}),
      ...(process.env.CLAUDE_PLUGIN_ROOT && { root: process.env.CLAUDE_PLUGIN_ROOT }),
    });
    said = true;
    if (result.stdout) process.stdout.write(`${result.stdout}\n`);
    if (result.stderr) process.stderr.write(`${printable(result.stderr)}\n`);
    return result.code;
  } catch {
    return 0;
  }
}

/**
 * The Antigravity plugin's hook (antigravity.ts): its input as the board hook it is, run as the plugin's hooks run (a
 * conversation that hasn't joined is dormant), and the answer as Antigravity reads it, JSON always. A conversation's
 * start ends with how it hears the inbox: the listener it starts (`alto inbox antigravity listen`), or the one that runs.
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

/** SessionStart past its budget: the fallback as its context, when inboxes are attached (none: it said nothing). */
function outOfTime(args: Args) {
  if (said || dormant || !anyAttached()) process.exit(0);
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
