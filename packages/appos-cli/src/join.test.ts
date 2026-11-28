/**
 * The board plugin is on for every session and dormant until one joins (AUI-489; Simon: "install the plugin but have
 * sessions be dormant unless some sort of activation command runs"). A dormant session's hooks do nothing (no
 * registration, no start, no beat) and its monitor waits quietly; `board connect` (or the plugin's skill, `board connect
 * --monitor`) joins it; `board agent`'s sessions, named agents and standing agents' folders join by themselves, so
 * nothing that heard the board before stops hearing it.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { NOT_NEEDED, SKILL_STARTED, hearingOf, joinListening, joinReminder, listening } from "./connect.js";
import { saveSessionState, sessionState } from "./config.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { pluginHook, saveNamed } from "./hooks.js";
import { joinedOf, joinSkill, markJoined, pluginMonitor, pluginOf } from "./join.js";
import { markStream, pluginKey, unmarkStream } from "./listening.js";

const SESSION_ENV = ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION", "BOARD_HARNESS", "BOARD_MONITOR", "BOARD_CHANNEL", "BOARD_LAUNCH", "BOARD_STREAM_UNTIL", "CLAUDE_PLUGIN_ROOT"];
const BIN = fileURLToPath(new URL("../bin/board.js", import.meta.url));
/** The plugin as it is installed: its monitor starts with the board:connect skill. */
const PLUGIN = fileURLToPath(new URL("../plugin", import.meta.url));
let server: DevServer;
/** An older copy of the plugin (as a machine that installed it before AUI-489 has it): its monitor starts with every session. */
let older: string;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function board(argv: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const was = Object.fromEntries(SESSION_ENV.map((k) => [k, process.env[k]]));
  for (const k of SESSION_ENV) delete process.env[k];
  Object.assign(process.env, env);
  try {
    const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
    return { code, out: out.join("\n"), err: err.join("\n") };
  } finally {
    for (const k of SESSION_ENV) delete process.env[k];
    for (const [k, v] of Object.entries(was)) if (v !== undefined) process.env[k] = v;
  }
}
/** The agents on the board, as its owner reads them. */
const agents = async () => (JSON.parse((await board(["agent", "list", "--json"])).out) as { agents: { id: string; name: string; kind: string }[] }).agents;
const onBoard = async (id: string) => (await agents()).some((a) => a.id === id);
/** A hook as the Claude Code plugin's run.sh runs it (cc), its JSON on stdin as `input`. */
const cc = (env: Record<string, string> = {}, root = PLUGIN) => ({ harness: "claude-code" as const, wake: "monitor" as const, env: { ...env }, root });
const additional = (stdout: string | undefined) => (stdout ? (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext : "");

before(async () => {
  for (const k of SESSION_ENV) delete process.env[k];
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-join-"));
  process.env.BOARD_DEV_USER = "ada";
  server = await startDevServer();
  const setup = await board(["attach", server.url, "--name", "Team", "--prefix", "TEAM"]);
  assert.equal(setup.code, 0, setup.err);
  older = mkdtempSync(join(tmpdir(), "board-plugin-older-"));
  mkdirSync(join(older, "monitors"));
  writeFileSync(join(older, "monitors", "monitors.json"), JSON.stringify([{ name: "board-events", command: "command -v board >/dev/null 2>&1 && exec board stream --quiet || exit 0", description: "Events from your boards" }]));
});
after(() => server.close());

test("how a session with the plugin hears the board: its monitor, started by the skill; Codex's Stop hook", () => {
  const skilled = { harness: "claude-code", monitor: "on-skill-invoke:board:connect" };
  assert.deepEqual(hearingOf({ harness: "claude-code", env: {}, streaming: false, plugin: skilled }), { wake: "monitor", skill: "board:connect" });
  assert.deepEqual(hearingOf({ harness: "claude-code", env: {}, streaming: false, plugin: skilled, fromSkill: true }), { wake: "monitor", already: "monitor" });
  assert.deepEqual(hearingOf({ harness: "claude-code", env: {}, streaming: true, plugin: skilled, pluginStream: true }), { wake: "monitor", already: "monitor" });
  // An older plugin's monitor, waiting since the session's start; board agent's board-monitor.
  assert.deepEqual(hearingOf({ harness: "claude-code", env: {}, streaming: false, plugin: { harness: "claude-code", monitor: "always" } }), { wake: "monitor", already: "monitor" });
  assert.deepEqual(hearingOf({ harness: "claude-code", env: { BOARD_MONITOR: "on" }, streaming: false, plugin: skilled }), { wake: "monitor", already: "monitor" });
  // A Monitor of its own runs already (it joined before the plugin was there): kept, nothing new.
  assert.equal(hearingOf({ harness: "claude-code", env: {}, wake: "stream", streaming: true, plugin: skilled }).already, "stream");
  // A host's or the channel's events win.
  assert.equal(hearingOf({ harness: "claude-code", env: { BOARD_MONITOR: "off" }, streaming: false, plugin: skilled }).already, "host");
  assert.equal(hearingOf({ harness: "claude-code", env: { BOARD_CHANNEL: "on" }, streaming: false, plugin: skilled }).already, "channel");
  // Codex with its plugin: the Stop hook; --monitor is Claude Code's and changes nothing there.
  assert.deepEqual(hearingOf({ harness: "codex", env: {}, streaming: false, plugin: { harness: "codex" } }), { wake: "mcp", already: "turn-end" });
  assert.deepEqual(hearingOf({ harness: "codex", env: {}, streaming: false, plugin: { harness: "codex" }, fromSkill: true }), { wake: "mcp", already: "turn-end" });
  // No plugin: as AUI-487.
  assert.deepEqual(hearingOf({ harness: "claude-code", env: {}, streaming: false }), { wake: "stream" });
  assert.match(listening("claude-code", undefined, "29m", "board:connect"), /^## Hearing the board \(from board connect, the board CLI on this machine\)\n\nThe board plugin is in this session/);
  assert.match(joinListening("board:connect"), /Don't start `board stream` yourself\./);
  assert.match(listening("codex", "turn-end"), /Stop hook hands you the board's news as each of your turns ends/);
});

/** The session's `board stream` as Claude Code runs the plugin's monitor: a process of its own, in the session's environment. */
function monitor(session: string) {
  const cwd = join(process.env.APPOS_CONFIG_DIR!, "work");
  mkdirSync(cwd, { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CODE_SESSION_ID: session, CLAUDECODE: "1", BOARD_AUTO_UPDATE: "0", BOARD_STREAM_STARTS: "1" };
  for (const k of ["BOARD_AGENT", "CODEX_THREAD_ID", "BOARD_MONITOR", "BOARD_CHANNEL", "BOARD_LAUNCH", "BOARD_SESSION", "BOARD_STREAM_UNTIL"]) delete env[k];
  const child = spawn(process.execPath, [BIN, "stream"], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d: Buffer) => (out += d.toString()));
  child.stderr.on("data", (d: Buffer) => (err += d.toString()));
  return {
    child,
    out: () => out,
    err: () => err,
    /** How many of its lines name this task. */
    lines: (key: string) => out.split("\n").filter((l) => l.includes(`"${key}"`)).length,
    stop: () => new Promise<void>((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : (child.once("exit", () => resolve()), child.kill("SIGTERM")))),
  };
}
async function until(what: () => boolean, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end && !what(); ) await sleep(50);
  return what();
}
const hand = async (title: string, agent: string) => {
  const added = await board(["add", title]);
  const key = /\b(TEAM-\d+)\b/.exec(added.out)![1]!;
  const started = await board(["start", key, "--agent", agent, "--why", "a test"]);
  assert.equal(started.code, 0, started.err);
  return key;
};

test("the plugin's monitor in a dormant session waits quietly, then follows the board once the session joins: each event once", async (t) => {
  const s = "s-waits";
  const first = monitor(s);
  t.after(first.stop);
  // Dormant: it runs and says nothing, and the session is no agent a task could be handed to.
  await sleep(2000);
  assert.equal(first.child.exitCode, null, `it ended: ${first.err()}`);
  assert.deepEqual([first.out(), first.err()], ["", ""]);
  assert.equal(await onBoard(s), false);
  // It joins: the monitor follows the board within a second or so, and a task handed to it arrives.
  assert.equal((await board(["connect"], { CLAUDE_CODE_SESSION_ID: s, CLAUDECODE: "1" })).code, 0);
  assert.ok(await until(() => first.out().includes('"kind":"start"'), 5000), `it didn't follow the board: ${first.out()} ${first.err()}`);
  const t0 = Date.now();
  const live = await hand("Handed once it joined", s);
  assert.ok(await until(() => first.lines(live) > 0, 5000), `nothing came: ${first.out()} ${first.err()}`);
  assert.ok(Date.now() - t0 < 5000, `it took ${Date.now() - t0} ms`);
  // A second plugin monitor for the same session (the skill's, beside board agent's): it waits, and nothing comes twice.
  const second = monitor(s);
  t.after(second.stop);
  await sleep(1500);
  const next = await hand("Handed with two monitors", s);
  assert.ok(await until(() => first.lines(next) > 0));
  await sleep(1500);
  assert.deepEqual([first.lines(live), first.lines(next), second.out()], [1, 1, ""]);
  // The first ends: the second takes over from where it stopped.
  await first.stop();
  const last = await hand("Handed after the first ended", s);
  assert.ok(await until(() => second.lines(last) > 0, 15_000), second.err());
  assert.deepEqual([second.lines(live), second.lines(next), second.lines(last)], [0, 0, 1]);
});
