// A copy of assistant-ui/board packages/cli/src/wake.ts at c442be0a99902fc99c0036ee57d8b20bfbf16e50: change it there, then pnpm -C packages/cli sync:board.
/**
 * What `board codex` and `board antigravity` share: each runs its harness as a child, follows its session's board
 * events into it (one at a time, each led by the same words), and stops when the child exits or the run is stopped.
 */
import { cmd } from "./edition.ts";
import type { ChildProcess } from "node:child_process";

/** The variables that say which harness session a process is in: the harness started here is not that session. */
const SESSION_VARS = ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CLAUDECODE", "BOARD_SESSION", "CODEX_THREAD_ID", "ANTIGRAVITY_CONVERSATION_ID"];

/**
 * `env` without the session of the harness this was started from (its id would win in identity.ts for every board
 * command the new one runs), but `keep`, the new harness's own. A named agent (BOARD_AGENT) stays: that one is chosen
 * on purpose.
 */
export function withoutOtherSessions(env: NodeJS.ProcessEnv, keep: string): NodeJS.ProcessEnv {
  const own = { ...env };
  for (const name of SESSION_VARS) if (name !== keep) delete own[name];
  return own;
}

export const NOT_REGISTERED = `didn't register on any attached board (is it signed in? ${cmd("whoami")}). Its events won't reach it.`;

/** One line of `board stream` as the harness is handed it: led by `lead`, and named by its first 120 characters. */
export const eventsInto = (lead: string, send: (text: string, what: string) => void) => (line: string) => send(`${lead}\n${line}`, line.length > 120 ? `${line.slice(0, 117)}...` : line);

/** Tasks run one after another, in the order given; `idle` settles once all given so far have. */
export function serial(): { add: (task: () => Promise<void>) => void; idle: () => Promise<void> } {
  let queue: Promise<void> = Promise.resolve();
  return { add: (task) => void (queue = queue.then(task)), idle: () => queue };
}

export type Ended = { code: number | null; signal: NodeJS.Signals | null; error?: Error };

/** When a child exits, or fails to start (127). */
export const ended = (child: ChildProcess): Promise<Ended> =>
  new Promise((done) => {
    child.once("error", (error) => done({ code: 127, signal: null, error }));
    child.once("exit", (code, signal) => done({ code, signal }));
  });

/** Stops a child: `ask` (SIGTERM), then SIGKILL if it is still there after `graceMs`. */
export async function stop(child: ChildProcess, gone: Promise<Ended>, graceMs = 3000, ask: () => unknown = () => child.kill("SIGTERM")): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  ask();
  const timer = setTimeout(() => child.kill("SIGKILL"), graceMs);
  await gone;
  clearTimeout(timer);
}

/** Settles once `signal` aborts (never without one). */
export const aborted = (signal: AbortSignal | undefined): Promise<"stopped"> =>
  new Promise((done) => {
    if (!signal) return;
    if (signal.aborted) done("stopped");
    signal.addEventListener("abort", () => done("stopped"), { once: true });
  });

/** Runs `run` with a signal that any of `signals` to this process aborts, listening only while it runs. */
export async function stoppedBy<T>(signals: readonly NodeJS.Signals[], run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const end = () => controller.abort();
  for (const signal of signals) process.once(signal, end);
  try {
    return await run(controller.signal);
  } finally {
    for (const signal of signals) process.off(signal, end);
  }
}
