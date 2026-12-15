/**
 * `appos`: the appOS CLI's front door (README.md). The commands every app shares are the CLI's own; an app's
 * commands go by the app's command name: `appos board …` is the Board's, its built-in module (cli.ts, the Board CLI's
 * commands as they were), which the `board` shim also runs (setup.ts); `appos <command> …` of a file attached here on
 * MCP calls its tools (surface.ts, mcp-app.ts).
 *
 * The first command on a machine that ran the Board CLI copies its config folder (setup.ts migrateConfig).
 */
import { join } from "node:path";
import { Usage, flag, has, parseArgs } from "./args.ts";
import { SignedOut, auth, hostOf, saveToken, signIns, signInAt, userName } from "./auth.ts";
import { main as board } from "./cli.ts";
import { boards, configDir, readJson } from "./config.ts";
import { runMcp } from "./mcp-app.ts";
import { ITEM_ID, dismiss, inboxOf, inboxText } from "./agent-inbox.ts";
import { attached } from "./boards.ts";
import { commandOf, files, isBoard, lookupFile, saveFiles, surfaceOf, type FileEntry } from "./surface.ts";
import { migrateConfig, setup, setupDone } from "./setup.ts";
import { CLI_VERSION } from "./update.ts";
import { HOST_HELP, Refused, hostCommand, type Out } from "./host.ts";
import { DRIVE_HELP, driveCommand } from "./drive.ts";
import { DEV_COMMANDS, DEV_HELP, runDevTool } from "./dev-tool.ts";

const std: Out = { out: (text) => void process.stdout.write(`${text}\n`), err: (text) => void process.stderr.write(`${text}\n`) };

/**
 * The CLI's own commands, the same for every app: each runs in the Board module (cli.ts, the Board CLI's copy), since
 * the Board is the one app with events, hooks and a sign-in of its own here; edition.ts says which CLI it runs in.
 */
export const OWN = new Set([
  "login",
  "logout",
  "whoami",
  "attach",
  "detach",
  "stream",
  "monitor",
  "events",
  "ping",
  "hook",
  "pair",
  "devices",
  "rename",
  "leave",
  "connect",
  "skill",
  "agent",
  "channel",
  "update",
]);

/** The apps' commands this CLI has built in. */
const APPS = new Set(["board"]);

export const HELP = `appos: the appOS CLI. One install attaches a coding agent (Claude Code, Codex or Antigravity) to appOS apps, the Board first.

  appos attach <url|address> [--as <name>]
                                  Attach a file (its URL or its address in appOS) here, signing you in when needed.
                                  A board goes to the Board's commands; a file of an app with an MCP server runs as
                                  its app's name (--as: another), its tools as appos <name> <tool> --<arg> <value>.
                                  The first time, it installs the appos plugin in Claude Code for every session, and
                                  a board command (when the name is free).
  appos files [--json]            The files attached here that aren't boards (appos board boards lists those).
  appos inbox [--json]            What waits on this agent on its boards, each with the command that handles it.
  appos dismiss <item> '<why>'    An item that needs nothing: closed, and its owner sees why.
  … --re <item>                   On any command: the write handles that item (the board marks it handled).
  appos detach <name>             Let a file go (a board: appos board detach <PREFIX>).
  appos <name> [--help]           The tools of the file attached as <name>, with their arguments.
  appos <name> <tool> --<arg> <value> … [--json]
                                  Call one: a number, a boolean or JSON where its schema says so, else the text.
  appos setup [--no-plugin] [--no-shim]
                                  Install the appos plugin in Claude Code and the board command again.
  appos board <command> …         The Board's commands (board help lists them). Also: board <command> ….
  appos login [<url>] | logout [<url>] | whoami [<url>]
                                  Sign in with a file's host (without a URL: each attached board's). Without a URL,
                                  logout and whoami cover every app sign-in kept here; appos host logout ends the
                                  sign-in for host actions.
${HOST_HELP}
${DRIVE_HELP}
  appos stream                    The attached files' events, as the plugin's monitor runs it.
  appos events | ping | hook <Event> | skill | connect | rename '<name>' | leave
  appos pair <code> | devices     The devices whose signed words this machine trusts (harness-launcher's list,
                                  /etc/harness-launcher/paired-keys.json).
  appos agent [--claude | --codex | --antigravity] [<agent arguments>]
                                  A coding agent on the board: Claude Code with the appos plugin for that run, Codex or
                                  Antigravity's CLI (in a terminal with no flag, it asks which).
  appos update                    Install the appOS CLI the appOS site serves, when it is a newer signed release. The
                                  CLI does this itself at most once an hour; APPOS_AUTO_UPDATE=0 turns that off.
  ${DEV_HELP}
  appos version | help

Config: ~/.config/appos (APPOS_CONFIG_DIR). The first command copies a Board CLI's ~/.config/board here.`;

/**
 * `--re <item>` on any command: the agent inbox's item the command handles, sent as the
 * `appos-re` header on its writes (client.ts). Taken out here, so no command sees it as its own flag.
 */
export function takeRe(argv: string[]): { argv: string[]; re?: string } {
  const at = argv.findIndex((a) => a === "--re" || a.startsWith("--re="));
  if (at === -1) return { argv };
  const re = argv[at]!.startsWith("--re=") ? argv[at]!.slice(5) : argv[at + 1];
  if (!re || !ITEM_ID.test(re)) throw new Usage("--re takes an item's id, as appos inbox lists it: --re words:m_123.");
  return { argv: [...argv.slice(0, at), ...argv.slice(at + (argv[at]!.startsWith("--re=") ? 1 : 2))], re };
}

export async function appos(given: string[], io: Out = std): Promise<number> {
  const copied = migrateConfig();
  let argv = given;
  try {
    const taken = takeRe(given);
    argv = taken.argv;
    if (taken.re) process.env.APPOS_RE = taken.re;
  } catch (error) {
    io.err((error as Error).message);
    return 2;
  }
  const [command = "help", ...rest] = argv;
  if (copied && command !== "hook" && command !== "stream" && command !== "monitor") io.err(`appos: copied the Board CLI's settings from ${copied} (it stays as it was).`);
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
      const { notes } = await setup({ plugin: !rest.includes("--no-plugin"), shim: !rest.includes("--no-shim") });
      for (const note of notes) io.out(note);
      return 0;
    }
  }
  try {
    if (command === "host" || command === "hosts") return await hostCommand(command, rest, io);
    if (command === "drive") return await driveCommand(rest, io);
    if (DEV_COMMANDS.has(command)) return await runDevTool(argv, io);
    if (APPS.has(command)) return await board(rest, io);
    if (command === "files") return listFiles(rest, io);
    if ((command === "logout" || command === "whoami") && rest.every((a) => a === "--json")) return await everySignIn(command, rest.length > 0, io);
    if (command === "inbox") {
      const { found, more } = await inboxOf(attached());
      io.out(rest.includes("--json") ? JSON.stringify({ items: found.map(({ board, item }) => ({ board: board.prefix, ...item })), more }) : inboxText(found, more));
      return 0;
    }
    if (command === "dismiss") {
      const [id, ...why] = rest;
      if (!id || !ITEM_ID.test(id) || !why.join(" ").trim()) throw new Usage("Usage: appos dismiss <item> '<why it needs nothing>' (appos inbox lists the items).");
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
      if (file.surface === "mcp") return await runMcp(file, rest, io, { name: "appos-cli", version: CLI_VERSION });
      io.err(`appos: ${command} serves its commands at ${file.endpoint}, which this CLI doesn't run yet (only the Board's).`);
      return 1;
    }
  } catch (error) {
    if (error instanceof Usage || error instanceof SignedOut || error instanceof Refused) {
      io.err(error.message);
      return 2;
    }
    io.err(`appos: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  if (!OWN.has(command)) {
    io.err(`appos: unknown command ${JSON.stringify(command).slice(0, 80)}. An app's commands go by its name (appos board ${command} …). appos help lists the rest.`);
    return 2;
  }
  return afterAttach(await board(argv, io), io, command);
}

/** After an attach that worked, the first one here sets up Claude Code and the board command. */
async function afterAttach(code: number, io: Out, command = "attach"): Promise<number> {
  if (command === "attach" && code === 0 && !setupDone()) {
    const { notes } = await setup();
    for (const note of notes) io.out(note);
  }
  return code;
}

/** Names the CLI keeps for itself: never a file's command. */
const TAKEN = new Set([...OWN, ...APPS, ...DEV_COMMANDS, "host", "hosts", "drive", "help", "version", "setup", "files", "update", "inbox", "dismiss", "pair"]);

/**
 * `appos attach <url>` for a file that isn't a board: its surface (GET <file>/agent), kept in files.json by its
 * command. A board, or a URL this can't tell is anything else: undefined, and the Board module attaches it as before.
 */
async function attachFile(argv: string[], io: Out): Promise<number | undefined> {
  const parsed = parseArgs(argv);
  const url = parsed._[0];
  if (!url || !/^https?:\/\//.test(url)) return undefined;
  const named = flag(parsed, "as");
  if (has(parsed, "as") && !named) throw new Usage("--as takes a name: appos attach <url> --as <name>.");
  // Signed out of the file's host (on a personal host, for its app): the Board module's sign-in (appos login <url>), then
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
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(command)) throw new Usage(`${JSON.stringify(command).slice(0, 40)} isn't a name: lowercase letters, digits and dashes, starting with a letter.`);
  const all = files();
  if (TAKEN.has(command)) throw new Usage(`${command} is one of appos's own commands: attach it with --as <name>.`);
  if (all[command] && all[command]!.url !== found.url) throw new Usage(`${command} is attached already, to another file: attach this one with --as <name>, or appos detach ${command} first.`);
  const entry: FileEntry = {
    url: found.url,
    app: found.app,
    command,
    surface: surface.surface,
    endpoint: surface.mcp,
    attachedAt: all[command]?.attachedAt ?? Date.now(),
  };
  saveFiles({ ...all, [command]: entry });
  io.out(`Attached it as ${command}. Its tools: appos ${command} --help`);
  return 0;
}

function listFiles(argv: string[], io: Out): number {
  const all = Object.values(files());
  if (argv.includes("--json")) io.out(JSON.stringify({ files: all }));
  else if (!all.length) io.out("No files attached here but boards (appos board boards lists those).");
  else for (const f of all) io.out(`${f.command}  ${f.surface}  ${f.url}`);
  return 0;
}

/**
 * `appos logout` and `appos whoami` with no URL: every app sign-in kept here (`signIns`), beside the attached boards'
 * hosts the Board module's own cover, since `appos attach` signs in with a file's host too (attachFile). Each sign-out is
 * the Board module's for that URL; then the app tokens cached on those hosts go, which on a personal host are per file.
 */
async function everySignIn(command: "logout" | "whoami", json: boolean, io: Out): Promise<number> {
  const attachedBoards = Object.entries(boards());
  const at = [...new Set([...attachedBoards.flatMap(([, b]) => (b.dev === undefined ? [signInAt(b.url)] : [])), ...signIns()])];
  if (command === "logout") {
    if (!at.length) io.out("No app sign-in is kept here.");
    let code = 0;
    for (const url of at) code = (await board(["logout", url], io)) || code;
    const ended = new Set(at.map(hostOf));
    for (const url of Object.keys(readJson<Record<string, unknown>>(join(configDir(), "tokens.json"), {}))) if (ended.has(hostOf(url))) saveToken(url, undefined);
    return code;
  }
  const hosts: Record<string, unknown> = {};
  for (const url of at) hosts[url] = (await (await auth(url)).whoami()) ?? null;
  const local = Object.fromEntries(attachedBoards.flatMap(([prefix, b]) => (b.dev === undefined ? [] : [[prefix, b.dev]])));
  if (json) io.out(JSON.stringify({ hosts, local }));
  else {
    for (const [url, user] of Object.entries(hosts)) io.out(user ? `${url}: signed in as ${userName(user)}.` : `${url}: not signed in. Run: appos login ${url}`);
    for (const [prefix, as] of Object.entries(local)) io.out(`${prefix}: a board on this machine, as ${as}.`);
    if (!at.length && !Object.keys(local).length) io.out("No app sign-in is kept here. Sign in: appos login <url>");
  }
  return Object.values(hosts).some(Boolean) || Object.keys(local).length ? 0 : 1;
}
