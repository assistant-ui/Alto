// `board agent` is a coding agent on the board (AUI-488): in a terminal it asks which (Claude Code or Codex, each marked
// installed or not, the last one picked first) and offers to install a missing one; --claude, --codex or no terminal
// asks nothing. Claude Code runs with the board plugin this package ships (--plugin-dir) and nothing else of its own: no
// system prompt (AUI-468: the plugin's session start is the one text). Every other argument goes to the agent in its
// order, and it exits with the agent's code. Its subcommands (register, list…) stay the CLI's own. Before the agent
// starts, a board is attached and its host signed in: in a terminal a form asks for what is missing; outside one it says
// what to run (AUI-432). It adds no prompt: the plugin's monitor starts with what waits on the agent (AUI-451).
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { defaultCredentialsFile } from "aui-auth/cli";
import { ALLOWED_CHANNEL_ENTRY, CHANNEL_ENTRY, CHANNEL_PLUGIN_DIR, CHANNEL_SETTINGS, MONITOR_PLUGIN_DIR, NO_CLAUDE, PICK_QUESTION, PLUGIN_DIR, URL_QUESTION, agentArgs, channelRoute, claudeCommand, launches, runAgent, shellLine, type AgentOptions, type Setup } from "./agent.js";
import { channelAllowlisted, channelInstalled } from "./channel-check.js";
import { INSTALL, detect, locate, pickLabel, versionOf } from "./coding-agents.js";
import { codexAppOn } from "./codex.js";
import { NONE } from "./boards.js";
import { agentSetup, main } from "./cli.js";
import type { BoardEntry } from "./config.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { GUIDE, OWNER_WORDS_RULE, startOf } from "./prompts.js";
import { updateCommand } from "./update.js";

const plugin = fileURLToPath(new URL("../plugin", import.meta.url));
const monitorPlugin = fileURLToPath(new URL("../monitor-plugin", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "board-agent-"));
const saved = { BOARD_CLAUDE: process.env.BOARD_CLAUDE, APPOS_CONFIG_DIR: process.env.APPOS_CONFIG_DIR, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, BOARD_DEV_USER: process.env.BOARD_DEV_USER };
let server: DevServer;
/** What claude gets before the arguments: the plugin and board-monitor (its monitor from the session's start, AUI-489), and nothing else. */
const head = ["--plugin-dir", plugin, "--plugin-dir", monitorPlugin];
/** And in its environment: the board's monitor runs from the start, so nobody is told to start the plugin's. */
const MONITOR_ON = { BOARD_MONITOR: "on" };
before(async () => {
  server = await startDevServer();
  // The launch tests' machine has a board attached: one on this machine, which takes no sign-in.
  writeFileSync(join(dir, "boards.json"), JSON.stringify({ boards: { HERE: { url: server.url, name: "Here", dev: "ada" } } }));
});
after(async () => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  await server.close();
});

/** A stand-in claude: writes the arguments it got to `<dir>/<name>.json` and exits with `code` (or kills itself). */
function fakeClaude(name: string, end: string): { bin: string; argv: () => string[] | undefined } {
  const bin = join(dir, name);
  const out = join(dir, `${name}.json`);
  writeFileSync(bin, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)));\n${end}\n`);
  chmodSync(bin, 0o755);
  return { bin, argv: () => (existsSync(out) ? (JSON.parse(readFileSync(out, "utf8")) as string[]) : undefined) };
}

/** Commands run on a machine: its board config and its logins (XDG_CONFIG_HOME, where aui-auth keeps them). */
function use(machine: string): string {
  process.env.APPOS_CONFIG_DIR = machine;
  process.env.XDG_CONFIG_HOME = machine;
  return machine;
}
/** A new machine, with these boards attached. */
function machine(boards?: Record<string, BoardEntry>): string {
  const m = use(mkdtempSync(join(tmpdir(), "board-agent-m-")));
  if (boards) writeFileSync(join(m, "boards.json"), JSON.stringify({ boards }));
  return m;
}
const attachedHere = (m: string): Record<string, BoardEntry> => (existsSync(join(m, "boards.json")) ? (JSON.parse(readFileSync(join(m, "boards.json"), "utf8")) as { boards: Record<string, BoardEntry> }).boards : {});

async function board(...argv: string[]) {
  use(dir);
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/**
 * `board agent <rest>` as runAgent runs it, with the form on a scripted terminal: `keys` are what the person types at
 * once; `answers`, what they type once the form shows each text (one prompt after another), in order.
 */
async function agent(rest: string[], options: { tty: boolean; setup?: Setup; keys?: string[]; answers?: [when: string, keys: string][] } & Partial<Pick<AgentOptions, "env" | "install" | "codex" | "codexApp" | "managedDir">>) {
  const input = new PassThrough();
  for (const key of options.keys ?? []) input.write(key);
  const pending = [...(options.answers ?? [])];
  const shown: string[] = [];
  let unread = "";
  const output = Object.assign(
    new Writable({
      write: (chunk, _encoding, done) => {
        shown.push(String(chunk));
        unread += String(chunk);
        for (let next = pending[0]; next && unread.includes(next[0]); next = pending[0]) {
          pending.shift();
          unread = unread.slice(unread.indexOf(next[0]) + next[0].length);
          const keys = next[1];
          setImmediate(() => input.write(keys));
        }
        done();
      },
    }),
    { columns: 120 },
  );
  const out: string[] = [];
  const err: string[] = [];
  const { env, install, codex, codexApp } = options;
  // No managed settings on the machine these run on, unless the test gives some (AUI-491: --channels reads them).
  const managedDir = options.managedDir ?? join(tmpdir(), "no-such-claude-managed-settings");
  const code = await runAgent(rest, { out: (t) => out.push(t), err: (t) => err.push(t) }, { usage: "", tty: options.tty, setup: options.setup ?? agentSetup, form: { input, output }, env, install, codex, codexApp, managedDir });
  return { code, out: out.join("\n"), err: err.join("\n"), shown: shown.join("") };
}

/** A setup that records what it was asked to do, and signs in or attaches as told. */
function recording(codes: { attach?: number; login?: number } = {}) {
  const calls: string[] = [];
  const setup: Setup = {
    attach: async (url, io) => (calls.push(`attach ${url}`), io.out(`Attached ${url}.`), codes.attach ?? 0),
    login: async (host, io) => (calls.push(`login ${host}`), io.out(`Signed in to ${host} as Ada.`), codes.login ?? 0),
  };
  return { setup, calls };
}

const HOST = "https://board.example";
const CLOUD_BOARD: BoardEntry = { url: `${HOST}/api/cloud/cli/app/did%3Aweb%3Ax/actor/cloud-Board-a`, name: "Team" };
/** A machine with a board of HOST attached, which knows the host's issuer, and signed in there when `signedIn`. */
function cloudMachine(signedIn: boolean): string {
  const m = machine({ TEAM: CLOUD_BOARD });
  writeFileSync(join(m, "hosts.json"), JSON.stringify({ [HOST]: { issuer: "https://accounts.example" } }));
  if (signedIn) {
    const file = defaultCredentialsFile("https://accounts.example", HOST);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ user: { sub: "ada", name: "Ada" }, tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 600_000 } }));
  }
  return m;
}

test("the plugin ships beside the CLI, in the package's plugin/, with no system prompt and no copy of the guide; the fallback is the guide", () => {
  assert.equal(PLUGIN_DIR, plugin);
  assert.equal(MONITOR_PLUGIN_DIR, monitorPlugin);
  assert.ok(existsSync(join(PLUGIN_DIR, ".claude-plugin", "plugin.json")));
  // The session's start is the one text (AUI-468): the plugin keeps no system prompt and no copy of the guide. Its one
  // skill joins the board (AUI-489): it runs board connect, whose start is the boards' text.
  assert.deepEqual(readdirSync(join(PLUGIN_DIR, "skills")), ["connect"]);
  assert.doesNotMatch(readFileSync(join(PLUGIN_DIR, "skills", "connect", "SKILL.md"), "utf8"), /# Working on the board/);
  assert.equal(existsSync(join(PLUGIN_DIR, "system-prompt.md")), false);
  assert.equal((JSON.parse(readFileSync(join(PLUGIN_DIR, ".codex-plugin", "plugin.json"), "utf8")) as { skills?: string }).skills, undefined);
  // No board answering: the same guide a board serves (one text, AUI-486), then this CLI's own rule.
  assert.equal(startOf([]), `${GUIDE}\n\n${OWNER_WORDS_RULE}`);
});

test("claude gets the plugin dir first, then every other argument in its order, and no system prompt", () => {
  const env = {};
  assert.deepEqual(claudeCommand([], { env }), { bin: "claude", args: head, print: false, env: MONITOR_ON });
  assert.deepEqual(claudeCommand(["-c"], { env }).args, [...head, "-c"]);
  assert.deepEqual(claudeCommand(["--model", "opus", "Fix the login redirect"], { env }).args, [...head, "--model", "opus", "Fix the login redirect"]);
  // --print-command is board's, anywhere before a `--`; a leading `--` only says where claude's arguments start.
  assert.deepEqual(claudeCommand(["-c", "--print-command"], { env }), { ...claudeCommand(["-c"], { env }), print: true });
  assert.deepEqual(claudeCommand(["--", "list"], { env }).args, [...head, "list"]);
  assert.deepEqual(claudeCommand(["-p", "--", "--print-command"], { env }), { bin: "claude", args: [...head, "-p", "--", "--print-command"], print: false, env: MONITOR_ON });
  assert.ok(!claudeCommand(["-c"], { env }).args.includes("--append-system-prompt"));
  assert.equal(claudeCommand([], { env: { BOARD_CLAUDE: "/opt/claude" } }).bin, "/opt/claude");
});

test("board agent's own subcommands stay the CLI's; anything else launches a coding agent", () => {
  for (const sub of ["register", "list", "beat", "idle", "gone", "adopt", "assign"]) assert.equal(launches([sub]), false, sub);
  for (const rest of [[], ["-c"], ["--resume"], ["Fix the login"], ["--", "list"], ["--print-command"], ["--help"]]) assert.equal(launches(rest), true, rest.join(" "));
});

test("board agent passes no prompt of its own: what waits on the agent comes from the plugin's monitor", async () => {
  // AUI-451, Simon: "that shouldn't be a thing that the agents have to do manually".
  const env = {};
  for (const rest of [[], ["--model", "opus"], ["--add-dir", "../api", "../web"], ["-c"], ["Fix the login"]]) assert.deepEqual(claudeCommand(rest, { env }).args, [...head, ...rest], rest.join(" ") || "(none)");
  // As board agent runs it.
  const claude = fakeClaude("fresh", "process.exit(0)");
  process.env.BOARD_CLAUDE = claude.bin;
  // --continue: the Connect dialog's prompt has a running session restarted with it, into the same conversation (AUI-452).
  for (const rest of [[], ["-c"], ["--continue"], ["Fix the login"], ["--resume", "abc"]]) {
    assert.equal((await board("agent", ...rest)).code, 0);
    assert.deepEqual(claude.argv(), [...head, ...rest], rest.join(" ") || "(none)");
  }
});

test("board agent --print-command prints the claude command, quoted for a shell, and runs nothing", async () => {
  const claude = fakeClaude("never", "process.exit(0)");
  process.env.BOARD_CLAUDE = claude.bin;
  const r = await board("agent", "--print-command", "-c");
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, shellLine(["BOARD_MONITOR=on", claude.bin, ...head, "-c"]));
  assert.equal(r.out, `BOARD_MONITOR=on ${claude.bin} --plugin-dir ${plugin} --plugin-dir ${monitorPlugin} -c`);
  assert.equal(claude.argv(), undefined);
});

test("board agent runs claude with the plugin and the arguments, and exits with its code", async () => {
  const claude = fakeClaude("seven", "process.exit(7)");
  process.env.BOARD_CLAUDE = claude.bin;
  const r = await board("agent", "-c", "it's a 'quoted' prompt");
  assert.equal(r.code, 7);
  assert.deepEqual(claude.argv(), [...head, "-c", "it's a 'quoted' prompt"]);
  const killed = fakeClaude("killed", 'process.kill(process.pid, "SIGTERM")');
  process.env.BOARD_CLAUDE = killed.bin;
  assert.equal((await board("agent")).code, 128 + 15);
});

test("attached and signed in: claude starts at once, and board agent says and asks nothing", async () => {
  cloudMachine(true);
  const claude = fakeClaude("ready", "process.exit(0)");
  process.env.BOARD_CLAUDE = claude.bin;
  const { setup, calls } = recording();
  const r = await agent(["--claude", "-c"], { tty: true, setup });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(claude.argv(), [...head, "-c"]);
  assert.deepEqual([r.out, r.err, r.shown, calls], ["", "", "", []]);
});

test("nothing attached, in a terminal: it asks for the board's URL, attaches it as board attach does, then starts claude", async () => {
  // The board exists (its owner set it up on another machine); this one has nothing attached.
  use(mkdtempSync(join(tmpdir(), "board-agent-owner-")));
  assert.equal(await main(["attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM"], { out: () => {}, err: () => {} }), 0);
  const m = machine();
  process.env.BOARD_DEV_USER = "ada";
  const claude = fakeClaude("attached", "process.exit(0)");
  process.env.BOARD_CLAUDE = claude.bin;
  // Something that isn't a URL first: the field says so, and the person pastes over it (Ctrl-U clears the line) the
  // dialog's whole Run line, "board attach <url> && board agent", whose URL is taken.
  const r = await agent(["--claude", "-c"], { tty: true, keys: ["not a url\r", "\x15", `board attach ${server.url} && board agent\r`] });
  assert.equal(r.code, 0, r.shown);
  assert.deepEqual(claude.argv(), [...head, "-c"]);
  assert.deepEqual(attachedHere(m).TEAM, { url: server.url, name: "Team", dev: "ada" });
  assert.deepEqual([r.out, r.err], ["", ""]);
  assert.ok(r.shown.startsWith("┌  No board is attached here\n"), r.shown);
  assert.ok(r.shown.includes(`◆  ${URL_QUESTION}\n`), r.shown);
  assert.ok(r.shown.includes("That isn't a URL. Copy it again from the dialog."), r.shown);
  assert.ok(r.shown.includes("│  Attached Team (TEAM) as ada, owner."), r.shown);
  assert.ok(r.shown.includes("└  Starting Claude Code"), r.shown);
  // Attach's "Next:" is how to start an agent: board agent is doing it.
  assert.ok(!r.shown.includes("Next:"), r.shown);
});

test("nothing attached: Esc or Ctrl-C leaves the form, and claude doesn't start", async () => {
  const claude = fakeClaude("cancelled", "process.exit(0)");
  process.env.BOARD_CLAUDE = claude.bin;
  for (const key of ["\x1b", "\x03"]) {
    const m = machine();
    const { setup, calls } = recording();
    const r = await agent(["--claude"], { tty: true, setup, keys: [key] });
    assert.equal(r.code, 0);
    assert.equal(claude.argv(), undefined);
    assert.deepEqual([calls, attachedHere(m)], [[], {}]);
    assert.ok(r.shown.includes("Claude Code didn't start."), r.shown);
  }
});

test("nothing attached, outside a terminal: one line saying what to run, and 2; --print-command still prints the command", async () => {
  const claude = fakeClaude("headless", "process.exit(0)");
  process.env.BOARD_CLAUDE = claude.bin;
  machine();
  const { setup, calls } = recording();
  const r = await agent(["-p", "Fix the login"], { tty: false, setup });
  assert.equal(r.code, 2);
  assert.deepEqual([r.out, r.err, r.shown, calls], ["", NONE, "", []]);
  assert.match(NONE, /Run: board attach <url>/);
  assert.equal(claude.argv(), undefined);
  const printed = await agent(["--print-command"], { tty: true, setup });
  assert.equal(printed.code, 0);
  assert.equal(printed.out, shellLine(["BOARD_MONITOR=on", claude.bin, ...head]));
  assert.deepEqual([printed.err, printed.shown, calls], [NONE, "", []]);
});

test("attached with no sign-in: a terminal offers it (board login), then claude starts; elsewhere one line and 2", async () => {
  const claude = fakeClaude("login", "process.exit(0)");
  process.env.BOARD_CLAUDE = claude.bin;
  cloudMachine(false);
  const headless = recording();
  const r = await agent([], { tty: false, setup: headless.setup });
  assert.equal(r.code, 2);
  assert.deepEqual([r.err, headless.calls], [`Not signed in to ${HOST}. Run: board login ${HOST}`, []]);
  assert.equal(claude.argv(), undefined);
  const { setup, calls } = recording();
  // Enter takes the offer (Yes is the default).
  const offered = await agent(["--claude", "-c"], { tty: true, setup, keys: ["\r"] });
  assert.equal(offered.code, 0, offered.shown);
  assert.deepEqual(calls, [`login ${HOST}`]);
  assert.ok(offered.shown.includes(`Sign in to ${HOST} now?`), offered.shown);
  assert.ok(offered.shown.includes(`│  Signed in to ${HOST} as Ada.`), offered.shown);
  assert.deepEqual(claude.argv(), [...head, "-c"]);
  // A sign-in that fails stops there, with its code.
  const failing = recording({ login: 2 });
  const failed = await agent(["--claude"], { tty: true, setup: failing.setup, keys: ["\r"] });
  assert.equal(failed.code, 2);
  assert.ok(failed.shown.includes("Claude Code didn't start."), failed.shown);
});

test("without claude on the PATH it says how to install it", async () => {
  use(dir);
  const err: string[] = [];
  const code = await runAgent([], { out: () => {}, err: (t) => err.push(t) }, { usage: "", env: { PATH: dir } });
  assert.equal(code, 127);
  assert.equal(err.join("\n"), NO_CLAUDE);
  assert.match(NO_CLAUDE, /^ {2}npm install -g @anthropic-ai\/claude-code$/m);
  assert.doesNotMatch(NO_CLAUDE, /curl|\| *(ba)?sh|sudo/);
});

test("board agent --help is its usage, the launch and the subcommands; board agent list is still the list", async () => {
  const claude = fakeClaude("unused", "process.exit(0)");
  process.env.BOARD_CLAUDE = claude.bin;
  const help = await board("agent", "--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /^ {2}board agent \[--claude \| --codex\] \[--channels\] \[--print-command\] \[<agent arguments>\]/);
  assert.match(help.out, /In a terminal it asks which: Claude Code or Codex/);
  assert.match(help.out, /With no board attached here it asks for the\s+board's URL first/);
  assert.match(help.out, /board agent register/);
  await board("agent", "list");
  assert.equal(claude.argv(), undefined);
});

test("a refusal's update command: the checkout's install script, or npm for the published package", () => {
  assert.match(updateCommand(fileURLToPath(new URL("..", import.meta.url))), /^git -C \S+ pull && \S+\/packages\/cli\/scripts\/install\.sh$/);
  assert.equal(updateCommand(dir), "npm install -g @agentbase/board@latest");
});

test("board agent --channels (AUI-455): the channel plugin and the development flag, the monitor off; not with -p; the board plugin as it was", async () => {
  const env = {};
  const channelHead = [...head, "--dangerously-load-development-channels", CHANNEL_ENTRY, "--plugin-dir", CHANNEL_PLUGIN_DIR];
  assert.deepEqual(claudeCommand(["--channels"], { env }), { bin: "claude", args: channelHead, print: false, channels: true, route: "development", env: { BOARD_CHANNEL: "on", BOARD_MONITOR: "off" } });
  assert.deepEqual(claudeCommand(["-c", "--channels"], { env }).args, [...channelHead, "-c"]);
  // The development flag takes every value up to the next option: one follows it, so a prompt stays the prompt.
  assert.deepEqual(claudeCommand(["--channels", "Fix the login"], { env }).args, [...channelHead, "Fix the login"]);
  // Without it, no channel (and no development-channel warning): the plugin's monitor. The old --channel is claude's now.
  assert.deepEqual(claudeCommand(["-c"], { env }).args, [...head, "-c"]);
  assert.deepEqual(claudeCommand(["--channel"], { env }).args, [...head, "--channel"]);
  // Claude Code's own --channels goes after a --.
  assert.deepEqual(claudeCommand(["--", "--channels", "plugin:x@y"], { env }).args, [...head, "--channels", "plugin:x@y"]);
  // The channel plugin declares `board channel` as its channel's server; the board plugin's servers are as they were.
  const manifest = JSON.parse(readFileSync(join(CHANNEL_PLUGIN_DIR, ".claude-plugin", "plugin.json"), "utf8")) as { name: string; mcpServers: Record<string, { command: string; args: string[] }>; channels: { server: string }[] };
  assert.equal(`plugin:${manifest.name}@inline`, CHANNEL_ENTRY);
  assert.deepEqual(manifest.mcpServers.board, { command: "board", args: ["channel"] });
  assert.deepEqual(manifest.channels.map((c) => c.server), ["board"]);
  assert.deepEqual(Object.keys((JSON.parse(readFileSync(join(plugin, ".mcp.json"), "utf8")) as { mcpServers: object }).mcpServers), ["board"]);
  // As board agent runs it: claude's environment has the monitor off and the channel on, and the file the channel notes
  // whether it was heard in (AUI-474). The channel runs the PATH's board: here this checkout's CLI.
  const bin = join(dir, "channel-claude");
  const out = join(dir, "channel-claude.json");
  writeFileSync(bin, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify({ argv: process.argv.slice(2), monitor: process.env.BOARD_MONITOR, channel: process.env.BOARD_CHANNEL, status: process.env.BOARD_CHANNEL_STATUS }));\n`);
  chmodSync(bin, 0o755);
  process.env.BOARD_CLAUDE = bin;
  const was = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  const path = mkdtempSync(join(tmpdir(), "board-agent-path-"));
  symlinkSync(fileURLToPath(new URL("../bin/board.js", import.meta.url)), join(path, "board"));
  process.env.PATH = `${path}${delimiter}${was.PATH}`;
  process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-agent-claude-"));
  try {
    assert.equal((await board("agent", "--channels")).code, 0);
    const got = JSON.parse(readFileSync(out, "utf8")) as { argv: string[]; monitor: string; channel: string; status: string };
    assert.deepEqual({ ...got, status: undefined }, { argv: channelHead, monitor: "off", channel: "on", status: undefined });
    assert.match(got.status, /board-channel-[\w-]+\.json$/);
    assert.equal(existsSync(got.status), false, "gone with the session");
    const printed = await board("agent", "--channels", "--print-command");
    assert.ok(printed.out.startsWith(`BOARD_CHANNEL=on BOARD_MONITOR=off ${bin} --plugin-dir`), printed.out);
    // Claude Code ignores development channels with -p: refused, rather than a session that hears nothing.
    const p = await board("agent", "--channels", "-p", "hi");
    assert.equal(p.code, 2);
    assert.match(p.err, /needs an interactive session/);

    // The PATH's board is one without the channel command (a checkout behind main): claude doesn't start.
    rmSync(join(path, "board"));
    writeFileSync(join(path, "board"), `#!/bin/sh\n[ "$1" = channel ] && { echo 'Unknown command "channel". See: board help' >&2; exit 2; }; exit 0\n`);
    chmodSync(join(path, "board"), 0o755);
    rmSync(out);
    const old = await board("agent", "--channels");
    assert.equal(old.code, 1);
    assert.match(old.err, /has no channel command \(it says: Unknown command "channel"\. See: board help\)/);
    assert.equal(existsSync(out), false, "claude never ran");
  } finally {
    for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

// The picker (AUI-488): which coding agent, installed or not, and an install offered instead of an error.

/** A folder for the PATH, with stand-in agents: each says its version to --version, else notes its arguments and exits 0. */
function agentsOn(...agents: ["claude" | "codex", string][]) {
  const path = mkdtempSync(join(tmpdir(), "board-agent-bin-"));
  const put = (name: string, says: string) => {
    const bin = join(path, name);
    writeFileSync(bin, `#!${process.execPath}\nconst a = process.argv.slice(2);\nif (a[0] === "--version") { console.log(${JSON.stringify(says)}); process.exit(0); }\nrequire("node:fs").writeFileSync(${JSON.stringify(join(path, `${name}.json`))}, JSON.stringify(a));\n`);
    chmodSync(bin, 0o755);
  };
  for (const [name, says] of agents) put(name, says);
  const ran = (name: string) => (existsSync(join(path, `${name}.json`)) ? (JSON.parse(readFileSync(join(path, `${name}.json`), "utf8")) as string[]) : undefined);
  // No BOARD_CLAUDE or BOARD_CODEX: each is found on this PATH (and no Codex app: codexApp below names none).
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: path };
  delete env.BOARD_CLAUDE;
  delete env.BOARD_CODEX;
  return { path, env, put, ran };
}
const NO_APP = join(tmpdir(), "no-such-codex-app");
const CLAUDE_SAYS = "2.1.332 (Claude Code)";
const CODEX_SAYS = "codex-cli 0.172.0";
/** A machine with a board on it attached (no sign-in needed), so only the agent is in question. */
const readyMachine = () => machine({ HERE: { url: server.url, name: "Here", dev: "ada" } });
const pickedHere = (m: string) => (existsSync(join(m, "coding-agent.json")) ? (JSON.parse(readFileSync(join(m, "coding-agent.json"), "utf8")) as { agent: string }).agent : undefined);
/** A stand-in for Codex's launch (board codex): what it was started with. */
function codexLaunch(code = 0) {
  const runs: string[][] = [];
  return { runs, codex: async (args: string[]) => (runs.push(args), code) };
}
const DOWN = "\x1b[B";

test("each agent is found as its launch finds it, with the version it says; BOARD_CLAUDE and BOARD_CODEX are taken as they are", async () => {
  const bin = agentsOn(["claude", CLAUDE_SAYS], ["codex", CODEX_SAYS]);
  const found = await detect(bin.env, NO_APP);
  assert.deepEqual(found, { claude: { bin: join(bin.path, "claude"), version: "2.1.332" }, codex: { bin: join(bin.path, "codex"), version: "0.172.0" } });
  assert.equal(pickLabel("claude", found.claude), "Claude Code (installed, 2.1.332)");
  assert.equal(pickLabel("codex", undefined), "Codex (not installed)");
  // No codex on the PATH: the Codex app's, as board codex runs it. Only macOS has one by default; the app named here
  // (a stand-in) is looked for on any platform, so this reads the same on Linux.
  assert.match(codexAppOn("darwin") ?? "", /\/Codex\.app\/Contents\/Resources\/codex$/);
  assert.equal(codexAppOn("linux"), undefined);
  const app = agentsOn(["codex", "codex-cli 0.142.5"]);
  const appOnly = { ...app.env, PATH: mkdtempSync(join(tmpdir(), "board-agent-empty-")) };
  const inApp = await detect(appOnly, join(app.path, "codex"));
  assert.deepEqual(inApp, { claude: undefined, codex: { bin: join(app.path, "codex"), app: true, version: "0.142.5" } });
  assert.equal(pickLabel("codex", inApp.codex), "Codex (installed in the Codex app, 0.142.5)");
  assert.equal(await detect(appOnly, NO_APP).then((f) => f.codex), undefined);
  // Set on purpose: never offered an install (its launch says what's wrong with it).
  assert.deepEqual(locate("claude", { ...appOnly, BOARD_CLAUDE: "/opt/claude" }, NO_APP), { bin: "/opt/claude" });
  assert.deepEqual(locate("codex", { ...appOnly, BOARD_CODEX: "/opt/codex" }, NO_APP), { bin: "/opt/codex" });
  // A program that doesn't answer --version: installed, no version.
  assert.equal(await versionOf(join(appOnly.PATH!, "nothing"), appOnly), undefined);
  assert.equal(pickLabel("claude", { bin: "/x/claude" }), "Claude Code (installed)");
});

test("board agent's own flags come out wherever they are before a --; every other argument is the agent's", () => {
  assert.deepEqual(agentArgs(["--codex", "-m", "o3", "Fix it"]), { print: false, channels: false, claude: false, codex: true, pass: ["-m", "o3", "Fix it"] });
  assert.deepEqual(agentArgs(["-c", "--claude", "--channels"]), { print: false, channels: true, claude: true, codex: false, pass: ["-c"] });
  assert.deepEqual(agentArgs(["--", "--codex"]).pass, ["--codex"]);
  assert.deepEqual(claudeCommand(["--claude", "-c"], { env: {} }).args, [...head, "-c"]);
});

test("in a terminal with neither flag: the picker, each agent marked installed or not; Enter takes Claude Code, the one picked is remembered", async () => {
  const m = readyMachine();
  const bin = agentsOn(["claude", CLAUDE_SAYS]);
  const { runs, codex } = codexLaunch();
  const r = await agent(["-c"], { tty: true, env: bin.env, codexApp: NO_APP, codex, answers: [[PICK_QUESTION, "\r"]] });
  assert.equal(r.code, 0, r.shown + r.err);
  assert.ok(r.shown.startsWith("┌  board agent\n"), r.shown);
  assert.ok(r.shown.includes(`◆  ${PICK_QUESTION}\n`), r.shown);
  assert.ok(r.shown.includes("Claude Code (installed, 2.1.332)"), r.shown);
  assert.ok(r.shown.includes("Codex (not installed)"), r.shown);
  assert.ok(r.shown.includes("└  Starting Claude Code"), r.shown);
  assert.deepEqual(bin.ran("claude"), [...head, "-c"]);
  assert.deepEqual(runs, []);
  assert.equal(pickedHere(m), "claude");
});

test("picking Codex starts it as board codex does, with the arguments; it is first next time, and outside a terminal or with a flag nothing asks", async () => {
  const m = readyMachine();
  const bin = agentsOn(["claude", CLAUDE_SAYS], ["codex", CODEX_SAYS]);
  const launch = codexLaunch(3);
  const picked = await agent(["Fix the login"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex, answers: [[PICK_QUESTION, `${DOWN}\r`]] });
  assert.equal(picked.code, 3, picked.shown + picked.err);
  assert.ok(picked.shown.includes("Codex (installed, 0.172.0)"), picked.shown);
  assert.ok(picked.shown.includes("└  Starting Codex"), picked.shown);
  assert.deepEqual(launch.runs, [["Fix the login"]]);
  assert.equal(bin.ran("claude"), undefined);
  assert.equal(pickedHere(m), "codex");
  // Next time Codex is first: Enter takes it.
  const again = await agent([], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex, answers: [[PICK_QUESTION, "\r"]] });
  assert.equal(again.code, 3);
  assert.deepEqual(launch.runs, [["Fix the login"], []]);
  // Outside a terminal: the last one picked, no question.
  const headless = await agent(["-q"], { tty: false, env: bin.env, codexApp: NO_APP, codex: launch.codex });
  assert.deepEqual([headless.code, headless.shown], [3, ""]);
  assert.deepEqual(launch.runs.at(-1), ["-q"]);
  // A flag: that one, no question, and the remembered one stays.
  const flagged = await agent(["--claude", "-c"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex });
  assert.deepEqual([flagged.code, flagged.shown], [0, ""]);
  assert.deepEqual(bin.ran("claude"), [...head, "-c"]);
  assert.equal(pickedHere(m), "codex");
  // Esc in the picker: nothing starts.
  const before = launch.runs.length;
  const cancelled = await agent([], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex, answers: [[PICK_QUESTION, "\x1b"]] });
  assert.equal(cancelled.code, 0);
  assert.ok(cancelled.shown.includes("No coding agent started."), cancelled.shown);
  assert.equal(launch.runs.length, before);
});

test("outside a terminal with nothing picked yet: Claude Code, as before", async () => {
  readyMachine();
  const bin = agentsOn(["claude", CLAUDE_SAYS], ["codex", CODEX_SAYS]);
  const launch = codexLaunch();
  const r = await agent(["-p", "hi"], { tty: false, env: bin.env, codexApp: NO_APP, codex: launch.codex });
  assert.deepEqual([r.code, r.shown, launch.runs], [0, "", []]);
  assert.deepEqual(bin.ran("claude"), [...head, "-p", "hi"]);
});

test("a missing agent in a terminal: the install command first; no prints it and exits 0, yes runs it and then starts the agent", async () => {
  readyMachine();
  const bin = agentsOn();
  const launch = codexLaunch();
  const installs: string[][] = [];
  const install = async (command: string[]) => {
    installs.push(command);
    bin.put("codex", CODEX_SAYS);
    return 0;
  };
  const question = "Install Codex now with npm install -g @openai/codex?";
  const no = await agent(["--codex"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex, install, answers: [[question, "n"]] });
  assert.equal(no.code, 0, no.shown + no.err);
  assert.ok(no.shown.startsWith("┌  Codex isn't installed here\n"), no.shown);
  assert.ok(no.shown.includes("Codex didn't start. To install it yourself: npm install -g @openai/codex"), no.shown);
  assert.deepEqual([installs, launch.runs], [[], []]);
  const yes = await agent(["--codex", "Fix it"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex, install, answers: [[question, "\r"]] });
  assert.equal(yes.code, 0, yes.shown + yes.err);
  assert.deepEqual(installs, [INSTALL.codex]);
  assert.deepEqual(INSTALL.codex, ["npm", "install", "-g", "@openai/codex"]);
  assert.ok(yes.shown.includes("Running npm install -g @openai/codex"), yes.shown);
  assert.ok(yes.shown.includes("Installed Codex 0.172.0."), yes.shown);
  assert.ok(yes.shown.includes("└  Starting Codex"), yes.shown);
  assert.deepEqual(launch.runs, [["Fix it"]]);
});

test("picked in the picker and missing: Claude Code installs from its npm package on a yes, then starts with the plugin", async () => {
  const m = readyMachine();
  const bin = agentsOn();
  const installs: string[][] = [];
  const install = async (command: string[]) => (installs.push(command), bin.put("claude", CLAUDE_SAYS), 0);
  const r = await agent(["-c"], { tty: true, env: bin.env, codexApp: NO_APP, install, answers: [[PICK_QUESTION, "\r"], ["Install Claude Code now with npm install -g @anthropic-ai/claude-code?", "y"]] });
  assert.equal(r.code, 0, r.shown + r.err);
  assert.ok(r.shown.includes("Claude Code (not installed)"), r.shown);
  assert.ok(r.shown.includes("Codex (not installed)"), r.shown);
  assert.deepEqual(installs, [["npm", "install", "-g", "@anthropic-ai/claude-code"]]);
  assert.ok(r.shown.includes("Installed Claude Code 2.1.332."), r.shown);
  assert.deepEqual(bin.ran("claude"), [...head, "-c"]);
  assert.equal(pickedHere(m), "claude");
});

test("an install that fails stops with its code; one that leaves no program on the PATH says so", async () => {
  readyMachine();
  const bin = agentsOn();
  const launch = codexLaunch();
  const question = "Install Codex now with npm install -g @openai/codex?";
  const failed = await agent(["--codex"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex, install: async () => 243, answers: [[question, "\r"]] });
  assert.equal(failed.code, 243);
  assert.ok(failed.shown.includes("npm install -g @openai/codex didn't finish (exit 243). See what npm said above, then run board agent again."), failed.shown);
  const noNpm = await agent(["--codex"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex, install: async () => 127, answers: [[question, "\r"]] });
  assert.equal(noNpm.code, 127);
  assert.ok(noNpm.shown.includes("There's no npm on your PATH"), noNpm.shown);
  const elsewhere = await agent(["--codex"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex, install: async () => 0, answers: [[question, "\r"]] });
  assert.equal(elsewhere.code, 1);
  assert.ok(elsewhere.shown.includes("Codex is installed, but there's no codex on your PATH"), elsewhere.shown);
  assert.deepEqual(launch.runs, []);
});

test("a missing agent outside a terminal: the command to run, and 127; nothing is installed", async () => {
  readyMachine();
  const bin = agentsOn();
  const launch = codexLaunch();
  const installs: string[][] = [];
  const r = await agent(["--codex"], { tty: false, env: bin.env, codexApp: NO_APP, codex: launch.codex, install: async (c) => (installs.push(c), 0) });
  assert.equal(r.code, 127);
  assert.match(r.err, /^ {2}npm install -g @openai\/codex$/m);
  assert.doesNotMatch(r.err, /curl|sudo/);
  assert.deepEqual([installs, launch.runs, r.shown], [[], [], ""]);
  const claude = await agent([], { tty: false, env: bin.env, codexApp: NO_APP, install: async (c) => (installs.push(c), 0) });
  assert.deepEqual([claude.code, claude.err, installs], [127, NO_CLAUDE, []]);
});

test("--channels names Claude Code (no picker); with --codex, or --claude with --codex, it's refused", async () => {
  readyMachine();
  const bin = agentsOn(["claude", CLAUDE_SAYS], ["codex", CODEX_SAYS]);
  const launch = codexLaunch();
  const p = await agent(["--channels", "-p", "hi"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex });
  assert.equal(p.code, 2);
  assert.match(p.err, /board agent --channels needs an interactive session/);
  assert.equal(p.shown, "");
  const both = await agent(["--codex", "--channels"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex });
  assert.equal(both.code, 2);
  assert.match(both.err, /--channels is Claude Code's/);
  const two = await agent(["--claude", "--codex"], { tty: true, env: bin.env, codexApp: NO_APP, codex: launch.codex });
  assert.deepEqual([two.code, two.err], [2, "board agent: --claude or --codex, not both."]);
  assert.deepEqual([launch.runs, bin.ran("claude")], [[], undefined]);
});

test("board agent --codex --print-command prints the board codex command and runs nothing", async () => {
  const a = await board("agent", "--codex", "--print-command", "-m", "o3", "Fix the login");
  assert.equal(a.code, 0, a.err);
  assert.equal(a.out, "board codex -m o3 'Fix the login'");
  // board codex takes Codex's flags after a --.
  assert.equal((await board("agent", "--codex", "--print-command", "--model", "o3")).out, "board codex -- --model o3");
});

// The channel on this machine's allowlist (AUI-491): the installed board-channel@agentbase, named to Claude Code's --channels.

/** A Claude Code folder with board-channel@agentbase installed (its record and its copy), as `claude plugin install` leaves it. */
function claudeWithChannel(): string {
  const config = mkdtempSync(join(tmpdir(), "board-agent-claude-installed-"));
  const copy = join(config, "plugins", "cache", "agentbase", "board-channel", "0.1.0");
  mkdirSync(join(copy, ".claude-plugin"), { recursive: true });
  writeFileSync(join(copy, ".claude-plugin", "plugin.json"), readFileSync(join(CHANNEL_PLUGIN_DIR, ".claude-plugin", "plugin.json")));
  const installs = [{ scope: "user", installPath: copy, version: "0.1.0" }];
  writeFileSync(join(config, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "board-channel@agentbase": installs } }));
  return config;
}
/** A managed settings folder with this managed-settings.json (and drop-ins in managed-settings.d). */
function managed(settings: unknown, dropIns: Record<string, unknown> = {}): string {
  const folder = mkdtempSync(join(tmpdir(), "board-agent-managed-"));
  if (settings !== undefined) writeFileSync(join(folder, "managed-settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings));
  if (Object.keys(dropIns).length) mkdirSync(join(folder, "managed-settings.d"));
  for (const [name, value] of Object.entries(dropIns)) writeFileSync(join(folder, "managed-settings.d", name), JSON.stringify(value));
  return folder;
}
const ALLOWLIST = { channelsEnabled: true, allowedChannelPlugins: [{ marketplace: "agentbase", plugin: "board-channel" }], prependPlugins: [] };

test("the repository's marketplace has board-channel beside board, from the channel plugin's folder", () => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  const market = JSON.parse(readFileSync(join(root, ".claude-plugin", "marketplace.json"), "utf8")) as { name: string; plugins: { name: string; source: string }[] };
  assert.equal(market.name, "agentbase");
  assert.deepEqual(market.plugins.map((p) => p.name), ["board", "board-channel"]);
  const channel = market.plugins.find((p) => p.name === "board-channel")!;
  assert.equal(join(root, channel.source), CHANNEL_PLUGIN_DIR.replace(/\/$/, ""));
  assert.equal((JSON.parse(readFileSync(join(root, channel.source, ".claude-plugin", "plugin.json"), "utf8")) as { name: string }).name, "board-channel");
  assert.equal(ALLOWED_CHANNEL_ENTRY, `plugin:board-channel@${market.name}`);
});

test("the allowlist is read from the managed settings: the object or string entry, in the file or a drop-in; anything else is no", () => {
  assert.equal(channelAllowlisted(managed(ALLOWLIST)), true);
  assert.equal(channelAllowlisted(managed({ allowedChannelPlugins: ["board-channel@agentbase"] })), true);
  assert.equal(channelAllowlisted(managed(undefined, { "50-board.json": ALLOWLIST })), true);
  assert.equal(channelAllowlisted(managed({ allowedChannelPlugins: [{ marketplace: "claude-plugins-official", plugin: "fakechat" }] })), false);
  assert.equal(channelAllowlisted(managed({ allowedChannelPlugins: [{ marketplace: "inline", plugin: "board-channel" }] })), false);
  assert.equal(channelAllowlisted(managed({ channelsEnabled: true })), false);
  assert.equal(channelAllowlisted(managed("{ not json")), false);
  assert.equal(channelAllowlisted(join(tmpdir(), "no-such-claude-managed-settings")), false);
  // Installed: the record names it and its copy is there.
  const config = claudeWithChannel();
  assert.equal(channelInstalled({ CLAUDE_CONFIG_DIR: config }), true);
  assert.equal(channelInstalled({ CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), "board-agent-claude-")) }), false);
  rmSync(join(config, "plugins", "cache"), { recursive: true });
  assert.equal(channelInstalled({ CLAUDE_CONFIG_DIR: config }), false, "the record without its copy");
  // Both, or it's the development channel.
  assert.equal(channelRoute({ CLAUDE_CONFIG_DIR: claudeWithChannel() }, managed(ALLOWLIST)), "allowlist");
  assert.equal(channelRoute({ CLAUDE_CONFIG_DIR: claudeWithChannel() }, managed({})), "development");
  assert.equal(channelRoute({ CLAUDE_CONFIG_DIR: config }, managed(ALLOWLIST)), "development");
});

test("allowlisted: --channels names the installed plugin, on for this run only, with no development flag and no second plugin; a prompt stays the prompt", () => {
  const env = {};
  const allowed = [...head, "--channels", ALLOWED_CHANNEL_ENTRY, "--settings", CHANNEL_SETTINGS];
  assert.deepEqual(claudeCommand(["--channels"], { env, route: "allowlist" }), { bin: "claude", args: allowed, print: false, channels: true, route: "allowlist", env: { BOARD_CHANNEL: "on", BOARD_MONITOR: "off", BOARD_CHANNEL_ROUTE: "allowlist" } });
  assert.deepEqual(JSON.parse(CHANNEL_SETTINGS), { enabledPlugins: { "board-channel@agentbase": true } });
  assert.deepEqual(claudeCommand(["--channels", "-c", "Fix the login"], { env, route: "allowlist" }).args, [...allowed, "-c", "Fix the login"]);
  // Without --channels the route changes nothing.
  assert.deepEqual(claudeCommand(["-c"], { env, route: "allowlist" }).args, [...head, "-c"]);
});

test("board agent --channels on an allowlisting machine runs that command, -p too; allowlisted but not installed: the development channel, and how to install it", async () => {
  readyMachine();
  const bin = agentsOn(["claude", CLAUDE_SAYS]);
  // The channel runs the PATH's board: this checkout's CLI (it has the channel command). claude notes its environment.
  writeFileSync(join(bin.path, "board"), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL("../bin/board.js", import.meta.url)))} "$@"\n`);
  chmodSync(join(bin.path, "board"), 0o755);
  writeFileSync(join(bin.path, "claude"), `#!${process.execPath}\nconst a = process.argv.slice(2);\nif (a[0] === "--version") { console.log(${JSON.stringify(CLAUDE_SAYS)}); process.exit(0); }\nrequire("node:fs").writeFileSync(${JSON.stringify(join(bin.path, "claude.json"))}, JSON.stringify({ argv: a, channel: process.env.BOARD_CHANNEL, monitor: process.env.BOARD_MONITOR, route: process.env.BOARD_CHANNEL_ROUTE, status: process.env.BOARD_CHANNEL_STATUS }));\n`);
  const ran = () => JSON.parse(readFileSync(join(bin.path, "claude.json"), "utf8")) as { argv: string[]; channel?: string; monitor?: string; route?: string; status?: string };
  const env = { ...bin.env, CLAUDE_CONFIG_DIR: claudeWithChannel() };
  const allowlisted = managed(ALLOWLIST);
  const r = await agent(["--channels"], { tty: false, env, codexApp: NO_APP, managedDir: allowlisted });
  assert.equal(r.code, 0, r.err);
  const got = ran();
  assert.deepEqual({ ...got, status: undefined }, { argv: [...head, "--channels", ALLOWED_CHANNEL_ENTRY, "--settings", CHANNEL_SETTINGS], channel: "on", monitor: "off", route: "allowlist", status: undefined });
  assert.match(got.status ?? "", /board-channel-[\w-]+\.json$/);
  // Claude Code's --channels holds with -p (only the development flag is ignored there).
  const p = await agent(["--channels", "-p", "hi"], { tty: false, env, codexApp: NO_APP, managedDir: allowlisted });
  assert.equal(p.code, 0, p.err);
  assert.deepEqual(ran().argv, [...head, "--channels", ALLOWED_CHANNEL_ENTRY, "--settings", CHANNEL_SETTINGS, "-p", "hi"]);
  // Allowlisted, nothing installed: the development channel as before, and the commands that would take its dialog away.
  const bare = { ...bin.env, CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), "board-agent-claude-")) };
  const dev = await agent(["--channels"], { tty: false, env: bare, codexApp: NO_APP, managedDir: allowlisted });
  assert.equal(dev.code, 0, dev.err);
  assert.deepEqual(ran().argv, [...head, "--dangerously-load-development-channels", CHANNEL_ENTRY, "--plugin-dir", CHANNEL_PLUGIN_DIR]);
  assert.equal(ran().route, undefined);
  assert.match(dev.err, /allowlist board-channel@agentbase, but Claude Code doesn't have it installed/);
  assert.match(dev.err, /claude plugin install board-channel@agentbase && claude plugin disable board-channel@agentbase/);
  // Installed, no allowlist here: the development channel, nothing said.
  const quiet = await agent(["--channels"], { tty: false, env, codexApp: NO_APP });
  assert.equal(quiet.code, 0, quiet.err);
  assert.deepEqual(ran().argv, [...head, "--dangerously-load-development-channels", CHANNEL_ENTRY, "--plugin-dir", CHANNEL_PLUGIN_DIR]);
  assert.doesNotMatch(quiet.err, /allowlist/);
});
