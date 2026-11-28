// A board refuses this CLI only when it speaks an older CLI contract: 426 update-required (apps/board/src/actor/
// client-gate.ts). The CLI prints one line (what the board needs, the command that updates it) and exits 3; `board
// stream` says so once, waits for the CLI on disk to speak the contract, and ends with "restart" (the command then runs
// again as the new CLI). A board built beside a newer CLI of the same contract refuses nothing: the CLI says once a day,
// in one quiet line on stderr, that a newer one is out, and goes on.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { startDevServer, type DevServer, type DevServerOptions } from "./dev/server.js";
import { CLI_CONTRACT } from "./protocol.js";
import { stream } from "./stream.js";
import { CLI_STAMP, CLI_VERSION, NUDGE_EVERY_MS, behind, contractOnDisk, newerVersion, parseLatest, waitForUpdate } from "./update.js";

let server: DevServer;
const floor: NonNullable<DevServerOptions["floor"]> = { contract: CLI_CONTRACT };
const dir = mkdtempSync(join(tmpdir(), "board-update-"));
const NUDGE = /^board: a newer board CLI is out; this one still works\. Update it: git -C \S+ pull && \S+\/packages\/cli\/scripts\/install\.sh$/;
// The first one a checkout says ever: why it doesn't update itself (self-update.ts installs only npm's global install).
const FIRST_NUDGE = /^board: a newer board CLI is out; this one still works\. It runs from a checkout \(\S+\), which doesn't update itself\. Update it: git -C \S+ pull && \S+\/packages\/cli\/scripts\/install\.sh$/;

async function board(...argv: string[]) {
  process.env.APPOS_CONFIG_DIR = dir;
  delete process.env.BOARD_SESSION;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE"]) delete process.env[name];
  server = await startDevServer({ floor });
  const attachedOk = await board("attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM");
  assert.equal(attachedOk.code, 0, attachedOk.err);
});
after(() => server.close());

test("the CLI speaks a contract, the one on disk says the same, and it is stamped at build (dist/stamp.json)", () => {
  assert.equal(contractOnDisk(), CLI_CONTRACT);
  assert.equal(typeof CLI_STAMP, "number");
});

test("a board of a later contract refuses the CLI's own commands with one line and the command that updates it; the board's own still run; one of its own or older goes on", async () => {
  assert.equal((await board("add", "Fix the login redirect")).code, 0);

  floor.contract = CLI_CONTRACT + 1;
  const refused = await board("routing", "set", "TEAM", "Not applied");
  assert.equal(refused.code, 3);
  assert.equal(refused.err.split("\n").length, 1);
  assert.match(refused.err, new RegExp(`^board: update required: this board needs a newer board CLI \\(contract ${CLI_CONTRACT + 1}; this one, \\S+, speaks ${CLI_CONTRACT}\\)\\. Update it: git -C \\S+ pull && \\S+/packages/cli/scripts/install\\.sh$`));
  const json = await board("routing", "--json");
  assert.equal(json.code, 3);
  assert.equal(JSON.parse(json.out).code, "update-required");
  // The board's own commands are the board's: they run whatever this CLI's contract.
  const own = await board("tasks");
  assert.equal(own.code, 0, own.err);
  assert.match(own.out, /Fix the login redirect/);
  assert.equal((await board("members")).code, 0);
  assert.equal((await board("step", "add", "TEAM-1", "Reproduce it")).code, 0);

  // Its own contract, or an older board's: as before. The refused rule was never set.
  floor.contract = CLI_CONTRACT;
  const rule = await board("routing");
  assert.equal(rule.code, 0, rule.err);
  assert.doesNotMatch(rule.out, /Not applied/);
  floor.contract = CLI_CONTRACT - 1;
  assert.equal((await board("routing")).code, 0);
  floor.contract = CLI_CONTRACT;
});

test("newer: a checkout's CLI by its stamp, the published package's by its version", () => {
  const self = { version: "0.1.0", stamp: 1_000 };
  assert.equal(behind({ stamp: 1_001, version: "0.1.0" }, self, true), true);
  assert.equal(behind({ stamp: 1_000, version: "0.2.0" }, self, true), false);
  assert.equal(behind({ stamp: 1_001, version: "0.1.0" }, self, false), false);
  assert.equal(behind({ stamp: 999, version: "0.1.1" }, self, false), true);
  assert.equal(behind({ contract: CLI_CONTRACT + 1 }, self, false), true);
  assert.equal(behind({}, self, true), false);
  assert.equal(newerVersion("0.1.10", "0.1.9"), true);
  assert.equal(newerVersion("1.0.0", "0.9.9"), true);
  assert.equal(newerVersion("0.1.0", "0.1.0"), false);
  assert.equal(newerVersion("0.1.0-rc.1", "0.1.0"), false);
  assert.deepEqual(parseLatest("contract=1; version=0.1.2; stamp=1764000000"), { contract: 1, version: "0.1.2", stamp: 1764000000 });
  assert.deepEqual(parseLatest("contract=1"), { contract: 1 });
  assert.equal(parseLatest("nonsense"), undefined);
  assert.equal(parseLatest(null), undefined);
});

test("board stream: says update required once, waits for the CLI on disk to speak the contract, and ends with restart", async () => {
  process.env.APPOS_CONFIG_DIR = dir;
  floor.contract = CLI_CONTRACT + 1;
  try {
    const lines: string[] = [];
    let asked: number | undefined;
    const ended = await stream(attached({}), {
      from: "now",
      write: (l) => lines.push(l),
      beatMs: 60_000,
      updated: async (needed) => ((asked = needed), true),
    });
    assert.equal(ended, "restart");
    assert.equal(asked, CLI_CONTRACT + 1);
    const said = lines.map((l) => JSON.parse(l) as { kind: string; text: string }).filter((l) => l.kind === "update-required");
    assert.equal(said.length, 1);
    assert.match(said[0]!.text, /update required.*install\.sh/);

    // Without a way to wait (or the wait given up): this board stops, the stream ends as before.
    const stopped = await stream(attached({}), { from: "now", write: () => {}, beatMs: 60_000 });
    assert.equal(stopped, undefined);
  } finally {
    floor.contract = CLI_CONTRACT;
  }
});

test("the wait for the update: done once the CLI on disk speaks the contract; given up when aborted", async () => {
  let disk: number | undefined = 1;
  const later = waitForUpdate(2, undefined, 5, () => disk);
  setTimeout(() => (disk = undefined), 10); // mid-reinstall: dist/ is being written
  setTimeout(() => (disk = 2), 20);
  assert.equal(await later, true);
  const stop = new AbortController();
  const never = waitForUpdate(3, stop.signal, 5, () => disk);
  setTimeout(() => stop.abort(), 20);
  assert.equal(await never, false);
});
