// Restarts and catch-up (replay.ts, docs/appos-cli.md section 7), against a board on this machine: a session's own
// stream keeps what it printed; the next stream in the session prints the old one's last lines marked [replay], then
// what came while it was down marked missed (past 20: one line and a recap file, the position at the newest), then
// what waits, at every start.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { appos } from "./appos.js";
import { attached } from "./boards.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";
import { identityOf } from "./identity.js";
import { inboxClient } from "./inbox.js";
import { REPLAY_MS, logLine, recapLine, span, startLog } from "./replay.js";
import { stream } from "./stream.js";

let server: DevServer;
const run = async (session: string | undefined, ...argv: string[]) => {
  if (session) process.env.BOARD_SESSION = session;
  else delete process.env.BOARD_SESSION;
  const out: string[] = [];
  const err: string[] = [];
  const code = await appos(argv, { out: (t) => void out.push(t), err: (t) => void err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
};
/** Every stream a test started, stopped at its end whatever happened. */
const open: { stop: () => Promise<unknown> }[] = [];
let seen: string[] = [];
const until = async (what: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error(`timed out; the stream's lines:\n${seen.join("\n")}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

/** The session's own stream, as the plugin's monitor runs it, until stopped: its lines. */
function own(session: string) {
  process.env.BOARD_SESSION = session;
  const lines: string[] = [];
  seen = lines;
  const controller = new AbortController();
  const identity = identityOf(session);
  const done = stream(attached(identity), {
    identity,
    signal: controller.signal,
    write: (line) => void lines.push(line),
    open: true,
    replay: session,
    retryMs: 50,
    attached: () => ({ boards: attached(identity), inbox: inboxClient(identity) }),
  });
  const handle = { lines, stop: async () => (controller.abort(), await done) };
  open.push(handle);
  return handle;
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_LAUNCH", "APPOS_REPLAY"]) delete process.env[name];
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "appos-replay-"));
  process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), "appos-replay-cache-"));
  process.env.APPOS_NO_SETUP = "1";
  server = await startDevServer();
});
after(async () => {
  await Promise.allSettled(open.map((s) => s.stop()));
  await server.close();
});

test("the replay block: the old stream's lines of its last 30 s, at most 10, under one line that opens it", () => {
  const now = Date.now();
  assert.equal(startLog("s-unit", now), undefined, "the first stream of a session: no restart");
  for (let i = 0; i < 12; i++) logLine("s-unit", `[{"n":${i}}]`, now + i);
  const again = startLog("s-unit", now + 20)!;
  assert.match(again.block[0]!, /^Replay: the last 10 events before your stream stopped at \d\d:\d\d\. They were delivered already; act on one only if you haven't\.$/);
  assert.deepEqual(again.block.slice(1), Array.from({ length: 10 }, (_, i) => `[replay] [{"n":${i + 2}}]`));
  // Older than 30 s before it stopped: not replayed; a restart all the same.
  logLine("s-unit", "old", now);
  const later = startLog("s-unit", now + REPLAY_MS * 3)!;
  assert.equal(later.block.length, 2);
  assert.deepEqual(startLog("s-unit", now + REPLAY_MS * 10)!.block, [], "nothing printed since: nothing to replay");
  assert.equal(span(40_000), "40 s");
  assert.equal(span(12 * 60_000), "12 min");
  assert.equal(span((3 * 60 + 10) * 60_000), "3 h 10 min");
  assert.equal(recapLine(1000, 412, "/x.md"), 'Your stream was down 1 s and 412 events came in. What you missed: /x.md. Read it, then run "appos inbox" to check you\'re caught up.');
});

test("a restart: [replay], then what came while it was down, marked missed, then what waits; past 20, a recap", async () => {
  assert.equal((await run(undefined, "attach", server.url, "--dev-user", "ada", "--name", "Mine", "--prefix", "SF")).code, 0);
  await hook("SessionStart", { session_id: "s-r", cwd: "/tmp", source: "startup" }, { harness: "claude-code", wake: "monitor" });
  assert.equal((await run("s-r", "board", "add", "Fix the login", "--start")).code, 0);

  // The first stream: what waits (its turn), then its owner's words as they come.
  const first = own("s-r");
  await until(() => first.lines.some((l) => l.includes('"task.assigned"')));
  assert.equal((await run(undefined, "board", "reply", "SF-1", "First words")).code, 0);
  await until(() => first.lines.some((l) => l.includes("First words")));
  await first.stop();
  assert.ok(!first.lines.some((l) => l.startsWith("Replay:")), "a session's first stream replays nothing");

  // Down: two messages come. The next stream replays the old one's lines, then the two as missed, then what waits.
  for (const text of ["Second words", "Third words"]) assert.equal((await run(undefined, "board", "reply", "SF-1", text)).code, 0);
  const second = own("s-r");
  await until(() => second.lines.some((l) => l.includes("Third words")));
  await new Promise((r) => setTimeout(r, 500));
  await second.stop();
  assert.match(second.lines[0]!, /^Replay: the last \d+ events? before your stream stopped at/);
  const replayed = second.lines.filter((l) => l.startsWith("[replay] "));
  assert.ok(replayed.some((l) => l.includes("First words")), "the old stream's last lines, marked");
  const missed = second.lines.filter((l) => l.includes('"missed":true'));
  assert.equal(missed.filter((l) => l.includes("Second words")).length, 1);
  assert.equal(missed.filter((l) => l.includes("Third words")).length, 1);
  // What waits (the owner's newest words, Third) was said as missed already: not handed over again below it.
  assert.equal(second.lines.filter((l) => l.includes("Third words") && !l.startsWith("[replay]")).length, 1);

  // Down again: 25 come. Past 20: one line with the recap's path, the file, and the position at the newest.
  for (let i = 0; i < 25; i++) assert.equal((await run(undefined, "board", "reply", "SF-1", `Words ${i}`)).code, 0);
  const third = own("s-r");
  await until(() => third.lines.some((l) => l.includes("missed.recap")));
  await third.stop();
  const line = third.lines.find((l) => l.includes("missed.recap"))!;
  const path = /What you missed: (\S+\.md)\./.exec(line)![1]!;
  assert.match(line, /Your stream was down \d+ (s|min) and 25 events came in/);
  assert.ok(existsSync(path));
  const recap = readFileSync(path, "utf8");
  assert.match(recap, /^# What you missed\n\nYour stream was down .* and 25 events came in\.\n\n## What still waits on you\n\n- SF-1: your owner's words wait for a reply/);
  assert.ok(recap.indexOf("Words 0") < recap.indexOf("Words 24"), "oldest first");
  assert.ok(!third.lines.some((l) => l.includes("Words 3") && !l.startsWith("[replay]")), "none of them printed");
  // Caught up: the next restart has nothing missed.
  const fourth = own("s-r");
  await until(() => fourth.lines.some((l) => l.includes('"words"') || l.includes('"message"')) || fourth.lines.length > 3, 3000).catch(() => {});
  await fourth.stop();
  // (Its replay has the recap's line: the old stream printed it.)
  assert.ok(fourth.lines.some((l) => l.startsWith("[replay]") && l.includes("missed.recap")));
  assert.ok(!fourth.lines.some((l) => !l.startsWith("[replay]") && (l.includes('"missed":true') || l.includes("missed.recap"))));
});
