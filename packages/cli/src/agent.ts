/**
 * `board agent [--claude | --codex | --antigravity] [--channels] [<agent arguments>]`: a coding agent on the board. In a
 * terminal with no flag it asks which (AUI-488, @clack/prompts): Claude Code, Codex or Antigravity, each marked installed or not, the last one
 * picked here first (coding-agents.ts). A missing one it offers to install, showing the command, and runs it only on a
 * yes. Outside a terminal, or with a flag, it asks nothing: the last one picked, else Claude Code.
 *
 * Claude Code runs with the board plugin this package ships loaded for that run only (`--plugin-dir`; it stands in for
 * an installed board@agentbase of the same name): `board agent` never turns the plugin on for the user or a project. It
 * adds no system prompt (AUI-468): the plugin's SessionStart hook gives the session the board's one text, at a start, a
 * resume and after a compaction. Nobody tells the agent to check its board: the board's monitor starts with what
 * already waits on it (AUI-451). That monitor is board-monitor's (`monitor-plugin/`, loaded beside the board plugin,
 * with BOARD_MONITOR=on): the board plugin's own waits for a session to join (AUI-489: it is on for every session, and
 * dormant until one joins), and a session `board agent` starts has joined (BOARD_LAUNCH) and hears the board at once.
 * Once claude exits, for any reason, each session it ran that didn't say its goodbye says it now (AUI-447,
 * presence.ts): its agent disconnects at once. Codex runs as `board codex` runs it (codex-wake.ts:
 * its TUI on an app server of this CLI's, the session registered, the board's events put into its thread), and
 * Antigravity as `board antigravity` runs it (antigravity-wake.ts: agy told to start the board's listener first).
 *
 * Every other argument goes to the agent as it is (`board agent -c`, `board agent 'Fix the login'`), the agent has the
 * terminal, and `board agent` exits with its code.
 *
 * Before the agent starts, a board is attached here and its host has a sign-in (AUI-432, Simon: "calling board agent
 * should verify you're attached or otherwise prompt you for it"). In a terminal it asks for what is missing in the same
 * form: the board's URL, then `board attach <url>`; or a sign-in, `board login`. Outside a terminal, or with
 * --print-command, it asks nothing and says what to run.
 *
 * `board agent <subcommand>` (AGENT_SUBCOMMANDS) stays the CLI's own; `board agent -- list` sends "list" to the agent.
 */
import { spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { Usage } from "./args.ts";
import { SignedOut, auth, isLoopback, signInAt } from "./auth.ts";
import { NONE } from "./boards.ts";
import { CHANNEL_PLUGIN_ID, channelAfter, channelAllowlisted, channelInstalled, channelPreflight, readStatus } from "./channel-check.ts";
import { CodexError } from "./codex.ts";
import { AGENT_NAME, CODING_AGENTS, INSTALL, detect, lastPicked, locate, notInstalled, pickLabel, runInstall, savePicked, versionOf, type CodingAgent, type Installer } from "./coding-agents.ts";
import { boards } from "./config.ts";
import { goodbyeLaunch } from "./presence.ts";
import { CLI_DIR, reinstallCommand } from "./update.ts";
import { shellLine } from "./shell.ts";
import { stoppedBy } from "./wake.ts";
import { alto, cmd } from "./edition.ts";
import { envSession } from "./identity.ts";
import { TASK_KEY_PATTERN } from "./protocol.ts";

/** The `board agent` subcommands that are the CLI's own; any other first argument launches a coding agent. */
export const AGENT_SUBCOMMANDS = ["register", "list", "beat", "idle", "gone", "adopt", "assign", "name", "inbox"];

/** The Claude Code plugin where this CLI is installed (update.ts CLI_DIR): packages/cli/plugin in a checkout, the package's plugin/ once installed. */
export const PLUGIN_DIR = join(CLI_DIR, "plugin");

/**
 * `board agent --channels` (AUI-455, a trial): the board's events through a Claude Code channel (channel.ts) instead of
 * the plugin's monitor. Its plugin (board-channel, beside the board plugin) declares the `board channel` server. Two
 * ways to load it (channelRoute):
 *
 * - "allowlist" (AUI-491): this machine's managed settings put board-channel@agentbase on Claude Code's channel allowlist
 *   (channel-check.ts channelAllowlisted) and Claude Code has that plugin installed (channelInstalled, e.g. turned off
 *   for the user: `claude plugin install board-channel@agentbase && claude plugin disable board-channel@agentbase`).
 *   It is turned on for this run only (`--settings` with enabledPlugins) and named to Claude Code's own `--channels`:
 *   no dialog at the start, and -p works too.
 *   The Board CLI's alone: board-channel@agentbase is in the Board's marketplace and runs `board channel`; the Alto CLI
 *   has no such plugin to install, and always loads its own copy.
 * - "development", otherwise: the CLI's own copy, loaded by `--plugin-dir` (so `board-channel@inline`, which no
 *   allowlist entry lets in), named to the development flag (Claude Code confirms it at each start, and ignores it
 *   with -p).
 *
 * BOARD_CHANNEL=on lets the server follow the board and keeps the plugin's monitor from following it too, so each event
 * comes once: the monitor sleeps (an ended monitor is news Claude Code hands the model, a turn at each start);
 * BOARD_MONITOR=off as well. Each list flag (`--channels`, the development flag) takes every value up to the next
 * option, so an option follows it: a prompt after it stays a prompt.
 */
export const CHANNEL_PLUGIN_DIR = join(CLI_DIR, "channel-plugin");
export const CHANNEL_ENTRY = "plugin:board-channel@inline";
export const ALLOWED_CHANNEL_ENTRY = `plugin:${CHANNEL_PLUGIN_ID}`;
const CHANNEL_ENV = { BOARD_CHANNEL: "on", BOARD_MONITOR: "off" } as const;
/** The installed plugin on for this run only (Claude Code's `--settings`). */
export const CHANNEL_SETTINGS = JSON.stringify({ enabledPlugins: { [CHANNEL_PLUGIN_ID]: true } });

type ChannelRoute = "allowlist" | "development";

/** How `board agent --channels` loads the channel here: "allowlist" when this machine allowlists the installed plugin, else "development". */
export function channelRoute(env: NodeJS.ProcessEnv = process.env, managedDir?: string): ChannelRoute {
  return !alto() && channelInstalled(env) && channelAllowlisted(managedDir) ? "allowlist" : "development";
}

/**
 * The board's monitor from the session's start (AUI-489): board-monitor, a plugin of one monitor on `board stream`,
 * which `board agent` loads beside the board plugin. The board plugin's own monitor starts only with its `board:connect`
 * skill, since the plugin is on for every session and dormant until one joins; BOARD_MONITOR=on tells its hooks and
 * `board connect` that this one runs, so nobody is told to start that one too. The Alto CLI has none: its plugin is
 * never dormant, and its own monitor follows the boards from the session's start.
 */
export const MONITOR_PLUGIN_DIR = join(CLI_DIR, "monitor-plugin");
const MONITOR_ENV = { BOARD_MONITOR: "on" } as const;

/** Whether `board agent <rest>` launches a coding agent: anything but one of the CLI's own subcommands. */
export const launches = (rest: string[]): boolean => !AGENT_SUBCOMMANDS.includes(rest[0] ?? "");

/**
 * The word an agent's session gave `board agent` that is a mistaken command, never a prompt: one word alone, the name of
 * another of this CLI's `commands`, or a word and a task's key (`show AUI-1`). The agent it would start reads the same words that sent this
 * one here, and starts the next. After `--` it is a prompt.
 */
export const mistaken = (rest: string[], commands: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env): string | undefined =>
  (rest.length === 1 ? /^\w[\w.:-]*$/.test(rest[0]!) : commands.has(rest[0] ?? "") || (/^[a-z][a-z.-]*$/.test(rest[0] ?? "") && TASK_KEY_PATTERN.test(rest[1] ?? ""))) && (envSession(env) || env.CLAUDECODE) ? rest[0] : undefined;

export type Launch = {
  /** The program: BOARD_CLAUDE, else claude on the PATH. */
  bin: string;
  args: string[];
  /** --print-command: print the command instead of running it. */
  print: boolean;
  /** --channels: the board's events through the channel (CHANNEL_ENV added to claude's environment). */
  channels?: boolean;
  /** With --channels: how the channel is loaded (channelRoute). */
  route?: ChannelRoute;
  /** Added to claude's environment: MONITOR_ENV, or CHANNEL_ENV with --channels. */
  env: Record<string, string>;
};

/** `board agent`'s own flags; every other argument is the agent's. */
const OWN_FLAGS = ["--print-command", "--channels", "--claude", "--codex", "--antigravity"];

type AgentArgs = { print: boolean; channels: boolean; claude: boolean; codex: boolean; antigravity: boolean; pass: string[] };

/**
 * `board agent <rest>` split: its own flags (OWN_FLAGS), anywhere before a `--` (`--help` or `-h` first is runAgent's),
 * and the agent's arguments, every other one in its order. A `--` first only marks where the agent's arguments start
 * (for a prompt that is a subcommand's name).
 */
export function agentArgs(rest: string[]): AgentArgs {
  const end = rest.indexOf("--");
  const before = end < 0 ? rest : rest.slice(0, end);
  let pass = [...before.filter((a) => !OWN_FLAGS.includes(a)), ...(end < 0 ? [] : rest.slice(end))];
  if (pass[0] === "--") pass = pass.slice(1);
  const own = (flag: string) => before.includes(flag);
  return { print: own("--print-command"), channels: own("--channels"), claude: own("--claude"), codex: own("--codex"), antigravity: own("--antigravity"), pass };
}

/**
 * What `board agent <rest>` runs as Claude Code: the plugin and its monitor's (board-monitor), the channel's with
 * --channels, then the agent's arguments (agentArgs). It adds no prompt: what waits on the agent comes as the first
 * events of the board's monitor (stream.ts `open`, AUI-451). With --channels that monitor waits quietly while the
 * channel brings the events, and watches that the channel is heard (cli.ts `board stream`).
 */
export function claudeCommand(rest: string[], options: { pluginDir?: string; monitorDir?: string; channelDir?: string; env?: NodeJS.ProcessEnv; route?: ChannelRoute } = {}): Launch {
  const env = options.env ?? process.env;
  const pluginDir = options.pluginDir ?? PLUGIN_DIR;
  const { print, channels, pass } = agentArgs(rest);
  const route = options.route ?? "development";
  // Each list flag takes every value up to the next option: an option follows it.
  const channelArgs = !channels
    ? []
    : route === "allowlist"
      ? ["--channels", ALLOWED_CHANNEL_ENTRY, "--settings", CHANNEL_SETTINGS]
      : ["--dangerously-load-development-channels", CHANNEL_ENTRY, "--plugin-dir", options.channelDir ?? CHANNEL_PLUGIN_DIR];
  return {
    bin: env.BOARD_CLAUDE || "claude",
    args: ["--plugin-dir", pluginDir, ...(alto() ? [] : ["--plugin-dir", options.monitorDir ?? MONITOR_PLUGIN_DIR]), ...channelArgs, ...pass],
    print,
    ...(channels && { channels, route }),
    env: channels ? { ...CHANNEL_ENV, ...(route === "allowlist" && { BOARD_CHANNEL_ROUTE: "allowlist" }) } : { ...MONITOR_ENV },
  };
}

export { shellLine };

export const NO_CLAUDE = notInstalled("claude", shellLine(INSTALL.claude));

type Out = { out: (text: string) => void; err: (text: string) => void };
type Spawn = (bin: string, args: string[], options: SpawnOptions) => ReturnType<typeof nodeSpawn>;

/** What `board agent` runs when claude can't start yet (cli.ts agentSetup): `board attach <url> [--pair <code>]`, `board login <host>`, each answering its exit code. */
export type Setup = { attach: (url: string, io: Out, pair?: string) => Promise<number>; login: (host: string, io: Out) => Promise<number> };

/** Where the form reads and writes: the terminal, unless a test scripts the answers. */
type FormStreams = { input?: Readable; output?: Writable };

type Readiness = { none: boolean; signedOut: string[] };

/**
 * What stands between `board agent` and Claude Code: no board attached here (`none`; boards.json, as `board boards`
 * lists them), and the hosts of attached boards with no sign-in on this machine (`signedOut`; a board on this machine
 * takes none). Read from this machine's files, so a ready start stays immediate (a host's issuer is looked up once).
 */
async function readiness(): Promise<Readiness> {
  const entries = Object.values(boards());
  const hosts = [...new Set(entries.filter((e) => e.dev === undefined).map((e) => signInAt(e.url)))];
  const signedOut: string[] = [];
  for (const host of hosts) if (!(await (await auth(host)).whoami())) signedOut.push(host);
  return { none: !entries.length, signedOut };
}

/** The one line that says what to run, where `board agent` asks nothing. */
function missingLine(ready: Readiness): string {
  if (ready.none) return NONE;
  const [host] = ready.signedOut;
  return ready.signedOut.length === 1 ? new SignedOut(host).message : `Not signed in to ${ready.signedOut.join(", ")}. Run: ${cmd("login")}`;
}

/**
 * The form's answer: the board's URL, alone or in the dialog's whole Run line pasted (`alto attach '<url>' --pair <code>
 * && alto agent`, an older one's `board attach <url> && board agent`), out of its quotes, and that line's pairing code.
 */
function answered(value: string | undefined): { url: string; pair?: string } {
  const line = (value ?? "")
    .trim()
    .replace(/^(?:alto|board)\s+attach\s+/, "")
    .replace(/\s*&&\s*(?:alto|board)\s+agent\b.*$/, "");
  const [, word = line, pair] = /^(.*\S)\s+--pair\s+(\S+)$/.exec(line) ?? [];
  const quoted = /^(['"])(.*)\1$/.exec(word);
  return { url: quoted ? quoted[2]!.replaceAll(`'\\''`, "'") : word, pair };
}

/** What the URL field says of an answer that can't be a board's URL; nothing for one that can (attach checks the rest). */
function urlProblem(value: string | undefined): string | undefined {
  const text = answered(value).url;
  if (!text) return "Paste the URL from the dialog.";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "That isn't a URL. Copy it again from the dialog.";
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(text))) return "A board's URL is https (http only on this machine).";
  return undefined;
}

/** The form's question when no board is attached. */
export const URL_QUESTION = `Paste your board's URL from the Board's "Connect an agent" dialog`;

/** The picker's question (AUI-488). */
export const PICK_QUESTION = "Which coding agent?";

/**
 * The questions `board agent` asks in a terminal before the agent starts, in one frame (@clack/prompts, as
 * assistant-ui's own CLI; loaded only once one is asked, so a start that asks nothing never loads it): the first part
 * opens it with its title, a later one goes on in it.
 */
class Form {
  #p?: typeof import("@clack/prompts");
  opened = false;
  readonly streams: FormStreams;
  constructor(streams: FormStreams) {
    this.streams = streams;
  }
  /** The prompts, the frame opened with `title`; once it is open, `again` (if any) heads the next part. */
  async open(title: string, again?: string) {
    const p = (this.#p ??= await import("@clack/prompts"));
    if (!this.opened) p.intro(title, { output: this.streams.output });
    else if (again) p.log.step(again, { output: this.streams.output });
    this.opened = true;
    return p;
  }
  /** Closes the frame: the agent starts. */
  end(text: string) {
    if (this.opened) this.#p!.outro(text, { output: this.streams.output });
    this.opened = false;
  }
  /** Closes the frame: nothing starts. */
  cancel(text: string) {
    if (this.opened) this.#p!.cancel(text, { output: this.streams.output });
    this.opened = false;
  }
}

/**
 * The picker (AUI-488): Claude Code, Codex or Antigravity, each marked installed (its version) or not, the last one
 * picked on this machine first (else the first installed one, Claude Code when none is). Answers nothing when the person
 * cancels.
 */
async function pick(form: Form, env: NodeJS.ProcessEnv, codexApp: string | undefined): Promise<CodingAgent | undefined> {
  const found = await detect(env, codexApp);
  const p = await form.open(cmd("agent"));
  const choice = await p.select<CodingAgent>({
    message: PICK_QUESTION,
    // A missing one's install is offered once it is picked (offerInstall).
    options: CODING_AGENTS.map((agent) => ({ value: agent, label: pickLabel(agent, found[agent]) })),
    initialValue: lastPicked() ?? CODING_AGENTS.find((agent) => found[agent]) ?? "claude",
    ...form.streams,
  });
  if (!p.isCancel(choice)) return choice;
  form.cancel("No coding agent started.");
  return undefined;
}

/**
 * A missing agent, in a terminal: the install command, run only on a yes (`install`); on a no it is printed, and 0.
 * Outside a terminal: what to run, and 127. Answers nothing once the agent is installed, else the code to exit with.
 */
async function offerInstall(agent: CodingAgent, form: Form, how: { tty: boolean; io: Out; install: Installer; env: NodeJS.ProcessEnv; codexApp?: string }): Promise<number | undefined> {
  // Antigravity's installer is a script piped to a shell: named for the person to run, never run for them.
  if (agent === "antigravity") {
    if (how.tty) form.cancel(`${AGENT_NAME[agent]} isn't installed here.`);
    how.io.err(notInstalled(agent, ""));
    return 127;
  }
  const name = AGENT_NAME[agent];
  const command = shellLine(INSTALL[agent]);
  if (!how.tty) {
    how.io.err(notInstalled(agent, command));
    return 127;
  }
  const p = await form.open(`${name} isn't installed here`);
  const yes = await p.confirm({ message: `Install ${name} now with ${command}?`, ...form.streams });
  if (p.isCancel(yes) || !yes) {
    form.cancel(`${name} didn't start. To install it yourself: ${command}`);
    return 0;
  }
  p.log.step(`Running ${command}`, { output: form.streams.output });
  const code = await how.install(INSTALL[agent]);
  if (code) {
    form.cancel(`${command} didn't finish (exit ${code}). ${code === 127 ? "There's no npm on your PATH: install Node.js, which comes with it," : "See what npm said above,"} then run ${cmd("agent")} again.`);
    return code;
  }
  const where = locate(agent, how.env, how.codexApp);
  if (!where) {
    form.cancel(`${name} is installed, but there's no ${agent} on your PATH: add npm's global bin folder to it (npm prefix -g, then its bin), then run ${cmd("agent")} again.`);
    return 1;
  }
  const version = await versionOf(where.bin, how.env);
  p.log.success(`Installed ${name}${version ? ` ${version}` : ""}.`, { output: form.streams.output });
  return undefined;
}

/**
 * The part of the form before the agent can start: the board's URL when none is attached, attached as `board attach`
 * does (it signs in when needed); else a sign-in with each host that has none. Answers nothing when the agent may
 * start, else the code to exit with: 0 when the person cancels, the command's own when attaching or signing in failed.
 */
async function prepare(ready: Readiness, setup: Setup, form: Form, name: string): Promise<number | undefined> {
  const title = ready.none ? "No board is attached here" : "Not signed in";
  const p = await form.open(title, title);
  const { input, output } = form.streams;
  const line = (show: (text: string) => void) => (text: string) => void (text.trim() && show(text.trim()));
  const io: Out = { out: line((t) => p.log.message(t, { output })), err: line((t) => p.log.error(t, { output })) };
  const stop = (code: number) => {
    form.cancel(`${name} didn't start.`);
    return code;
  };
  if (ready.none) {
    const answer = await p.text({ message: URL_QUESTION, placeholder: "https://…", validate: urlProblem, input, output });
    if (p.isCancel(answer)) return stop(0);
    const { url, pair } = answered(answer);
    const code = await setup.attach(url, io, pair);
    if (code) return stop(code);
  } else {
    for (const host of ready.signedOut) {
      const yes = await p.confirm({ message: `Sign in to ${host} now?`, input, output });
      if (p.isCancel(yes)) return stop(0);
      if (!yes) continue;
      const code = await setup.login(host, io);
      if (code) return stop(code);
    }
  }
  return undefined;
}

type Wake = (options: { extra: string[]; env: NodeJS.ProcessEnv; out: Out["out"]; err: Out["err"]; signal: AbortSignal }) => Promise<number>;

/**
 * Starts a harness as `board codex` or `board antigravity` does (its wake module, loaded only then), in this terminal;
 * SIGTERM and SIGHUP end it. A Usage or CodexError is the person's to fix: exit 2.
 */
async function startWake(load: () => Promise<Wake>, args: string[], io: Out, env: NodeJS.ProcessEnv): Promise<number> {
  const run = await load();
  try {
    return await stoppedBy(["SIGTERM", "SIGHUP"], (signal) => run({ extra: args, env, out: io.out, err: io.err, signal }));
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return error instanceof Usage || error instanceof CodexError ? 2 : 1;
  }
}
const startAntigravity = (args: string[], io: Out, env: NodeJS.ProcessEnv) => startWake(async () => (await import("./antigravity-wake.ts")).runAntigravity, args, io, env);
const startCodex = (args: string[], io: Out, env: NodeJS.ProcessEnv) => startWake(async () => (await import("./codex-wake.ts")).runCodexWake, args, io, env);

export type AgentOptions = {
  usage: string;
  pluginDir?: string;
  monitorDir?: string;
  channelDir?: string;
  env?: NodeJS.ProcessEnv;
  spawn?: Spawn;
  setup?: Setup;
  tty?: boolean;
  form?: FormStreams;
  /** Runs an install command once the person says yes (coding-agents.ts runInstall; a test's stand-in). */
  install?: Installer;
  /** Starts Codex with the agent's arguments (startCodex; a test's stand-in). */
  codex?: (args: string[], io: Out, env: NodeJS.ProcessEnv) => Promise<number>;
  /** Starts Antigravity with the agent's arguments (startAntigravity; a test's stand-in). */
  antigravity?: (args: string[], io: Out, env: NodeJS.ProcessEnv) => Promise<number>;
  /** The Codex app's program (findCodex's own: Codex.app's on macOS, none elsewhere; a test's, its own or none). */
  codexApp?: string;
  /** Where this machine's Claude Code managed settings are (channel-check.ts managedSettingsDir; a test's). */
  managedDir?: string;
};

/**
 * Runs `board agent <rest>`: the coding agent in this terminal until it exits, answering its exit code (Claude Code:
 * 128 + the signal's number when a signal ended it). Ctrl-C is the agent's: the terminal sends it to both, and this
 * process waits for it. In a terminal (`tty`): the picker with none of --claude, --codex and --antigravity, an install of a missing
 * agent, and, with nothing attached or a host without a sign-in, the board's part (`setup`); else one line and its code.
 */
export async function runAgent(rest: string[], io: Out, options: AgentOptions): Promise<number> {
  const pluginDir = options.pluginDir ?? PLUGIN_DIR;
  const env = options.env ?? process.env;
  if (rest[0] === "--help" || rest[0] === "-h") {
    io.out(options.usage);
    return 0;
  }
  const own = agentArgs(rest);
  if (Number(own.claude) + Number(own.codex) + Number(own.antigravity) > 1) {
    io.err(`${cmd("agent")}: one of --claude, --codex or --antigravity.`);
    return 2;
  }
  // --channels is Claude Code's: it names Claude Code.
  if (own.codex && own.channels) {
    io.err(`${cmd("agent")} --channels is Claude Code's (its Board channel); Codex hears the board through ${cmd("codex")}. Leave out --channels or --codex.`);
    return 2;
  }
  if (own.antigravity && own.channels) {
    io.err(`${cmd("agent")} --channels is Claude Code's (its Board channel); Antigravity hears the board through ${cmd("antigravity listen")}. Leave out --channels or --antigravity.`);
    return 2;
  }
  const tty = options.tty ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const form = new Form(options.form ?? {});
  const named: CodingAgent | undefined = own.codex ? "codex" : own.antigravity ? "antigravity" : own.claude || own.channels ? "claude" : undefined;
  // The picker only where someone answers it, and not for --print-command (a script's): else the last one picked.
  const asks = !named && tty && !own.print;
  const picked = asks ? await pick(form, env, options.codexApp) : undefined;
  if (asks && !picked) return 0;
  const agent = named ?? picked ?? lastPicked() ?? "claude";
  const name = AGENT_NAME[agent];
  const fail = (code: number, message: string) => {
    form.cancel(`${name} didn't start.`);
    io.err(message);
    return code;
  };

  const channelDir = options.channelDir ?? CHANNEL_PLUGIN_DIR;
  const monitorDir = options.monitorDir ?? MONITOR_PLUGIN_DIR;
  const route = own.channels && agent === "claude" ? channelRoute(env, options.managedDir) : undefined;
  const launch = claudeCommand(rest, { pluginDir, monitorDir, channelDir, env, ...(route && { route }) });
  if (agent === "claude") {
    if (!existsSync(join(pluginDir, ".claude-plugin", "plugin.json"))) return fail(1, `${cmd("agent")}: the board plugin isn't in ${pluginDir}. Install the CLI again: ${reinstallCommand()}`);
    if (!alto() && !existsSync(join(monitorDir, ".claude-plugin", "plugin.json"))) return fail(1, `${cmd("agent")}: the board-monitor plugin isn't in ${monitorDir}. Install the CLI again: ${reinstallCommand()}`);
    if (launch.channels && route === "development") {
      // Claude Code ignores the development channel flag with -p: the session would hear nothing, monitor off.
      if (launch.args.some((a) => a === "-p" || a === "--print"))
        return fail(2, `${cmd("agent")} --channels needs an interactive session: Claude Code ignores development channels with -p. Leave out --channels (the plugin's monitor) or -p.`);
      if (!existsSync(join(channelDir, ".claude-plugin", "plugin.json"))) return fail(1, `${cmd("agent")}: the board-channel plugin isn't in ${channelDir}. Install the CLI again: ${reinstallCommand()}`);
      // The Board CLI, allowlisted here but the plugin not installed: the development channel, and what would take the dialog away. (The Alto CLI has no allowlist route to advise.)
      if (!alto() && channelAllowlisted(options.managedDir))
        io.err(
          `${cmd("agent")} --channels: this machine's managed settings allowlist ${CHANNEL_PLUGIN_ID}, but Claude Code doesn't have it installed, so it's the development channel (a confirmation at the start). To use the allowlist: claude plugin marketplace add assistant-ui/inbox; claude plugin install ${CHANNEL_PLUGIN_ID} && claude plugin disable ${CHANNEL_PLUGIN_ID} (${cmd("agent")} turns it on for its own runs only).`,
        );
    }
  }
  // Not installed: offered (AUI-488), never an error the person has to look up.
  if (!own.print && !locate(agent, env, options.codexApp)) {
    const code = await offerInstall(agent, form, { tty, io, install: options.install ?? runInstall, env, codexApp: options.codexApp });
    if (code !== undefined) return code;
  }
  const ready = await readiness();
  if (ready.none || ready.signedOut.length) {
    if (own.print || !tty || !options.setup) {
      // --print-command still prints the command, for whoever runs it once the board is attached.
      if (!own.print) return fail(2, missingLine(ready));
      io.err(missingLine(ready));
    } else {
      const code = await prepare(ready, options.setup, form, name);
      if (code !== undefined) return code;
    }
  }
  if (picked) savePicked(picked);
  form.end(`Starting ${name}`);

  if (agent === "codex" || agent === "antigravity") {
    // `board codex` and `board antigravity` take a `--` before arguments of the harness's that are flags (their own are
    // --headless, and Codex's --codex-home).
    if (own.print) {
      io.out(shellLine([...cmd(agent).split(" "), ...(own.pass.some((a) => a.startsWith("--")) ? ["--"] : []), ...own.pass]));
      return 0;
    }
    return (agent === "codex" ? (options.codex ?? startCodex) : (options.antigravity ?? startAntigravity))(own.pass, io, env);
  }
  if (launch.print) {
    io.out(shellLine([...Object.entries(launch.env).map(([k, v]) => `${k}=${v}`), launch.bin, ...launch.args]));
    return 0;
  }
  const spawn = options.spawn ?? nodeSpawn;
  // This launch's id in claude's environment (AUI-447): each session it starts keeps it (the SessionStart hook), and
  // once claude exits, for any reason, each one still here says its goodbye (presence.ts goodbyeLaunch). A SessionEnd
  // that said it already leaves nothing to say.
  const id = randomUUID();
  // --channels (AUI-474): the `board` the channel runs has the command, or nothing starts; and the channel notes in a
  // file of this launch's whether it was heard, which the plugin's monitor watches (channel-check.ts).
  let status: string | undefined;
  if (launch.channels) {
    const check = channelPreflight({ ...env, ...launch.env });
    if (check.warning) io.err(check.warning);
    if (check.error) {
      io.err(check.error);
      return 1;
    }
    status = join(tmpdir(), `board-channel-${id}.json`);
  }
  const began = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(launch.bin, launch.args, { stdio: "inherit", env: { ...env, ...launch.env, BOARD_LAUNCH: id, ...(alto() && { ALTO_LAUNCH: "1" }), ...(status && { BOARD_CHANNEL_STATUS: status }) } });
    const keep = () => {};
    const pass = (signal: NodeJS.Signals) => child.kill(signal);
    process.on("SIGINT", keep).on("SIGTERM", pass).on("SIGHUP", pass);
    const done = (code: number) => {
      if (settled) return;
      settled = true;
      process.off("SIGINT", keep).off("SIGTERM", pass).off("SIGHUP", pass);
      // The channel's word on the session, in the terminal now it's the CLI's again (the monitor told the session).
      if (status) {
        const said = channelAfter(readStatus(status), Date.now() - began, { ...env, ...launch.env });
        if (said) io.err(said);
        rmSync(status, { force: true });
      }
      void goodbyeLaunch(id).then(
        () => resolve(code),
        () => resolve(code),
      );
    };
    child.on("error", (error: NodeJS.ErrnoException) => {
      const missing = error.code === "ENOENT";
      io.err(missing && launch.bin === "claude" ? NO_CLAUDE : `${cmd("agent")}: ${launch.bin} didn't start${env.BOARD_CLAUDE ? " (BOARD_CLAUDE)" : ""}: ${error.message}`);
      done(missing ? 127 : 1);
    });
    child.on("exit", (code, signal) => done(code ?? 128 + (signal ? (constants.signals[signal] ?? 0) : 0)));
  });
}
