/**
 * A Codex session on the plugin hears the board only as its turns end (AUI-283). Two things it missed:
 * - its owner's workspace (their Inbox's entries, their session's messages): only `board stream` read that lane, never
 *   `board events` or the MCP tool `events`, which are a Codex session's way to look;
 * - its own events when another session started in the same folder after it (T3 Code: two chats in one project): the
 *   MCP server Codex starts per thread has no session in its environment and reads as the newest session of the folder.
 * Now `board events` and the MCP tool read the workspace's lane too, and the Stop hook hands the session its news itself,
 * read as its own agent (the hook knows its session), and moves its positions past them.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { position } from "./config.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";
import { INBOX_LANE, inboxClient } from "./inbox.js";
import { markStream, unmarkStream } from "./listening.js";
import { callTool, mcpIdentity } from "./mcp.js";

let server: DevServer;

async function board(session: string | undefined, ...argv: string[]) {
  if (session) process.env.BOARD_SESSION = session;
  else delete process.env.BOARD_SESSION;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  delete process.env.BOARD_SESSION;
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const codex = (session: string, cwd = `/work/${session}`) => hook("SessionStart", { session_id: session, cwd, source: "startup" }, { harness: "codex", wake: "mcp" });
const stop = (session: string, more: Record<string, unknown> = {}) => hook("Stop", { session_id: session, ...more }, { harness: "codex" });
const reasonOf = (stdout: string | undefined) => (stdout ? ((JSON.parse(stdout) as { decision?: string; reason?: string }).reason ?? "") : "");
const types = (reason: string) => reason.split("\n").filter((l) => l.startsWith("[")).flatMap((l) => (JSON.parse(l) as { type: string }[]).map((e) => e.type));

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION", "CLAUDE_PID"]) delete process.env[name];
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-codex-news-"));
  server = await startDevServer();
  const attach = await board(undefined, "attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM");
  assert.equal(attach.code, 0, attach.err);
  const workspace = await board(undefined, "workspace", "attach", `${server.url}/inbox`, "--dev-user", "ada");
  assert.equal(workspace.code, 0, workspace.err);
});
after(() => server.close());

test("board events and the MCP tool bring the owner's Inbox entry and session message, as board stream does", async () => {
  await codex("cx-look");
  // Its first registration marks where it starts on the workspace's lane too.
  assert.notEqual(position(INBOX_LANE, "cx-look"), undefined);
  assert.equal((await board(undefined, "inbox", "add", "Look at the flaky login test")).code, 0);
  assert.equal((await board(undefined, "session", "start", "Morning")).code, 0);
  assert.equal((await board(undefined, "session", "say", "A greeting from my session")).code, 0);

  const looked = JSON.parse((await board("cx-look", "events")).out) as { type: string; text: string }[];
  assert.deepEqual(looked.map((e) => e.type).filter((t) => t !== "session.started"), ["inbox.entry", "session.message"]);
  assert.match(looked.find((e) => e.type === "inbox.entry")!.text, /Look at the flaky login test/);
  // A look moves nothing: the MCP tool, as the same agent, reads them too, and moves past them.
  const identity = { agent: "cx-look", session: "cx-look" };
  const read = JSON.parse(await callTool("events", {}, attached(identity), inboxClient(identity))) as { events: { type: string; text: string }[] };
  assert.match(read.events.map((e) => e.text).join("\n"), /A greeting from my session/);
  assert.deepEqual(JSON.parse(await callTool("events", {}, attached(identity), inboxClient(identity))), { events: [] });
  // One board named, or a seq of a board's lane: that board only.
  assert.equal((await board(undefined, "inbox", "add", "Second note")).code, 0);
  assert.deepEqual(JSON.parse((await board("cx-look", "events", "--board", "TEAM")).out), []);
  assert.equal((await board(undefined, "session", "end")).code, 0);
});

test("a Codex session's Stop hands it its news, read as its own agent, once", async () => {
  await codex("cx-stop");
  assert.equal((await board(undefined, "add", "Handed to the Codex session", "--no-session")).code, 0);
  assert.equal((await board(undefined, "start", "TEAM-1", "--agent", "cx-stop")).code, 0);
  assert.equal((await board(undefined, "inbox", "add", "Ping from my phone")).code, 0);

  const held = await stop("cx-stop");
  const reason = reasonOf(held.stdout);
  assert.equal((JSON.parse(held.stdout!) as { decision: string }).decision, "block");
  // Led by the board's own words for it (AUI-443).
  const served = await attached()[0]!.client.prompts();
  assert.ok(served && reason.startsWith(`${served.hooks.news}\n`), reason);
  assert.deepEqual(types(reason), ["inbox.entry", "task.assigned"]);
  assert.match(reason, /Ping from my phone/);
  // Handed over: the next stop has nothing, and the stop that ends the continued turn is never held again.
  assert.equal((await stop("cx-stop")).stdout, undefined);
  assert.equal((await board(undefined, "inbox", "add", "Another one")).code, 0);
  assert.equal((await stop("cx-stop", { stop_hook_active: true })).stdout, undefined);
  assert.deepEqual(types(reasonOf((await stop("cx-stop")).stdout)), ["inbox.entry"]);
});

test("two Codex sessions in one folder: each Stop hands news to its own session; the folder's MCP server reads as the newest", async () => {
  const folder = "/work/t3-project";
  await codex("cx-older", folder);
  await codex("cx-newer", folder);
  assert.equal((await board(undefined, "add", "For the older chat", "--no-session")).code, 0);
  assert.equal((await board(undefined, "start", "TEAM-2", "--agent", "cx-older")).code, 0);
  // Codex starts each thread's MCP server in its folder with a bare environment: it can only guess, the newest.
  assert.equal(mcpIdentity(folder, {}).agent, "cx-newer");
  assert.equal((await stop("cx-newer")).stdout, undefined);
  assert.deepEqual(types(reasonOf((await stop("cx-older")).stdout)), ["task.assigned"]);
});

test("Stop hands nothing to a Codex session with a stream of its own, nor to a Claude Code session", async () => {
  await codex("cx-streams");
  markStream(["cx-streams"]);
  try {
    assert.equal((await board(undefined, "inbox", "add", "Heard on the stream")).code, 0);
    assert.equal((await stop("cx-streams")).stdout, undefined);
    assert.match((await board("cx-streams", "events")).out, /Heard on the stream/);
  } finally {
    unmarkStream(["cx-streams"]);
  }
  await hook("SessionStart", { session_id: "cc-1", cwd: "/work/cc-1", source: "startup" }, { harness: "claude-code", wake: "monitor" });
  assert.equal((await board(undefined, "inbox", "add", "For the monitor")).code, 0);
  assert.doesNotMatch((await hook("Stop", { session_id: "cc-1" }, { harness: "claude-code" })).stdout ?? "", /The board has news/);
  assert.match((await board("cc-1", "events")).out, /For the monitor/);
});
