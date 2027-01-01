/**
 * An agent's presence (AUI-447; the owner, Nov 27: "the agents when disconnecting should disappear", "how to allow
 * graceful disconnect"). Connected is its `alto inbox stream` open (the plugin's monitor, for the session's whole life);
 * beats are for its runs. It disconnects three ways, the first one counting:
 *
 * 1. Its goodbye, `agent.gone` (`reason`: `exit` or `leave`) on each attached inbox and in its owner's workspace: it
 *    shows as gone at once, and his sessions go to another agent of his. The SessionEnd hook says it (hooks.ts), and so
 *    does `alto inbox leave` for an agent that wants out mid-session (its hooks and its stream go quiet: `leftAt`).
 * 2. `alto inbox agent`, the parent of Claude Code, says it for each session it started once claude exits for any reason
 *    (goodbyeLaunch: a crash, a kill, a hook that ran out of time), unless that session said it already.
 * 3. A crash or a lost network: its stream closes, and the inbox and the workspace count it gone 20 s later unless it
 *    opens again (a reconnect within that is no flicker).
 *
 * `alto inbox rename '<name>'`: the agent's own name on every attached inbox (`agent.update`), kept for its next sessions.
 */
import { cmd } from "./edition.ts";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { attached, type Attached } from "./boards.ts";
import { Refused, type Identity, type OnWait } from "./client.ts";
import { configDir, dropSessionState, sessionState, updateSessionState, type SessionState } from "./config.ts";
import { triageClient, type TriageClient } from "./triage.ts";
import { dropJoined, renameNamed } from "./join.ts";

type GoodbyeReason = "exit" | "leave";

/** How long a goodbye waits for an inbox that doesn't answer: a harness's end never hangs on one. */
const GOODBYE_MS = 2_000;
/** `alto inbox leave`: how long it lets a beat already on its way land before its goodbye (the stream looks every second). */
const SETTLE_MS = 300;

/**
 * Says goodbye as the identity's agent on the given inboxes (each attached one) and in its owner's workspace. Refusals and
 * inboxes that don't answer are let be (the stream's close says it anyway). Answers how many took it.
 */
export async function goodbye(identity: Identity, reason: GoodbyeReason, boards: Attached[] = attached("quiet", identity), triage: TriageClient | null | undefined = triageClient(boards[0]?.client.onWait ?? "quiet", identity)): Promise<number> {
  const agent = identity.agent;
  if (!agent) return 0;
  const quick = <T extends { retry: { budgetMs: number; sleep: (ms: number) => Promise<void> } }>(client: T) => ((client.retry = { ...client.retry, budgetMs: GOODBYE_MS }), client);
  const results = await Promise.allSettled([
    ...boards.map(async ({ client }) => {
      quick(client);
      return client.command("agent.gone", { agent, reason });
    }),
    ...(triage ? [quick(triage).triageCommand("agent.gone", { reason })] : []),
  ]);
  return results.filter((r) => r.status === "fulfilled").length;
}

/**
 * `alto inbox leave`: the session's agent says goodbye mid-session (reason `leave`) and goes quiet: its hooks and its stream
 * do nothing more (`leftAt`) until it registers again (a resumed session's start, `alto inbox agent register`).
 */
export async function leave(onWait: OnWait, session: string | undefined, identity: Identity): Promise<{ agent: string; boards: number }> {
  const agent = identity.agent;
  if (!agent) throw new Error(`There is no agent here to leave: run ${cmd("leave")} inside a registered session (or with BOARD_AGENT).`);
  const boards = attached(onWait, identity);
  // Quiet first, so no beat of a hook or the stream after the goodbye brings it back; one already on its way lands first.
  const state = session ? sessionState(session) : undefined;
  if (session && state) {
    updateSessionState(session, (now) => ({ ...(now ?? state), leftAt: Date.now() }));
    await new Promise((r) => setTimeout(r, SETTLE_MS));
  }
  // It leaves the inbox (AUI-489): dormant again, its resumes too, until it joins again (alto inbox connect).
  if (session) dropJoined(session);
  const took = await goodbye(identity, "leave", boards);
  return { agent, boards: took };
}

/**
 * A session that joined the inboxes by itself, and whose reason is gone (join.ts joinedOf, AUI-767), leaves them once,
 * at the first hook that finds it dormant (AUI-769): its goodbye (reason `leave`) on each attached inbox, so none keeps
 * it as an agent that should hear it, and it goes quiet (`leftAt`). Its owner's workspace is not told: a session agent
 * harness-launcher runs still answers in its session there.
 */
export async function lapse(session: string, state: SessionState): Promise<void> {
  updateSessionState(session, (now) => ({ ...(now ?? state), leftAt: Date.now() }));
  dropJoined(session);
  await goodbye({ agent: state.agent, session }, "leave", undefined, null);
}

/**
 * `alto inbox agent`'s goodbye once Claude Code exits (BOARD_LAUNCH, `launch`): each session that registered under it and is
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

/**
 * `alto inbox rename '<name>'`: the identity's agent is called `name` on every attached inbox (`agent.update`), and its
 * sessions from now on: a session agent's state, a named agent's entry in named.json (every one of its id, or one of
 * its own). Answers the inboxes that took it.
 */
export async function rename(onWait: OnWait, session: string | undefined, identity: Identity, name: string): Promise<{ agent: string; boards: string[]; refused: string[] }> {
  const agent = identity.agent;
  if (!agent) throw new Error(`There is no agent here to rename: run ${cmd("rename")} inside a registered session (or with BOARD_AGENT).`);
  const boards = attached(onWait, identity);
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
  // Kept here only once an inbox took it: a name every inbox refused would be sent again at the next start.
  if (boards.length && !took.length) return { agent, boards: took, refused };
  const state = session ? sessionState(session) : undefined;
  if (session && state) updateSessionState(session, (now) => ({ ...(now ?? state), name }));
  // A named agent's name is kept in named.json (join.ts), so its next sessions keep it.
  if (state?.kind === "named" || (!state && process.env.BOARD_AGENT === agent)) renameNamed(agent, name);
  return { agent, boards: took, refused };
}
