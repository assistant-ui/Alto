/**
 * The plugin's monitor starts with what already waits on the agent (AUI-451, Simon: "make the plugin emit monitor events
 * on launch for all the open tasks ... that shouldn't be a thing that the agents have to do manually"): a task on its
 * turn, an answer that came in and isn't handled, its owner's words with no reply on a task or in a session. Each is an
 * event as the live ones are, before them, once a session: a stream that starts again in the same session brings none,
 * and what its replay from its place brings is never said twice. With nothing waiting it says nothing.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";

/** The CLI as the plugin's monitor runs it. */
const BIN = fileURLToPath(new URL("../bin/board.js", import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let server: DevServer;

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION", "CLAUDE_PID", "BOARD_STREAM_GRACE_S"]) delete process.env[name];
});
after(() => server?.close());

/** A machine with a board of its own attached (and the workspace, with its sessions, when asked). */
async function machine(workspace = false) {
  await server?.close();
  server = await startDevServer();
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-launch-events-"));
  await board(undefined, "attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM");
  if (workspace) await board(undefined, "workspace", "attach", `${server.url}/inbox`, "--dev-user", "ada");
}

/** Ada in person (the Board page), or one of her agent's sessions. */
async function board(session: string | undefined, ...argv: string[]) {
  if (session) process.env.BOARD_SESSION = session;
  else delete process.env.BOARD_SESSION;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  delete process.env.BOARD_SESSION;
  assert.equal(code, 0, `${argv.join(" ")}: ${err.join("\n")}`);
  return out.join("\n");
}

/** A session starts: the plugin's SessionStart hook registers it (as nom, a named agent, or as itself). */
const sessionStart = (session: string, named?: string) => hook("SessionStart", { session_id: session, cwd: "/work/repo", source: "startup" }, { harness: "claude-code", env: named ? { BOARD_AGENT: named } : {} });

type Event = { seq: number; type: string; board: string; task?: string; text: string; next?: string };
/** The session's `board stream`, a process of its own as Claude Code runs the monitor (start lines say a lane is followed). */
function monitor(session: string) {
  const child = spawn(process.execPath, [BIN, "stream"], { env: { ...process.env, CLAUDE_CODE_SESSION_ID: session, BOARD_STREAM_STARTS: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d: Buffer) => (out += d.toString()));
  const lines = () => out.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind?: string; board: string } | Event[]);
  return {
    started: (lane: string) => lines().some((l) => !Array.isArray(l) && l.kind === "start" && l.board === lane),
    events: () => lines().flatMap((l) => (Array.isArray(l) ? l : [])),
    stop: () => new Promise<void>((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : (child.once("exit", () => resolve()), child.kill("SIGTERM")))),
  };
}
async function until(what: () => boolean, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end && !what(); ) await sleep(50);
  return what();
}
const said = (events: Event[]) => events.map((e) => `${e.type} ${e.task ?? ""}: ${e.text}`);

test("the monitor starts with what waits on the agent, then the live events; once a session, never twice", async (t) => {
  await machine();
  // nom's first session takes four tasks: two its turn, two waiting on Ada.
  await sessionStart("s-nom-1", "nom");
  await board("s-nom-1", "add", "Fix the login redirect", "--start");
  await board("s-nom-1", "step", "add", "TEAM-1", "Reproduce the bug");
  await board("s-nom-1", "add", "Write the release notes", "--start");
  await board("s-nom-1", "step", "add", "TEAM-2", "--type", "user.ask", "Ship on Monday?");
  await board("s-nom-1", "add", "Answer the support ticket", "--start");
  await board("s-nom-1", "step", "add", "TEAM-3", "--type", "user.ask", "Refund or credit?");
  await board("s-nom-1", "add", "Update the pricing page", "--start");
  await board("s-nom-1", "step", "add", "TEAM-4", "Swap the screenshots");

  // Its monitor starts with the two that are its turn, as the event a task handed to it is.
  const first = monitor("s-nom-1");
  t.after(first.stop);
  assert.ok(await until(() => first.events().length === 2), JSON.stringify(first.events()));
  assert.deepEqual(said(first.events()), ["task.assigned TEAM-1: TEAM-1 is yours to work now: Fix the login redirect.", "task.assigned TEAM-4: TEAM-4 is yours to work now: Update the pricing page."]);
  assert.deepEqual(first.events().map((e) => e.next), ["board show TEAM-1", "board show TEAM-4"]);
  // Then what comes, live.
  await board(undefined, "step", "answer", "TEAM-3", "1", "Credit");
  await board(undefined, "reply", "TEAM-1", "Use the staging URL");
  assert.ok(await until(() => first.events().length === 4), JSON.stringify(first.events()));
  assert.deepEqual(said(first.events()).slice(2), ["step.outcome TEAM-3: Your owner answered TEAM-3 step 1 “Refund or credit?”: Credit", "message TEAM-1: Your owner ada wrote on TEAM-1: Use the staging URL"]);
  await first.stop();

  // The monitor starts again in the same session: nothing again, and it goes on from its place.
  const again = monitor("s-nom-1");
  t.after(again.stop);
  assert.ok(await until(() => again.started("TEAM")));
  await board(undefined, "reply", "TEAM-4", "Ship it today");
  assert.ok(await until(() => again.events().length > 0));
  await sleep(400);
  assert.deepEqual(said(again.events()), ["message TEAM-4: Your owner ada wrote on TEAM-4: Ship it today"]);
  await again.stop();

  // nom's next session: what came in while none ran is replayed from its place, and its start brings the rest that
  // waits on it, each once (Ada's words on TEAM-2 come in the replay, not again among them).
  await hook("SessionEnd", { session_id: "s-nom-1" });
  await board(undefined, "reply", "TEAM-2", "Monday works");
  await sessionStart("s-nom-2", "nom");
  const next = monitor("s-nom-2");
  t.after(next.stop);
  assert.ok(await until(() => next.events().length >= 4), JSON.stringify(next.events()));
  await sleep(400);
  assert.deepEqual(said(next.events()), [
    "message TEAM-1: Your owner ada wrote on TEAM-1: Use the staging URL",
    "step.outcome TEAM-3: Your owner answered TEAM-3 step 1 “Refund or credit?”: Credit",
    "message TEAM-4: Your owner ada wrote on TEAM-4: Ship it today",
    "message TEAM-2: Your owner ada wrote on TEAM-2: Monday works",
  ]);
  assert.match(next.events()[1]!.next ?? "", /^act on it, then board step done TEAM-3 1 --result/);
  // Once its owner's words have an answer and the outcome is handled, the next session's start has none of them.
  await board("s-nom-2", "reply", "TEAM-1", "On it");
  await board("s-nom-2", "reply", "TEAM-2", "Thanks");
  await board("s-nom-2", "reply", "TEAM-4", "Shipping");
  await board("s-nom-2", "step", "done", "TEAM-3", "1", "--result", "Credited the account");
  await next.stop();
  await sessionStart("s-nom-3", "nom");
  const third = monitor("s-nom-3");
  t.after(third.stop);
  assert.ok(await until(() => third.events().length >= 3), JSON.stringify(third.events()));
  await sleep(400);
  assert.deepEqual(said(third.events()), ["task.assigned TEAM-1: TEAM-1 is yours to work now: Fix the login redirect.", "task.assigned TEAM-3: TEAM-3 is yours to work now: Answer the support ticket.", "task.assigned TEAM-4: TEAM-4 is yours to work now: Update the pricing page."]);
});

test("nothing waiting: the monitor's start says nothing", async (t) => {
  await machine(true);
  await sessionStart("s-quiet");
  const stream = monitor("s-quiet");
  t.after(stream.stop);
  assert.ok(await until(() => stream.started("TEAM") && stream.started("INBOX")));
  await sleep(600);
  assert.deepEqual(stream.events(), []);
});

test("its owner's words with no answer in an open session come at the start, once", async (t) => {
  await machine(true);
  await sessionStart("s-nom-1", "nom");
  const first = monitor("s-nom-1");
  t.after(first.stop);
  assert.ok(await until(() => first.started("INBOX")));
  await board(undefined, "session", "start", "Pricing");
  await board(undefined, "session", "say", "what should the Pro plan cost?");
  assert.ok(await until(() => first.events().some((e) => e.type === "session.message")));
  await first.stop();
  // A new session of nom's hears them as it did then: its owner is still waiting for an answer.
  await sessionStart("s-nom-2", "nom");
  const next = monitor("s-nom-2");
  t.after(next.stop);
  assert.ok(await until(() => next.events().length > 0));
  await sleep(400);
  assert.deepEqual(
    next.events().map((e) => `${e.type}: ${e.text}`),
    ["session.message: Your owner wrote in their session thread: what should the Pro plan cost?"],
  );
  // Answered, it waits on nobody.
  await board("s-nom-2", "session", "say", "$20 a month, with a yearly discount.");
  await next.stop();
  await sessionStart("s-nom-3", "nom");
  const third = monitor("s-nom-3");
  t.after(third.stop);
  assert.ok(await until(() => third.started("TEAM") && third.started("INBOX")));
  await sleep(600);
  assert.deepEqual(third.events(), []);
});

test("at most 20 at the start, then one line for the rest", async (t) => {
  await machine();
  await sessionStart("s-many", "nom");
  for (let i = 1; i <= 23; i++) await board("s-many", "add", `Fix bug ${i}`, "--start");
  await sessionStart("s-many-2", "nom");
  const stream = monitor("s-many-2");
  t.after(stream.stop);
  assert.ok(await until(() => stream.events().length >= 21), String(stream.events().length));
  await sleep(400);
  const events = stream.events();
  assert.equal(events.length, 21);
  assert.deepEqual(events.slice(0, 20).map((e) => e.task), Array.from({ length: 20 }, (_, i) => `TEAM-${i + 1}`));
  assert.deepEqual(events[20], { seq: events[20]!.seq, board: "TEAM", type: "open.more", text: "3 more waiting on you on TEAM.", next: "board tasks" });
});
