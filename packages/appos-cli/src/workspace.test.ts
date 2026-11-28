/**
 * A person's workspace through the CLI (workspace.ts), against a board on this machine and its owner's workspace beside
 * it (`board dev-server` serves one at <url>/inbox): link an attached board, list it, and attach the whole workspace on
 * another machine in one step (its Inbox and its boards).
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { actorOfUrl } from "./workspace.js";

let server: DevServer;
const dirs = { laptop: mkdtempSync(join(tmpdir(), "board-ws-laptop-")), desktop: mkdtempSync(join(tmpdir(), "board-ws-desktop-")) };

async function board(where: keyof typeof dirs, ...argv: string[]) {
  process.env.APPOS_CONFIG_DIR = dirs[where];
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION"]) delete process.env[name];
  server = await startDevServer();
  assert.equal((await board("laptop", "attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
});
after(() => server.close());

test("a board's actor id with its host, from the URL board attach takes", () => {
  assert.equal(actorOfUrl("https://appos.example.dev/api/cloud/cli/app/did%3Aweb%3Ax/actor/cloud-Board-abc"), "cloud-Board-abc");
  assert.equal(actorOfUrl("https://Home.Example.com/api/cloud/cli/app/did%3Aweb%3Ax/actor/Board-def"), "home.example.com-Board-def");
  assert.equal(actorOfUrl("http://127.0.0.1:4000"), undefined);
  assert.equal(actorOfUrl("not a url"), undefined);
});

test("link a board into the workspace, list it, and attach the whole workspace elsewhere in one step", async () => {
  const none = await board("laptop", "workspace");
  assert.equal(none.code, 2);
  assert.match(none.err, /No workspace of yours is attached here/);
  assert.match((await board("laptop", "workspace", "attach", server.url, "--dev-user", "ada")).err, /isn't a workspace/);
  const attachedIt = await board("laptop", "workspace", "attach", `${server.url}/inbox`, "--dev-user", "ada");
  assert.equal(attachedIt.code, 0, attachedIt.err);
  assert.match(attachedIt.out, /Attached your workspace and its Inbox: 0 entries wait/);
  assert.match(attachedIt.out, /links no board yet/);

  assert.match((await board("laptop", "workspace", "link", "NOPE")).err, /No attached board has the prefix NOPE/);
  const linked = await board("laptop", "workspace", "link", "team");
  assert.equal(linked.code, 0, linked.err);
  assert.match(linked.out, /Linked Team \(TEAM\) into your workspace/);
  assert.match((await board("laptop", "workspace", "link", "TEAM")).out, /in your workspace already/);
  assert.equal((await board("laptop", "inbox", "add", "Book the venue")).code, 0);
  const listed = await board("laptop", "workspace");
  assert.match(listed.out, /Your workspace \(1 board; 1 entry waits in its Inbox\):\n {2}TEAM {2}Team$/);
  assert.match(JSON.parse((await board("laptop", "workspace", "--json")).out).boards[0].url, /^http:\/\/127\.0\.0\.1:\d+$/);

  // Another machine: one URL brings the Inbox and the board.
  const elsewhere = await board("desktop", "workspace", "attach", `${server.url}/inbox`, "--dev-user", "ada");
  assert.equal(elsewhere.code, 0, elsewhere.err);
  assert.match(elsewhere.out, /1 entry waits/);
  assert.match(elsewhere.out, /TEAM {2}Team: attached, as ada, owner\./);
  assert.match((await board("desktop", "boards")).out, /^TEAM {2}Team {2}http:\/\/127\.0\.0\.1:\d+/);
  assert.match((await board("desktop", "inbox")).out, /Your Inbox \(1 waiting to be placed\)/);
  // Again: nothing new.
  assert.match((await board("desktop", "workspace", "attach", `${server.url}/inbox`, "--dev-user", "ada")).out, /TEAM {2}Team: attached already\./);
  // Without a URL: the workspace attached here, as it was attached (its member too).
  const again = await board("desktop", "workspace", "attach");
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /Attached your workspace and its Inbox: 1 entry waits[^\n]*\nTEAM {2}Team: attached already\./);

  const out = await board("laptop", "workspace", "unlink", "TEAM");
  assert.match(out.out, /TEAM is out of your workspace/);
  assert.match((await board("laptop", "workspace", "unlink", "TEAM")).out, /wasn't in your workspace/);
  assert.match((await board("laptop", "workspace")).out, /links no board yet/);
});
