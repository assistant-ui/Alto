/**
 * `board connect` (AUI-487): a running agent's session joins the board from one pasted line. Its harness picks how it
 * hears the board (a Claude Code Monitor on `board stream --for 29m`; a look at each turn's end elsewhere), a sign-in is
 * never started without someone at a terminal, a re-run is the same agent and keeps a stream that runs, and the stream
 * a Monitor runs ends itself before the Monitor's cap with a line that re-arms it, on any exit.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { MONITOR_TIMEOUT_MS, NOT_NEEDED, STREAM_FOR, connectPrompt, connectStart, durationMs, hearingOf, listening, pausedLine } from "./connect.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { markStream, unmarkStream } from "./listening.js";
import { GUIDE, OWNER_WORDS_RULE, type Served } from "./prompts.js";

const SESSION_ENV = ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION", "BOARD_HARNESS", "BOARD_MONITOR", "BOARD_CHANNEL", "BOARD_STREAM_UNTIL"];
let server: DevServer;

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

before(async () => {
  for (const k of SESSION_ENV) delete process.env[k];
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-connect-"));
  process.env.BOARD_DEV_USER = "ada";
  server = await startDevServer();
  const setup = await board(["attach", server.url, "--name", "Team", "--prefix", "TEAM"]);
  assert.equal(setup.code, 0, setup.err);
  // Connect again from a machine with nothing attached: the URL attaches it.
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-connect-"));
});
after(() => server.close());

test("the pasted line names the command, and the URL as one shell word", () => {
  assert.equal(connectPrompt("http://127.0.0.1:4747"), "Run `board connect 'http://127.0.0.1:4747'` and follow what it prints.");
  assert.match(connectPrompt("https://x.test/a b'c"), /board connect 'https:\/\/x\.test\/a b'\\''c'/);
  assert.match(connectPrompt(undefined, "npm i -g @agentbase/board"), /^Run `board connect` and follow what it prints\. If there is no board command yet, first run: npm i -g @agentbase\/board$/);
});

test("--for takes 29m, 90s, 1h and seconds alone; nothing else", () => {
  assert.equal(durationMs("29m"), 29 * 60_000);
  assert.equal(durationMs("90s"), 90_000);
  assert.equal(durationMs("1h"), 3_600_000);
  assert.equal(durationMs("5"), 5000);
  for (const bad of ["", "m", "-1m", "0", "29 minutes", "1d"]) assert.equal(durationMs(bad), undefined, bad);
  // The Monitor's stream ends before the Monitor would stop it.
  assert.ok(durationMs(STREAM_FOR)! < MONITOR_TIMEOUT_MS);
});

test("how a session hears the board, by harness: Claude Code's Monitor, an honest look elsewhere", () => {
  const cc = listening("claude-code");
  assert.match(cc, /Start your Monitor tool now/);
  assert.match(cc, /command: board stream --for 29m/);
  assert.match(cc, /timeout_ms: 1800000/);
  assert.match(cc, /kind "paused"/);
  assert.match(cc, /never run `board stream` there/, "a background shell never wakes it");
  assert.match(cc, /Not through this: your permission prompts reaching the Board/);
  const codex = listening("codex");
  assert.match(codex, /you won't be woken while idle/);
  assert.match(codex, /board events --save/);
  assert.doesNotMatch(codex, /Monitor/);
  assert.match(codex, /board codex/);
  assert.match(listening("other"), /you won't be woken while idle/);
  assert.match(listening("claude-code", "monitor"), /board plugin's monitor brings its events\. Don't start `board stream` yourself\./);
  assert.match(listening("claude-code", "stream"), /runs already/);
  assert.match(listening("codex", "host"), /BOARD_MONITOR=off/);
});

test("the one choice: what already brings the board in wins; else Claude Code streams and the rest look", () => {
  assert.deepEqual(hearingOf({ harness: "claude-code", env: {}, streaming: false }), { wake: "stream" });
  assert.deepEqual(hearingOf({ harness: "codex", env: {}, streaming: false }), { wake: "mcp" });
  assert.deepEqual(hearingOf({ harness: "other", env: {}, streaming: false }), { wake: "mcp" });
  assert.deepEqual(hearingOf({ harness: "claude-code", env: {}, wake: "monitor", streaming: true }), { wake: "monitor", already: "monitor" });
  assert.deepEqual(hearingOf({ harness: "claude-code", env: {}, wake: "stream", streaming: true }), { wake: "stream", already: "stream" });
  // A plugin session's state with no monitor running (resumed without the plugin): it streams itself.
  assert.deepEqual(hearingOf({ harness: "claude-code", env: {}, wake: "monitor", streaming: false }), { wake: "stream" });
  assert.equal(hearingOf({ harness: "claude-code", env: { BOARD_MONITOR: "off" }, streaming: false }).already, "host");
  assert.equal(hearingOf({ harness: "claude-code", env: { BOARD_CHANNEL: "on" }, wake: "channel", streaming: false }).wake, "channel");
});

test("its start: the served guide with its line on events replaced, this CLI's rule last; the fallback too", () => {
  const served: Served = { start: [{ id: "guide", text: "# Guide" }, { id: "wake", text: "Keep `board stream` running in the background all session." }], hooks: { news: "", outcomes: "", launch: { none: "", closed: "", unknown: "" } } };
  const text = connectStart([served], "## Hearing");
  assert.equal(text, `# Guide\n\n## Hearing\n\n${OWNER_WORDS_RULE}`);
  // A board whose start has no such part: the CLI's words go after it.
  assert.equal(connectStart([{ ...served, start: [{ id: "guide", text: "# Guide" }] }], "## Hearing"), `# Guide\n\n## Hearing\n\n${OWNER_WORDS_RULE}`);
  const fallback = connectStart([undefined], "## Hearing");
  assert.ok(fallback.startsWith(GUIDE), "no board answering: the CLI's own guide");
  assert.ok(fallback.endsWith(`## Hearing\n\n${OWNER_WORDS_RULE}`));
});

test("the paused line: why, where each lane stopped, and the same command to go on", () => {
  const line = JSON.parse(pausedLine({ why: "time", forText: "29m", at: { TEAM: 12, INBOX: 3 } })) as { kind: string; at: Record<string, number>; text: string; next: string };
  assert.equal(line.kind, "paused");
  assert.deepEqual(line.at, { TEAM: 12, INBOX: 3 });
  assert.equal(line.next, "board stream --for 29m");
  assert.match(line.text, /after 29m, as it was told, at TEAM #12, INBOX #3\. Start your Monitor again now with the same command: board stream --for 29m \(timeout_ms 1800000/);
  assert.match(JSON.parse(pausedLine({ why: "failed", forText: "29m", at: {}, error: "boom" })).text, /paused on a failure \(boom\)\. Start your Monitor again/);
});

test("connect in a Claude Code session: attaches the URL, registers, prints the start with the Monitor; again: the same agent", async () => {
  const env = { CLAUDE_CODE_SESSION_ID: "cc-1", CLAUDECODE: "1" };
  const first = await board(["connect", server.url], env);
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^Attached Team \(TEAM\)/);
  assert.doesNotMatch(first.out, /Next:|claude plugin install/, "attach's next steps are this command's");
  assert.match(first.out, /This session is on the board now, as it runs\./);
  assert.match(first.out, /# Working on the board/);
  assert.match(first.out, /TEAM: registered as \S+ \(session agent\)\./);
  assert.match(first.out, /command: board stream --for 29m/);
  assert.doesNotMatch(first.out, /in the background all session/, "the served line on events is replaced");
  assert.ok(first.out.endsWith(OWNER_WORDS_RULE), "the owner-words rule comes last");
  const agents = await board(["agent", "list", "--json"]);
  const listed = (JSON.parse(agents.out) as { agents: { id: string; harness: string; name: string }[] }).agents.filter((a) => a.id === "cc-1");
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.harness, "claude-code");
  const again = await board(["connect", server.url], env);
  assert.equal(again.code, 0, again.err);
  assert.doesNotMatch(again.out, /^Attached/, "attached already: not again");
  const name = /registered as (\S+)/.exec(first.out)![1];
  assert.match(again.out, new RegExp(`registered as ${name} `), "the same agent, its name kept");
  const after = (JSON.parse((await board(["agent", "list", "--json"])).out) as { agents: { id: string }[] }).agents.filter((a) => a.id === "cc-1");
  assert.equal(after.length, 1, "one agent, not two");
  // Its stream running (the Monitor's): connect keeps it and starts nothing.
  markStream(["cc-1"]);
  try {
    const running = await board(["connect"], env);
    assert.match(running.out, /Your board stream runs already/);
    assert.doesNotMatch(running.out, /Start your Monitor tool now/);
  } finally {
    unmarkStream(["cc-1"]);
  }
});

test("connect in Codex: the honest look at each turn's end; a host that brings the events: nothing to start", async () => {
  const codex = await board(["connect"], { CODEX_THREAD_ID: "cx-1" });
  assert.equal(codex.code, 0, codex.err);
  assert.match(codex.out, /you won't be woken while idle/);
  assert.match(codex.out, /board events --save/);
  assert.match(codex.out, /Your open tasks: none\./, "with no stream, its start lists its tasks");
  assert.doesNotMatch(codex.out, /Monitor tool/);
  const agents = (JSON.parse((await board(["agent", "list", "--json"])).out) as { agents: { id: string; harness: string }[] }).agents;
  assert.equal(agents.find((a) => a.id === "cx-1")?.harness, "codex");
  const hosted = await board(["connect"], { CLAUDE_CODE_SESSION_ID: "cc-host", BOARD_MONITOR: "off" });
  assert.match(hosted.out, /host brings the board's events/);
  assert.doesNotMatch(hosted.out, /Start your Monitor tool now/);
});

test("outside a session: nothing to connect, the line to paste instead", async () => {
  const r = await board(["connect"]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /isn't a coding agent's session/);
  assert.match(r.out, /Run `board connect` and follow what it prints\./);
});

test("no one at a terminal: a host that wants a sign-in is named, never signed in to here", async () => {
  const dir = mkdtempSync(join(tmpdir(), "board-connect-signedout-"));
  // A board kept with no dev user: its host wants a sign-in this machine doesn't have.
  writeFileSync(join(dir, "boards.json"), JSON.stringify({ boards: { OUT: { url: server.url, name: "Out" } } }));
  const was = process.env.APPOS_CONFIG_DIR;
  process.env.APPOS_CONFIG_DIR = dir;
  try {
    const r = await board(["connect"], { CLAUDE_CODE_SESSION_ID: "cc-out" });
    assert.equal(r.code, 2);
    assert.match(r.err, /A sign-in needs your owner at their own terminal: ask them to run board login http:\/\/127\.0\.0\.1:\d+ there/);
    assert.doesNotMatch(r.out + r.err, /confirm the code/, "no device sign-in started");
  } finally {
    process.env.APPOS_CONFIG_DIR = was;
  }
});

test("board stream --for: ends at its time with the paused line; with a host's events, says none is needed", async () => {
  const env = { CLAUDE_CODE_SESSION_ID: "cc-1" };
  const t0 = Date.now();
  const r = await board(["stream", "--for", "1s"], env);
  assert.equal(r.code, 0, r.err);
  assert.ok(Date.now() - t0 < 10_000);
  const last = JSON.parse(r.out.trim().split("\n").at(-1)!) as { kind: string; next: string; at: Record<string, number> };
  assert.equal(last.kind, "paused");
  assert.equal(last.next, "board stream --for 1s");
  assert.ok(typeof last.at.TEAM === "number", JSON.stringify(last));
  const off = await board(["stream", "--for", "1s"], { ...env, BOARD_MONITOR: "off" });
  assert.equal(off.out, NOT_NEEDED);
  const bad = await board(["stream", "--for", "soon"], env);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /--for is a time/);
});

test("board stream --for stopped (a Monitor's stop, a SIGTERM): the paused line still comes, on stdout", async () => {
  const bin = fileURLToPath(new URL("../bin/board.js", import.meta.url));
  const cwd = join(process.env.APPOS_CONFIG_DIR!, "work");
  mkdirSync(cwd, { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CODE_SESSION_ID: "cc-1", BOARD_AUTO_UPDATE: "0", BOARD_STREAM_STARTS: "1" };
  for (const k of ["BOARD_AGENT", "CODEX_THREAD_ID", "BOARD_MONITOR", "BOARD_CHANNEL", "BOARD_STREAM_UNTIL"]) delete env[k];
  const child = spawn(process.execPath, [bin, "stream", "--for", "60s"], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d: Buffer) => (out += d.toString()));
  for (let i = 0; i < 250 && !out.includes('"kind":"start"'); i++) await new Promise((r) => setTimeout(r, 20));
  assert.match(out, /"kind":"start"/, "its lane is followed");
  child.kill("SIGTERM");
  const code = await new Promise<number | null>((resolve) => child.on("exit", resolve));
  assert.equal(code, 0);
  const last = JSON.parse(out.trim().split("\n").at(-1)!) as { kind: string; text: string };
  assert.equal(last.kind, "paused");
  assert.match(last.text, /paused when it was stopped/);
});
