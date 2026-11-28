/**
 * `appos`: the appOS CLI's front door (docs/appos-cli.md). The commands every app shares are the CLI's own; an app's
 * commands go by the app's command name: `appos board …` is the Board's, its built-in module (cli.ts, the Board CLI's
 * commands as they were), which the `board` shim also runs (setup.ts).
 *
 * The first command on a machine that ran the Board CLI copies its config folder (config.ts migrateConfig).
 */
import { migrateConfig } from "./config.ts";
import { main as board } from "./cli.ts";
import { setup, setupDone } from "./setup.ts";
import { CLI_VERSION } from "./update.ts";

type Out = { out: (text: string) => void; err: (text: string) => void };
const std: Out = { out: (text) => void process.stdout.write(`${text}\n`), err: (text) => void process.stderr.write(`${text}\n`) };

/**
 * The CLI's own commands, the same for every app: each runs as the Board module runs it today, since the Board is the
 * one app with events, hooks and a sign-in of its own here (docs/appos-cli.md, section 10, steps 5 to 8 move them out).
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
  "dev-server",
]);

/** The apps' commands this CLI has built in. */
export const APPS = new Set(["board"]);

export const HELP = `appos: the appOS CLI. One install attaches a coding agent (Claude Code) to appOS apps, the Board first.

  appos attach <url|address>      Attach a file (a board's URL or its address in appOS) here, signing you in when
                                  needed. The first time, it installs the appos plugin in Claude Code for every
                                  session, and a board command (when the name is free).
  appos setup [--no-plugin] [--no-shim]
                                  Install the appos plugin in Claude Code and the board command again.
  appos board <command> …         The Board's commands (board help lists them). Also: board <command> ….
  appos login [<url>] | logout | whoami
  appos stream                    The attached files' events, as the plugin's monitor runs it.
  appos events | ping | hook <Event> | skill | connect | rename '<name>' | leave
  appos pair <code> | devices     The devices whose signed words this machine trusts (~/.config/appos/devices.json).
  appos agent [<claude arguments>]
                                  Claude Code with the appos plugin, for that run.
  appos update                    Install the appOS CLI the appOS site serves, when it is a newer signed release. The
                                  CLI does this itself at most once an hour; APPOS_AUTO_UPDATE=0 turns that off.
  appos version | help

Config: ~/.config/appos (APPOS_CONFIG_DIR). The first command copies a Board CLI's ~/.config/board here.`;

export async function appos(argv: string[], io: Out = std): Promise<number> {
  const copied = migrateConfig();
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
  if (APPS.has(command)) return board(rest, io);
  if (!OWN.has(command)) {
    io.err(`appos: unknown command ${JSON.stringify(command).slice(0, 80)}. An app's commands go by its name (appos board ${command} …). appos help lists the rest.`);
    return 2;
  }
  const code = await board(argv, io);
  // The first attach here sets up Claude Code and the board command (APPOS_NO_SETUP=1: not, for a test or a script).
  if (command === "attach" && code === 0 && !setupDone() && process.env.APPOS_NO_SETUP !== "1") {
    const { notes } = await setup();
    for (const note of notes) io.out(note);
  }
  return code;
}
