/**
 * An agent's name, look and presence through the CLI (AUI-447), against a board on this machine and the workspace
 * beside it (`board dev-server`): a new session agent gets a random friendly name, icon and colour apart from its owner's
 * other agents; `board rename` changes the name on the board and for its next registration; its goodbye (the SessionEnd
 * hook, `board leave`, `board agent` once claude exits) disconnects it at once on the board and in the workspace, and
 * after `board leave` its hooks and its stream are quiet.
 */
import { boardApp } from "./dev/board-app.js";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { runAgent } from "./agent.js";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { sessionState } from "./config.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";
import { AGENT_COLORS, AGENT_ICONS, AGENT_NAMES, pickLook } from "./names.js";
import { isOffline, type Agent } from "./protocol.js";
import { stream } from "./stream.js";

let server: DevServer;
let clock = Date.parse("2026-11-27T18:00:00.000Z");
const dir = mkdtempSync(join(tmpdir(), "board-presence-"));
const BIN = fileURLToPath(new URL("../bin/board.js", import.meta.url));

/** One command as the owner (no agent), or as a session (BOARD_SESSION) and maybe a named agent (BOARD_AGENT). */
async function board(as: { session?: string; agent?: string } | undefined, ...argv: string[]) {
  process.env.APPOS_CONFIG_DIR = dir;
  delete process.env.BOARD_AGENT;
  delete process.env.BOARD_SESSION;
  if (as?.session) process.env.BOARD_SESSION = as.session;
  if (as?.agent) process.env.BOARD_AGENT = as.agent;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  delete process.env.BOARD_AGENT;
  delete process.env.BOARD_SESSION;
  return { code, out: out.join("\n"), err: err.join("\n") };
}
const agents = async (): Promise<Agent[]> => JSON.parse((await board(undefined, "agent", "list", "--json")).out).agents as Agent[];
const agentOf = async (id: string) => (await agents()).find((a) => a.id === id);
/** The agents the workspace has listening now (its session view's), as the page reads it. */
const listening = async () =>
  (((await (await fetch(`${server.url}/inbox/api/workspace/session`, { headers: { authorization: "Bearer dev:ada" } })).json()) as { agents?: { id: string }[] }).agents ?? []).map((a) => a.id);
const start = (session: string, env: NodeJS.ProcessEnv = {}) => {
  process.env.APPOS_CONFIG_DIR = dir;
  return hook("SessionStart", { session_id: session, cwd: "/work/repo", source: "startup" }, { harness: "claude-code", env });
};

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION", "BOARD_LAUNCH"]) delete process.env[name];
  server = await startDevServer({ now: () => clock });
  assert.equal((await board(undefined, "attach", server.url, "--dev-user", "ada", "--name", "Life", "--prefix", "LIFE")).code, 0);
  assert.equal((await board(undefined, "workspace", "attach", `${server.url}/inbox`, "--dev-user", "ada")).code, 0);
});
after(async () => {
  delete process.env.BOARD_AGENT;
  delete process.env.BOARD_SESSION;
  await server.close();
});

test("a random name and look, apart from the owner's others; the lists are the board's own", async () => {
  // The protocol's own source (board-engine's, as the app exports it), loaded as the dev server loads the app.
  const PROTOCOL = boardApp("protocol")!;
  const p = (await import(PROTOCOL)) as { AGENT_ICONS: readonly string[]; AGENT_COLORS: readonly string[] };
  assert.deepEqual([...AGENT_ICONS], [...p.AGENT_ICONS]);
  assert.deepEqual([...AGENT_COLORS], [...p.AGENT_COLORS]);
  // Every name taken but one: that one. An icon and a colour none of them has, while one is left.
  const taken = AGENT_NAMES.slice(1).map((name, i) => ({ name, icon: AGENT_ICONS[i % (AGENT_ICONS.length - 1)], color: AGENT_COLORS[i % (AGENT_COLORS.length - 1)] }));
  for (let i = 0; i < 20; i++) assert.deepEqual(pickLook(taken), { name: AGENT_NAMES[0], icon: AGENT_ICONS.at(-1), color: AGENT_COLORS.at(-1) });
  // None left: two words, still apart.
  const all = pickLook(AGENT_NAMES.map((name) => ({ name })));
  assert.match(all.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  for (const n of [all.name, pickLook([]).name]) assert.ok(n.length <= 60);
});

test("a new session gets a random friendly name and look; a second one another; board rename keeps", async () => {
  await start("cc-1");
  const one = sessionState("cc-1")!;
  assert.ok((AGENT_NAMES as readonly string[]).includes(one.name), one.name);
  assert.deepEqual(await agentOf("cc-1").then((a) => [a?.name, a?.icon, a?.color]), [one.name, one.icon, one.color]);
  await start("cc-2");
  const two = sessionState("cc-2")!;
  assert.notEqual(two.name, one.name);
  assert.notEqual(two.icon, one.icon);
  assert.notEqual(two.color, one.color);

  // The agent renames itself: on the board, and in its state, so a resume registers it as that.
  const renamed = await board({ session: "cc-1" }, "rename", "Docs", "writer");
  assert.equal(renamed.code, 0, renamed.err);
  assert.match(renamed.out, /You're Docs writer now on LIFE\./);
  assert.equal((await agentOf("cc-1"))?.name, "Docs writer");
  process.env.APPOS_CONFIG_DIR = dir;
  await hook("SessionStart", { session_id: "cc-1", cwd: "/work/repo", source: "resume" }, { harness: "claude-code" });
  assert.deepEqual(await agentOf("cc-1").then((a) => [a?.name, a?.icon]), ["Docs writer", one.icon]);
  assert.match((await board({ session: "cc-1" }, "rename")).err, /the new name/);

  // A named agent keeps its name, and gets the look its id gives; renamed, its next session keeps the new name.
  await start("sess-n1", { BOARD_AGENT: "bolt" });
  assert.equal((await agentOf("bolt"))?.name, "bolt");
  assert.ok((await agentOf("bolt"))?.icon);
  assert.equal((await board({ session: "sess-n1", agent: "bolt" }, "rename", "Bolt")).code, 0);
  await start("sess-n2", { BOARD_AGENT: "bolt" });
  assert.equal((await agentOf("bolt"))?.name, "Bolt");
});

test("SessionEnd says goodbye: gone at once on the board and in the workspace; a named agent keeps its task", async () => {
  await start("cc-3");
  await board({ session: "cc-3" }, "events", "--save");
  assert.ok((await listening()).includes("cc-3"));
  process.env.APPOS_CONFIG_DIR = dir;
  await hook("SessionEnd", { session_id: "cc-3" }, { harness: "claude-code" });
  assert.ok(isOffline((await agentOf("cc-3")) ?? ({ goneAt: "x" } as unknown as Agent), clock));
  assert.ok(!(await listening()).includes("cc-3"));
  assert.equal(sessionState("cc-3"), undefined);

  // A named agent's session ends: disconnected, its task still its own.
  await start("sess-n3", { BOARD_AGENT: "bolt" });
  const filed = await board({ session: "sess-n3", agent: "bolt" }, "add", "Fix the agent picker", "--start", "--why", "Simon asked");
  assert.equal(filed.code, 0, filed.err);
  const key = /LIFE-\d+/.exec(filed.out)![0];
  process.env.APPOS_CONFIG_DIR = dir;
  await hook("SessionEnd", { session_id: "sess-n3" }, { harness: "claude-code", env: { BOARD_AGENT: "bolt" } });
  const bolt = (await agentOf("bolt"))!;
  assert.ok(bolt.droppedAt && !bolt.goneAt, JSON.stringify(bolt));
  assert.match((await board(undefined, "show", key)).out, /agent: Bolt/);
});

test("board leave: disconnected at once; its hooks and its stream are quiet until it registers again", async () => {
  await start("sess-n4", { BOARD_AGENT: "bolt" });
  const identity = { agent: "bolt", session: "sess-n4" };
  process.env.APPOS_CONFIG_DIR = dir;
  const controller = new AbortController();
  const following = stream([], { signal: controller.signal, write: () => {}, beatMs: 20, retryMs: 20, watchMs: 10, identity, attached: () => ({ boards: attached(identity) }) });
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!isOffline((await agentOf("bolt"))!, clock));

  const left = await board({ session: "sess-n4", agent: "bolt" }, "leave");
  assert.equal(left.code, 0, left.err);
  assert.match(left.out, /bolt left: it shows as disconnected now/);
  assert.ok((await agentOf("bolt"))?.droppedAt);
  // Time passes, its stream would beat and its hooks would beat and register: nothing brings it back.
  clock += 5 * 60_000;
  await new Promise((r) => setTimeout(r, 150));
  process.env.APPOS_CONFIG_DIR = dir;
  await hook("PostToolUse", { session_id: "sess-n4", tool_name: "Bash" }, { harness: "claude-code", env: { BOARD_AGENT: "bolt" } });
  await hook("Stop", { session_id: "sess-n4" }, { harness: "claude-code", env: { BOARD_AGENT: "bolt" } });
  assert.ok((await agentOf("bolt"))?.droppedAt);
  controller.abort();
  await following;
  // Registering again (a resume's start): here again.
  await start("sess-n4", { BOARD_AGENT: "bolt" });
  assert.ok(!isOffline((await agentOf("bolt"))!, clock));
  assert.equal(sessionState("sess-n4")?.leftAt, undefined);
});

test("board agent says goodbye for its sessions once claude exits, though no SessionEnd ran (a crash)", async () => {
  // A stand-in claude whose session starts (the plugin's SessionStart hook, as `board hook` runs it) and then dies.
  const bin = join(dir, "crashing-claude");
  writeFileSync(
    bin,
    [
      `#!${process.execPath}`,
      `const { execFileSync } = require("node:child_process");`,
      `execFileSync(${JSON.stringify(process.execPath)}, [${JSON.stringify(BIN)}, "hook", "SessionStart"], { input: JSON.stringify({ session_id: "cc-crash", cwd: "/work/repo", source: "startup", hook_event_name: "SessionStart" }), env: { ...process.env, CLAUDE_CODE_SESSION_ID: "cc-crash" } });`,
      // What its start left (its state, the board's record), for the test to see, then the crash.
      `require("node:fs").copyFileSync(${JSON.stringify(join(dir, "sessions", "cc-crash.json"))}, ${JSON.stringify(join(dir, "cc-crash-state.json"))});`,
      `execFileSync(${JSON.stringify(process.execPath)}, [${JSON.stringify(BIN)}, "agent", "list", "--json"], { stdio: ["ignore", require("node:fs").openSync(${JSON.stringify(join(dir, "cc-crash-agents.json"))}, "w"), "ignore"] });`,
      `process.kill(process.pid, "SIGKILL");`,
    ].join("\n"),
  );
  chmodSync(bin, 0o755);
  process.env.APPOS_CONFIG_DIR = dir;
  const err: string[] = [];
  const code = await runAgent(["-p", "hi"], { out: () => {}, err: (t) => err.push(t) }, { usage: "", env: { ...process.env, BOARD_CLAUDE: bin, APPOS_CONFIG_DIR: dir } });
  assert.equal(code, 128 + 9, err.join("\n"));
  // It was registered under this launch, and connected.
  const was = JSON.parse(readFileSync(join(dir, "cc-crash-state.json"), "utf8")) as { launch?: string; agent: string };
  assert.ok(was.launch && was.agent === "cc-crash", JSON.stringify(was));
  const before = (JSON.parse(readFileSync(join(dir, "cc-crash-agents.json"), "utf8")) as { agents: Agent[] }).agents.find((a) => a.id === "cc-crash");
  assert.ok(before && !isOffline(before, clock), JSON.stringify(before));
  // Gone now: given up (forgotten, it held no task), its state gone.
  const crashed = await agentOf("cc-crash");
  assert.ok(!crashed || crashed.goneAt, JSON.stringify(crashed));
  assert.equal(existsSync(join(dir, "sessions", "cc-crash.json")), false);
});
