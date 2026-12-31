/**
 * The board's events in an Antigravity conversation (AUI-668), and Antigravity started on the board.
 *
 * `board antigravity listen`: the agent runs it once as a background daemon command (its start says so,
 * antigravity.ts antigravityHearing). It runs the agent's `board stream` in process (its position, beats and mark, as
 * `board codex`'s does) and puts each line into the conversation with `agentapi send-message <conversation> <text>`,
 * which Antigravity gives every command its agent runs (ANTIGRAVITY_AGENTAPI_EXE, with the language server's address
 * and token in the environment). Checked with Antigravity CLI 1.5.24: a message wakes an idle conversation as a new
 * turn, and one sent while a turn runs reaches that turn (after its current tool call). No other process can send one.
 *
 * - A conversation not on the board yet (no plugin, or it hadn't joined) joins here: it is registered as the plugin's
 *   SessionStart registers it, and its start is the first message. With the plugin it registered already and has it.
 * - One listener per conversation: a second one says so and ends (the first one's stream mark, listening.ts).
 * - Antigravity leaves a daemon running when agy exits, and has no hook for a session's end. So the listener watches
 *   the Antigravity process it runs under; when that is gone, the conversation's agent says its goodbye (as SessionEnd)
 *   and the listener ends. Stopped any other way (the agent kills it), it only stops: the conversation goes on, and
 *   hears the board as its turns end (the plugin's Stop hook).
 *
 * `board antigravity [--headless] [<agy arguments>]` (and `board agent --antigravity`): agy in this terminal, its
 * first prompt telling the agent to start the listener (LAUNCH_PROMPT), joined by BOARD_LAUNCH as `board agent`'s Claude
 * Code is. `--headless`: agy's stream-json mode with no terminal, for a standing agent; it prints what the agent says
 * and runs until stopped. Each conversation it ran that didn't say its goodbye says it once agy exits.
 */
import { alto, cmd } from "./edition.ts";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { alive } from "./proc.ts";
import { Usage } from "./args.ts";
import { NONE, attached } from "./boards.ts";
import { sessionState } from "./config.ts";
import { connectStart } from "./connect.ts";
import { AntigravityError, LAUNCH_PROMPT, LISTEN_COMMAND, QUOTE_TEXT, antigravityHearing, findAgy } from "./antigravity.ts";
import { hook } from "./hooks.ts";
import { triageClient } from "./triage.ts";
import { joinedOf } from "./join.ts";
import { streamAlive } from "./listening.ts";
import { goodbyeLaunch } from "./presence.ts";
import { stream } from "./stream.ts";
import { NOT_REGISTERED, aborted, ended, eventsInto, serial, stop as stopChild, withoutOtherSessions } from "./wake.ts";

/** What each message the listener sends starts with (its lines are the stream's, one list of events each). */
export const EVENTS_LEAD = `Board events (from ${LISTEN_COMMAND}). Act on each one (its "next" is the command to run):`;
/** The board commands a task is worked with, each taking words and FLAGS. Reads and task writes alone. */
const TASK_COMMANDS =
  "help|skill|events|tasks|show|log|thread|boards|bosun|feedback|presence|add|start|note|reply|place|step|run|claim|release|takeover|finish|move|ending|snooze|rank|edit|ack|watch|unwatch|session (?:show|list|say)|agent (?:adopt|inbox|list|beat|idle)";
/** The flags they take there: none names a file, a folder, a program or a sign-in. */
const FLAGS =
  "accept|after|agent|all|alone|at|back|backlog|before|board|burn|category|checklist|description|detail|due|end|event-id|everyone|expect|expires|follow-up|help|into|json|kind|link|merger|message|mine|multi|new|no-session|not-urgent|note|of|options|party|project|re|read|reason|recommended|ref|reply-to|required|result|review|reviewer|run|running|save|session|since|start|summary|target|text|title|top|type|until|urgent|user-text|wait|when-done|who|why|with";
/** What a shell takes as plain text, inside a word: quoted text it changes nothing in, or plain characters. */
const PLAIN = String.raw`(?:'[^']*'|"(?:[^"\\$\x60]|\\["\\$\x60])*"|[\w.,:/@%+=#-]|\\['"])`;
/** The start of a word that is no flag and no `-` (stdin). */
const FIRST = String.raw`(?:'(?:[^'-]|- )[^']*'|"(?:[^"\\$\x60-]|- |\\["\\$\x60])(?:[^"\\$\x60]|\\["\\$\x60])*"|[\w.,:/@%+]|\\['"])`;
const TEXT = `${FIRST}${PLAIN}*`;
const WORDS = `(?: --(?:${FLAGS})(?:=${PLAIN}*)?| ${TEXT})*`;
/** The flags of a command whose words could name another one (`triage attach`): each with its own value alone. */
const LISTING = String.raw`(?: --(?:all|json)| --(?:board|session)[ =]\w+)*`;

/**
 * agy's settings for a headless run (`--settings`, this run only): what its agent runs without asking, the commands a
 * task is worked with, as the guide and each event's `next` name them (`board …`; in the Alto CLI `alto board …` or `alto inbox …`, and
 * `alto …` for the ones it has at its top level). Everything else asks, so headless it is denied: a new command or flag
 * too, until it is added here. What a command takes only from stdin or a file has a form that takes it as text, which
 * BOARD_PLAIN_COMMANDS has the events name (text.ts plainCommands): a session's notes (`--text`). A file comes only with
 * --temp, never into the agent's folder under its sender's name.
 *
 * The rule is the whole command line, not its first words (agy matches a `regex:` rule against all of it): one of these
 * commands, or several joined with `&&`, each its name, then plain words and the flags here. So nothing stands before
 * the name and the shell has nothing to expand. Checked with Antigravity CLI 1.6.6.
 */
const headlessSettings = () => {
  const board = alto() ? "(?:(?:alto )?board|alto inbox)" : "board";
  const commands = [
    `${board} (?:${TASK_COMMANDS})${WORDS}`,
    `${board} (?:--help|(?:triage|inbox|session)${LISTING})`,
    // The categories, read alone: its other words (set, rename, assign, clear) change the board's settings.
    `${board} lanes(?: show)?(?: --json| --board[ =]\\w+)*`,
    `${board} session doc(?: s_\\w+)?(?: --json| --(?:session|base|rev)[ =]\\w+| --text[ =]${TEXT})*`,
    `${board} session end --session \\w+ --digest ${TEXT}`,
    `${board} attachment get \\w+ --temp(?: --board \\w+)?`,
    `${board} antigravity listen`,
    ...(alto() ? [`alto (?:help|skill|events|dismiss|agent (?:adopt|inbox|list|beat|idle))${WORDS}`, `alto (?:--help|inbox${LISTING})`] : []),
  ];
  const one = `(?:${commands.join("|")})(?: 2>&1)?`;
  return { permissions: { allow: [`command(regex:^${one}(?: && ${one})*$)`] } };
};
/** How often the listener looks whether the Antigravity process it runs under is still there. */
const WATCH_MS = 2000;

type Out = { out: (line: string) => void; err: (line: string) => void };

/** One process's parent and command line, as `ps` says them; nothing when it is gone. */
const psOf = (pid: number): Promise<{ ppid: number; command: string } | undefined> =>
  new Promise((done) =>
    execFile("ps", ["-o", "ppid=,command=", "-p", String(pid)], (error, stdout) => {
      const m = /^\s*(\d+)\s+(.*)$/.exec(String(stdout).trim());
      done(error || !m ? undefined : { ppid: Number(m[1]), command: m[2]! });
    }),
  );

/**
 * The Antigravity process this one runs under: the nearest ancestor that runs agentapi's program (agy itself, or the
 * app's language server), else the shell's parent (the process that started the command). Nothing on a platform
 * without `ps`.
 */
async function antigravityProcess(exe: string, from = process.ppid): Promise<number | undefined> {
  let real = exe;
  try {
    real = realpathSync(exe);
  } catch {}
  const chain: number[] = [];
  for (let pid = from, i = 0; pid > 1 && i < 12; i++) {
    const ps = await psOf(pid);
    if (!ps) break;
    if (ps.command.startsWith(exe) || ps.command.startsWith(real)) return pid;
    chain.push(pid);
    pid = ps.ppid;
  }
  return chain[1] ?? chain[0];
}

/** Puts `text` into the conversation with agentapi: resolves once Antigravity took it, else fails with what it said. */
export function sendMessage(exe: string, conversation: string, text: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((done, fail) =>
    execFile(exe, ["agentapi", "send-message", conversation, text], { env, timeout: 30_000, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      let said: { error?: string } = {};
      try {
        said = JSON.parse(String(stdout) || "{}");
      } catch {}
      if (error || said.error) fail(new Error(said.error ?? (String(stderr).trim() || error?.message || "agentapi failed")));
      else done();
    }),
  );
}

/** `pid`: the Antigravity process to watch (antigravityProcess's, unless a test gives its own). */
type ListenOptions = Out & { env?: NodeJS.ProcessEnv; cwd?: string; signal?: AbortSignal; watchMs?: number; pid?: number };

/** `board antigravity listen`: until its Antigravity process is gone (0, after the goodbye) or it is stopped (0). */
export async function runListen(options: ListenOptions): Promise<number> {
  const env = options.env ?? process.env;
  const session = env.ANTIGRAVITY_CONVERSATION_ID;
  const exe = env.ANTIGRAVITY_AGENTAPI_EXE;
  if (!session || !exe || !env.ANTIGRAVITY_LS_ADDRESS)
    throw new Usage(`${LISTEN_COMMAND} runs inside an Antigravity conversation, as a background command its agent starts (run_command with IsDaemon: true): only there can it put messages into the conversation. Elsewhere: ${cmd("antigravity")} starts Antigravity on the board.`);
  if (!attached().length) throw new Usage(NONE);
  const cwd = options.cwd ?? process.cwd();
  const say = (line: string) => options.err(`${LISTEN_COMMAND}: ${line}`);
  const queue = serial();
  const send = (text: string, what: string) => {
    queue.add(() =>
      sendMessage(exe, session, text, env).then(
        () => options.out(`board → antigravity: ${what}`),
        (error: Error) => say(`couldn't put ${what} into the conversation: ${error.message}`),
      ),
    );
  };

  let state = sessionState(session);
  if (state && !state.leftAt && streamAlive([state.agent, session])) {
    options.out(`${LISTEN_COMMAND}: one runs for this conversation already (${state.name}); it brings the board's events. Nothing to do.`);
    return 0;
  }
  // Not on the board yet (no plugin, or it hadn't joined): it joins here, and its start is the first message.
  if (!state || state.leftAt) {
    const start = await hook("SessionStart", { session_id: session, cwd, source: "startup" }, { harness: "antigravity", wake: "mcp", env, start: (served) => connectStart(served, antigravityHearing(true)) });
    state = sessionState(session);
    if (!state) throw new Usage(`This conversation ${NOT_REGISTERED}`);
    if (start.stdout) send(start.stdout, "the board's guide");
  }
  // On the board by itself once, and its reason is gone (join.ts, AUI-767): as its hooks, it follows nothing.
  const joined = () => !!joinedOf(session, env, cwd);
  if (!joined()) {
    options.out(`${LISTEN_COMMAND}: this conversation is off the board: its join has ended, so there is nothing to follow. Only its owner puts it back on (they can run ${cmd("connect")}).`);
    return 0;
  }

  const stop = new AbortController();
  const ended = new Promise<"stopped" | "gone">((done) => {
    const signal = options.signal;
    if (signal?.aborted) return done("stopped");
    signal?.addEventListener("abort", () => done("stopped"), { once: true });
    void (options.pid ? Promise.resolve(options.pid) : antigravityProcess(exe)).then((pid) => {
      if (!pid) return;
      const timer = setInterval(() => {
        if (alive(pid)) return;
        clearInterval(timer);
        done("gone");
      }, options.watchMs ?? WATCH_MS);
      stop.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
    });
  });
  const identity = { agent: state.agent, session };
  const triage = triageClient(identity);
  // What waits on the agent was in its start (wake "mcp" lists it), so the stream brings only what comes next.
  const running = stream(attached(identity), { signal: stop.signal, identity, joined, ...(triage && { triage }), write: eventsInto(EVENTS_LEAD, send) }).catch((error: unknown) => {
    say(`the board's events stopped: ${error instanceof Error ? error.message : String(error)}`);
  });
  options.out(`${LISTEN_COMMAND}: ${state.name} (${state.agent}) hears ${attached(identity).map((b) => b.prefix).join(", ")}; its events go into conversation ${session}.`);
  const why = await Promise.race([ended, running.then(() => "stopped" as const)]);
  stop.abort();
  await running;
  await queue.idle();
  // Antigravity is gone: the conversation ended (there is no hook for it), and its agent says goodbye.
  if (why === "gone") await hook("SessionEnd", { session_id: session, cwd }, { harness: "antigravity", env }).catch(() => undefined);
  return 0;
}

type AntigravityOptions = Out & { headless?: boolean; extra?: string[]; env?: NodeJS.ProcessEnv; cwd?: string; signal?: AbortSignal };

/**
 * `board antigravity`: agy with the board's first prompt, in this terminal until it exits (its exit code), or headless
 * until stopped. Ctrl-C is agy's in its terminal.
 */
export async function runAntigravity(options: AntigravityOptions): Promise<number> {
  // Antigravity is its own harness: a Claude Code or Codex session this was started from is not its conversation.
  const env = withoutOtherSessions(options.env ?? process.env, "ANTIGRAVITY_CONVERSATION_ID");
  if (!attached().length) throw new Usage(NONE);
  let bin: string;
  try {
    bin = findAgy(env);
  } catch (error) {
    throw new Usage(error instanceof AntigravityError ? error.message : String(error));
  }
  const cwd = options.cwd ?? process.cwd();
  const extra = options.extra ?? [];
  // Each conversation it starts joins by itself (join.ts autoJoin) and keeps this launch's id, for its goodbye.
  const launch = randomUUID();
  const childEnv = { ...env, BOARD_LAUNCH: launch, ...(alto() && { ALTO_LAUNCH: "1" }), BOARD_CWD: cwd };
  let child: ChildProcess;
  const ignoreSigint = () => {};
  if (options.headless) {
    // Nobody answers a permission prompt headless (agy denies what would ask): the commands of headlessSettings are
    // allowed for this run, unless the person gives agy settings of their own.
    const own = extra.includes("--settings");
    const settings = own ? [] : ["--settings", JSON.stringify(headlessSettings())];
    child = spawn(bin, ["--input-format", "stream-json", "--output-format", "stream-json", ...settings, ...extra], { env: { ...childEnv, ...(!own && { BOARD_PLAIN_COMMANDS: "1" }) }, cwd, stdio: ["pipe", "pipe", "pipe"] });
    let buffer = "";
    // setEncoding: a character whose bytes come in two chunks stays whole.
    child.stdout!.setEncoding("utf8").on("data", (d) => {
      buffer += d;
      for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        try {
          const e = JSON.parse(line) as { event?: string; conversation_id?: string; result?: { status?: string; response?: string; error?: string } };
          if (e.event === "init") options.out(`antigravity: conversation ${e.conversation_id}`);
          else if (e.event === "result") options.out(e.result?.status === "SUCCESS" ? `antigravity: ${(e.result.response ?? "").trim()}` : `antigravity: ${e.result?.status}${e.result?.error ? `: ${e.result.error}` : ""}`);
        } catch {}
      }
    });
    child.stderr!.setEncoding("utf8").on("data", (d: string) => options.err(d.trimEnd()));
    child.stdin!.on("error", () => {});
    child.stdin!.write(`${JSON.stringify({ event: "user", message: { content: own ? LAUNCH_PROMPT : `${LAUNCH_PROMPT} ${QUOTE_TEXT}` } })}\n`);
  } else {
    process.on("SIGINT", ignoreSigint);
    // The board's prompt first, unless the person gives agy one of their own.
    const own = extra.some((a) => a === "-i" || a === "--prompt-interactive" || a === "-p" || a === "--print" || a === "--prompt");
    child = spawn(bin, [...(own ? [] : ["-i", LAUNCH_PROMPT]), ...extra], { env: childEnv, cwd, stdio: "inherit" });
  }
  const exited = ended(child);
  const first = await Promise.race([exited, aborted(options.signal)]);
  // Headless: closing its input ends agy once its turn ends; a terminal's agy is asked to stop.
  if (first === "stopped") await stopChild(child, exited, 10_000, () => (options.headless ? child.stdin!.end() : child.kill("SIGTERM")));
  process.off("SIGINT", ignoreSigint);
  // Each conversation it ran that is still here says its goodbye (its listener says it too, once it sees agy gone).
  await goodbyeLaunch(launch).catch(() => []);
  const result = await exited;
  if (result.error) {
    options.err(`${cmd("antigravity")}: agy didn't start: ${result.error.message}`);
    return 1;
  }
  return first === "stopped" ? 0 : (result.code ?? 1);
}
