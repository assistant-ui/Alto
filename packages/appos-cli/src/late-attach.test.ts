/**
 * A board attached after the session started (AUI-436, Ellie's first setup): Claude Code was running when she ran
 * `board attach` as the last step. The plugin's monitor, `board stream --quiet`, had found nothing attached and ended,
 * and the session was never registered, so her "hi" from the Board page reached no one. Her agent then ran a stream of
 * its own in a background shell: it read the next message and moved this agent's place past it, but nothing woke the
 * agent for it, and a stream started after began beyond it.
 * Now the agent's stream waits for an attach and follows what is attached as it changes (a board, the workspace with its
 * Inbox and sessions), and the session registers on a board attached later at its next prompt or tool use.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";
import { sessionState } from "./config.js";
import { markJoined } from "./join.js";

/** The CLI as the plugin's monitor runs it. */
const BIN = fileURLToPath(new URL("../bin/board.js", import.meta.url));
let server: DevServer;
let second: DevServer;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION", "CLAUDE_PID", "BOARD_STREAM_GRACE_S"]) delete process.env[name];
  [server, second] = await Promise.all([startDevServer(), startDevServer()]);
});
after(async () => {
  await Promise.all([server.close(), second.close()]);
});

/** A machine with nothing attached yet. */
const fresh = () => void (process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-late-attach-")));

/** Ada in person (the Board page), or one of her sessions' commands. */
async function board(session: string | undefined, ...argv: string[]) {
  if (session) process.env.BOARD_SESSION = session;
  else delete process.env.BOARD_SESSION;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  delete process.env.BOARD_SESSION;
  return { code, out: out.join("\n"), err: err.join("\n") };
}
const attachBoard = async (dev = server, prefix = "TEAM") => assert.equal((await board(undefined, "attach", dev.url, "--dev-user", "ada", "--name", prefix, "--prefix", prefix)).code, 0);
const attachWorkspace = async () => assert.equal((await board(undefined, "workspace", "attach", `${server.url}/inbox`, "--dev-user", "ada")).code, 0);

/**
 * The session's `board stream`, a process of its own as Claude Code runs the plugin's monitor (with start lines, which
 * an agent's stream leaves out, to tell when a lane is followed: BOARD_STREAM_STARTS=1). `argv`: another command line.
 */
function monitor(session: string, env: NodeJS.ProcessEnv = {}, argv = ["stream"]) {
  // A session that has joined (board connect, AUI-489): a dormant one's monitor waits quietly (join.test.ts).
  markJoined(session);
  const child = spawn(process.execPath, [BIN, ...argv], { env: { ...process.env, CLAUDE_CODE_SESSION_ID: session, BOARD_STREAM_STARTS: "1", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d: Buffer) => (out += d.toString()));
  child.stderr.on("data", (d: Buffer) => (err += d.toString()));
  const lines = () => out.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind?: string; board: string } | { type: string; text: string }[]);
  return {
    child,
    err: () => err,
    started: (board: string) => lines().some((l) => !Array.isArray(l) && l.kind === "start" && l.board === board),
    texts: (type: string) => lines().flatMap((l) => (Array.isArray(l) ? l.filter((e) => e.type === type).map((e) => e.text) : [])),
    stop: () => new Promise<void>((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : (child.once("exit", () => resolve()), child.kill("SIGTERM")))),
  };
}
async function until(what: () => boolean, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end && !what(); ) await sleep(50);
  return what();
}

test("the plugin's monitor is board stream, whose guards are the CLI's: off with BOARD_MONITOR=off, quiet with BOARD_CHANNEL=on (AUI-459)", async () => {
  // The plugin calls `appos stream` (docs/appos-cli.md, "One plugin, many apps"), the Board module's stream for now.
  const plugin = JSON.parse(readFileSync(fileURLToPath(new URL("../plugin/monitors/monitors.json", import.meta.url)), "utf8")) as { command: string }[];
  assert.equal(plugin[0]!.command, "command -v appos >/dev/null && exec appos stream || exit 0");
  fresh();
  await attachBoard();
  const ended = async (m: ReturnType<typeof monitor>) => m.child.exitCode ?? (await new Promise<number | null>((resolve) => m.child.once("exit", resolve)));
  // A host that feeds the board's events to its agent itself: the monitor ends at once, saying nothing; board monitor too.
  for (const argv of [["stream"], ["monitor"]]) {
    const off = monitor("s-off", { BOARD_MONITOR: "off" }, argv);
    assert.equal(await ended(off), 0, argv.join(" "));
    assert.equal(off.texts("session.message").length + off.err().length, 0, argv.join(" "));
  }
  // board agent --channels (its env sets both): the channel follows the board, and the monitor waits, never ending.
  const channel = monitor("s-channel", { BOARD_CHANNEL: "on", BOARD_MONITOR: "off" });
  // A stream that isn't the agent's own (one board, a program's --json) follows as asked, whatever the session's variables.
  const named = monitor("s-named", { BOARD_MONITOR: "off" }, ["stream", "--board", "TEAM"]);
  assert.ok(await until(() => named.started("TEAM")), named.err());
  assert.equal(channel.child.exitCode, null);
  assert.equal(channel.started("TEAM"), false);
  await Promise.all([channel.stop(), named.stop()]);
});

test("the monitor started before board attach waits, then hears its owner's session messages, both of them", async (t) => {
  fresh();
  const stream = monitor("s-ellie");
  t.after(stream.stop);
  // (waited for, not slept: a loaded machine starts the process slower than half a second)
  assert.ok(await until(() => /No board is attached here yet: this stream follows one as soon as board attach <url> attaches it\./.test(stream.err())), stream.err());
  assert.equal(stream.child.exitCode, null, `it ended with nothing attached: ${stream.err()}`);
  // `board attach` as the last step of the setup: the board, and her workspace (its Inbox and sessions).
  await attachBoard();
  await attachWorkspace();
  assert.ok(await until(() => stream.started("TEAM") && stream.started("INBOX")), "it follows the board and the workspace attached after it started");
  assert.equal((await board(undefined, "session", "start", "Onboarding")).code, 0);
  assert.equal((await board(undefined, "session", "say", "hi")).code, 0);
  assert.equal((await board(undefined, "session", "say", "a second message")).code, 0);
  assert.ok(await until(() => stream.texts("session.message").length === 2), JSON.stringify(stream.texts("session.message")));
  assert.deepEqual(stream.texts("session.message"), ["Your owner wrote in their session thread: hi", "Your owner wrote in their session thread: a second message"]);
  assert.equal((await board(undefined, "session", "end")).code, 0);
});

test("a workspace attached while the stream runs reaches it: its session's messages too", async (t) => {
  fresh();
  await attachBoard();
  const stream = monitor("s-later");
  t.after(stream.stop);
  assert.ok(await until(() => stream.started("TEAM")));
  await attachWorkspace();
  assert.ok(await until(() => stream.started("INBOX")), "the workspace's lane is followed once it is attached");
  assert.equal((await board(undefined, "session", "start", "Later")).code, 0);
  assert.equal((await board(undefined, "session", "say", "are you there?")).code, 0);
  assert.ok(await until(() => stream.texts("session.message").length === 1));
  assert.deepEqual(stream.texts("session.message"), ["Your owner wrote in their session thread: are you there?"]);
  assert.equal((await board(undefined, "session", "end")).code, 0);
});

test("a session started before board attach registers at its next prompt, with its start's guide, and gets what its owner wrote meanwhile", async () => {
  fresh();
  const start = await hook("SessionStart", { session_id: "s-first", cwd: "/work/first", source: "startup" }, { harness: "claude-code", wake: "monitor" });
  assert.match(start.stdout ?? "", /No board is attached on this machine/);
  await attachBoard();
  // Written in the board's Inbox while no agent of hers is on the board: it waits for one.
  assert.equal((await board(undefined, "reply", "INBOX", "hi from the Board page")).code, 0);
  assert.match((await board(undefined, "agent", "list")).out, /no agents/);

  const prompt = await hook("UserPromptSubmit", { session_id: "s-first", cwd: "/work/first", prompt: "did it work?" }, { harness: "claude-code" });
  const told = (JSON.parse(prompt.stdout ?? "{}") as { hookSpecificOutput?: { additionalContext?: string } }).hookSpecificOutput?.additionalContext ?? "";
  const name = sessionState("s-first")!.name;
  assert.match(told, new RegExp(`TEAM: registered as ${name} \\(session agent\\)\\.`));
  assert.match(told, /Events reach this session by themselves\. Never start `board stream` yourself\./);
  assert.match((await board(undefined, "agent", "list")).out, new RegExp(`${name} {2}connected {2}claude-code session`));
  // Its first beat came with it: what waited is on its lane now.
  const events = JSON.parse((await board("s-first", "events", "--save")).out) as { type: string; text: string }[];
  assert.deepEqual(
    events.filter((e) => e.type === "message").map((e) => e.text),
    ["Your owner ada wrote in the Inbox (no task's: place it in a task, then reply there): hi from the Board page"],
  );
  // Once on it, a prompt says nothing more.
  assert.equal((await hook("UserPromptSubmit", { session_id: "s-first", cwd: "/work/first", prompt: "thanks" }, { harness: "claude-code" })).stdout, undefined);

  // A second board attached by its own tool use (`board attach` in its shell): on it from that tool use on.
  await attachBoard(second, "LIFE");
  await hook("PostToolUse", { session_id: "s-first", cwd: "/work/first", tool_name: "Bash" }, { harness: "claude-code" });
  assert.match((await board(undefined, "agent", "list", "--board", "LIFE")).out, new RegExp(`${sessionState("s-first")!.name} {2}connected {2}claude-code session`));
});
