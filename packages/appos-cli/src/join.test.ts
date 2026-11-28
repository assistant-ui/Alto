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

test("the installed plugin's monitor starts with its board:connect skill, and the skill runs board connect --monitor", () => {
  const monitors = JSON.parse(readFileSync(join(PLUGIN, "monitors", "monitors.json"), "utf8")) as { name: string; command: string; when?: string }[];
  assert.deepEqual(monitors.map((m) => [m.name, m.when]), [["board-events", "on-skill-invoke:board:connect"]]);
  assert.equal(pluginMonitor(PLUGIN), "on-skill-invoke:board:connect");
  assert.equal(joinSkill(pluginMonitor(PLUGIN)), "board:connect");
  assert.equal(pluginMonitor(older), "always");
  assert.equal(pluginMonitor(join(older, "nowhere")), undefined);
  const skill = readFileSync(join(PLUGIN, "skills", "connect", "SKILL.md"), "utf8");
  // Its name is the plugin's skill's (board:connect), and it may run its one command without a prompt.
  assert.match(skill, /^---\nname: connect\n/);
  assert.match(skill, /^allowed-tools: Bash\(board connect \*\)$/m);
  assert.match(skill, /^!`board connect --monitor`$/m);
  // board agent's monitor runs from the session's start instead (board-monitor).
  const monitorPlugin = JSON.parse(readFileSync(fileURLToPath(new URL("../monitor-plugin/.claude-plugin/plugin.json", import.meta.url)), "utf8")) as { name: string; experimental: { monitors: { name: string; command: string; when?: string }[] } };
  assert.equal(monitorPlugin.name, "board-monitor");
  assert.deepEqual(monitorPlugin.experimental.monitors.map((m) => [m.name, m.command, m.when]), [["board-events", monitors[0]!.command, undefined]]);
});

test("a dormant session: every hook does nothing, it registers nowhere and is told nothing; its start notes the plugin", async () => {
  const s = "s-dormant";
  const input = { session_id: s, cwd: "/work/dormant" };
  const start = await pluginHook("SessionStart", { ...input, source: "startup" }, cc());
  assert.deepEqual(start, { code: 0 });
  assert.deepEqual(pluginOf(s) && { harness: pluginOf(s)!.harness, monitor: pluginOf(s)!.monitor }, { harness: "claude-code", monitor: "on-skill-invoke:board:connect" });
  for (const [event, more] of [
    ["UserPromptSubmit", { prompt: "Card: TEAM-1\nFix it" }],
    ["PreToolUse", { tool_name: "Agent", tool_input: { prompt: "Card: TEAM-1", description: "Fix it (TEAM-1)" } }],
    ["PostToolUse", { tool_name: "Bash" }],
    ["Stop", {}],
    ["Notification", { notification_type: "permission_prompt" }],
    ["PermissionRequest", {}],
    ["Wake", {}],
  ] as const)
    assert.deepEqual(await pluginHook(event, { ...input, ...more }, cc()), { code: 0 }, event);
  assert.equal(sessionState(s), undefined, "no registration kept");
  assert.equal(await onBoard(s), false, "no agent on the board");
  assert.equal(joinedOf(s, {}, "/work/dormant"), undefined);
  // Its end tidies up what its start noted.
  assert.deepEqual(await pluginHook("SessionEnd", { ...input, reason: "exit" }, cc()), { code: 0 });
  assert.equal(pluginOf(s), undefined);
});

test("board connect joins it: its hooks act from then on, and it is told to start the plugin's monitor with the skill", async () => {
  const s = "s-joins";
  const env = { CLAUDE_CODE_SESSION_ID: s, CLAUDECODE: "1" };
  await pluginHook("SessionStart", { session_id: s, cwd: "/work/joins", source: "startup" }, cc());
  const joined = await board(["connect"], env);
  assert.equal(joined.code, 0, joined.err);
  assert.match(joined.out, /This session is on the board now, as it runs\./);
  assert.match(joined.out, /TEAM: registered as \S+ \(session agent\)\./);
  // The plugin is in the session: its monitor, started by the skill, instead of a Monitor of its own.
  assert.match(joined.out, /invoke the skill `board:connect` with your Skill tool \(your owner can type \/board:connect\)/);
  assert.doesNotMatch(joined.out, /Start your Monitor tool now|Not through this/);
  assert.equal(await onBoard(s), true);
  assert.equal(joinedOf(s, {}, "/work/joins"), "joined");
  // The skill then (`board connect --monitor`): on the board already, so one line, not its start again.
  const skill = await board(["connect", "--monitor"], env);
  assert.deepEqual([skill.code, skill.out, skill.err], [0, SKILL_STARTED, ""]);
  // Its hooks act now: a prompt naming a card puts the session's run on it.
  const added = await board(["add", "Fix the join", "--start"]);
  const key = /\b(TEAM-\d+)\b/.exec(added.out)![1]!;
  await pluginHook("UserPromptSubmit", { session_id: s, cwd: "/work/joins", prompt: `Card: ${key}\nFix the join` }, cc());
  const shown = await board(["show", key, "--json"]);
  assert.match(shown.out, new RegExp(`"agent":"${s}"`), "its run is on the task");
  // Ended and resumed: still joined, and its start says to start the monitor with the skill again.
  await pluginHook("SessionEnd", { session_id: s, cwd: "/work/joins", reason: "exit" }, cc());
  const resumed = await pluginHook("SessionStart", { session_id: s, cwd: "/work/joins", source: "resume" }, cc());
  assert.match(additional(resumed.stdout), /# Working on the board/);
  assert.match(additional(resumed.stdout), /invoke the skill `board:connect`/);
  // With the plugin's monitor running (a compaction's start): the start as it always was.
  markStream([pluginKey(s)]);
  try {
    const compacted = await pluginHook("SessionStart", { session_id: s, cwd: "/work/joins", source: "compact" }, cc());
    assert.match(additional(compacted.stdout), /# Working on the board/);
    assert.doesNotMatch(additional(compacted.stdout), /invoke the skill/);
    const again = await board(["connect"], env);
    assert.match(again.out, /the board plugin's monitor brings its events/);
    // A Monitor of its own that it started before (AUI-487's) isn't started again: one stream brings each event.
    assert.equal((await board(["stream", "--for", "1s"], env)).out, NOT_NEEDED);
  } finally {
    unmarkStream([pluginKey(s)]);
  }
  // board leave: dormant again, at its resumes too.
  assert.equal((await board(["leave"], env)).code, 0);
  await pluginHook("SessionEnd", { session_id: s, cwd: "/work/joins", reason: "exit" }, cc());
  assert.deepEqual(await pluginHook("SessionStart", { session_id: s, cwd: "/work/joins", source: "resume" }, cc()), { code: 0 });
  assert.equal(joinedOf(s, {}, "/work/joins"), undefined);
});

test("the skill in a dormant session joins it in one step: the whole start, its monitor already starting", async () => {
  const s = "s-skill";
  const env = { CLAUDE_CODE_SESSION_ID: s, CLAUDECODE: "1" };
  await pluginHook("SessionStart", { session_id: s, cwd: "/work/skill", source: "startup" }, cc());
  const r = await board(["connect", "--monitor"], env);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /# Working on the board/);
  assert.match(r.out, /This session hears the board already: the board plugin's monitor brings its events\./);
  assert.doesNotMatch(r.out, /invoke the skill|Start your Monitor tool now/);
  assert.equal(await onBoard(s), true);
  // Whatever goes wrong, the skill's command says it and never fails (a failed one leaves the session nothing to read).
  const was = process.env.APPOS_CONFIG_DIR;
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-join-none-"));
  try {
    const none = await board(["connect", "--monitor"], env);
    assert.deepEqual([none.code, none.err], [0, ""]);
    assert.match(none.out, /No board is attached here/);
  } finally {
    process.env.APPOS_CONFIG_DIR = was;
  }
});

test("joined by itself: board agent's session, a named agent (BOARD_AGENT, as nom), a standing agent's folder, one registered before", async () => {
  // board agent's: board-monitor brings the events from its start (BOARD_MONITOR=on), so its start is as it always was.
  const launched = await pluginHook("SessionStart", { session_id: "s-launch", cwd: "/work/launch", source: "startup" }, cc({ BOARD_LAUNCH: "l-1", BOARD_MONITOR: "on" }));
  assert.match(additional(launched.stdout), /# Working on the board/);
  assert.doesNotMatch(additional(launched.stdout), /invoke the skill/);
  assert.equal(await onBoard("s-launch"), true);
  // A named agent by its environment, with an older copy of the plugin (its monitor starts with the session): exactly as before.
  const named = await pluginHook("SessionStart", { session_id: "s-named", cwd: "/work/anywhere", source: "startup" }, cc({ BOARD_AGENT: "coord" }, older));
  assert.match(additional(named.stdout), /registered as coord \(named agent\)/);
  assert.doesNotMatch(additional(named.stdout), /invoke the skill/);
  assert.deepEqual(await pluginHook("Stop", { session_id: "s-named", cwd: "/work/anywhere" }, cc({ BOARD_AGENT: "coord" }, older)), { code: 0 });
  // The same with the installed plugin: its monitor waits for the skill, and the start says to invoke it.
  const namedNew = await pluginHook("SessionStart", { session_id: "s-named-2", cwd: "/work/anywhere", source: "startup" }, cc({ BOARD_AGENT: "coord" }));
  assert.match(additional(namedNew.stdout), /registered as coord \(named agent\)/);
  assert.match(additional(namedNew.stdout), /invoke the skill `board:connect`/);
  // Its prompts carry one line saying so until the plugin's monitor runs; then nothing.
  const prompt = { session_id: "s-named-2", cwd: "/work/anywhere", prompt: "Say hi" };
  assert.equal(additional((await pluginHook("UserPromptSubmit", prompt, cc({ BOARD_AGENT: "coord" }))).stdout), joinReminder("board:connect"));
  markStream([pluginKey("s-named-2")]);
  try {
    assert.deepEqual(await pluginHook("UserPromptSubmit", prompt, cc({ BOARD_AGENT: "coord" })), { code: 0 });
  } finally {
    unmarkStream([pluginKey("s-named-2")]);
  }
  // An older plugin's monitor runs from the start: no such line.
  assert.deepEqual(await pluginHook("UserPromptSubmit", { ...prompt, session_id: "s-named" }, cc({ BOARD_AGENT: "coord" }, older)), { code: 0 });
  // A standing agent's folder.
  saveNamed("/work/standing", { id: "keeper", name: "keeper" });
  const standing = await pluginHook("SessionStart", { session_id: "s-standing", cwd: "/work/standing", source: "startup" }, cc({}, older));
  assert.match(additional(standing.stdout), /registered as keeper \(named agent\)/);
  // A session registered before this rule (its state from an older CLI): it stays as it was.
  saveSessionState("s-before", { agent: "s-before", name: "before", kind: "session", harness: "claude-code" });
  assert.equal(joinedOf("s-before", {}, "/work/before"), "registered");
  const before = await pluginHook("SessionStart", { session_id: "s-before", cwd: "/work/before", source: "resume" }, cc({}, older));
  assert.match(additional(before.stdout), /# Working on the board/);
});

test("the line to invoke the skill follows the plugin the session loaded, and any stream it has (AUI-498, as nom's)", async () => {
  const env = { BOARD_AGENT: "coord" };
  const cwd = "/work/anywhere";
  const prompt = async (s: string, root = PLUGIN) => additional((await pluginHook("UserPromptSubmit", { session_id: s, cwd, prompt: "Say hi" }, cc(env, root))).stdout);
  const told = /invoke the skill/;
  // Started on an older plugin (no `when`: its monitor runs from the start, and it has no board:connect skill): no line.
  await pluginHook("SessionStart", { session_id: "s-old", cwd, source: "startup" }, cc(env, older));
  assert.doesNotMatch(await prompt("s-old", older), told);
  // Its plugin's folder holds the installed copy by a later prompt (a checkout pulled): the session still runs what it
  // loaded, so still none, and a compaction's start keeps that.
  assert.doesNotMatch(await prompt("s-old"), told);
  const compacted = await pluginHook("SessionStart", { session_id: "s-old", cwd, source: "compact" }, cc(env));
  assert.doesNotMatch(additional(compacted.stdout), told);
  assert.doesNotMatch(await prompt("s-old"), told);
  // nom's: its start ran an older CLI (nothing noted), and its hooks now read the installed copy's folder: none, at a
  // compaction too.
  assert.doesNotMatch(await prompt("s-unnoted"), told);
  assert.doesNotMatch(additional((await pluginHook("SessionStart", { session_id: "s-unnoted", cwd, source: "compact" }, cc(env))).stdout), told);
  assert.doesNotMatch(await prompt("s-unnoted"), told);
  assert.equal(pluginOf("s-unnoted"), undefined);
  // Started on the installed plugin, its monitor not started yet: the line.
  await pluginHook("SessionStart", { session_id: "s-new", cwd, source: "startup" }, cc(env));
  assert.equal(await prompt("s-new"), joinReminder("board:connect"));
  // Any stream of the session's hears the board already: the plugin's monitor, an older copy's (marked under the session
  // alone, as nom's `board stream --quiet`), and its named agent's.
  for (const key of [pluginKey("s-new"), "s-new", "coord"]) {
    markStream([key]);
    try {
      assert.doesNotMatch(await prompt("s-new"), told, key);
    } finally {
      unmarkStream([key]);
    }
  }
  assert.equal(await prompt("s-new"), joinReminder("board:connect"));
  // A plugin whose monitor waits for a skill it doesn't have: that monitor never starts, and nothing says to invoke it.
  const skillless = mkdtempSync(join(tmpdir(), "board-plugin-skillless-"));
  mkdirSync(join(skillless, "monitors"));
  writeFileSync(join(skillless, "monitors", "monitors.json"), JSON.stringify([{ name: "board-events", command: "exec board stream", when: "on-skill-invoke:board:connect" }]));
  assert.equal(pluginMonitor(skillless), undefined);
  assert.doesNotMatch(additional((await pluginHook("SessionStart", { session_id: "s-skillless", cwd, source: "startup" }, cc(env, skillless))).stdout), told);
  assert.doesNotMatch(await prompt("s-skillless", skillless), told);
});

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
