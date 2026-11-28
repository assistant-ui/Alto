// An alert raised while the agent is away, against a dev-server on a test clock: the board writes the alert that opens
// the incident on the agent's lane even though nothing of the agent's is connected; the agent's stream, connecting
// later from its own position, reads it once, and nothing again after an actor upgrade and the board's alarm.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { savePosition } from "./config.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { stream } from "./stream.js";

const MIN = 60_000;
let server: DevServer;
let clock = Date.parse("2026-11-24T09:00:00Z");
const dir = mkdtempSync(join(tmpdir(), "board-away-"));

async function board(...argv: string[]) {
  process.env.BOARD_AGENT = "helper";
  const err: string[] = [];
  const code = await main(argv, { out: () => {}, err: (t) => err.push(t) });
  assert.equal(code, 0, `${argv.join(" ")}: ${err.join("\n")}`);
}

/** One run of the agent's own `board stream` (from its saved position, no --from), its lines' events. */
async function read(): Promise<{ type: string; task?: string; text: string }[]> {
  const lines: string[] = [];
  const controller = new AbortController();
  const done = stream(attached({ agent: "helper" }), { signal: controller.signal, write: (l) => lines.push(l), retryMs: 20, beatMs: 60 * MIN });
  await new Promise((r) => setTimeout(r, 400));
  controller.abort();
  await done;
  // An agent's stream prints events alone: every line is an array of them.
  return lines.flatMap((l) => JSON.parse(l) as { type: string; task?: string; text: string }[]);
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "BOARD_SESSION", "CLAUDECODE"]) delete process.env[name];
  process.env.APPOS_CONFIG_DIR = dir;
  server = await startDevServer({ now: () => clock });
  delete process.env.BOARD_AGENT;
  assert.equal(await main(["attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM"], { out: () => {}, err: () => {} }), 0);
  await board("agent", "register", "--named", "helper");
});
after(async () => {
  delete process.env.BOARD_AGENT;
  await server.close();
});

test("an incident opened while no agent is connected is read once by the agent's stream later, not again after an upgrade", async () => {
  await board("add", "Fix the login page", "--start");
  // The agent has read its lane so far, then goes away: nothing of it is connected for 10 minutes.
  savePosition("TEAM", "helper", 0);
  clock += 10 * MIN;
  await server.tick();
  // Rungs pass while it is away, and the actor is upgraded and its alarm runs: only the incident's first alert is there.
  clock += 3 * 60 * MIN;
  await server.tick();
  server.upgrade();
  clock += MIN;
  await server.tick();

  // The agent's stream connects from its position: the alert, once.
  const first = (await read()).filter((e) => e.type.startsWith("bosun."));
  assert.equal(first.length, 1, JSON.stringify(first));
  assert.match(first[0]!.text, /^Bosun on TEAM-1: helper's turn and nobody on it: no step on it \(add one\)\. \(alert 1, incident BI-1\)/);

  // Back (its stream beat): one alert covers the rungs that passed while it was away; the first is not read again.
  await server.tick();
  const next = (await read()).filter((e) => e.type.startsWith("bosun."));
  assert.equal(next.length, 1, JSON.stringify(next));
  assert.match(next[0]!.text, /\(alert 2, incident BI-1\)/);
});
