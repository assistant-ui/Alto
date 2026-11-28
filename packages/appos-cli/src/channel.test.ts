/**
 * `board channel` (AUI-455): a Claude Code channel server. It declares the channel (and permission relay) capability,
 * answers with a protocol revision Claude Code registers channels on, pushes the agent's events as channel
 * notifications in order (text as content, routing as meta), follows nothing until BOARD_CHANNEL=on and its session is
 * registered, posts replies where the event came from, and turns a tool approval into a Board approval whose answer
 * goes back as the verdict.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { CHANNEL, INSTRUCTIONS, PERMISSION, PERMISSION_REQUEST, PROTOCOL, channelIdentity, channelMessage, channelServer, type ChannelServer } from "./channel.js";
import { DROPPED, noteStatus, readStatus } from "./channel-check.js";
import { main } from "./cli.js";
import { position } from "./config.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { hook } from "./hooks.js";

let server: DevServer;
type Sent = { jsonrpc: string; method?: string; params?: { content?: string; meta?: Record<string, string>; request_id?: string; behavior?: string } };

async function board(...argv: string[]) {
  const out: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => out.push(t) });
  return { code, out: out.join("\n") };
}

const until = async (check: () => boolean, ms = 5000) => {
  for (const end = Date.now() + ms; !check() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
  return check();
};

const send = async (text: string, task = "INBOX") => {
  const sent = await fetch(`${server.url}/api/board/threads/commands`, {
    method: "POST",
    headers: { authorization: "Bearer dev:ada", "content-type": "application/json" },
    body: JSON.stringify({ name: "sendMessage", args: [task, { text }] }),
  });
  assert.equal(sent.status, 200);
};

/** Every channel a test started, stopped at the end even when the test fails (a stream keeps the process up). */
const running: ChannelServer[] = [];

/** A channel server as Claude Code would start it for the named agent upbot, started (initialize, initialized). */
async function started(env: NodeJS.ProcessEnv = { BOARD_CHANNEL: "on", BOARD_AGENT: "upbot" }) {
  const sent: Sent[] = [];
  const channel = channelServer({ version: "test", send: (m) => void sent.push(m as Sent), env, startMs: 0, watchMs: 50, retryMs: 20 });
  running.push(channel);
  await channel.handle({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-11-25" } });
  await channel.handle({ jsonrpc: "2.0", method: "notifications/initialized" });
  await new Promise((r) => setTimeout(r, 10));
  const pushed = () => sent.filter((m) => m.method === CHANNEL);
  return { channel, sent, pushed };
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "BOARD_SESSION", "CLAUDECODE", "BOARD_CHANNEL", "BOARD_MONITOR"]) delete process.env[name];
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-channel-"));
  server = await startDevServer();
  assert.equal((await board("attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
  process.env.BOARD_AGENT = "upbot";
  assert.equal((await board("agent", "register", "--named", "upbot")).code, 0);
  delete process.env.BOARD_AGENT;
  assert.equal((await board("add", "Fix the login")).code, 0);
  assert.equal((await board("start", "TEAM-1", "--agent", "upbot")).code, 0);
});
after(async () => {
  for (const channel of running) await channel.stop();
  await server.close();
});

test("initialize: the channel and permission capabilities, the reply tool, instructions, and a revision channels register on", async () => {
  const channel = channelServer({ version: "1.2.3", send: () => {}, env: {} });
  const init = (await channel.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2026-07-28" } })) as { result: Record<string, any> };
  assert.deepEqual(init.result.capabilities, { experimental: { "claude/channel": {}, "claude/channel/permission": {} }, tools: {} });
  assert.equal(init.result.protocolVersion, PROTOCOL, "never the modern revision, which has no path for a server's notifications");
  assert.equal(init.result.instructions, INSTRUCTIONS);
  assert.equal(init.result.serverInfo.name, "board-channel");
  const older = (await channel.handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-11-25" } })) as { result: { protocolVersion: string } };
  assert.equal(older.result.protocolVersion, "2025-11-25");
  // Claude Code's probe for the modern revision: unknown, so it speaks the older one.
  const probe = (await channel.handle({ jsonrpc: "2.0", id: 3, method: "server/discover" })) as { error: { code: number } };
  assert.equal(probe.error.code, -32601);
  const tools = (await channel.handle({ jsonrpc: "2.0", id: 4, method: "tools/list" })) as { result: { tools: { name: string; inputSchema: { required: string[] } }[] } };
  assert.deepEqual(tools.result.tools.map((t) => t.name), ["reply"]);
  assert.deepEqual(tools.result.tools[0]!.inputSchema.required, ["text"]);
});

test("an event as a channel message: its text, and identifier meta keys with string values", () => {
  const m = channelMessage({ seq: 7, board: "TEAM", type: "message", task: "TEAM-1", text: "Your owner wrote on TEAM-1: hi", message: "m_1", from: "Ada", step: 2, teammate: true, next: "board reply TEAM-1 '<your reply>'" });
  assert.equal(m.content, "Your owner wrote on TEAM-1: hi");
  assert.deepEqual(m.meta, { board: "TEAM", seq: "7", type: "message", task: "TEAM-1", message: "m_1", step: "2", from: "Ada", teammate: "true", next: "board reply TEAM-1 '<your reply>'" });
  for (const key of Object.keys(m.meta)) assert.match(key, /^[a-zA-Z_][a-zA-Z0-9_]*$/);
  const session = channelMessage({ seq: 3, board: "INBOX", type: "session.message", session: "s_1", text: "Your owner wrote in their session thread: go", followsUp: { message: "e_1" } } as never);
  assert.equal(session.meta.session, "s_1");
  assert.equal(session.meta.follows_up, "e_1");
});

test("what already waits on the agent first, then its events as channel notifications, a burst of 20 in order, its position kept", async () => {
  const { channel, pushed } = await started();
  // The launch catch-up (AUI-451): TEAM-1 is its turn, said before anything new.
  assert.ok(await until(() => pushed().length > 0), "what waits on it");
  assert.equal(pushed()[0]!.params!.meta!.task, "TEAM-1");
  // Its lane is followed before anything is sent (no start line says so: give it its first connection).
  await new Promise((r) => setTimeout(r, 400));
  const waiting = pushed().length;
  for (let n = 0; n < 20; n++) await send(`Burst ${n}`);
  assert.ok(await until(() => pushed().length >= waiting + 20), `pushed ${pushed().length}`);
  const burst = pushed().slice(waiting);
  const texts = burst.map((m) => /Burst (\d+)/.exec(m.params!.content!)?.[1]);
  assert.deepEqual(texts, Array.from({ length: 20 }, (_, n) => String(n)));
  const first = burst[0]!.params!;
  assert.equal(first.meta!.board, "TEAM");
  assert.equal(first.meta!.type, "message");
  assert.match(first.meta!.next!, /board place|board reply/);
  const seqs = pushed().map((m) => Number(m.params!.meta!.seq));
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  await channel.stop();
  assert.equal(position("TEAM", "upbot"), seqs.at(-1), "the next session reads on from the last one pushed");
});

test("without BOARD_CHANNEL=on it follows nothing; a session's channel waits for its SessionStart, then follows", async () => {
  const off = await started({ BOARD_AGENT: "upbot" });
  assert.equal(off.channel.following(), undefined);
  await off.channel.stop();

  const env = { BOARD_CHANNEL: "on", CLAUDE_CODE_SESSION_ID: "s-ch" };
  assert.equal(channelIdentity(env), undefined, "no reading as the bare session id before its hook registers it");
  const { channel, pushed } = await started(env);
  assert.ok(channel.following());
  const context = JSON.parse((await hook("SessionStart", { session_id: "s-ch", cwd: "/work/s-ch", source: "startup" }, { harness: "claude-code", wake: "channel" })).stdout!) as { hookSpecificOutput: { additionalContext: string } };
  // The board's start for a session whose events come by themselves (WAKE_LINES.session; the channel's own instructions
  // say how they look), then this CLI's own rule.
  assert.match(context.hookSpecificOutput.additionalContext, /\n\nEvents reach this session by themselves\. Never start `board stream` yourself\.\n\n## Your owner's words/);
  assert.deepEqual(channelIdentity(env), { agent: "s-ch", session: "s-ch" });
  assert.equal((await board("add", "For the session")).code, 0);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await board("start", "TEAM-2", "--agent", "s-ch")).code, 0);
  assert.ok(await until(() => pushed().some((m) => m.params!.meta!.type === "task.assigned" && m.params!.meta!.task === "TEAM-2")), JSON.stringify(pushed()));
  await channel.stop();
});

test("the reply tool posts on the task's conversation as the agent; a reply with no place or the Inbox is refused", async () => {
  const channel = channelServer({ version: "test", send: () => {}, env: { BOARD_CHANNEL: "on", BOARD_AGENT: "upbot" } });
  const call = (args: Record<string, unknown>) => channel.handle({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "reply", arguments: args } }) as Promise<{ result: { content: { text: string }[]; isError?: boolean } }>;
  const ok = await call({ task: "team-1", text: "On it." });
  assert.equal(ok.result.isError, undefined, ok.result.content[0]!.text);
  assert.match(ok.result.content[0]!.text, /^Replied on TEAM-1 \(/);
  const [team] = attached({});
  const { messages } = await team!.client.conversation("TEAM-1");
  const mine = messages.at(-1)!;
  assert.equal(mine.text, "On it.");
  assert.deepEqual(mine.by !== "board" && mine.by.agent, "upbot");
  assert.equal((await call({ text: "Where?" })).result.isError, true);
  assert.equal((await call({ task: "INBOX", text: "Hi" })).result.isError, true);
  assert.equal((await call({ task: "TEAM-1", session: "s_1", text: "Both" })).result.isError, true);
});

test("permission relay: a tool approval becomes a user.approve step on the task it works; the owner's answer is the verdict", async () => {
  const { channel, sent, pushed } = await started();
  await new Promise((r) => setTimeout(r, 400));
  // An event on TEAM-1 first: the task the session works now.
  await send("Please list the files", "TEAM-1");
  assert.ok(await until(() => pushed().some((m) => m.params!.meta!.task === "TEAM-1" && /Please list the files/.test(m.params!.content!))));
  await channel.handle({ jsonrpc: "2.0", method: PERMISSION_REQUEST, params: { request_id: "abcde", tool_name: "Bash", description: "List the files", input_preview: '{"command":"ls"}' } });
  const [team] = attached({});
  const { task } = await team!.client.task("TEAM-1");
  const n = task.steps.findIndex((s) => s.type === "user.approve") + 1;
  assert.ok(n > 0, "an approval step on TEAM-1");
  assert.match(String(task.steps[n - 1]!.data.summary), /Let Claude Code run Bash: List the files/);
  const before = pushed().length;
  assert.equal((await board("step", "answer", "TEAM-1", String(n), "approve")).code, 0);
  assert.ok(await until(() => sent.some((m) => m.method === PERMISSION)), JSON.stringify(sent.slice(-3)));
  assert.deepEqual(sent.find((m) => m.method === PERMISSION)!.params, { request_id: "abcde", behavior: "allow" });
  // The verdict is the channel's own business: no news for the agent, and the step is closed.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(pushed().slice(before).filter((m) => m.params!.meta!.type === "step.outcome").length, 0);
  const after = (await team!.client.task("TEAM-1")).task.steps[n - 1]!;
  assert.equal(after.state, "closed");
  await channel.stop();
});

/** An agent of its own with a task handed to it (what its channel pushes first), for a test that reads its own lane. */
async function agentWithTask(name: string) {
  process.env.BOARD_AGENT = name;
  assert.equal((await board("agent", "register", "--named", name)).code, 0);
  delete process.env.BOARD_AGENT;
  const added = await board("add", `For ${name}`);
  const key = /TEAM-\d+/.exec(added.out)![0];
  assert.equal((await board("start", key, "--agent", name)).code, 0);
  return key;
}

test("BOARD_CHANNEL_STATUS (AUI-474): its start and first push noted; that message not in the transcript: dropped, and it stops following; in it: delivered", async () => {
  const dir = mkdtempSync(join(tmpdir(), "board-channel-status-"));
  const run = async (name: string, delivered: () => boolean | undefined) => {
    const key = await agentWithTask(name);
    const file = join(dir, `${name}.json`);
    const sent: Sent[] = [];
    const channel = channelServer({ version: "test", send: (m) => void sent.push(m as Sent), env: { BOARD_CHANNEL: "on", BOARD_AGENT: name, BOARD_CHANNEL_STATUS: file }, startMs: 0, watchMs: 50, retryMs: 20, delivered, deliveryMs: 50 });
    running.push(channel);
    await channel.handle({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-11-25" } });
    await channel.handle({ jsonrpc: "2.0", method: "notifications/initialized" });
    assert.ok(readStatus(file).initialized, "started");
    assert.ok(await until(() => sent.some((m) => m.method === CHANNEL && m.params!.meta!.task === key)), "its task pushed");
    return { channel, file };
  };

  const dropped = await run("dropbot", () => false);
  assert.ok(await until(() => !!readStatus(dropped.file).dropped), JSON.stringify(readStatus(dropped.file)));
  assert.ok(readStatus(dropped.file).pushed);
  const ended = await Promise.race([dropped.channel.following()!.then(() => "ended"), new Promise((r) => setTimeout(() => r("following"), 2000))]);
  assert.equal(ended, "ended", "it stops following: the monitor follows the board instead");

  const heard = await run("heardbot", () => true);
  assert.ok(await until(() => !!readStatus(heard.file).delivered), JSON.stringify(readStatus(heard.file)));
  assert.equal(readStatus(heard.file).dropped, undefined);
  await heard.channel.stop();
});

test("the plugin's monitor, asleep while the channel follows: the channel dropped, it says why first, then follows the board itself", async () => {
  const key = await agentWithTask("monbot");
  const file = join(mkdtempSync(join(tmpdir(), "board-channel-mon-")), "status.json");
  noteStatus(file, { initialized: 1, pushed: 2, dropped: 3 });
  const { BOARD_AGENT: _, ...env } = process.env;
  const child = spawn(process.execPath, [fileURLToPath(new URL("../bin/board.js", import.meta.url)), "stream"], {
    env: { ...env, BOARD_AGENT: "monbot", BOARD_CHANNEL: "on", BOARD_MONITOR: "off", BOARD_CHANNEL_STATUS: file },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => (out += String(d)));
  try {
    assert.ok(await until(() => out.includes(key), 15_000), out);
    const [first] = out.split("\n");
    assert.deepEqual(JSON.parse(first!), { kind: "channel", text: DROPPED });
  } finally {
    child.kill("SIGTERM");
  }
});
