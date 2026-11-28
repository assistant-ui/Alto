/**
 * The plugin owns the stream (LIFE-3254): its monitor runs `board stream` for the whole session, and nothing tells an
 * agent to start, restart or re-arm one. A Claude Code session with no stream running (a harness that doesn't run plugin
 * monitors, T3 Code) hears nothing about it from the hooks, however long it runs. The monitor's stream still delivers,
 * events alone (no start line), and marks itself while it runs (for the Codex plugin's Stop hook).
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";
import { STREAM_MARK_MS, markStream, streamAlive, unmarkStream } from "./listening.js";
import { stream } from "./stream.js";

let server: DevServer;
/** What once made the hooks speak at once (no wait, no stream under the session's process): ignored now. */
const OLD_NUDGE_ENV = { BOARD_STREAM_GRACE_S: "0", CLAUDE_PID: "999999" };

async function board(...argv: string[]) {
  const out: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => out.push(t) });
  return { code, out: out.join("\n") };
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION", "BOARD_STREAM_GRACE_S", "CLAUDE_PID", "BOARD_STREAM_STARTS"]) delete process.env[name];
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-no-monitor-"));
  server = await startDevServer();
  const attach = await board("attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM");
  assert.equal(attach.code, 0, attach.out);
});
after(() => server.close());

const start = (session: string) => hook("SessionStart", { session_id: session, cwd: `/work/${session}`, source: "startup" }, { harness: "claude-code", wake: "monitor" });

test("no hook tells a Claude Code session with no stream to start one: its stops go, its prompts carry nothing", async () => {
  const started = JSON.parse((await start("s-t3")).stdout!) as { hookSpecificOutput: { additionalContext: string } };
  assert.match(started.hookSpecificOutput.additionalContext, /Never start `board stream` yourself\./);
  assert.doesNotMatch(started.hookSpecificOutput.additionalContext, /Keep one stream running/);
  for (let i = 0; i < 3; i++) {
    assert.equal((await hook("Stop", { session_id: "s-t3" }, { env: OLD_NUDGE_ENV })).stdout, undefined, "its end of turn is never held for a stream");
    assert.equal((await hook("UserPromptSubmit", { session_id: "s-t3", prompt: "go on" }, { env: OLD_NUDGE_ENV })).stdout, undefined, "its prompt carries no note");
  }
});

test("the monitor's stream still delivers: the board's events alone, no start line, and its mark while it runs", async () => {
  await start("s-cc");
  const [team] = attached({ agent: "s-cc", session: "s-cc" });
  const stop = new AbortController();
  const lines: string[] = [];
  const running = stream([team!], { from: "now", signal: stop.signal, write: (l) => lines.push(l), retryMs: 20, beatMs: 60_000 });
  for (let i = 0; i < 100 && !streamAlive(["s-cc"]); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(streamAlive(["s-cc"]), true);
  // Its lane is followed before the task is handed over (no start line says so: give it its first connection).
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await board("add", "Hand me over")).code, 0);
  assert.equal((await board("start", "TEAM-1", "--agent", "s-cc")).code, 0);
  for (let i = 0; i < 200 && !lines.some((l) => l.includes('"task.assigned"')); i++) await new Promise((r) => setTimeout(r, 20));
  stop.abort();
  await running;
  assert.ok(lines.some((l) => l.includes('"task.assigned"') && l.includes("TEAM-1")), lines.join("\n"));
  for (const line of lines) assert.ok(Array.isArray(JSON.parse(line)), `only arrays of events: ${line}`);
  assert.equal(streamAlive(["s-cc"]), false, "the mark goes with it");
});

test("a mark counts only while its process runs and it is fresh", () => {
  markStream(["k-live"]);
  assert.equal(streamAlive(["k-live"]), true);
  assert.equal(streamAlive(["k-live"], Date.now() + STREAM_MARK_MS + 1), false, "a stream that stopped beating");
  markStream(["k-gone"], 2 ** 22 + 12345);
  assert.equal(streamAlive(["k-gone"]), false, "a process that isn't running");
  unmarkStream(["k-live"]);
  assert.equal(streamAlive(["k-live"]), false);
});
