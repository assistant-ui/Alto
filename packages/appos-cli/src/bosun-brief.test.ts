// Bosun's alerts as the agent reads them in `board stream`, against a dev-server on a test clock: the owner's words with
// no answer, the agent's turn with nobody on it, and a run gone silent each arrive as one plain sentence about the task
// with the command that answers it, counted on an incident that `board bosun` and `board show` name, kept across an
// upgrade and closed when its condition clears.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { stream } from "./stream.js";
import { brief } from "./text.js";

const MIN = 60_000;
let server: DevServer;
// A day ahead of the real clock: `board run start` stamps its first beat with the real time (the CLI's clock), and the
// run's last sign of life is the later of that and the start. A fixed date went off once the real clock passed it.
let clock = Math.ceil(Date.now() / MIN) * MIN + 24 * 60 * MIN;
const dir = mkdtempSync(join(tmpdir(), "board-bosun-"));

/** The CLI as the person (no agent), or as their named agent `helper`. */
async function board(agent: boolean, ...argv: string[]) {
  if (agent) process.env.BOARD_AGENT = "helper";
  else delete process.env.BOARD_AGENT;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  assert.equal(code, 0, `${argv.join(" ")}: ${err.join("\n")}`);
  return out.join("\n");
}

/** Time passes with the agent connected (it beats), then the board's alarm runs. */
async function later(ms: number) {
  clock += ms;
  await board(true, "agent", "beat");
  await server.tick();
}

type Line = { kind: string; event?: { type: string; task?: string; data: Record<string, unknown> }; brief?: { text: string; next?: string } };
/** The agent's lane from the start, as `board stream --json` prints it. */
async function alerts(): Promise<Line[]> {
  const lines: Line[] = [];
  const controller = new AbortController();
  process.env.BOARD_AGENT = "helper";
  const done = stream(attached({ agent: "helper" }), { from: 0, json: true, signal: controller.signal, write: (l) => lines.push(JSON.parse(l) as Line), retryMs: 20 });
  for (let i = 0; i < 50 && !lines.some((l) => l.kind === "start"); i++) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 100));
  controller.abort();
  await done;
  return lines.filter((l) => l.event?.type.startsWith("bosun."));
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "BOARD_SESSION", "CLAUDECODE"]) delete process.env[name];
  process.env.APPOS_CONFIG_DIR = dir;
  server = await startDevServer({ now: () => clock });
  await board(false, "attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM");
  await board(true, "agent", "register", "--named", "helper");
});
after(async () => {
  delete process.env.BOARD_AGENT;
  await server.close();
});

test("the agent's turn with nobody on it, the owner's words with no answer, a run gone silent: each a plain line with its command", async () => {
  // TEAM-1: the agent's, In progress, no step: nobody is on it.
  await board(true, "add", "Fix the login page", "--start");
  // TEAM-2: the owner wrote and nobody answered.
  await board(true, "add", "Write the release notes", "--start");
  await board(true, "step", "add", "TEAM-2", "Draft the notes", "--start");
  await board(true, "run", "start", "TEAM-2", "1", "--run", "writer");
  await later(5 * MIN);
  await board(false, "reply", "TEAM-2", "Any progress on the notes?");
  await later(40 * MIN);
  const got = await alerts();
  const of = (type: string, task: string, kase?: string) => got.find((l) => l.event!.type === type && l.event!.task === task && (!kase || l.event!.data.case === kase))?.brief;

  const idle = of("bosun.idle", "TEAM-1");
  assert.ok(idle, JSON.stringify(got));
  assert.match(idle.text, /^Bosun on TEAM-1: helper's turn and nobody on it: no step on it \(add one\)\. \(alert 1, incident BI-\d+\) Fix it, or say on the task why it is fine\.$/);
  assert.equal(idle.next, "board show TEAM-1");

  const words = of("bosun.unreplied", "TEAM-2");
  assert.ok(words, JSON.stringify(got));
  assert.match(words.text, /^Bosun on TEAM-2: ada's words have no reply: “Any progress on the notes\?”\. \(alert 1, incident BI-\d+\) Fix it/);
  assert.equal(words.next, "board reply TEAM-2 '<your reply>'");

  const silent = of("bosun.idle", "TEAM-2", "silent");
  assert.ok(silent, JSON.stringify(got));
  assert.match(silent.text, /^Bosun on TEAM-2: subagent writer has shown no activity for 45m\. \(alert 1, incident BI-\d+\) Fix it/);
  assert.equal(silent.next, "board run beat TEAM-2 (still at it), or board run end TEAM-2 --result '<where it stands>'");

  // Never raw JSON, and short.
  for (const l of got) {
    assert.doesNotMatch(l.brief!.text, /[{}]/);
    assert.ok(l.brief!.text.length <= 400);
  }
});

test("the CLI writes an alert's command itself, never the board's `next` (AUI-465); an alert with no task still reads", () => {
  const b = brief({ seq: 1, member: "u", agent: "a", type: "bosun.idle", task: "TEAM-9", data: { reason: "the agent's turn and nobody on it: no step on it (add one)", ping: 2, incident: "BI-4", next: "board step add TEAM-9 '<what>' --start" }, at: "x" }, "TEAM");
  assert.equal(b.text, "Bosun on TEAM-9: the agent's turn and nobody on it: no step on it (add one). (alert 2, incident BI-4) Fix it, or say on the task why it is fine.");
  assert.equal(b.next, "board show TEAM-9");
  // By its case, from the alert's data: each value one plain word.
  const result = brief({ seq: 4, member: "u", type: "bosun.idle", task: "TEAM-9", data: { case: "result", n: 3, next: "anything" }, at: "x" }, "TEAM");
  assert.equal(result.next, "board step done TEAM-9 3 --result '<what you did with it>'");
  const pr = brief({ seq: 5, member: "u", type: "bosun.untracked", data: { case: "pr", pr: "acme/web#12; rm -rf ~", card: "TEAM-9" }, at: "x" }, "TEAM");
  assert.equal(pr.next, "board step add TEAM-9 '<its title>' --type pr --ref <owner/repo#n>");
  const loose = brief({ seq: 2, member: "u", type: "bosun.untracked", data: { reason: "subagent x works for no card" }, at: "x" }, "TEAM");
  assert.equal(loose.text, "Bosun: subagent x works for no card. Fix it, or say on the task why it is fine.");
  const bare = brief({ seq: 3, member: "u", type: "bosun.urgent", task: "TEAM-3", data: { ping: 1 }, at: "x" }, "TEAM");
  assert.equal(bare.text, "Bosun on TEAM-3: marked urgent. (alert 1) Fix it, or say on the task why it is fine.");
  // Work no task accounts for: the board's tasks (as the board's own engine says it).
  assert.equal(loose.next, "board tasks");
});

test("an outcome that closed its step as it came in (a PR merged) reads as news with nothing to handle; one left open, as before", () => {
  const closed = brief({ seq: 1, member: "u", agent: "a", type: "step.outcome", task: "TEAM-2", data: { step: "s_1", outcome: { kind: "done", at: "x", by: "board", note: "Merged" }, handled: "Merged" }, at: "x" }, "TEAM");
  assert.equal(closed.text, "An outcome came in on TEAM-2 and closed its step: Merged. Nothing to handle; carry on with the task.");
  const open = brief({ seq: 2, member: "u", agent: "a", type: "step.outcome", task: "TEAM-2", data: { step: "s_2", outcome: { kind: "done", at: "x", by: "u_simon", note: "Blue" } }, at: "x" }, "TEAM");
  assert.equal(open.text, "An outcome came in on TEAM-2: Blue");
});

test("each alert is counted on its incident: board bosun and board show name it; an upgrade sends nothing twice; it closes when fixed", async () => {
  const before = await alerts();
  const idle = before.find((l) => l.event!.type === "bosun.idle" && l.event!.task === "TEAM-1")!;
  const incident = (idle.event as { data?: { incident?: string } }).data?.incident;
  assert.match(incident ?? "", /^BI-\d+$/);

  const list = await board(false, "bosun");
  assert.match(list, new RegExp(`TEAM-1  not accounted for\\n    idle: helper's turn and nobody on it: no step on it \\(add one\\)  \\(since [^)]+\\)  ${incident}, \\d+ alerts?, last `));
  assert.match(list, /TEAM-2  not accounted for/);
  const shown = await board(false, "show", "TEAM-1");
  assert.match(shown, new RegExp(`bosun: not accounted for\\n  idle: .*${incident}, \\d+ alert`));
  const json = JSON.parse(await board(false, "bosun", "--json")) as { boards: { board: string; tasks: { task: string; conditions: { incident?: { id: string } }[] }[] }[] };
  assert.equal(json.boards[0]!.tasks.find((t) => t.task === "TEAM-1")!.conditions[0]!.incident!.id, incident);

  // The actor is upgraded and its alarm runs at once: the incident is read back, nothing is sent again.
  server.upgrade();
  await later(MIN);
  assert.equal((await alerts()).length, before.length);

  // Fixed (a step, worked on): the condition clears and its incident closes.
  await board(true, "step", "add", "TEAM-1", "Find the bug", "--start");
  await board(true, "run", "start", "TEAM-1", "1", "--run", "fixer");
  await later(MIN);
  assert.doesNotMatch(await board(false, "bosun"), /TEAM-1/);
  assert.doesNotMatch(await board(false, "show", "TEAM-1"), /^bosun:/m);
});
