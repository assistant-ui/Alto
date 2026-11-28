// The agent inbox from the CLI (agent-inbox.ts): appos inbox, --re on any command, appos dismiss, and what waited on a
// session that ended handed to the member's next one; against a board on this machine (the Board's engine).
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { appos, takeRe } from "./appos.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";

let server: DevServer;
const run = async (session: string | undefined, ...argv: string[]) => {
  if (session) process.env.BOARD_SESSION = session;
  else delete process.env.BOARD_SESSION;
  delete process.env.APPOS_RE;
  const out: string[] = [];
  const err: string[] = [];
  const code = await appos(argv, { out: (t) => void out.push(t), err: (t) => void err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
};

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_LAUNCH"]) delete process.env[name];
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "appos-inbox-"));
  process.env.APPOS_NO_SETUP = "1";
  server = await startDevServer();
});
after(() => server.close());

test("--re comes out of any command, and only takes an item's id", () => {
  assert.deepEqual(takeRe(["board", "reply", "SF-1", "hi", "--re", "words:m_1"]), { argv: ["board", "reply", "SF-1", "hi"], re: "words:m_1" });
  assert.deepEqual(takeRe(["--re=turn:SF-1:abc", "board", "note", "SF-1", "x"]), { argv: ["board", "note", "SF-1", "x"], re: "turn:SF-1:abc" });
  assert.deepEqual(takeRe(["board", "tasks"]), { argv: ["board", "tasks"] });
  assert.throws(() => takeRe(["board", "tasks", "--re"]), /--re takes an item's id/);
  assert.throws(() => takeRe(["board", "tasks", "--re", "rm -rf"]), /--re takes an item's id/);
});

test("appos inbox lists what waits with commands made here; --re and a dismissal close items; a gone session's are handed on", async () => {
  assert.equal((await run(undefined, "attach", server.url, "--dev-user", "ada", "--name", "Mine", "--prefix", "SF")).code, 0);
  // A session registers (its start), files a task and takes it: it is its turn.
  await hook("SessionStart", { session_id: "s-1", cwd: "/tmp", source: "startup" }, { harness: "claude-code", wake: "monitor" });
  assert.equal((await run("s-1", "board", "add", "Fix the login", "--start")).code, 0);
  const first = await run("s-1", "inbox");
  assert.match(first.out, /^1 waits on you\. Handle each with its command, or dismiss one that needs nothing/);
  assert.match(first.out, /- SF-1: it is your turn: board show SF-1, then work it: the first write with --re turn:SF-1:\w+/);
  const turn = /--re (turn:SF-1:\w+)/.exec(first.out)![1]!;
  // Its owner writes on the task: their words wait for a reply. A note that names the item (--re) handles it.
  assert.equal((await run(undefined, "board", "reply", "SF-1", "Check the logout too?")).code, 0);
  const json = JSON.parse((await run("s-1", "inbox", "--json")).out) as { items: { id: string; kind: string; board: string }[] };
  const words = json.items.find((i) => i.kind === "words")!;
  assert.equal(words.board, "SF");
  assert.equal((await run("s-1", "board", "note", "SF-1", "Looked at the logout: fine.", "--re", words.id)).code, 0);
  assert.ok(!(await run("s-1", "inbox")).out.includes(words.id));
  // Dismissed: closed, and its reason on the task's log.
  const refused = await run("s-1", "dismiss", turn);
  assert.equal(refused.code, 2);
  assert.match(refused.err, /Usage: appos dismiss <item> '<why it needs nothing>'/);
  const dismissed = await run("s-1", "dismiss", turn, "Waiting", "on", "the", "PR");
  assert.equal(dismissed.code, 0, dismissed.err);
  assert.equal(dismissed.out, `Dismissed ${turn} on SF: its owner sees why.`);
  assert.match((await run(undefined, "board", "show", "SF-1")).out, /dismissed what waited on it .*: Waiting on the PR/);
  assert.equal((await run("s-1", "dismiss", turn, "again")).code, 2, "nothing of that id waits any more");
  // The session ends; its owner writes again; the next session is handed it, saying whom it waited on.
  await hook("SessionEnd", { session_id: "s-1", cwd: "/tmp", reason: "exit" }, { harness: "claude-code" });
  assert.equal((await run(undefined, "board", "reply", "SF-1", "And the signup page.")).code, 0);
  await hook("SessionStart", { session_id: "s-2", cwd: "/tmp", source: "startup" }, { harness: "claude-code", wake: "monitor" });
  assert.match((await run("s-2", "inbox")).out, /- SF-1: your owner's words wait for a reply \(it waited on .+, whose session ended\): board thread SF-1 \(to read them\), then board reply SF-1 '<your answer>' --re words:/);
});
