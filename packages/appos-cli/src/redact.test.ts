/**
 * `board redact` (redact.ts, AUI-374) against a board on this machine and its owner's workspace beside it: the secret
 * read from a file (or stdin), sent only to the place that has the message, never printed, and gone from the thread.
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { readSecret } from "./redact.js";

let server: DevServer;
const dir = mkdtempSync(join(tmpdir(), "board-redact-"));
// Shaped like a session token and a one-time sign-in code; made up for the test.
const TOKEN = "st.9f3c1a7e.Zk2pQ8wLm4Xv6bN0yR5tJ1hG";
const CODE = "Qm9vdHN0cmFwVGhpcw0Kx7Rq#Zk2pQ8wLm4Xv6bN";

async function board(...argv: string[]) {
  process.env.APPOS_CONFIG_DIR = dir;
  delete process.env.BOARD_AGENT;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
const secretFile = (name: string, text: string) => {
  const path = join(dir, name);
  writeFileSync(path, `${text}\n`);
  return path;
};

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION"]) delete process.env[name];
  server = await startDevServer();
  assert.equal((await board("attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
  assert.equal((await board("workspace", "attach", `${server.url}/inbox`, "--dev-user", "ada")).code, 0);
});
after(() => server.close());

test("a token in a task's conversation: taken out from a file, never printed, gone from board thread", async () => {
  assert.equal((await board("add", "Back up the CI token", "--start")).code, 0);
  const posted = await board("reply", "TEAM-1", `here: ${TOKEN}`, "--json");
  const id = JSON.parse(posted.out).id as string;
  const r = await board("redact", id, "--text-file", secretFile("token.txt", TOKEN));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(`Took the secret out of ${id} in TEAM-1 on TEAM: 1 message, \\d+ copies in all now read \\[redacted\\]\\.`));
  assert.ok(!r.out.includes(TOKEN) && !r.err.includes(TOKEN));
  const thread = await board("thread", "TEAM-1");
  assert.ok(!thread.out.includes(TOKEN));
  assert.match(thread.out, /\(a secret taken out\)[^\n]*:\n\s*here: \[redacted\]/);
  // The same again: it isn't there any more, and the answer still never says it.
  const again = await board("redact", id, "--text-file", secretFile("token.txt", TOKEN));
  assert.equal(again.code, 1);
  assert.ok(!again.err.includes(TOKEN));
});

test("a code in the session's thread: found in the workspace, taken out there", async () => {
  assert.equal((await board("session", "start", "Sign-ins")).code, 0);
  assert.equal((await board("session", "say", `the code is ${CODE}`)).code, 0);
  const id = JSON.parse((await board("session", "--json")).out).messages[0].id as string;
  const r = await board("redact", id, "--text-file", secretFile("code.txt", CODE), "--json");
  assert.equal(r.code, 0, r.err);
  assert.deepEqual({ ...JSON.parse(r.out), copies: 0 }, { ok: true, place: "INBOX", message: id, session: JSON.parse((await board("session", "--json")).out).session.id, messages: 1, copies: 0 });
  const shown = await board("session");
  assert.ok(!shown.out.includes(CODE));
  assert.match(shown.out, /the code is \[redacted\]/);
  assert.equal((await board("session", "end")).code, 0);
});

test("never from the command line, never echoed; a file too short refused before anything is sent", async () => {
  const positional = await board("redact", "m_whatever", TOKEN);
  assert.equal(positional.code, 2);
  assert.match(positional.err, /never the command line/);
  assert.ok(!positional.err.includes(TOKEN));
  const flagged = await board("redact", "m_whatever", "--text", TOKEN);
  assert.equal(flagged.code, 2);
  assert.ok(!flagged.err.includes(TOKEN));
  assert.match((await board("redact", "m_whatever")).err, /--text-file -/);
  assert.match((await board("redact", "m_whatever", "--text-file", secretFile("short.txt", "abc"))).err, /shorter than 8 characters/);
  assert.equal(readSecret("-", () => `${TOKEN}\r\n`), TOKEN, "stdin's trailing line break dropped");
});
