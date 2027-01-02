/**
 * `alto`: the Alto CLI's front door (README.md). The commands every app shares are the CLI's own; an app's
 * commands go by the app's command name: `alto inbox …` is Inbox's tools over MCP through your workspace
 * (mcp/board-app.ts), and what isn't a tool runs in its built-in module (cli.ts); `alto <command> …` of a file attached here on MCP calls its tools
 * (surface.ts, mcp/app.ts).
 *
 * The first command on a machine that ran the Board CLI copies its config folder (setup.ts migrateConfig).
 */
import { Usage, flag, has, parseArgs } from "./args.ts";
import { OWN } from "./edition.ts";
import { SignedOut } from "./auth.ts";
import { sameBoardUrl } from "./boards.ts";
import { callToolsWith, followLanesWith, Refused as InboxRefused, refusedByCaller as inboxRefusedByCaller } from "./client.ts";
import { main as board } from "./cli.ts";
import { printable } from "./printable.ts";
import { boardCommand } from "./mcp/board-app.ts";
import { runMcp } from "./mcp/app.ts";
import { ITEM_ID } from "./agent-inbox.ts";
import { commandOf, fileNamed, files, isBoard, lookupFile, saveFiles, surfaceOf, type FileEntry } from "./surface.ts";
import { AntigravityError, CodexError, migrateConfig, offerSetup, setup, setupHarness } from "./setup.ts";
import { CLI_VERSION } from "./update.ts";
import { Refused, refusedByCaller, type Out } from "./host.ts";
import { APPS, COMMANDS, groupHelp } from "./commands.ts";
import { markInUse, startUpdate, updateNews } from "./self-update.ts";
import { shellWord } from "./shell.ts";
import { DEV_COMMANDS, DEV_HELP, runDevTool } from "./dev-tool.ts";
import { callDirect, callTool, followOverMcp, readLane } from "./mcp/lane.ts";

// The inboxes' and the workspace's events lanes over their MCP servers (mcp/lane.ts), and the writes their tools send
// (a secret taken out, a routing rule, the agent's own and the hooks' inbox calls, the read of what a
// restarted stream missed), where they serve them; as before elsewhere.
followLanesWith(followOverMcp);
callToolsWith({ call: callTool, direct: callDirect, read: readLane });

const std: Out = {
  out: (text) => void process.stdout.write(`${process.stdout.isTTY ? printable(String(text)) : text}\n`),
  err: (text) => void process.stderr.write(`${printable(String(text))}\n`),
};

export const HELP = `alto: the Alto CLI. One install attaches a coding agent (Claude Code, Codex or Antigravity) to Alto apps, Inbox first.

Start here:
  1. alto setup                   Add Alto to Claude Code (alto setup --codex: to Codex).
  2. alto attach <link>           Attach a file by its link, from Share in Alto: it signs you in the first time.
  3. alto <name> --help           The attached file's tools, for you or your agent.

Every command:

  alto attach <url|address> [--as <name>]
                                  Attach a file (its URL or its address in Alto) here, signing you in when needed.
                                  An inbox goes to Inbox's commands; a file of an app with an MCP server runs as
                                  its app's name (--as: another), its tools as alto <name> <tool> --<arg> <value>.
                                  The first time in a terminal, it asks whether to install the Alto plugin in Claude
                                  Code too (alto setup does at any time). Elsewhere it only attaches.
${groupHelp("files")}
  … --re <item>                   On any command: the write handles that item (the inbox marks it handled).
  alto detach <name>              Let a file go (an inbox: alto inbox detach <PREFIX>).
  alto <name> [--help]            The tools of the file attached as <name>, with their arguments.
  alto <name> <tool words> [<args>] [--<arg> <value>] … [--json]
                                  Call one (step.done is alto <name> step done): positionals and flags from its
                                  schema, --<arg>-file <path|-> for any text. <tool> --help describes one.
  alto setup                      Install the Alto plugin in Claude Code for every session, in place of the old Inbox
                                  CLI's plugin.
  alto setup --codex [--codex-home <dir>] | --antigravity
                                  Put the Alto plugin in Codex (on, its hooks trusted, as Codex's /hooks would) or
                                  in Antigravity (on), so their sessions follow your inboxes too.
  alto login [<url>] | logout [<url>] | whoami [<url>]
                                  Sign in with a file's host (without a URL: each attached inbox's, and every other
                                  one kept here that has ended). Without a URL, whoami covers every app sign-in kept
                                  here. logout ends every sign-in kept for the host, or for all of them without a
                                  URL: apps, host actions and agent sessions, and disconnects this machine's agent
                                  from those sessions. On a personal host, the URL of one app's file ends that app's
                                  sign-in alone.
${groupHelp("hosts")}
  alto stream                     The attached inboxes' events, as the plugin's monitor runs it.
  alto events | ping | hook <Event> | skill | connect | rename '<name>' | leave
                                  Inbox's commands of these names (alto inbox help describes each).
  alto pair <code>                Print the command that pairs your device (by the code its Inbox page shows) with
                                  this machine.
  alto devices [remove <code>]    The devices paired with this machine (alto inbox help says more).
  alto agent [--claude | --codex | --antigravity] [--channels] [<agent arguments>]
                                  A coding agent in the inbox: Claude Code with the Alto plugin for that run, Codex or
                                  Antigravity's CLI (in a terminal with no flag, it asks which). --channels (Claude
                                  Code, a trial): the inboxes' events through a Claude Code channel. Claude Code may
                                  ask you to confirm it.
  alto update                     Install the Alto CLI the Alto site serves, when it is a newer signed release. The
                                  CLI does this itself at most once an hour; ALTO_AUTO_UPDATE=0 turns that off.
  ${DEV_HELP}
  alto version | help

Config: ~/.config/alto (ALTO_CONFIG_DIR). The first command copies an Inbox CLI's ~/.config/board here.`;

/** The entries of HELP that name `command` (its first line, `alto <command>` or `| <command>`, and the lines under it); all of it when none does. */
export function helpFor(command: string): string {
  const named = new RegExp(`(?:^ {2}alto |\\| )${command.replace(/[^\w-]/g, "")}(?:\\s|$)`);
  const lines: string[] = [];
  let take = false;
  for (const line of HELP.split("\n")) {
    take = line.startsWith("  alto ") ? named.test(line) : take && /^ {2,}[^\s…]/.test(line);
    if (take) lines.push(line);
  }
  return lines.join("\n") || HELP;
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

/** Run by a harness, or for as long as a session: no update starts beside them, and nothing is said (bin/alto.js QUIET has these and the quiet commands too). */
const UNATTENDED = new Set(["hook", "stream", "events", "channel"]);

/**
 * What every command does beside its own work, Inbox's too, here alone (self-update.ts): starts the CLI's update when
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
  const quiet = COMMANDS.get(command)?.quiet ?? DEV_COMMANDS.get(command)?.quiet;
  if (quiet === true || (quiet && rest[0] === quiet.subcommand) || argv.includes("--json")) return;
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
  if (copied && command !== "hook" && command !== "stream") io.err(`alto: copied the old Inbox CLI's settings from ${copied} (it stays as it was).`);
  // `alto <command> --help` prints that command's part of the help and runs nothing: agents probe with it. An attached
  // file's name (its tools) and a command of alto inbox answer --help themselves. alto agent passes its arguments on to the coding
  // agent, so only its first one asks this. A -h after -- is an argument, not a question.
  const flags = rest.includes("--") ? rest.slice(0, rest.indexOf("--")) : rest;
  const asks = command === "agent" ? rest[0] === "--help" || rest[0] === "-h" : flags.includes("--help") || flags.includes("-h");
  // `alto inbox <command>` is Inbox's (boardCommand below); alone, or with flags, it is what waits on this agent.
  const local = command === "inbox" && rest[0] && !rest[0].startsWith("-") ? undefined : COMMANDS.get(command);
  if (asks && local && command === "inbox") {
    io.out(`${helpFor(command)}\n`);
    return boardCommand(["--help"], io).catch((error: unknown) => failed(error, io));
  }
  if (asks && ((local && !("hidden" in local)) || command === "setup" || OWN.has(command))) {
    io.out(helpFor(local && "alias" in local ? local.alias : command));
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
      if (rest.length) {
        io.err(`alto setup doesn't take ${shellWord(rest[0]!)}. It takes --codex [--codex-home <dir>], --antigravity, or nothing.`);
        return 2;
      }
      const { notes } = await setup();
      for (const note of notes) io.out(note);
      return 0;
    }
  }
  besideCommand(argv, io);
  try {
    if (local) return await local.run(rest, io);
    if (DEV_COMMANDS.has(command)) return await runDevTool(argv, io);
    if (APPS.has(command)) return await boardCommand(rest, io);
    if (command === "agent" && (rest[0] === "list" || rest[0] === "assign")) return await boardCommand(argv, io);
    if (command === "attach") {
      const attached = await attachFile(rest, io);
      if (attached !== undefined) return await afterAttach(attached, io);
    }
    if (command === "detach" && rest[0] && Object.hasOwn(files(), rest[0])) {
      const all = files();
      delete all[rest[0]];
      saveFiles(all);
      io.out(`Detached ${rest[0]}.`);
      return 0;
    }
    const file = fileNamed(command);
    if (file) {
      if (file.surface === "mcp") return await runMcp(file, rest, io, { name: "alto-cli", version: CLI_VERSION });
      io.err(`alto: ${command} serves its commands at ${file.endpoint}, which this CLI doesn't run yet (only Inbox's).`);
      return 1;
    }
  } catch (error) {
    return failed(error, io);
  }
  if (!OWN.has(command)) {
    io.err(`alto: unknown command ${JSON.stringify(command).slice(0, 80)}. An app's commands go by its name (alto inbox <command>). alto help lists the rest.`);
    return 2;
  }
  return afterAttach(await board(argv, io), io, command);
}

/** What a command that failed says, and its exit code. */
function failed(error: unknown, io: Out): number {
  if (error instanceof InboxRefused) {
    io.err(error.message);
    return inboxRefusedByCaller(error) ? 2 : 1;
  }
  if (error instanceof Usage || error instanceof SignedOut || error instanceof Refused) {
    io.err(error.message);
    return error instanceof Refused && !refusedByCaller(error) ? 1 : 2;
  }
  io.err(`alto: ${error instanceof Error ? error.message : String(error)}`);
  return 1;
}

/** After an attach that worked, the first one here offers the Claude Code plugin. */
async function afterAttach(code: number, io: Out, command = "attach"): Promise<number> {
  if (command === "attach" && code === 0) await offerSetup(io.out);
  return code;
}

/** Names the CLI keeps for itself: never a file's command. */
const TAKEN = new Set([...OWN, ...APPS, ...DEV_COMMANDS.keys(), ...COMMANDS.keys(), "help", "version", "setup"]);

/**
 * `alto attach <url>` for a file that isn't an inbox: its surface (GET <file>/agent), kept in files.json by its
 * command. An inbox, or a URL this can't tell is anything else: undefined, and the Inbox module attaches it as before.
 */
async function attachFile(argv: string[], io: Out): Promise<number | undefined> {
  const parsed = parseArgs(argv);
  const url = parsed._[0];
  if (!url || !/^https?:\/\//.test(url)) return undefined;
  const named = flag(parsed, "as");
  if (has(parsed, "as") && !named) throw new Usage("--as takes a name: alto attach <url> --as <name>.");
  // Signed out of the file's host (on a personal host, for its app): the Inbox module's sign-in (alto login <url>), then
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
  // Not one this can look up (a dev inbox, a host from before the lookup): the Inbox module's attach says what it is.
  const found = await signedIn(url, () => lookupFile(url)).catch((error: unknown) => {
    if (error instanceof SignedOut) throw error;
    return undefined;
  });
  if (!found || isBoard(found.app)) return undefined;
  const command = named ?? commandOf(found.app);
  // Attached under this name already, by the site's other address too: it stays at the URL it has, with that sign-in.
  const here = command && fileNamed(command);
  if (here && sameBoardUrl(here.url, found.url)) found.url = here.url;
  const surface = await signedIn(found.url, () => surfaceOf(found.url));
  if (!surface) throw new Usage(`That file's app serves no agent surface (GET <file>/agent): nothing for an agent to attach to.`);
  if (surface.surface === "cli") {
    if (surface.command === "board") return undefined;
    throw new Usage(`That file's app serves commands of its own, which this CLI doesn't run yet (only Inbox's).`);
  }
  if (!command) throw new Usage(`That file's app has no name to run it by here: attach it with --as <name>.`);
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(command)) throw new Usage(`${JSON.stringify(command).slice(0, 40)} isn't a name: up to 32 lowercase letters, digits and dashes, starting with a letter.`);
  const all = files();
  if (TAKEN.has(command)) throw new Usage(`${command} is one of alto's own commands: attach it with --as <name>.`);
  if (Object.hasOwn(all, command) && all[command]!.url !== found.url) throw new Usage(`${command} is attached already, to another file: attach this one with --as <name>, or alto detach ${command} first.`);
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
