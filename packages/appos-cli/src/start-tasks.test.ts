/**
 * A session starts from its open tasks and what waits on it (AUI-442, Simon: "I would have expected the agent to directly
 * start checking for its open tasks"). A session with a stream (the Claude Code plugin's monitor, board codex) hears them
 * as its stream's first events (launch-events.test.ts, AUI-451), so its start lists none. One with no stream (the Codex
 * plugin, wake "mcp") has them in the SessionStart hook's context: each with its key, title, whose turn and its next
 * step, those waiting on the agent first, at most START_TASKS a board and the rest counted. The board words the start
 * (AUI-443: apps/board/test/prompts.test.ts has the lists themselves); here, a session's start as the plugin gets it.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";

let server: DevServer;
before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION", "CLAUDE_PID"]) delete process.env[name];
  server = await startDevServer();
});
after(() => server.close());

/** The session part of the start's context (after the guide). */
const session = (text: string) => text.slice(text.indexOf("## This session on the board"));

/** Ada's CLI on her machine, inside a session when one is named. */
async function board(session: string | undefined, ...argv: string[]) {
  if (session) process.env.BOARD_SESSION = session;
  else delete process.env.BOARD_SESSION;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  delete process.env.BOARD_SESSION;
  assert.equal(code, 0, err.join("\n"));
  return out.join("\n");
}
const startOf = async (id: string, env: NodeJS.ProcessEnv = {}) =>
  session((await hook("SessionStart", { session_id: id, cwd: "/work/repo", source: "startup" }, { harness: "codex", wake: "mcp", env })).stdout!);

test("the Codex plugin's SessionStart context: a named agent's open tasks from its last session; a new session agent has none", async () => {
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-start-tasks-"));
  await board(undefined, "attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM");
  // nom's first session takes two tasks and leaves one waiting on Ada.
  assert.match(await startOf("s-nom-1", { BOARD_AGENT: "nom" }), /Your open tasks: none\./);
  await board("s-nom-1", "add", "Fix the login redirect", "--start");
  await board("s-nom-1", "step", "add", "TEAM-1", "Reproduce the bug");
  await board("s-nom-1", "add", "Write the release notes", "--start");
  await board("s-nom-1", "step", "add", "TEAM-2", "--type", "user.ask", "Ship on Monday?");
  await board("s-nom-1", "add", "Answer the support ticket", "--start");
  await board("s-nom-1", "step", "add", "TEAM-3", "--type", "user.ask", "Refund or credit?");
  await hook("SessionEnd", { session_id: "s-nom-1" });
  // Ada answers one while no session of nom's runs.
  await board(undefined, "step", "answer", "TEAM-3", "1", "Credit");
  // Its next session starts from them: what waits on it first, and the answer it hasn't acted on.
  const next = await startOf("s-nom-2", { BOARD_AGENT: "nom" });
  assert.match(
    next,
    /Your open tasks \(3\):\n {2}TEAM-1 {2}Fix the login redirect {2}\[agent's turn\] {2}next: step 1, Reproduce the bug\n {2}TEAM-3 {2}Answer the support ticket {2}\[outcome in: the agent handles it\]\n {2}TEAM-2 {2}Write the release notes {2}\[needs ada\] {2}next: step 1, Ship on Monday\?\n {2}Unhandled outcome on TEAM-3 step 1 \(Refund or credit\?\): Credit\. Act on it/,
  );
  // A session agent of its own (another session, no BOARD_AGENT) has none of nom's.
  assert.match(await startOf("s-other"), /registered as [A-Z][a-z]+ \(session agent\)\.\nYour open tasks: none\./);
});
