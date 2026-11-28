/**
 * `board move <KEY> --to <PREFIX>` (and `board transfer`, the same): a task moves to another attached board, two boards
 * on this machine. It ends there only: its steps (each with its age), log and conversation (every message, its files
 * copied), its project; here its key points to the new one. The owner's own agent moves the owner's task itself, while
 * they let it; any other agent asks its person instead, once; a live run holds
 * the move back before anything is copied; a voice recording never goes to a board others are on; a step whose PR
 * merged or closed already arrives closed; the same command again makes nothing twice.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { boardFor } from "./boards.js";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { setPrReader, type PrState } from "./settled.js";

// GitHub as these tests have it: only the PRs named here have a state; nothing reads the network.
const PRS: Record<string, PrState> = { "acme/app#9": "merged", "acme/app#10": "closed", "acme/app#11": "open" };
setPrReader(async (ref) => PRS[ref]);

let one: DevServer;
let two: DevServer;
const dirs = { ada: mkdtempSync(join(tmpdir(), "board-move-ada-")), ben: mkdtempSync(join(tmpdir(), "board-move-ben-")) };

async function board(who: keyof typeof dirs, agent: string | undefined, ...argv: string[]) {
  process.env.APPOS_CONFIG_DIR = dirs[who];
  if (agent) process.env.BOARD_AGENT = agent;
  else delete process.env.BOARD_AGENT;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
const json = async <T>(who: keyof typeof dirs, ...argv: string[]) => {
  const r = await board(who, undefined, ...argv, "--json");
  assert.equal(r.code, 0, r.err);
  return JSON.parse(r.out) as T;
};
type Shown = { task: { key: string; title: string; description: string; phase: string; project?: string; steps: { id: string; type: string; state: string; createdAt: string; ending?: { kind: string; reason?: string }; data: Record<string, unknown> }[] }; log: { type: string; by: unknown; at: string; data: Record<string, unknown> }[] };
type Said = { messages: { id: string; kind: string; text: string; by: { member?: string; agent?: string }; replyTo?: string; dictated?: true; attachments?: { id: string; name: string }[] }[] };

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION"]) delete process.env[name];
  one = await startDevServer();
  two = await startDevServer();
  assert.equal((await board("ada", undefined, "attach", one.url, "--dev-user", "ada", "--name", "Home", "--prefix", "HOME")).code, 0);
  assert.equal((await board("ada", undefined, "attach", two.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
  assert.equal((await board("ada", "nom", "agent", "register", "--named", "nom", "--board", "HOME")).code, 0);
  assert.equal((await board("ada", "nom", "agent", "register", "--named", "nom", "--board", "TEAM")).code, 0);
});
after(() => {
  one.close();
  two.close();
});

/** Ada's "My agent can change settings for me" (Settings) on HOME, set in person: off, nom asks her; on (the default), it moves. */
async function letAgent(on: boolean) {
  process.env.APPOS_CONFIG_DIR = dirs.ada;
  delete process.env.BOARD_AGENT;
  await boardFor({ board: "HOME" }, {}).client.command("settings.update", { patch: { agentForOwner: on ? null : false } });
}

test("a task moves whole: it is on the other board only, and its old key points there; again makes nothing twice", async () => {
  assert.equal((await board("ada", undefined, "add", "Plan the offsite", "--start", "--description", "Two days in May", "--board", "HOME")).code, 0);
  assert.equal((await board("ada", "nom", "step", "add", "HOME-1", "Find three venues", "--type", "agent.run")).code, 0);
  assert.equal((await board("ada", "nom", "step", "add", "HOME-1", "Which dates suit you?", "--type", "user.ask")).code, 0);
  const mine = await json<{ id: string }>("ada", "reply", "HOME-1", "Budget is 5k");
  const r = await board("ada", "nom", "reply", "HOME-1", "I'll look for venues", "--json");
  assert.equal(r.code, 0, r.err);
  const theirs = JSON.parse(r.out) as { id: string };
  const was = await json<Shown>("ada", "show", "HOME-1");

  const moved = await board("ada", undefined, "move", "HOME-1", "--to", "TEAM");
  assert.equal(moved.code, 0, moved.err);
  assert.match(moved.out, /^Moved HOME-1 to TEAM-1 on TEAM: 2 steps, 2 messages\. HOME-1 points there now\.$/);

  const there = await json<Shown>("ada", "show", "TEAM-1");
  assert.deepEqual([there.task.title, there.task.description, there.task.phase], ["Plan the offsite", "Two days in May", "in_progress"]);
  assert.deepEqual(there.task.steps, was.task.steps, "every step as it was: id, state, age");
  assert.deepEqual(there.log.slice(0, was.log.length).map((e) => [e.type, e.by, e.at]), was.log.map((e) => [e.type, e.by, e.at]), "its log as it was");
  assert.ok(there.log.some((e) => e.type === "note" && e.data.body === "Moved here from Home (HOME-1)."));
  const thread = await json<Said>("ada", "thread", "TEAM-1");
  assert.deepEqual(thread.messages.map((m) => [m.id, m.text, m.by.agent]), [[mine.id, "Budget is 5k", undefined], [theirs.id, "I'll look for venues", "nom"]]);

  // Here: gone from the list; its key says where it went.
  assert.doesNotMatch(JSON.stringify(await json<{ tasks: unknown[] }>("ada", "tasks", "--board", "HOME")), /Plan the offsite/);
  const shown = await board("ada", undefined, "show", "HOME-1");
  assert.notEqual(shown.code, 0);
  assert.match(shown.err, /HOME-1 moved to TEAM-1 \(Team\)/);

  const again = await board("ada", undefined, "transfer", "HOME-1", "--to", "TEAM");
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /HOME-1 moved to TEAM-1 on TEAM already/);
  assert.equal(JSON.stringify(await json<{ tasks: unknown[] }>("ada", "tasks", "--board", "TEAM")).match(/Plan the offsite/g)?.length, 1, "no second task");
});

test("the owner's own agent moves the owner's task itself; the board's log says it did, for her", async () => {
  const made = await json<{ task: { key: string } }>("ada", "add", "Send the invites", "--start", "--board", "HOME");
  const key = made.task.key;
  const moved = await board("ada", "nom", "move", key, "--to", "TEAM");
  assert.equal(moved.code, 0, moved.err);
  assert.match(moved.out, new RegExp(`^Moved ${key} to TEAM-\\d+ on TEAM`));
  const log = await board("ada", undefined, "log", "--board", "HOME");
  assert.match(log.out, new RegExp(`ada's agent nom: moved ${key} to TEAM-\\d+ \\(Team\\)`));
});

test("an agent asks its person once; their move closes the ask; the same board or no --to is refused", async (t) => {
  await letAgent(false);
  t.after(() => letAgent(true));
  const made = await json<{ task: { key: string } }>("ada", "add", "Order the banners", "--start", "--board", "HOME");
  const key = made.task.key;
  assert.match((await board("ada", undefined, "transfer", key)).err, /--to <PREFIX>/);
  assert.match((await board("ada", undefined, "move", key, "--to", "HOME")).err, /on HOME already/);
  const asked = await board("ada", "nom", "move", key, "--to", "TEAM");
  assert.equal(asked.code, 0, asked.err);
  assert.match(asked.out, /^Asked ada to move .* to Team \(step 1\)\. It moves once they tap Move on it/);
  const again = await board("ada", "nom", "move", key, "--to", "TEAM");
  assert.match(again.out, /was asked already \(step 1\)/);
  const ask = (await json<Shown>("ada", "show", key)).task.steps[0]!;
  assert.deepEqual([ask.type, ask.state, ask.data.question, ask.data.ref], ["user.ask", "open", "Move to Team?", "move:TEAM"]);
  assert.match((await board("ada", "nom", "show", key)).out, /HOME|Order the banners/, "the task is still here");

  const moved = await json<{ to: string }>("ada", "move", key, "--to", "TEAM");
  const step = (await json<Shown>("ada", "show", moved.to)).task.steps[0]!;
  assert.deepEqual([step.state, step.ending?.kind, step.ending?.reason], ["closed", "done", `Moved here from ${key}`]);
});

test("a Backlog task keeps its phase and its project by path (a project of that name there is reused)", async () => {
  const home = boardFor({ board: "HOME" }, {});
  const customers = (await home.client.command<{ id: string }>("project.add", { name: "Customers" })).value.id;
  const athena = (await home.client.command<{ id: string }>("project.add", { name: "Athena", parent: customers })).value.id;
  const team = boardFor({ board: "TEAM" }, {});
  const existing = (await team.client.command<{ id: string }>("project.add", { name: "customers" })).value.id;
  const filed = await json<{ task: { key: string } }>("ada", "add", "Ask Athena about the renewal", "--backlog", "--board", "HOME");
  const key = filed.task.key;
  await home.client.command("project.assign", { tasks: [key], project: athena });

  const out = await json<{ to: string; project: string }>("ada", "move", key, "--to", "TEAM");
  assert.equal(out.project, "Customers/Athena");
  const there = await json<Shown>("ada", "show", out.to);
  assert.equal(there.task.phase, "backlog");
  const projects = (await team.client.document()).projects;
  const sub = projects.find((p) => p.id === there.task.project);
  assert.deepEqual([sub?.name, sub?.parent], ["Athena", existing], "the project is the path's, its existing parent reused");
  assert.equal(projects.filter((p) => p.name.toLowerCase() === "customers").length, 1);
});

test("a step whose run is live holds the move back, before anything is copied", async () => {
  const made = await json<{ task: { key: string } }>("ada", "add", "Write the invite", "--start", "--board", "HOME");
  const key = made.task.key;
  assert.equal((await board("ada", "nom", "step", "add", key, "Draft it", "--type", "agent.run", "--start")).code, 0);
  assert.equal((await board("ada", "nom", "run", "start", key, "--run", "writer-1")).code, 0);
  const before = JSON.stringify(await json<{ tasks: unknown[] }>("ada", "tasks", "--board", "TEAM"));
  for (const agent of ["nom", undefined]) {
    const r = await board("ada", agent, "move", key, "--to", "TEAM");
    assert.notEqual(r.code, 0);
    assert.match(r.err, /step 1 “Draft it” is running \(writer-1\).*board run end .* --run writer-1/);
  }
  assert.equal(JSON.stringify(await json<{ tasks: unknown[] }>("ada", "tasks", "--board", "TEAM")), before, "nothing made there");
  assert.equal((await board("ada", "nom", "run", "end", key, "--run", "writer-1", "--result", "Half done")).code, 0);
  assert.equal((await board("ada", undefined, "move", key, "--to", "TEAM")).code, 0);
});

/** A voice note on the owner's own board: its transcript, dictated, with its recording (and a picture) attached. */
async function voiceNote(key: string, text: string) {
  const home = boardFor({ board: "HOME" }, {});
  const audio = await home.client.upload("Pebble note 2026-11-24-180224.m4a", M4A);
  const image = await home.client.upload("shot.png", PNG);
  const { value } = await home.client.command<{ id: string }>("message.post", { task: key, text, dictated: true, attachments: [audio.id, image.id] });
  return { id: value.id, audio: audio.id };
}
const M4A = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

test("a voice note goes whole to a board only its owner is on", async () => {
  const made = await json<{ task: { key: string } }>("ada", "add", "Note to self", "--start", "--board", "HOME");
  const note = await voiceNote(made.task.key, "Remember the milk");
  const out = await json<{ to: string; files: number; kept?: number }>("ada", "move", made.task.key, "--to", "TEAM");
  assert.deepEqual([out.files, out.kept], [2, undefined]);
  const copy = (await json<Said>("ada", "thread", out.to)).messages.find((m) => m.id === note.id)!;
  assert.deepEqual(copy.attachments?.map((a) => a.name), ["Pebble note 2026-11-24-180224.m4a", "shot.png"]);
});

test("each step keeps its age; a step whose PR merged or closed already arrives closed (AUI-118)", async () => {
  const made = await json<{ task: { key: string } }>("ada", "add", "Ship the importer", "--start", "--board", "HOME");
  const key = made.task.key;
  for (const argv of [
    ["Review https://github.com/acme/app/pull/9", "--type", "user.ask"],
    ["How should acme/app#10 land?", "--type", "user.ask"],
    ["Review acme/app#11", "--type", "user.ask"],
    ["Fix the importer", "--type", "pr", "--ref", "acme/app#9"],
    ["Write the release note", "--type", "agent.run"],
  ])
    assert.equal((await board("ada", "nom", "step", "add", key, ...argv)).code, 0);
  const was = await json<Shown>("ada", "show", key);
  await new Promise((r) => setTimeout(r, 20));

  const out = await json<{ to: string; settled: string[] }>("ada", "move", key, "--to", "TEAM");
  assert.deepEqual(out.settled, ["step 1 arrived closed: acme/app#9 merged", "step 2 arrived closed: acme/app#10 was closed unmerged", "step 4 arrived closed: acme/app#9 merged"]);
  const there = await json<Shown>("ada", "show", out.to);
  assert.deepEqual(there.task.steps.map((s) => s.createdAt), was.task.steps.map((s) => s.createdAt), "each keeps its age");
  assert.deepEqual(
    there.task.steps.map((s) => [s.state, s.ending?.reason]),
    [
      ["closed", "Settled before the move: acme/app#9 merged"],
      ["closed", "Settled before the move: acme/app#10 was closed unmerged"],
      ["open", undefined],
      ["closed", "Settled before the move: acme/app#9 merged"],
      ["open", undefined],
    ],
  );
});

test("to a board others are on, a voice note goes as its words only: its recording stays here, kept with the forward", async () => {
  // Ben joins the team board: it's shared from now on.
  assert.equal((await board("ben", undefined, "attach", two.url, "--dev-user", "ben")).code, 0);
  const made = await json<{ task: { key: string } }>("ada", "add", "Plan the release", "--start", "--board", "HOME");
  const key = made.task.key;
  const note = await voiceNote(key, "Ship it on Monday");
  const silent = await voiceNote(key, "");

  const r = await board("ada", undefined, "move", key, "--to", "TEAM", "--json");
  assert.equal(r.code, 0, r.err);
  const out = JSON.parse(r.out) as { to: string; files: number; kept?: number };
  assert.deepEqual([out.files, out.kept], [2, 2], "the pictures go, the recordings stay");

  const said = (await json<Said>("ada", "thread", out.to)).messages;
  const copy = said.find((m) => m.id === note.id)!;
  assert.deepEqual([copy.text, copy.dictated, copy.attachments?.map((a) => a.name)], ["Ship it on Monday", true, ["shot.png"]]);
  assert.equal(said.find((m) => m.id === silent.id)!.text, "(A voice note with no transcript. The recording stays with its author.)");
  // Here: the recording still opens, by its id.
  const home = boardFor({ board: "HOME" }, {});
  assert.deepEqual((await home.client.attachment(note.audio)).bytes, M4A);
});

test("several at once: an agent asks once, naming them all; a person moves each, one held back is reported and the rest still move; again moves what's left", async (t) => {
  await letAgent(false);
  t.after(() => letAgent(true));
  const keys: string[] = [];
  for (const title of ["Book the hall", "Order the badges", "Print the schedule"]) keys.push((await json<{ task: { key: string } }>("ada", "add", title, "--start", "--board", "HOME")).task.key);
  const [a, b, c] = keys as [string, string, string];
  assert.equal((await board("ada", "nom", "step", "add", b, "Design them", "--type", "agent.run", "--start")).code, 0);
  assert.equal((await board("ada", "nom", "run", "start", b, "--run", "designer-1")).code, 0);

  const asked = await board("ada", "nom", "move", a, b, c, "--to", "TEAM");
  assert.equal(asked.code, 0, asked.err);
  assert.match(asked.out, new RegExp(`^Asked ada once to move 2 tasks to Team \\(${a} step 1\\)`));
  assert.match(asked.out, new RegExp(`Left out, held back: ${b}: .*is running \\(designer-1\\)`));
  const ask = (await json<Shown>("ada", "show", a)).task.steps[0]!;
  assert.equal(ask.data.ref, `move:TEAM:${a.split("-")[1]},${c.split("-")[1]}`);
  assert.match(String(ask.data.question), /^Move 2 cards to Team/);
  assert.match(String(ask.data.detail), /- Book the hall\n- Print the schedule/);
  assert.match((await board("ada", "nom", "move", a, b, c, "--to", "TEAM")).out, /was asked already/);
  assert.equal((await json<Shown>("ada", "show", c)).task.steps.length, 0, "one ask, on one card");

  const first = await board("ada", undefined, "move", a, b, c, "--to", "TEAM", "--json");
  assert.equal(first.code, 1);
  const out = JSON.parse(first.out) as { moved: { from: string; to: string }[]; failed: { key: string; why: string }[] };
  assert.deepEqual(out.moved.map((m) => m.from), [a, c]);
  assert.deepEqual(out.failed.map((f) => f.key), [b]);
  const there = await json<Shown>("ada", "show", out.moved[0]!.to);
  assert.deepEqual([there.task.steps[0]!.state, there.task.steps[0]!.ending?.kind], ["closed", "done"], "the ask arrived closed with its card");

  assert.equal((await board("ada", "nom", "run", "end", b, "--run", "designer-1", "--result", "Done")).code, 0);
  const again = await board("ada", undefined, "move", a, b, c, "--to", "TEAM");
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /^Moved 3 of 3 to TEAM/);
  const teamTasks = JSON.stringify(await json<unknown>("ada", "tasks", "--board", "TEAM"));
  assert.equal(teamTasks.match(/"title":"Book the hall"/g)?.length, 1, "nothing twice");
});
