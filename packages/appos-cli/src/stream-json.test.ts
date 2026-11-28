// `board stream --json` against a dev-server: a program that keeps its own position (a host writing the board's
// events into its own log) gets each event whole, once and in order, across reconnects, actor upgrades and its own
// restart from the seq it kept; the agent's own position is never read or moved.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { position } from "./config.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { stream } from "./stream.js";

let server: DevServer;
const dir = mkdtempSync(join(tmpdir(), "board-json-"));
type Line = { kind: string; board: string; seq: number; head?: number; event?: { seq: number; type: string; data: { message?: { id: string; text: string } } }; brief?: { text: string; from?: string } };

const send = async (text: string) => {
  const sent = await fetch(`${server.url}/api/board/threads/commands`, {
    method: "POST",
    headers: { authorization: "Bearer dev:ada", "content-type": "application/json" },
    body: JSON.stringify({ name: "sendMessage", args: ["INBOX", { text }] }),
  });
  assert.equal(sent.status, 200);
  return ((await sent.json()) as { message: { id: string } }).message.id;
};

/** One run of `board stream --json` as the named agent, from a seq; `stop` ends it as a kill would. */
function run(from: number | "now") {
  const lines: Line[] = [];
  const controller = new AbortController();
  const done = stream(attached({ agent: "upbot" }), { from, json: true, signal: controller.signal, write: (l) => lines.push(JSON.parse(l) as Line), retryMs: 20, maxAgeMs: 250 });
  const events = () => lines.filter((l) => l.kind === "event");
  return { lines, events, last: () => events().at(-1)?.seq ?? (lines.find((l) => l.kind === "start")?.seq as number), stop: async () => (controller.abort(), await done) };
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "BOARD_SESSION", "CLAUDECODE"]) delete process.env[name];
  server = await startDevServer();
  process.env.APPOS_CONFIG_DIR = dir;
  const io = { out: () => {}, err: () => {} };
  assert.equal(await main(["attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM"], io), 0);
  process.env.BOARD_AGENT = "upbot";
  assert.equal(await main(["agent", "register", "--named", "upbot"], io), 0);
});
after(async () => {
  delete process.env.BOARD_AGENT;
  await server.close();
});

test("--json: each event whole on its own line, once and in order across reconnects, two upgrades and a restart; the agent's position untouched", async () => {
  const kept = position("TEAM", "upbot");
  const first = run("now");
  for (let i = 0; i < 100 && !first.lines.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(first.lines[0]?.kind, "start");
  const sent: string[] = [];
  let second: ReturnType<typeof run> | undefined;
  for (let n = 0; n < 60; n++) {
    sent.push(await send(`Message ${n} ${"x".repeat(n === 7 ? 6000 : 0)}`));
    if (n === 20 || n === 40) server.upgrade();
    if (n === 30) {
      // The program restarts: it reads on from the last seq it took.
      await first.stop();
      second = run(first.last());
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  for (let i = 0; i < 300 && second!.events().at(-1)?.event?.data.message?.id !== sent.at(-1); i++) await new Promise((r) => setTimeout(r, 20));
  await second!.stop();
  const events = [...first.events(), ...second!.events()];
  assert.deepEqual(events.map((l) => l.event!.data.message!.id), sent);
  const seqs = events.map((l) => l.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  // Whole: a message longer than an agent's line keeps all its text; the agent's line rides along.
  assert.equal(events[7]!.event!.data.message!.text.length, `Message 7 `.length + 6000);
  assert.match(events[0]!.brief!.text, /Message 0/);
  assert.equal(position("TEAM", "upbot"), kept);
});

test("a dictated message is marked for the agent: dictated in the stream's brief and in board thread, its text line says so", async () => {
  const posted = await fetch(`${server.url}/api/board/commands`, {
    method: "POST",
    headers: { authorization: "Bearer dev:ada", "content-type": "application/json" },
    body: JSON.stringify({ command: "message.post", args: { task: "INBOX", text: "Book the venue for the of site", dictated: true } }),
  });
  assert.equal(posted.status, 200, await posted.clone().text());
  const id = ((await posted.json()) as { value: { id: string } }).value.id;
  const plain = await send("Typed, not spoken");
  const json = run(0);
  for (let i = 0; i < 200 && !json.events().some((l) => l.event?.data.message?.id === plain); i++) await new Promise((r) => setTimeout(r, 10));
  await json.stop();
  const of = (m: string) => json.events().find((l) => l.event?.data.message?.id === m)!;
  const spoken = of(id).brief as { text: string; dictated?: true };
  assert.equal(spoken.dictated, true);
  assert.match(spoken.text, /^Your owner ada wrote in the Inbox .*: \(dictated: a transcript of speech, words may be misheard\) Book the venue for the of site$/);
  const typed = of(plain).brief as { text: string; dictated?: true };
  assert.equal(typed.dictated, undefined);
  assert.doesNotMatch(typed.text, /dictated/);

  const out: string[] = [];
  const io = { out: (t: string) => out.push(t), err: () => {} };
  assert.equal(await main(["thread", "INBOX"], io), 0);
  const lines = out.join("\n").split("\n");
  assert.match(lines[lines.findIndex((l) => l.startsWith(id))]!, / \(dictated\):$/);
  assert.doesNotMatch(lines[lines.findIndex((l) => l.startsWith(plain))]!, /dictated/);
  out.length = 0;
  assert.equal(await main(["thread", "INBOX", "--json"], io), 0);
  const messages = (JSON.parse(out.join("")) as { messages: { id: string; dictated?: true }[] }).messages;
  assert.deepEqual([messages.find((m) => m.id === id)!.dictated, messages.find((m) => m.id === plain)!.dictated], [true, undefined]);
});

test("board ping: its row comes back on the --json stream alone; an agent's stream and board events leave it out", async () => {
  const out: string[] = [];
  const io = { out: (t: string) => out.push(t), err: () => {} };
  const json = run("now");
  for (let i = 0; i < 100 && !json.lines.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(await main(["ping", "canary-1", "--json"], io), 0);
  const ping = JSON.parse(out.join("")) as { board: string; id: string; seq: number };
  assert.deepEqual({ board: ping.board, id: ping.id }, { board: "TEAM", id: "canary-1" });
  for (let i = 0; i < 200 && !json.events().some((l) => l.seq === ping.seq); i++) await new Promise((r) => setTimeout(r, 10));
  await json.stop();
  assert.equal(json.events().find((l) => l.seq === ping.seq)?.event?.type, "lane.ping");
  // The agent's own lines: no ping, though its position moves past it.
  const shown: string[] = [];
  const agentStream = new AbortController();
  const done = stream(attached({ agent: "upbot" }), { from: ping.seq - 1, signal: agentStream.signal, write: (l) => shown.push(l), retryMs: 20, maxAgeMs: 250, beatMs: 60_000 });
  const plain = await send("After the ping");
  for (let i = 0; i < 200 && !shown.some((l) => l.includes(plain) || l.includes("After the ping")); i++) await new Promise((r) => setTimeout(r, 10));
  agentStream.abort();
  await done;
  assert.ok(shown.length > 0);
  assert.ok(shown.every((l) => !l.includes("lane.ping")), shown.join("\n"));
  out.length = 0;
  assert.equal(await main(["events", "--since", String(ping.seq - 1)], io), 0);
  const events = JSON.parse(out.join("")) as { type: string }[];
  assert.ok(events.every((e) => e.type !== "lane.ping"));
});
