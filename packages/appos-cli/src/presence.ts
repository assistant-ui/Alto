// A copy of assistant-ui/board packages/cli/src/presence.ts at c23673c6ba03666134c5d1a121e0fd4502e2ec76: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * An agent's presence (AUI-447; the owner, Nov 27: "the agents when disconnecting should disappear", "how to allow
 * graceful disconnect"). Connected is its `board stream` open (the plugin's monitor, for the session's whole life);
 * beats are for its runs. It disconnects three ways, the first one counting:
 *
 * 1. Its goodbye, `agent.gone` (`reason`: `exit` or `leave`) on each attached board and in its owner's workspace: it
 *    shows as gone at once, and his sessions go to another agent of his. The SessionEnd hook says it (hooks.ts), and so
 *    does `board leave` for an agent that wants out mid-session (its hooks and its stream go quiet: `leftAt`).
 * 2. `board agent`, the parent of Claude Code, says it for each session it started once claude exits for any reason
 *    (goodbyeLaunch: a crash, a kill, a hook that ran out of time), unless that session said it already.
 * 3. A crash or a lost network: its stream closes, and the board and the workspace count it gone 20 s later unless it
 *    opens again (a reconnect within that is no flicker).
 *
 * `board rename '<name>'`: the agent's own name on every attached board (`agent.update`), kept for its next sessions.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { attached, type Attached } from "./boards.ts";
import { Refused, type Identity } from "./client.ts";
import { configDir, dropSessionState, readJson, saveSessionState, sessionState, writeJson, type SessionState } from "./config.ts";
import { inboxClient, type InboxClient } from "./inbox.ts";
import { dropJoined } from "./join.ts";

export type GoodbyeReason = "exit" | "leave";

/** How long a goodbye waits for a board that doesn't answer: a harness's end never hangs on one. */
const GOODBYE_MS = 2_000;
/** `board leave`: how long it lets a beat already on its way land before its goodbye (the stream looks every second). */
const SETTLE_MS = 300;

/**
 * Says goodbye as the identity's agent on the given boards (each attached one) and in its owner's workspace. Refusals and
 * boards that don't answer are let be (the stream's close says it anyway); a board from before `reason` is told without
 * it. Answers how many took it.
 */
export async function goodbye(identity: Identity, reason: GoodbyeReason, boards: Attached[] = attached(identity), inbox: InboxClient | null | undefined = inboxClient(identity)): Promise<number> {
  const agent = identity.agent;
  if (!agent) return 0;
  const quick = <T extends { retry: { budgetMs: number; sleep: (ms: number) => Promise<void> } }>(client: T) => ((client.retry = { ...client.retry, budgetMs: GOODBYE_MS }), client);
  const results = await Promise.allSettled([
    ...boards.map(async ({ client }) => {
      quick(client);
      try {
        return await client.command("agent.gone", { agent, reason });
      } catch (error) {
        if (error instanceof Refused && error.status === 400) return client.command("agent.gone", { agent });
        throw error;
      }
    }),
    ...(inbox ? [quick(inbox).inboxCommand("agent.gone", { reason })] : []),
  ]);
  return results.filter((r) => r.status === "fulfilled").length;
}

/**
 * `board leave`: the session's agent says goodbye mid-session (reason `leave`) and goes quiet: its hooks and its stream
 * do nothing more (`leftAt`) until it registers again (a resumed session's start, `board agent register`).
 */
export async function leave(session: string | undefined, identity: Identity): Promise<{ agent: string; boards: number }> {
  const agent = identity.agent;
  if (!agent) throw new Error("There is no agent here to leave: run board leave inside a registered session (or with BOARD_AGENT).");
  const boards = attached(identity);
  // Quiet first, so no beat of a hook or the stream after the goodbye brings it back; one already on its way lands first.
  const state = session ? sessionState(session) : undefined;
  if (session && state) {
    saveSessionState(session, { ...state, leftAt: Date.now() });
    await new Promise((r) => setTimeout(r, SETTLE_MS));
  }
  // It leaves the board (AUI-489): dormant again, its resumes too, until it joins again (board connect).
  if (session) dropJoined(session);
  const took = await goodbye(identity, "leave", boards);
  return { agent, boards: took };
}

/**
 * A session that joined the boards by itself, and whose reason is gone (join.ts joinedOf, AUI-767), leaves them once,
 * at the first hook that finds it dormant (AUI-769): its goodbye (reason `leave`) on each attached board, so none keeps
 * it as an agent that should hear it, and it goes quiet (`leftAt`). Its owner's workspace is not told: a session agent
 * harness-launcher runs still answers in its session there.
 */
export async function lapse(session: string, state: SessionState): Promise<void> {
  saveSessionState(session, { ...state, leftAt: Date.now() });
  dropJoined(session);
  await goodbye({ agent: state.agent, session }, "leave", undefined, null);
}

/**
 * `board agent`'s goodbye once Claude Code exits (BOARD_LAUNCH, `launch`): each session that registered under it and is
 * still here (its SessionEnd didn't run, or didn't finish) says it now, reason `exit`, and its state goes. Answers the
 * agents that said it.
 */
export async function goodbyeLaunch(launch: string): Promise<string[]> {
  const dir = join(configDir(), "sessions");
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const said: string[] = [];
  await Promise.allSettled(
    files.map(async (file) => {
      const session = file.slice(0, -".json".length);
      const state = sessionState(session);
      if (state?.launch !== launch) return;
      if (!state.leftAt) await goodbye({ agent: state.agent, session }, "exit");
      dropSessionState(session);
      said.push(state.agent);
    }),
  );
  return said;
}

/** Named agents' names given with `board rename` (named.json, hooks.ts namedByEnv), so their next sessions keep them. */
type NamedFile = Record<string, { id: string; name: string; bosun?: true }>;

/**
 * `board rename '<name>'`: the identity's agent is called `name` on every attached board (`agent.update`), and its
 * sessions from now on: a session agent's state, a named agent's entry in named.json (every one of its id, or one of
 * its own). Answers the boards that took it.
 */
export async function rename(session: string | undefined, identity: Identity, name: string): Promise<{ agent: string; boards: string[]; refused: string[] }> {
  const agent = identity.agent;
  if (!agent) throw new Error("There is no agent here to rename: run board rename inside a registered session (or with BOARD_AGENT).");
  const boards = attached(identity);
  const took: string[] = [];
  const refused: string[] = [];
  for (const board of boards) {
    try {
      await board.client.command("agent.update", { agent, name });
      took.push(board.prefix);
    } catch (error) {
      if (error instanceof Refused) refused.push(`${board.prefix}: ${error.message}`);
      else throw error;
    }
  }
  const state = session ? sessionState(session) : undefined;
  if (session && state) saveSessionState(session, { ...state, name });
  if (state?.kind === "named" || (!state && process.env.BOARD_AGENT === agent)) {
    const file = join(configDir(), "named.json");
    const all = readJson<NamedFile>(file, {});
    const mine = Object.keys(all).filter((k) => all[k]!.id === agent);
    for (const k of mine) all[k] = { ...all[k]!, name };
    if (!mine.length) all[`agent:${agent}`] = { id: agent, name };
    writeJson(file, all);
  }
  return { agent, boards: took, refused };
}
