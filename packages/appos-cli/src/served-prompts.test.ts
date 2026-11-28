/**
 * What the agent reads is the board's (AUI-443, Simon: "avoid as much versioning as possible ... make the prompts all go
 * remote"): the session's start (which `board skill` prints too, AUI-468) and the hooks' words come from the attached
 * board (GET prompts), so a board's new build changes them with no new CLI. The CLI keeps them for the session and falls
 * back to its own copy of the guide for a board that can't be reached or is from before the route, so an agent never
 * starts blank. Here the
 * board on this machine stands in for a newer build by having its answer to GET prompts rewritten on the way (`edit`).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";
import { GUIDE, HOOKS, OWNER_WORDS_RULE, joinParts, type Served } from "./prompts.js";

/** The start with no board answering: the guide alone (this CLI's copy), then its own rule about its owner's words (AUI-465). */
const FALLBACK_START = `${GUIDE}\n\n${OWNER_WORDS_RULE}`;

let server: DevServer;
const real = globalThis.fetch;
/** How the board answers GET prompts: as it is, rewritten as a newer build would say it, 404 (a board from before it), or not at all. */
let mode: "up" | "old" | "down" = "up";
let edit: ((served: Served) => Served) | undefined;

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION", "CLAUDE_PID"]) delete process.env[name];
  server = await startDevServer();
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!url.href.startsWith(server.url) || url.pathname !== "/api/board/prompts") return real(input, init);
    if (mode === "down") throw new TypeError("fetch failed");
    if (mode === "old") return Response.json({ error: "not-found", message: "No board route prompts." }, { status: 404 });
    const answer = await real(input, init);
    return edit ? Response.json(edit((await answer.json()) as Served)) : answer;
  }) as typeof fetch;
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-served-"));
  assert.equal((await board(undefined, "attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
});
after(async () => {
  globalThis.fetch = real;
  await server.close();
});

/** Ada's CLI, inside a session when one is named. */
async function board(session: string | undefined, ...argv: string[]) {
  if (session) process.env.BOARD_SESSION = session;
  else delete process.env.BOARD_SESSION;
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  delete process.env.BOARD_SESSION;
  return { code, out: out.join("\n"), err: err.join("\n") };
}
const start = async (session: string, source = "startup") => JSON.parse((await hook("SessionStart", { session_id: session, cwd: "/work", source }, { harness: "claude-code" })).stdout!).hookSpecificOutput.additionalContext as string;
const stop = async (session: string) => {
  const out = (await hook("Stop", { session_id: session }, { harness: "claude-code" })).stdout;
  return out ? (JSON.parse(out) as { reason: string }).reason : undefined;
};
/** A task of the session's with a question Ada has answered: an outcome its Stop holds the turn for. */
async function answered(session: string, title: string) {
  const filed = await board(session, "add", title, "--start");
  const key = /TEAM-\d+/.exec(filed.out)![0];
  assert.equal((await board(session, "step", "add", key, "--type", "user.ask", "Ship it?")).code, 0);
  assert.equal((await board(undefined, "step", "answer", key, "1", "Yes")).code, 0);
  return key;
}
/** The board's texts as a newer build words them. */
const reworded = (version: string) => (served: Served): Served => ({
  ...served,
  start: served.start.map((p) => (p.id === "guide" ? { ...p, text: `# The board, ${version}` } : p)),
  hooks: { ...served.hooks, outcomes: `Answers wait on you (${version}):` },
});

test("the session's start and the hooks' words are what the board serves; board skill prints that same start", async () => {
  mode = "up";
  edit = undefined;
  const context = await start("s-served");
  // What the board says to this session's agent, on this board.
  const served = (await attached({ agent: "s-served", session: "s-served" })[0]!.client.prompts({ wake: "monitor", cwd: "/work" }))!;
  // The board's start, then this CLI's own rule about its owner's words (AUI-465), which no board serves.
  assert.equal(context, `${joinParts([served.start])}\n\n${OWNER_WORDS_RULE}`);
  assert.match(context, /^# Working on the board\n/);
  assert.match(context, /## This session on the board\n\nTEAM: registered as [A-Z][a-z]+ \(session agent\)\./);
  // board skill in the session: its own start, word for word (the one text, AUI-468).
  assert.equal((await board("s-served", "skill")).out, context);
  // Outside a session: the start an agent with no plugin gets, which runs its own board stream.
  const outside = (await board(undefined, "skill")).out;
  assert.ok(outside.startsWith(joinParts([served.start.filter((p) => !["session", "status", "wake"].includes(p.id))])), outside);
  assert.match(outside, /Keep `board stream` running in the background/);
  assert.doesNotMatch(outside, /This session on the board/);
  const key = await answered("s-served", "Fix the login redirect");
  assert.ok((await stop("s-served"))!.startsWith(`${served.hooks.outcomes}\n${key} step 1 (Ship it?): Yes. Act on it, then: board step done ${key} 1`));
});

test("a changed text reaches the hooks with no new CLI: at the next start, kept for the session until then", async () => {
  mode = "up";
  edit = reworded("v2");
  assert.match(await start("s-changed"), /^# The board, v2\n/);
  assert.equal((await board("s-changed", "skill")).out.split("\n")[0], "# The board, v2");
  const key = await answered("s-changed", "Write the release notes");
  assert.match((await stop("s-changed"))!, new RegExp(`^Answers wait on you \\(v2\\):\\n${key} step 1`));
  // The board's next build: the session keeps the words it started with, and takes the new ones at its next start
  // (a compaction, a resume).
  edit = reworded("v3");
  assert.match((await stop("s-changed"))!, /^Answers wait on you \(v2\):/);
  assert.match(await start("s-changed", "compact"), /^# The board, v3\n/);
  assert.match((await stop("s-changed"))!, /^Answers wait on you \(v3\):/);
});

test("a board from before the route, or one that doesn't answer: the CLI's own copy, and the board's words once it does", async () => {
  edit = undefined;
  mode = "old";
  // It registers on the board all the same; its start is the fallback.
  assert.equal(await start("s-old"), FALLBACK_START);
  assert.match((await board("s-old", "agent", "list")).out, /connected/);
  assert.equal((await board("s-old", "skill")).out, FALLBACK_START);
  const key = await answered("s-old", "Answer the support ticket");
  assert.match((await stop("s-old"))!, new RegExp(`^${HOOKS.outcomes.replace(/[()]/g, "\\$&")}\\n${key} step 1`));
  mode = "down";
  assert.equal((await board("s-old", "skill")).out, FALLBACK_START);
  // Back: the hook that needs its words asks for them now, and keeps them.
  mode = "up";
  const served = (await attached()[0]!.client.prompts())!;
  assert.ok((await stop("s-old"))!.startsWith(`${served.hooks.outcomes}\n`));
  mode = "down";
  assert.ok((await stop("s-old"))!.startsWith(`${served.hooks.outcomes}\n`));
  mode = "up";
});

test("a session that starts while its board is down starts with the fallback, not blank", async () => {
  // As the plugin runs it: `board hook SessionStart`, whose budget ends a start that a board that is down holds up.
  const dir = mkdtempSync(join(tmpdir(), "board-down-"));
  writeFileSync(join(dir, "boards.json"), JSON.stringify({ boards: { DOWN: { url: "http://127.0.0.1:9", name: "Down", dev: "ada" } } }));
  // A session that has joined (board agent's: AUI-489, a session that hasn't is told nothing).
  const env: NodeJS.ProcessEnv = { ...process.env, APPOS_CONFIG_DIR: dir, XDG_CONFIG_HOME: dir, BOARD_LAUNCH: "l-down" };
  for (const name of ["BOARD_SESSION", "BOARD_AGENT", "CLAUDE_CODE_SESSION_ID"]) delete env[name];
  const began = Date.now();
  const child = spawn(process.execPath, [fileURLToPath(new URL("../bin/board.js", import.meta.url)), "hook", "SessionStart", "--harness", "claude-code"], { env, stdio: ["pipe", "pipe", "inherit"] });
  child.stdin.end(JSON.stringify({ session_id: "s-down", cwd: "/work", source: "startup" }));
  let out = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  const code = await new Promise<number | null>((resolve) => child.on("exit", resolve));
  assert.equal(code, 0);
  assert.equal(JSON.parse(out).hookSpecificOutput.additionalContext, FALLBACK_START);
  // Its registration gave up on its own before the 8 s budget (AUI-459: it was a write tried again for 120 s), so the
  // hook ended with its own answer rather than being cut off.
  assert.ok(Date.now() - began < 7_500, `the hook took ${Date.now() - began} ms`);
});
