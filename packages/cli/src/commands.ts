import { Usage, parseArgs } from "./args.ts";
import { bearer } from "./auth.ts";
import { agentAt } from "./client.ts";
import type { BoardEntry } from "./config.ts";
import { main as board } from "./cli.ts";
import { ITEM_ID, dismiss } from "./agent-inbox.ts";
import { attached } from "./boards.ts";
import { boardCommand } from "./mcp/board-app.ts";
import { fileNamed, files } from "./surface.ts";
import { shellWord } from "./shell.ts";
import { HOST_HELP, hostCommand, hostsCommand, type Out } from "./host.ts";
import { AGENT_HOST_HELP, agentHostCommand } from "./agent-host.ts";
import { DRIVE_HELP, driveCommand } from "./drive.ts";
import { SESSION_HELP, sessionCommand } from "./agent-session.ts";

/** The apps' commands this CLI has built in. */
export const APPS = new Set(["inbox", "board"]);

type HelpGroup = "files" | "hosts";
type Command = {
  run: (args: string[], io: Out) => number | Promise<number>;
  /** QUIET must also list the command or subcommand for the fallback launcher. */
  quiet?: true | { subcommand: string };
  /** `help` is all that `alto <command> --help` prints: what a command takes is said in its own entry. */
} & ({ group: HelpGroup; help: string } | { alias: string } | { hidden: true });

export const COMMANDS = new Map<string, Command>([
  ["files", { group: "files", run: listFiles, help: `  alto files [--json]             The files attached here that aren't inboxes (alto inbox boards lists those).` }],
  ["headers", {
    group: "files",
    run: headersCommand,
    quiet: true,
    help: `  alto headers <name> [--board <PREFIX>]
                                  The headers that sign a program on this machine in to that file's MCP server, as
                                  one JSON object (harness-launcher's headersCommand). inbox: your workspace, or
                                  the inbox --board names.`,
  }],
  ["inbox", { group: "files", run: inboxCommand, help: `  alto inbox [--json]             What waits on this agent in its inboxes, each with the command that handles it.
  alto inbox <command> …          Inbox's commands, in every inbox your workspace links: a task key names its
                                  inbox (alto inbox show AUI-12), --board <PREFIX> after the command names one,
                                  tasks lists them all. alto inbox help lists every command.` }],
  ["dismiss", { group: "files", run: dismissCommand, help: `  alto dismiss <item> '<why>'     An item that needs nothing: closed, and its owner sees why.` }],
  ["host", { group: "hosts", run: hostCommand, help: HOST_HELP }],
  ["hosts", { alias: "host", run: hostsCommand }],
  ["agent-host", { group: "hosts", run: agentHostCommand, help: AGENT_HOST_HELP }],
  ["drive", { group: "hosts", run: driveCommand, help: DRIVE_HELP }],
  ["session", { group: "hosts", run: sessionCommand, help: SESSION_HELP, quiet: { subcommand: "headers" } }],
]);

export function groupHelp(group: HelpGroup): string {
  return [...COMMANDS.values()].flatMap((cmd) => ("group" in cmd && cmd.group === group ? [cmd.help] : [])).join("\n");
}

/**
 * `alto headers <name>`: what signs another program here in to a file's MCP server (its app token, and this agent under
 * the host's sign-in agent where it has one), as one JSON object. `inbox`: the Inbox module's mcp-headers (the
 * workspace, or `--board <PREFIX>`'s inbox).
 */
async function headersCommand(argv: string[], io: Out): Promise<number> {
  const parsed = parseArgs(argv);
  const name = parsed._[0];
  if (!name) throw new Usage("Usage: alto headers <name> [--board <PREFIX>] (alto files lists the names; inbox: your inboxes).");
  // Every word but the name, flags before it too (--board AUI inbox): the name is the first word no flag takes as its value.
  const at = argv.findIndex((word, i) => word === name && !(i > 0 && argv[i - 1] === "--board"));
  if (APPS.has(name)) return board(["mcp-headers", ...argv.filter((_, i) => i !== at)], io);
  const file = fileNamed(name);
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
  else if (!all.length) io.out("No files attached here but inboxes (alto inbox boards lists those).");
  else for (const f of all) io.out(`${f.command}  ${f.surface}  ${f.url}`);
  return 0;
}

/**
 * `alto inbox agent inbox`: one answer for both, also where an inbox can't be read. `agent` is this CLI's own command (cli.ts
 * LOCAL), so its lines are made here; the inbox's tool of that name would answer with what people wrote.
 */
function inboxCommand(rest: string[], io: Out): Promise<number> {
  const word = parseArgs(rest)._[0];
  if (word) throw new Usage(`The command comes first: alto inbox ${shellWord(word)} …, then its flags (--board <PREFIX> too).`);
  return boardCommand(["agent", "inbox", ...rest], io);
}

async function dismissCommand(rest: string[], io: Out): Promise<number> {
  const [id, ...why] = rest;
  if (!id || !ITEM_ID.test(id) || !why.join(" ").trim()) throw new Usage("Usage: alto dismiss <item> '<why it needs nothing>' (alto inbox lists the items).");
  const board = await dismiss(attached(), id, why.join(" ").trim());
  if (!board) throw new Usage(`No item ${id} waits on you in your inboxes (handled already, or another agent's).`);
  io.out(`Dismissed ${id} on ${board.prefix}: its owner sees why.`);
  return 0;
}
