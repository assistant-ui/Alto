// A copy of assistant-ui/board packages/cli/src/codex-wake.ts at 67686c274f99a336fc61e2ccf7203eded88e58e4: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * `board codex`: Codex, with the board's events put into its thread, so an idle Codex agent hears the board the way a
 * Claude Code session hears it from the plugin's monitor. A prototype (AUI-256), beside the Codex plugin, which it
 * doesn't change: the agentdoc way (assistant-ui/agentdoc's `codex app-server` attachment), done for the board.
 *
 * 1. It runs `codex app-server` itself, on a loopback WebSocket that only a holder of a fresh capability token may open
 *    (`--ws-auth capability-token --ws-token-sha256`), and connects to it (codex-app-server.ts).
 * 2. Codex's TUI runs on that server (`codex --remote <url> --remote-auth-token-env …`), in this terminal. With
 *    `--headless` there is no TUI: board starts the thread itself (HEADLESS_THREAD), and prints what the agent says.
 * 3. When the thread starts (`thread/started`), the session is registered on the attached boards as the plugin's
 *    SessionStart hook registers it (the same code: a named agent for its folder or BOARD_AGENT, else the thread's own
 *    session agent), and the guide is its first turn.
 * 4. The agent's `board stream` runs in this process (stream.ts: its position, its beats, its mark, and first what
 *    already waits on the agent), and each line it prints goes into the thread (codex-app-server.ts deliver): a new turn when the thread is idle, into the running turn
 *    when it works. A new top-level thread in the TUI (/new, a resume) takes over: it is registered, and the stream
 *    follows it.
 * 5. The thread's status (`thread/status/changed`) is the agent's presence: working, waiting on its owner (an
 *    approval), idle.
 * 6. When the TUI exits, the stream stops, the session ends as the plugin's SessionEnd hook ends it, and the app server
 *    is stopped. If the app server ends first, so does this.
 *
 * Sub-agent runs and "Card: KEY" binding stay with the plugin's hooks (they need the tool calls, which only the
 * thread's subscriber sees): with the plugin installed both run, and the registration is the same agent.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { resolve } from "node:path";
import { Usage } from "./args.ts";
import { attached } from "./boards.ts";
import { saveSessionState, sessionState } from "./config.ts";
import { findCodex } from "./codex.ts";
import { AppServerError, connectAppServer, deliver, isTopLevel, type AppServer, type ThreadInfo } from "./codex-app-server.ts";
import { hook } from "./hooks.ts";
import { inboxClient } from "./inbox.ts";
import { stream } from "./stream.ts";

/** What each delivered line starts with: the session's start the board serves for wake "app-server" tells the agent so. */
export const EVENTS_LEAD = 'Board events (from board codex). Act on each one (its "next" is the command to run):';
const TOKEN_ENV = "BOARD_CODEX_REMOTE_TOKEN";
/**
 * A headless thread has nobody to approve anything, so it asks for nothing ("never"), and it needs the network: its
 * `board` commands reach the board. Codex's default sandbox has none (codex-cli 0.142.5: every `board` write hung), and
 * the app server's own `-c` doesn't reach a thread it starts. So: its folder writable, the network on.
 */
const HEADLESS_THREAD = { approvalPolicy: "never", sandbox: "workspace-write", config: { sandbox_workspace_write: { network_access: true } } };
const CONNECT_MS = 20_000;

export type CodexWakeOptions = {
  headless?: boolean;
  /** Codex's home (CODEX_HOME) for the app server and the TUI. */
  codexHome?: string;
  /** Arguments for the TUI (with --headless: for the app server, e.g. `-c key=value`). */
  extra?: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** Lines for the person: with a TUI, held until it exits (the terminal is its). */
  out: (line: string) => void;
  err: (line: string) => void;
  /** Ends the run (SIGTERM, SIGHUP; with --headless, SIGINT too): the TUI and the app server stop. */
  signal?: AbortSignal;
};

const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });

type Ended = { code: number | null; signal: NodeJS.Signals | null; error?: Error };
const ended = (child: ChildProcess): Promise<Ended> =>
  new Promise((done) => {
    child.once("error", (error) => done({ code: 127, signal: null, error }));
    child.once("exit", (code, signal) => done({ code, signal }));
  });

/** Stops a child: SIGTERM, then SIGKILL if it is still there after `graceMs`. */
async function stop(child: ChildProcess, gone: Promise<Ended>, graceMs = 3000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), graceMs);
  await gone;
  clearTimeout(timer);
}

export async function runCodexWake(options: CodexWakeOptions): Promise<number> {
  const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env), ...(options.codexHome && { CODEX_HOME: resolve(options.codexHome) }) };
  // Codex is its own harness: a Claude Code session this was started from is not its session (its id would win in
  // identity.ts for every board command Codex runs). A named agent (BOARD_AGENT) stays: that one is chosen on purpose.
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CLAUDECODE", "BOARD_SESSION"]) delete env[name];
  env.BOARD_HARNESS = "codex";
  if (!attached().length) throw new Usage("No board is attached here. Run: board attach <url>   (the URL is in the board's \"Connect an agent\" dialog)");
  const bin = findCodex(env);
  const cwd = options.cwd ?? process.cwd();
  const extra = options.extra ?? [];
  // With a TUI the terminal is its: what board has to say waits until it exits.
  const held: string[] = [];
  const say = (line: string) => (options.headless ? options.err(line) : held.push(line));

  // 1. The app server, on a free loopback port, behind a token only this process and its TUI know.
  const token = randomBytes(32).toString("hex");
  const tokenSha = createHash("sha256").update(token).digest("hex");
  let appServer: ChildProcess | undefined;
  let appServerGone: Promise<Ended> | undefined;
  let server: AppServer | undefined;
  let url = "";
  let stderr = "";
  let threadId: string | undefined;
  let stopStream: (() => Promise<void>) | undefined;
  let queue: Promise<void> = Promise.resolve();
  let following: Promise<void> = Promise.resolve();
  let finished = false;
  const onNotification = (method: string, params: unknown) => notified(method, params);
  for (let attempt = 0; attempt < 3 && !server; attempt++) {
    url = `ws://127.0.0.1:${await freePort()}`;
    // Its own process group: a Ctrl-C in the terminal is the TUI's to handle, and must not end the server under it.
    const child = spawn(bin, ["app-server", "--listen", url, "--ws-auth", "capability-token", "--ws-token-sha256", tokenSha, ...(options.headless ? extra : [])], { env, cwd, stdio: ["ignore", "ignore", "pipe"], detached: true });
    child.stderr!.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
    const gone = ended(child);
    let exited: Ended | undefined;
    void gone.then((e) => (exited = e));
    const until = Date.now() + CONNECT_MS;
    let lastError: unknown;
    while (!exited && Date.now() < until && !server) {
      try {
        server = await connectAppServer(url, { token, timeoutMs: 5000, onNotification, onRequest: (method) => answer(method), onClose: () => void closed() });
      } catch (error) {
        lastError = error;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    if (server) {
      appServer = child;
      appServerGone = gone;
      break;
    }
    await stop(child, gone);
    if (exited?.error) throw new Usage(`codex app-server didn't start: ${exited.error.message}`);
    // Ended at once (the port was taken between the look and the listen): another port. Anything else: say why.
    if (!exited || attempt === 2) throw new Usage(`Couldn't reach codex app-server at ${url}: ${lastError instanceof Error ? lastError.message : String(lastError)}${stderr ? `\nIt said: ${stderr.trim().slice(-600)}` : ""}`);
  }
  if (!server || !appServer || !appServerGone) throw new Usage("codex app-server didn't start.");

  // 2. The board side: the session on the boards, its stream, its presence, the events into the thread.
  const send = (text: string, what: string) => {
    const target = threadId;
    if (!target) return;
    queue = queue.then(async () => {
      try {
        const how = await deliver(server!, target, text);
        if (options.headless) options.out(`board → codex (${how === "started" ? "new turn" : "into the running turn"}): ${what}`);
      } catch (error) {
        say(`board codex: couldn't put ${what} into Codex's thread: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  };
  const presence = (status: { type?: string; activeFlags?: string[] } | undefined) => {
    const session = threadId;
    const state = session ? sessionState(session) : undefined;
    if (!session || !state) return;
    const waiting = status?.type === "active" && (status.activeFlags ?? []).some((f) => f === "waitingOnApproval" || f === "waitingOnUserInput");
    saveSessionState(session, { ...state, lastBeatAt: Date.now(), waiting });
    for (const board of attached({ agent: state.agent, session })) {
      const command = status?.type === "idle" ? board.client.command("agent.idle", { agent: state.agent }) : board.client.command("agent.beat", { agent: state.agent, ...(waiting && { waiting }) });
      void command.catch(() => {});
    }
  };
  const follow = async (session: string, threadCwd: string) => {
    await stopStream?.();
    const start = await hook("SessionStart", { session_id: session, cwd: threadCwd, source: "startup", hook_event_name: "SessionStart" }, { harness: "codex", wake: "app-server", env });
    const state = sessionState(session);
    if (!state) {
      say("board codex: the session didn't register on any attached board (is it signed in? board whoami). Its events won't reach it.");
      return;
    }
    if (start.stdout) send(start.stdout, "the board's guide");
    const abort = new AbortController();
    // As `board stream` runs for the plugin's monitor: every attached board, and the person's own Inbox when attached;
    // it starts with what already waits on the agent (AUI-451).
    const identity = { agent: state.agent, session };
    const inbox = inboxClient(identity);
    const running = stream(attached(identity), { signal: abort.signal, open: true, ...(inbox && { inbox }), write:(line) => send(`${EVENTS_LEAD}\n${line}`, line.length > 120 ? `${line.slice(0, 117)}...` : line) }).catch((error) => {
      say(`board codex: the board's events stopped: ${error instanceof Error ? error.message : String(error)}`);
    });
    stopStream = async () => {
      abort.abort();
      await running;
    };
    say(`board codex: ${state.name} (${state.agent}) hears ${attached().map((b) => b.prefix).join(", ")}: events go into Codex thread ${session}.`);
  };
  function notified(method: string, params: unknown) {
    if (method === "thread/started") {
      const thread = (params as { thread?: ThreadInfo } | undefined)?.thread;
      // The headless thread is board's own (set when thread/start answers); with a TUI, the newest top-level one.
      if (options.headless || !isTopLevel(thread) || thread.id === threadId) return;
      const previous = threadId;
      threadId = thread.id;
      following = following.then(() =>
        settle(async () => {
          // The last thread's stream stops before it ends, so none of its lines go to the new one.
          await stopStream?.();
          if (previous) await hook("SessionEnd", { session_id: previous, cwd }, { harness: "codex", env });
          await follow(thread.id, thread.cwd ?? cwd);
        }),
      );
    } else if (method === "thread/status/changed") {
      const { threadId: id, status } = (params ?? {}) as { threadId?: string; status?: { type?: string; activeFlags?: string[] } };
      if (id && id === threadId) presence(status);
    } else if (options.headless && method === "item/completed") {
      const item = (params as { threadId?: string; item?: { type?: string; text?: string } } | undefined)?.item;
      if (item?.type === "agentMessage" && item.text) options.out(`codex: ${item.text}`);
    } else if (options.headless && method === "error") {
      const message = (params as { error?: { message?: string } } | undefined)?.error?.message;
      if (message) options.err(`codex: ${message}`);
    }
  }
  // Codex asks the thread's subscriber to approve: with a TUI that is the TUI (its person answers, whoever started the
  // turn); headless it is board, with nobody to ask, so it declines (the thread asks for none: HEADLESS_THREAD).
  function answer(method: string): unknown {
    if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
      say(`board codex: declined ${method} (no one to ask with --headless)`);
      return { decision: "decline" };
    }
    return undefined;
  }
  /** A step of the board side that may fail (a board that doesn't answer): said, and the run goes on. */
  async function settle(step: () => Promise<void>) {
    try {
      await step();
    } catch (error) {
      say(`board codex: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  async function closed() {
    if (!finished) say("board codex: the connection to codex app-server closed.");
  }

  // 3. The thread: board's own (headless), or the TUI's.
  let tui: ChildProcess | undefined;
  let tuiGone: Promise<Ended> | undefined;
  const ignoreSigint = () => {};
  if (options.headless) {
    try {
      const started = await server.request<{ thread: { id: string } }>("thread/start", { cwd, ...HEADLESS_THREAD });
      threadId = started.thread.id;
    } catch (error) {
      await stop(appServer, appServerGone);
      throw new Usage(`Codex didn't start a thread: ${error instanceof AppServerError ? error.message : String(error)}`);
    }
    following = following.then(() => settle(() => follow(threadId!, cwd)));
  } else {
    // The TUI reads Ctrl-C itself; this process stays for it.
    process.on("SIGINT", ignoreSigint);
    tui = spawn(bin, ["--remote", url, "--remote-auth-token-env", TOKEN_ENV, ...extra], { env: { ...env, [TOKEN_ENV]: token }, cwd, stdio: "inherit" });
    tuiGone = ended(tui);
  }

  // 4. Until the TUI exits, the run is stopped (headless), or the app server ends.
  const aborted = new Promise<"stopped">((done) => {
    if (!options.signal) return;
    if (options.signal.aborted) done("stopped");
    options.signal.addEventListener("abort", () => done("stopped"), { once: true });
  });
  const outcome = await Promise.race([appServerGone.then((e) => ({ server: e })), ...(tuiGone ? [tuiGone.then((e) => ({ tui: e }))] : []), aborted]);
  finished = true;
  process.off("SIGINT", ignoreSigint);
  await following.catch(() => {});
  await stopStream?.();
  await queue;
  if (threadId) await hook("SessionEnd", { session_id: threadId, cwd }, { harness: "codex", env }).catch(() => undefined);
  server.close();
  // The TUI goes with its server (it would sit on a dead connection), and with a stop of this run.
  if (tui && tuiGone) await stop(tui, tuiGone);
  await stop(appServer, appServerGone);
  if (!options.headless) for (const line of held) options.err(line);
  if (outcome === "stopped") return 0;
  if ("server" in outcome) {
    options.err(`board codex: codex app-server ended (${outcome.server.signal ?? `exit ${outcome.server.code}`}).${stderr ? ` It said: ${stderr.trim().slice(-600)}` : ""}`);
    return 1;
  }
  const t = outcome.tui;
  if (t.error) {
    options.err(`board codex: Codex didn't start: ${t.error.message}`);
    return 1;
  }
  return t.code ?? 1;
}
