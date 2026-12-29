/**
 * `alto`: the Alto CLI's front door (README.md). The commands every app shares are the CLI's own; an app's
 * commands go by the app's command name: `alto board …` is the Board's tools over MCP through your workspace
 * (mcp/board-app.ts), and what isn't a tool yet runs in its built-in module (cli.ts, the Board CLI's commands as they were),
 * which the `board` shim also runs (setup.ts); `alto <command> …` of a file attached here on MCP calls its tools
 * (surface.ts, mcp/app.ts).
 *
 * The first command on a machine that ran the Board CLI copies its config folder (setup.ts migrateConfig).
 */
import { Usage, flag, has, parseArgs } from "./args.ts";
import { OWN } from "./edition.ts";
import { SignedOut, bearer } from "./auth.ts";
import { agentAt } from "./client.ts";
import type { BoardEntry } from "./config.ts";
import { main as board } from "./cli.ts";
import { boardCommand } from "./mcp/board-app.ts";
import { runMcp } from "./mcp/app.ts";
import { ITEM_ID, dismiss, inboxOf, inboxText } from "./agent-inbox.ts";
import { attached } from "./boards.ts";
import { commandOf, files, isBoard, lookupFile, saveFiles, surfaceOf, type FileEntry } from "./surface.ts";
import { AntigravityError, CodexError, migrateConfig, offerSetup, setup, setupHarness } from "./setup.ts";
import { CLI_VERSION } from "./update.ts";
import { HOST_HELP, Refused, hostCommand, refusedByCaller, type Out } from "./host.ts";
import { DRIVE_HELP, driveCommand } from "./drive.ts";
import { markInUse, startUpdate, updateNews } from "./self-update.ts";
import { sessionCommand } from "./agent-session.ts";
import { DEV_COMMANDS, DEV_HELP, runDevTool } from "./dev-tool.ts";
import { callToolsWith, followLanesWith } from "./client.ts";
import { callDirect, callTool, followOverMcp, readLane, toolCaps } from "./mcp/lane.ts";

// The boards' and the workspace's events lanes over their MCP servers (mcp/lane.ts), and the writes their tools send
// (a reply's files, a secret taken out, a routing rule, the agent's own and the hooks' board calls, the read of what a
// restarted stream missed), where they serve them; as before elsewhere.
followLanesWith(followOverMcp);
callToolsWith({ call: callTool, caps: toolCaps, direct: callDirect, read: readLane });

const std: Out = { out: (text) => void process.stdout.write(`${text}\n`), err: (text) => void process.stderr.write(`${text}\n`) };

/** The apps' commands this CLI has built in. */
const APPS = new Set(["board"]);

export const HELP = `alto: the Alto CLI. One install attaches a coding agent (Claude Code, Codex or Antigravity) to Alto apps, the Board first.

Start here:
  1. alto setup                   Add Alto to Claude Code (alto setup --codex: to Codex).
  2. alto attach <link>           Attach a file by its link, from Share in Alto: it signs you in the first time.
  3. alto <name> --help           The attached file's tools, for you or your agent.

Every command:

  alto attach <url|address> [--as <name>]
                                  Attach a file (its URL or its address in Alto) here, signing you in when needed.
                                  A board goes to the Board's commands; a file of an app with an MCP server runs as
                                  its app's name (--as: another), its tools as alto <name> <tool> --<arg> <value>.
                                  The first time in a terminal, it asks whether to install the Alto plugin in Claude
                                  Code and a board command too (alto setup installs them at any time). Elsewhere it
                                  only attaches.
  alto files [--json]             The files attached here that aren't boards (alto board boards lists those).
  alto headers <name> [--board <PREFIX>]
                                  The headers that sign a program on this machine in to that file's MCP server, as
                                  one JSON object (harness-launcher's headersCommand). board: your workspace, or
                                  the board --board names.
  alto inbox [--json]             What waits on this agent on its boards, each with the command that handles it.
  alto dismiss <item> '<why>'     An item that needs nothing: closed, and its owner sees why.
  … --re <item>                   On any command: the write handles that item (the board marks it handled).
  alto detach <name>              Let a file go (a board: alto board detach <PREFIX>).
  alto <name> [--help]            The tools of the file attached as <name>, with their arguments.
  alto <name> <tool words> [<args>] [--<arg> <value>] … [--json]
                                  Call one (step.done is alto <name> step done): positionals and flags from its
                                  schema, --<arg>-file <path|-> for any text. <tool> --help describes one.
  alto setup [--no-plugin] [--no-shim]
                                  Install the Alto plugin in Claude Code for every session, in place of the Board
                                  CLI's plugin, and a board command (when the name is free).
  alto setup --codex [--codex-home <dir>] | --antigravity
                                  Put the Alto plugin in Codex (on, its hooks trusted, as Codex's /hooks would) or
                                  in Antigravity (on), so their sessions follow your boards too.
  alto board [<tool> …]           The Board's tools, on every board your workspace links: a task key names its board
                                  (alto board show AUI-12), --board <PREFIX> names one, tasks lists them all.
                                  alto board help lists the commands that aren't tools yet too (stream, hook,
                                  session, thread, reply, …). board <command> runs the same where setup added it.
  alto login [<url>] | logout [<url>] | whoami [<url>]
                                  Sign in with a file's host (without a URL: each attached board's). Without a URL,
                                  logout and whoami cover every app sign-in kept here; alto host logout ends the
                                  sign-in for host actions.
${HOST_HELP}
${DRIVE_HELP}
  alto session ls | new [name] | open <id> <address> [--as <alias>] [--view] | close <id> <alias> | end <id>
                                  Your Alto agent sessions (in Alto's Settings, under Agents): one MCP server you
                                  connect any agent to, and the files you open in it for the agent.
  alto session connect <url|id>   Connect this machine's agent to a session; alto session headers <id> prints its
                                  headers (harness-launcher's headersCommand).
  alto session … --host <host>    The same on a personal host that runs agent sessions (like nomOS), after
                                  alto session login --host <host> (approved there in person). You open its
                                  connections and that host's files on its page in Alto.
  alto stream                     The attached boards' events, as the plugin's monitor runs it.
  alto events | ping | hook <Event> | skill | connect | rename '<name>' | leave
                                  The Board's commands of these names (alto board help describes each).
  alto pair <code>                Print the command that pairs your device (by the code its Board page shows) with
                                  this machine.
  alto devices [remove <code>]    The devices paired with this machine (alto board help says more).
  alto agent [--claude | --codex | --antigravity] [--channels] [<agent arguments>]
                                  A coding agent on the board: Claude Code with the Alto plugin for that run, Codex or
                                  Antigravity's CLI (in a terminal with no flag, it asks which). --channels (Claude
                                  Code, a trial): the boards' events through a Claude Code channel. Claude Code may
                                  ask you to confirm it.
  alto update                     Install the Alto CLI the Alto site serves, when it is a newer signed release. The
                                  CLI does this itself at most once an hour; ALTO_AUTO_UPDATE=0 turns that off.
  ${DEV_HELP}
  alto version | help

Config: ~/.config/alto (ALTO_CONFIG_DIR). The first command copies a Board CLI's ~/.config/board here.`;

/** The commands whose --help is their part of HELP (helpFor). */
const HELPED = new Set([...OWN, "setup", "files", "headers", "inbox", "dismiss", "host", "hosts", "drive", "session"]);

/** The entries of HELP that name `command` (its first line, `alto <command>` or `| <command>`, and the lines under it); all of it when none does. */
export function helpFor(command: string): string {
  const entries: string[][] = [];
  for (const line of HELP.split("\n")) {
    if (/^ {2}alto /.test(line)) entries.push([line]);
    else if (/^ {10,}\S/.test(line) && entries.length) entries.at(-1)!.push(line);
    else entries.push([]);
  }
  const named = new RegExp(`(?:^ {2}alto |\\| )${command.replace(/[^\w-]/g, "")}(?:\\s|$)`);
  const found = entries.filter((e) => e.length && named.test(e[0]!));
  return found.length ? found.map((e) => e.join("\n")).join("\n") : HELP;
}

/**
 * `--re <item>` on any command: the agent inbox's item the command handles, sent as the
 * `alto-re` header on its writes (client.ts). Taken out here, so no command sees it as its own flag.
 */
export function takeRe(argv: string[]): { argv: string[]; re?: string } {
  const at = argv.findIndex((a) => a === "--re" || a.startsWith("--re="));
  if (at === -1) return { argv };
  const re = argv[at]!.startsWith("--re=") ? argv[at]!.slice(5) : argv[at + 1];
  if (!re || !ITEM_ID.test(re)) throw new Usage("--re takes an item's id, as alto inbox lists it: --re words:m_123.");
  return { argv: [...argv.slice(0, at), ...argv.slice(at + (argv[at]!.startsWith("--re=") ? 1 : 2))], re };
}

/** Run by a harness, or for as long as a session: no update starts beside them, and nothing is said (bin/alto.js QUIET has these and READ's too: it can import nothing). */
const UNATTENDED = new Set(["hook", "stream", "monitor", "events", "mcp", "channel"]);
/** A program reads what they print, stderr too for some: the news waits for another command. */
const READ = new Set(["headers", "git-credential"]);

/**
 * What every command does beside its own work, the Board's too, here alone (self-update.ts): starts the CLI's update when
 * a check is due, at most once an hour and never waited for, and says on stderr what the last one did.
 */
function besideCommand(argv: readonly string[], io: Out): void {
  const [command = "", ...rest] = APPS.has(argv[0] ?? "") ? argv.slice(1) : argv;
  if (UNATTENDED.has(command)) return;
  if (command === "update") {
    // It says itself where the CLI is now: what an earlier one left to say is old.
    if (!rest.includes("--background")) updateNews();
    return;
  }
  startUpdate();
  if (READ.has(command) || (command === "session" && rest[0] === "headers") || argv.includes("--json")) return;
  const news = updateNews();
  if (news) io.err(news);
}

export async function alto(given: string[], io: Out = std): Promise<number> {
  markInUse();
  const copied = migrateConfig();
  let argv = given;
  try {
    const taken = takeRe(given);
    argv = taken.argv;
    if (taken.re) process.env.ALTO_RE = taken.re;
  } catch (error) {
    io.err((error as Error).message);
    return 2;
  }
  const [command = "help", ...rest] = argv;
  if (copied && command !== "hook" && command !== "stream" && command !== "monitor") io.err(`alto: copied the Board CLI's settings from ${copied} (it stays as it was).`);
  // `alto <command> --help` prints that command's part of the help and runs nothing: agents probe with it. An attached
  // file's name (its tools) and alto board answer --help themselves. alto agent passes its arguments on to the coding
  // agent, so only its first one asks this. A -h after -- is an argument, not a question.
  const flags = rest.includes("--") ? rest.slice(0, rest.indexOf("--")) : rest;
  const asks = command === "agent" ? rest[0] === "--help" || rest[0] === "-h" : flags.includes("--help") || flags.includes("-h");
  if (asks && HELPED.has(command)) {
    io.out(helpFor(command === "hosts" ? "host" : command));
    return 0;
  }
  switch (command) {
    case "help":
    case "--help":
    case "-h":
      io.out(HELP);
      return 0;
    case "version":
    case "--version":
      io.out(CLI_VERSION);
      return 0;
    case "setup": {
      const harness = rest.includes("--codex") ? "codex" : rest.includes("--antigravity") ? "antigravity" : undefined;
      if (harness) {
        const parsed = parseArgs(rest, ["codex", "antigravity"]);
        const home = flag(parsed, "codex-home");
        if (has(parsed, "codex-home") && !home) {
          io.err("--codex-home takes the Codex home to set up (its CODEX_HOME).");
          return 2;
        }
        try {
          for (const note of (await setupHarness(harness, { ...(home && { codexHome: home }) })).notes) io.out(note);
          return 0;
        } catch (error) {
          if (!(error instanceof CodexError || error instanceof AntigravityError)) throw error;
          io.err(`alto setup --${harness}: ${error.message}`);
          return 1;
        }
      }
      const { notes } = await setup({ plugin: !rest.includes("--no-plugin"), shim: !rest.includes("--no-shim") });
      for (const note of notes) io.out(note);
      return 0;
    }
  }
  besideCommand(argv, io);
  try {
    if (command === "host" || command === "hosts") return await hostCommand(command, rest, io);
    if (command === "drive") return await driveCommand(rest, io);
    if (command === "session") return await sessionCommand(rest, io);
    if (DEV_COMMANDS.has(command)) return await runDevTool(argv, io);
    if (APPS.has(command)) return await boardCommand(rest, io);
    if (command === "files") return listFiles(rest, io);
    if (command === "headers") return await headersCommand(rest, io);
    if (command === "inbox") {
      const { found, more } = await inboxOf(attached());
      io.out(rest.includes("--json") ? JSON.stringify({ items: found.map(({ board, item }) => ({ board: board.prefix, ...item })), more }) : inboxText(found, more));
      return 0;
    }
    if (command === "dismiss") {
      const [id, ...why] = rest;
      if (!id || !ITEM_ID.test(id) || !why.join(" ").trim()) throw new Usage("Usage: alto dismiss <item> '<why it needs nothing>' (alto inbox lists the items).");
      const board = await dismiss(attached(), id, why.join(" ").trim());
      if (!board) throw new Usage(`No item ${id} waits on you on your boards (handled already, or another agent's).`);
      io.out(`Dismissed ${id} on ${board.prefix}: its owner sees why.`);
      return 0;
    }
    if (command === "attach") {
      const attached = await attachFile(rest, io);
      if (attached !== undefined) return await afterAttach(attached, io);
    }
    if (command === "detach" && rest[0] && files()[rest[0]]) {
      const all = files();
      delete all[rest[0]];
      saveFiles(all);
      io.out(`Detached ${rest[0]}.`);
      return 0;
    }
    const file = files()[command];
    if (file) {
      if (file.surface === "mcp") return await runMcp(file, rest, io, { name: "alto-cli", version: CLI_VERSION });
      io.err(`alto: ${command} serves its commands at ${file.endpoint}, which this CLI doesn't run yet (only the Board's).`);
      return 1;
    }
  } catch (error) {
    if (error instanceof Usage || error instanceof SignedOut || error instanceof Refused) {
      io.err(error.message);
      return error instanceof Refused && !refusedByCaller(error) ? 1 : 2;
    }
    io.err(`alto: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  if (!OWN.has(command)) {
    io.err(`alto: unknown command ${JSON.stringify(command).slice(0, 80)}. An app's commands go by its name (alto board ${command} …). alto help lists the rest.`);
    return 2;
  }
  return afterAttach(await board(argv, io), io, command);
}

/** After an attach that worked, the first one here offers the Claude Code plugin and the board command. */
async function afterAttach(code: number, io: Out, command = "attach"): Promise<number> {
  if (command === "attach" && code === 0) await offerSetup(io.out);
  return code;
}

/** Names the CLI keeps for itself: never a file's command. */
const TAKEN = new Set([...OWN, ...APPS, ...DEV_COMMANDS, "host", "hosts", "drive", "session", "help", "version", "setup", "files", "update", "inbox", "dismiss", "pair", "headers"]);

/**
 * `alto attach <url>` for a file that isn't a board: its surface (GET <file>/agent), kept in files.json by its
 * command. A board, or a URL this can't tell is anything else: undefined, and the Board module attaches it as before.
 */
async function attachFile(argv: string[], io: Out): Promise<number | undefined> {
  const parsed = parseArgs(argv);
  const url = parsed._[0];
  if (!url || !/^https?:\/\//.test(url)) return undefined;
  const named = flag(parsed, "as");
  if (has(parsed, "as") && !named) throw new Usage("--as takes a name: alto attach <url> --as <name>.");
  // Signed out of the file's host (on a personal host, for its app): the Board module's sign-in (alto login <url>), then
  // once more.
  const signedIn = async <T>(at: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof SignedOut)) throw error;
      if ((await board(["login", at], io)) !== 0) throw error;
      return work();
    }
  };
  // Not one this can look up (a dev board, a host from before the lookup): the Board module's attach says what it is.
  const found = await signedIn(url, () => lookupFile(url)).catch((error: unknown) => {
    if (error instanceof SignedOut) throw error;
    return undefined;
  });
  if (!found || isBoard(found.app)) return undefined;
  const surface = await signedIn(found.url, () => surfaceOf(found.url));
  if (!surface) throw new Usage(`That file's app serves no agent surface (GET <file>/agent): nothing for an agent to attach to.`);
  if (surface.surface === "cli") {
    if (surface.command === "board") return undefined;
    throw new Usage(`That file's app serves commands of its own, which this CLI doesn't run yet (only the Board's).`);
  }
  const command = named ?? commandOf(found.app);
  if (!command) throw new Usage(`That file's app has no name to run it by here: attach it with --as <name>.`);
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(command)) throw new Usage(`${JSON.stringify(command).slice(0, 40)} isn't a name: up to 32 lowercase letters, digits and dashes, starting with a letter.`);
  const all = files();
  if (TAKEN.has(command)) throw new Usage(`${command} is one of alto's own commands: attach it with --as <name>.`);
  if (all[command] && all[command]!.url !== found.url) throw new Usage(`${command} is attached already, to another file: attach this one with --as <name>, or alto detach ${command} first.`);
  const entry: FileEntry = {
    url: found.url,
    app: found.app,
    command,
    surface: surface.surface,
    endpoint: surface.mcp,
    attachedAt: all[command]?.attachedAt ?? Date.now(),
  };
  saveFiles({ ...all, [command]: entry });
  io.out(`Attached it as ${command}. Its tools: alto ${command} --help`);
  return 0;
}

/**
 * `alto headers <name>`: what signs another program here in to a file's MCP server (its app token, and this agent under
 * the host's sign-in agent where it has one), as one JSON object. `board`: the Board module's mcp-headers (the
 * workspace, or `--board <PREFIX>`'s board).
 */
async function headersCommand(argv: string[], io: Out): Promise<number> {
  const parsed = parseArgs(argv);
  const name = parsed._[0];
  if (!name) throw new Usage("Usage: alto headers <name> [--board <PREFIX>] (alto files lists the names; board: your boards).");
  // Every word but the name, flags before it too (--board AUI board): the name is the first word no flag takes as its value.
  const at = argv.findIndex((word, i) => word === name && !(i > 0 && argv[i - 1] === "--board"));
  if (APPS.has(name)) return board(["mcp-headers", ...argv.filter((_, i) => i !== at)], io);
  const file = files()[name];
  if (!file) throw new Usage(`Nothing is attached here as ${name} (alto files lists them).`);
  const entry: BoardEntry = { url: file.url, name };
  // A harness names its agent (BOARD_AGENT) on its own connection; on a host whose sign-in is an agent's, under it.
  const agent = process.env.BOARD_AGENT;
  const there = agent ? agentAt(entry, agent) : undefined;
  io.out(JSON.stringify({ authorization: `Bearer ${await bearer(entry)}`, ...(there && there !== agent && { "x-board-agent": there }) }));
  return 0;
}

function listFiles(argv: string[], io: Out): number {
  const all = Object.values(files());
  if (argv.includes("--json")) io.out(JSON.stringify({ files: all }));
  else if (!all.length) io.out("No files attached here but boards (alto board boards lists those).");
  else for (const f of all) io.out(`${f.command}  ${f.surface}  ${f.url}`);
  return 0;
}

