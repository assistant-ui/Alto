/**
 * One agent answers a session (AUI-439): two agents of the owner's read his workspace's lane, and what `board events`
 * (as `board stream`) hands each is only its own. Against a board on this machine and the workspace beside it
 * (`board dev-server`): his messages go to the session's agent, his pick moves them to another, and the one it left is
 * told. The briefs themselves (inboxBrief, sessionBrief) leave out a row for another agent as well.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { inboxBrief } from "./inbox.js";

let server: DevServer;
const dir = mkdtempSync(join(tmpdir(), "board-session-agents-"));

/** One command as the owner (no agent), bolt (a named agent: no harness session) or cc-1 (a Claude Code session). */
async function board(as: "owner" | "bolt" | "cc-1", ...argv: string[]) {
  process.env.APPOS_CONFIG_DIR = dir;
  delete process.env.BOARD_AGENT;
  delete process.env.BOARD_SESSION;
  if (as === "bolt") process.env.BOARD_AGENT = "bolt";
  if (as === "cc-1") process.env.BOARD_SESSION = "cc-1";
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
/** What `board events` hands an agent now, its position moved past it: each brief's type and words. */
const news = async (as: "bolt" | "cc-1") => {
  const r = await board(as, "events", "--save");
  assert.equal(r.code, 0, r.err);
  return (JSON.parse(r.out) as { type: string; text: string }[]).filter((e) => e.type.startsWith("session.")).map((e) => `${e.type}: ${e.text}`);
};
/** The owner's own call on his workspace (his page's: the agent picked beside Send). */
const workspace = (command: string, args: Record<string, unknown>) =>
  fetch(`${server.url}/inbox/api/workspace/commands`, { method: "POST", headers: { authorization: "Bearer dev:ada", "content-type": "application/json" }, body: JSON.stringify({ command, args }) }).then((r) => r.json() as Promise<{ session?: { agent?: string } }>);

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION"]) delete process.env[name];
  server = await startDevServer();
  assert.equal((await board("owner", "attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
  assert.equal((await board("owner", "workspace", "attach", `${server.url}/inbox`, "--dev-user", "ada")).code, 0);
});
after(() => {
  delete process.env.BOARD_AGENT;
  delete process.env.BOARD_SESSION;
  server.close();
});

test("two agents listening: the owner's words reach the session's agent alone; his pick moves them, and both are told", async () => {
  // Both read the lane (as their streams do): both listen.
  assert.deepEqual(await news("bolt"), []);
  assert.deepEqual(await news("cc-1"), []);
  const started = await board("owner", "session", "start", "Flaky", "upload", "test");
  assert.equal(started.code, 0, started.err);
  const id = /s_\w+/.exec(started.out)![0];
  // Nobody answered yet: the named agent has it.
  assert.match((await board("owner", "session")).out, /; bolt answers in it\./);
  assert.equal((await board("owner", "session", "say", "Is it the retry?")).code, 0);
  const bolt = await news("bolt");
  assert.equal(bolt.length, 2);
  assert.match(bolt[0]!, /^session\.started: Your owner started a session "Flaky upload test"/);
  assert.match(bolt[1]!, /^session\.message: Your owner wrote in their session thread: Is it the retry\?/);
  assert.deepEqual(await news("cc-1"), []);

  // He picks the Claude Code session beside Send: it reads the thread, then answers; bolt stops.
  assert.equal((await workspace("session.agent", { session: id, agent: "cc-1" })).session?.agent, "cc-1");
  assert.equal((await board("owner", "session", "say", "Look at the second upload")).code, 0);
  const cc = await news("cc-1");
  assert.equal(cc.length, 2);
  assert.match(cc[0]!, new RegExp(`^session\\.agent: Your owner picked you to answer in their session ${id} \\(bolt answered there until now\\)`));
  assert.match(cc[1]!, /^session\.message: Your owner wrote in their session thread: Look at the second upload/);
  assert.deepEqual(await news("bolt"), [`session.agent: Your owner moved their session ${id} to cc-1: its messages go to that agent from now on.`]);
  // Its answer is the session's; bolt hears none of what follows.
  assert.equal((await board("cc-1", "session", "say", "--session", id, "The retry races the first upload.")).code, 0);
  assert.equal((await board("owner", "session", "say", "Fix it")).code, 0);
  assert.deepEqual(await news("bolt"), []);
  assert.match((await news("cc-1")).join("\n"), /Fix it/);
  assert.equal((await board("owner", "session", "end")).code, 0);
});

test("a brief for another agent is none: a row's `to` names who it is for, and a pick is news to the two it concerns", () => {
  const said = { seq: 3, at: 0, type: "session.message" as const, session: "s_1", message: { id: "m_1", session: "s_1", at: 0, text: "Hello" }, to: "bolt" };
  assert.match(inboxBrief(said, undefined, "bolt")!.text, /Hello/);
  assert.equal(inboxBrief(said, undefined, "cc-1"), undefined);
  // Read as no agent (a script, the owner): every row.
  assert.match(inboxBrief(said)!.text, /Hello/);
  const entry = { seq: 4, at: 0, type: "inbox.posted" as const, entry: { id: "e_1", text: "Book the dentist", at: 0, source: "phone" }, to: "cc-1" };
  assert.equal(inboxBrief(entry, undefined, "bolt"), undefined);
  assert.match(inboxBrief(entry, undefined, "cc-1")!.text, /Book the dentist/);
  // The workspace's `routed` (another agent's row, only its place): never news.
  assert.equal(inboxBrief({ seq: 5, at: 0, type: "routed" }, undefined, "bolt"), undefined);
  const pick = { seq: 6, at: 0, type: "session.agent" as const, session: "s_1", agent: "cc-1", from: "bolt" };
  assert.match(inboxBrief(pick, undefined, "cc-1")!.next!, /^read its thread first \(board session --session s_1\)/);
  assert.match(inboxBrief(pick, undefined, "bolt")!.text, /moved their session s_1 to cc-1/);
  assert.equal(inboxBrief(pick, undefined, "other"), undefined);
  assert.equal(inboxBrief(pick), undefined);
});
