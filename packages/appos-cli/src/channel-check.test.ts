/**
 * Whether a `board agent --channels` session hears its boards (channel-check.ts, AUI-474): the `board` on the PATH has
 * the channel command before claude starts; Claude Code's file of failed servers naming the channel's is said; a
 * channel message is found in the session's transcript, or not; and the monitor says plainly why the channel isn't
 * heard (its server never started, or its messages dropped).
 */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { DROPPED, DROPPED_ALLOWLISTED, SERVER_WAIT_MS, boardOnPath, channelAfter, channelPreflight, channelWatch, noteStatus, notStarted, probeChannel, readStatus, transcriptHasChannel } from "./channel-check.js";

const dirs: string[] = [];
const temp = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), `board-${name}-`));
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A folder for the PATH holding one `board`: this checkout's CLI, or a script. */
function pathWith(script?: string) {
  const dir = temp("path");
  if (script === undefined) symlinkSync(fileURLToPath(new URL("../bin/board.js", import.meta.url)), join(dir, "board"));
  else {
    writeFileSync(join(dir, "board"), `#!/bin/sh\n${script}\n`);
    chmodSync(join(dir, "board"), 0o755);
  }
  return dir;
}
// node beside them (this CLI's bin runs on it), and the system's own.
const env = (path: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ PATH: `${path}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: temp("home"), APPOS_CONFIG_DIR: temp("config"), CLAUDE_CONFIG_DIR: temp("claude"), ...extra });
const OLD = `[ "$1" = channel ] && { echo 'Unknown command "channel". See: board help' >&2; exit 2; }; exit 0`;

test("no board on the PATH: nothing starts, and it says how to install it", () => {
  const e = env(temp("empty"));
  e.PATH = temp("empty");
  assert.equal(boardOnPath(e), undefined);
  assert.match(channelPreflight(e).error!, /runs `board channel` from your PATH, and there's no board on it\. Run appos setup, which adds it/);
});

test("a board without the channel command (a checkout behind main): nothing starts, and it says which board and what it said", () => {
  const path = pathWith(OLD);
  const e = env(path);
  assert.equal(boardOnPath(e), join(path, "board"));
  const { ok, said } = probeChannel(join(path, "board"), e);
  assert.deepEqual({ ok, said }, { ok: false, said: 'Unknown command "channel". See: board help' });
  const { error } = channelPreflight(e);
  assert.ok(error?.includes(`the board on your PATH (${join(path, "board")}) has no channel command (it says: Unknown command "channel". See: board help)`), String(error));
  assert.match(error!, /Update it \(appos update; a Board CLI: board update, or pull and install the checkout it runs\)/);
});

test("this CLI as the PATH's board: it has the command, and the probe follows nothing (the channel off), ending at once", () => {
  const e = env(pathWith(), { BOARD_CHANNEL: "on" });
  const started = Date.now();
  assert.deepEqual(channelPreflight(e), {});
  assert.ok(Date.now() - started < 10_000);
});

test("Claude Code's file of failed servers naming the channel's: said before it starts, with the file", () => {
  const e = env(pathWith());
  writeFileSync(join(e.CLAUDE_CONFIG_DIR!, "mcp-needs-auth-cache.json"), JSON.stringify({ "plugin:board-channel:board": { timestamp: 1 } }));
  const { error, warning } = channelPreflight(e);
  assert.equal(error, undefined);
  assert.ok(warning?.includes(`remembers the board channel's server as failed (${join(e.CLAUDE_CONFIG_DIR!, "mcp-needs-auth-cache.json")})`), String(warning));
});

test("a channel message in the session's transcript, or none; no transcript folder: can't tell", () => {
  const claude = temp("claude");
  const e = { CLAUDE_CONFIG_DIR: claude, CLAUDE_CODE_SESSION_ID: "s-1" };
  assert.equal(transcriptHasChannel(e), undefined);
  mkdirSync(join(claude, "projects", "-work-repo"), { recursive: true });
  assert.equal(transcriptHasChannel(e), false);
  const transcript = join(claude, "projects", "-work-repo", "s-1.jsonl");
  writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { content: "hi" } })}\n`);
  assert.equal(transcriptHasChannel(e), false);
  // As Claude Code writes it: the tag inside a JSON string, its quotes escaped.
  writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { content: '<channel source="plugin:board-channel:board" board="TR" seq="83">Your owner wrote on TR-1</channel>' } })}\n`, { flag: "a" });
  assert.equal(transcriptHasChannel(e), true);
  assert.equal(transcriptHasChannel({ CLAUDE_CONFIG_DIR: claude }), undefined, "no session id");
});

test("the monitor's watch: a server never started, or messages dropped, each said plainly; a channel heard says nothing", async (t) => {
  // The watch's own timers don't keep a process up (the monitor keeps itself up): this test does.
  const keep = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keep));
  const dir = temp("status");
  const claude = { CLAUDE_CONFIG_DIR: "/c" };
  const never = join(dir, "never.json");
  assert.equal(await channelWatch(never, { env: claude, waitMs: 30, pollMs: 5 }), notStarted(claude));
  assert.match(notStarted(claude), /Claude Code didn't start its board-channel server .* removed from \/c\/mcp-needs-auth-cache\.json\. This monitor follows your boards instead/);

  const dropped = join(dir, "dropped.json");
  noteStatus(dropped, { initialized: 1, pushed: 2 });
  noteStatus(dropped, { dropped: 3 });
  assert.deepEqual(readStatus(dropped), { initialized: 1, pushed: 2, dropped: 3 });
  assert.equal(await channelWatch(dropped, { waitMs: 30, pollMs: 5 }), DROPPED);
  assert.match(DROPPED, /not on its approved channels allowlist\. Claude Code says so only among its start's notices \(behind "more notices hidden", ctrl\+o\)/);
  assert.match(DROPPED, /--dangerously-load-development-channels/);
  // Named to --channels on this machine's allowlist (AUI-491): no word of the development flag.
  const allowlisted = await channelWatch(dropped, { env: { BOARD_CHANNEL_ROUTE: "allowlist" }, waitMs: 30, pollMs: 5 });
  assert.equal(allowlisted, DROPPED_ALLOWLISTED);
  assert.match(allowlisted, /named plugin:board-channel@agentbase to --channels, as this machine's managed settings allowlist it, and Claude Code didn't let it in/);
  assert.doesNotMatch(allowlisted, /development/);

  const heard = join(dir, "heard.json");
  noteStatus(heard, { initialized: 1, pushed: 2, delivered: 3 });
  const quiet = await Promise.race([channelWatch(heard, { waitMs: 30, pollMs: 5 }), new Promise((r) => setTimeout(() => r("quiet"), 150))]);
  assert.equal(quiet, "quiet");
  const started = join(dir, "started.json");
  noteStatus(started, { initialized: 1 });
  const waiting = await Promise.race([channelWatch(started, { waitMs: 30, pollMs: 5 }), new Promise((r) => setTimeout(() => r("quiet"), 150))]);
  assert.equal(waiting, "quiet", "started, nothing pushed yet: nothing to say");
});

test("in the terminal after claude exits: dropped, or never started in a session long enough to have; else nothing", () => {
  assert.match(channelAfter({ initialized: 1, pushed: 2, dropped: 3 }, 1000, {})!, /Claude Code dropped the board channel's messages in that session \(plugin:board-channel@inline/);
  assert.match(channelAfter({ initialized: 1, pushed: 2, dropped: 3 }, 1000, { BOARD_CHANNEL_ROUTE: "allowlist" })!, /plugin:board-channel@agentbase, named to --channels, wasn't let in: see the managed settings in /);
  assert.match(channelAfter({}, SERVER_WAIT_MS, { CLAUDE_CONFIG_DIR: "/c" })!, /never started the board channel's server .*\/c\/mcp-needs-auth-cache\.json/);
  assert.equal(channelAfter({}, 2000), undefined);
  assert.equal(channelAfter({ initialized: 1, delivered: 2 }, SERVER_WAIT_MS * 10), undefined);
});
