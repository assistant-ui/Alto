// `board codex` against a stand-in Codex: a script that is `codex app-server --listen ws://… --ws-auth capability-token`
// (a WebSocket JSON-RPC server that refuses a connection without the token, with threads, turns that run for a while,
// turn/steer on the running turn, and thread/started and thread/status/changed sent to every connection) and the TUI
// (`codex --remote <url> --remote-auth-token-env <VAR>`, which starts its thread at launch, as codex-cli 0.142.5's does).
// The real codex-cli 0.142.5 (Codex.app's) was run the same way by hand, with a stand-in model: docs/codex-integration.md.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { sessionState } from "./config.js";
import { connectAppServer, deliver } from "./codex-app-server.js";
import { EVENTS_LEAD, runCodexWake } from "./codex-wake.js";
import { startDevServer, type DevServer } from "./dev/server.js";

const FAKE = `#!${process.execPath}
const http = require("http"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const args = process.argv.slice(2);
const home = process.env.CODEX_HOME;
const log = (file, value) => fs.appendFileSync(path.join(home, file), JSON.stringify(value) + "\\n");
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const frame = (text) => {
  const p = Buffer.from(text);
  let h;
  if (p.length < 126) h = Buffer.from([0x81, p.length]);
  else if (p.length < 65536) { h = Buffer.alloc(4); h[0] = 0x81; h[1] = 126; h.writeUInt16BE(p.length, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(p.length), 2); }
  return Buffer.concat([h, p]);
};
const reader = (onText, onClose) => {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
      const keyAt = at;
      if (masked) at += 4;
      if (buf.length < at + len) return;
      let payload = buf.subarray(at, at + len);
      if (masked) { const key = buf.subarray(keyAt, keyAt + 4); payload = Buffer.from(payload.map((b, i) => b ^ key[i % 4])); }
      buf = buf.subarray(at + len);
      if (op === 0x8) return onClose();
      if (op === 0x1) onText(payload.toString());
    }
  };
};
if (args[0] === "app-server") {
  log("calls.jsonl", { appServer: args });
  const url = new URL(arg("--listen"));
  const sha = arg("--ws-token-sha256");
  const conns = new Set();
  const threads = new Map();
  const broadcast = (m) => { for (const c of conns) c.send(m); };
  const handle = (conn, m) => {
    const ok = (result) => conn.send({ id: m.id, result });
    const no = (message) => conn.send({ id: m.id, error: { code: -32600, message } });
    const p = m.params || {};
    const text = () => (p.input || []).map((i) => i.text).join("");
    if (m.method === "initialize") return ok({ userAgent: "fake", codexHome: home });
    if (m.method === "initialized") return;
    if (m.method === "thread/start") {
      log("threads.jsonl", p);
      const id = crypto.randomUUID();
      const t = { id, status: { type: "idle" }, turns: [], subscribers: new Set([conn]) };
      threads.set(id, t);
      ok({ thread: { id, status: t.status } });
      broadcast({ method: "thread/started", params: { thread: { id, cwd: p.cwd, ephemeral: false, parentThreadId: null, source: "cli" } } });
      return;
    }
    const t = threads.get(p.threadId);
    if (!t) return no("no such thread");
    if (m.method === "thread/read") return ok({ thread: { id: t.id, status: t.status, ...(p.includeTurns && { turns: t.turns.map(({ id, status }) => ({ id, status })) }) } });
    if (m.method === "turn/start") {
      if (t.status.type === "active") return no("a turn is already running");
      const turn = { id: crypto.randomUUID(), status: "inProgress" };
      t.turns.push(turn);
      t.status = { type: "active", activeFlags: [] };
      log("turns.jsonl", { method: "turn/start", threadId: t.id, turnId: turn.id, text: text() });
      ok({ turn: { id: turn.id, status: "inProgress" } });
      broadcast({ method: "thread/status/changed", params: { threadId: t.id, status: t.status } });
      for (const s of t.subscribers) s.send({ method: "turn/started", params: { threadId: t.id, turn: { id: turn.id } } });
      setTimeout(() => {
        turn.status = "completed";
        t.status = { type: "idle" };
        for (const s of t.subscribers) {
          s.send({ method: "item/completed", params: { threadId: t.id, item: { type: "agentMessage", id: "i", text: "done: " + text().slice(0, 30) } } });
          s.send({ method: "turn/completed", params: { threadId: t.id, turn: { id: turn.id, status: "completed" } } });
        }
        broadcast({ method: "thread/status/changed", params: { threadId: t.id, status: t.status } });
      }, Number(process.env.FAKE_TURN_MS || 300));
      return;
    }
    if (m.method === "turn/steer") {
      const turn = t.turns.find((x) => x.status === "inProgress");
      if (!turn || turn.id !== p.expectedTurnId) return no("no such running turn");
      log("turns.jsonl", { method: "turn/steer", threadId: t.id, turnId: turn.id, text: text() });
      return ok({ turnId: turn.id });
    }
    if (m.id !== undefined) no("unknown method " + m.method);
  };
  const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  server.on("upgrade", (req, socket) => {
    const auth = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!auth || crypto.createHash("sha256").update(auth[1]).digest("hex") !== sha) {
      log("refused.jsonl", { at: Date.now() });
      socket.end("HTTP/1.1 401 Unauthorized\\r\\nContent-Length: 0\\r\\n\\r\\n");
      return;
    }
    const accept = crypto.createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n");
    const conn = { send: (m) => socket.writable && socket.write(frame(JSON.stringify(m))) };
    conns.add(conn);
    socket.on("data", reader((text) => handle(conn, JSON.parse(text)), () => socket.end()));
    socket.on("close", () => conns.delete(conn));
    socket.on("error", () => {});
  });
  server.listen(Number(url.port), url.hostname);
  process.on("SIGTERM", () => { log("calls.jsonl", { stopped: "app-server" }); process.exit(0); });
} else if (args[0] === "--remote") {
  log("calls.jsonl", { tui: args, cwd: process.cwd() });
  const ws = new WebSocket(args[1], { headers: { Authorization: "Bearer " + process.env[arg("--remote-auth-token-env")] } });
  let thread;
  let done = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id === 2) thread = m.result.thread.id;
    if (m.method === "turn/completed" && m.params.threadId === thread && ++done >= Number(process.env.FAKE_TUI_TURNS || 2)) process.exit(Number(process.env.FAKE_TUI_EXIT || 0));
  };
  ws.onopen = () => {
    ws.send(JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "fake-tui" } } }));
    ws.send(JSON.stringify({ method: "initialized" }));
    ws.send(JSON.stringify({ id: 2, method: "thread/start", params: { cwd: process.cwd() } }));
  };
  ws.onclose = () => process.exit(3);
  process.on("SIGTERM", () => { log("calls.jsonl", { stopped: "tui" }); process.exit(143); });
} else process.exit(2);
`;

let server: DevServer;
let bin: string;
const io = { out: () => {}, err: () => {} };

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "BOARD_SESSION", "CLAUDECODE", "CODEX_HOME"]) delete process.env[name];
  const dir = mkdtempSync(join(tmpdir(), "board-codex-wake-bin-"));
  bin = join(dir, "codex");
  writeFileSync(bin, FAKE);
  chmodSync(bin, 0o755);
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-codex-wake-config-"));
  server = await startDevServer();
  assert.equal(await main(["attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM"], io), 0);
});
after(async () => {
  await server.close();
});

const until = async (what: string, check: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
type Logged = { method?: string; threadId?: string; turnId?: string; text?: string; stopped?: string; tui?: string[]; appServer?: string[] };
const logged = (home: string, file: string): Logged[] => (existsSync(join(home, file)) ? readFileSync(join(home, file), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Logged) : []);
const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => done(port));
    });
  });
const codexHome = () => {
  const dir = mkdtempSync(join(tmpdir(), "board-codex-wake-home-"));
  mkdirSync(dir, { recursive: true });
  return dir;
};
const agentOf = async (id: string) => (await attached()[0]!.client.document()).agents.find((a) => a.id === id);

test("the app server takes only a connection with its token; deliver starts a turn on an idle thread and steers a running one", async () => {
  const home = codexHome();
  const url = `ws://127.0.0.1:${await freePort()}`;
  const token = "a-token";
  const child = spawn(bin, ["app-server", "--listen", url, "--ws-auth", "capability-token", "--ws-token-sha256", createHash("sha256").update(token).digest("hex")], { env: { ...process.env, CODEX_HOME: home, FAKE_TURN_MS: "1000" }, stdio: "ignore" });
  try {
    let client;
    for (let i = 0; i < 100 && !client; i++) client = await connectAppServer(url, { token, timeoutMs: 1000 }).catch(() => new Promise<undefined>((r) => setTimeout(() => r(undefined), 50)));
    assert.ok(client, "connected with the token");
    await assert.rejects(connectAppServer(url, { timeoutMs: 1000 }), /refused/);
    await assert.rejects(connectAppServer(url, { token: "another", timeoutMs: 1000 }), /refused/);
    assert.ok(logged(home, "refused.jsonl").length >= 2, "both refused at the handshake");
    const { thread } = await client.request<{ thread: { id: string } }>("thread/start", { cwd: home });
    assert.equal(await deliver(client, thread.id, "first"), "started");
    assert.equal(await deliver(client, thread.id, "second"), "steered");
    const turns = logged(home, "turns.jsonl");
    assert.deepEqual(turns.map((t) => [t.method, t.text]), [["turn/start", "first"], ["turn/steer", "second"]]);
    assert.equal(turns[1]!.turnId, turns[0]!.turnId, "steered into the turn that runs");
    client.close();
  } finally {
    child.kill();
  }
});

test("--headless: the session registers, its first turn is the guide; a task handed to the idle agent starts a turn, the next event while it works goes into that turn; a stop ends the session and the app server", async () => {
  const home = codexHome();
  const cwd = mkdtempSync(join(tmpdir(), "board-codex-wake-cwd-"));
  const out: string[] = [];
  const err: string[] = [];
  const stop = new AbortController();
  const run = runCodexWake({ headless: true, codexHome: home, cwd, env: { ...process.env, BOARD_CODEX: bin, FAKE_TURN_MS: "1500" }, out: (l) => out.push(l), err: (l) => err.push(l), signal: stop.signal });
  try {
    await headlessChecks(home, cwd, run, stop, out, err);
  } finally {
    stop.abort();
    await run.catch(() => {});
  }
});

async function headlessChecks(home: string, cwd: string, run: Promise<number>, stop: AbortController, out: string[], err: string[]) {
  await until("the guide's turn", () => logged(home, "turns.jsonl").length === 1);
  const [guide] = logged(home, "turns.jsonl");
  // The session's start, as every session gets it: its events come by themselves (each lead says it is the board's).
  assert.match(guide!.text!, /^# Working on the board\n/);
  assert.match(guide!.text!, /Events reach this session by themselves\./);
  const thread = guide!.threadId!;
  // Board's own thread: in its folder, asking for no approvals, able to reach the board.
  assert.deepEqual(logged(home, "threads.jsonl")[0], { cwd, approvalPolicy: "never", sandbox: "workspace-write", config: { sandbox_workspace_write: { network_access: true } } });
  const state = sessionState(thread);
  assert.equal(state?.agent, thread, "a session agent: its id is the thread's");
  assert.equal(state?.harness, "codex");
  assert.equal((await agentOf(thread))?.harness, "codex");
  await until("the guide's turn to end", () => out.some((l) => l.startsWith("codex: done: # Working on the board")), 5000);

  assert.equal(await main(["add", "Wake check", "--board", "TEAM"], io), 0);
  assert.equal(await main(["start", "TEAM-1", "--agent", thread], io), 0);
  await until("the task's turn", () => logged(home, "turns.jsonl").some((t) => t.text?.includes("task.assigned")));
  const assigned = logged(home, "turns.jsonl").find((t) => t.text?.includes("task.assigned"))!;
  assert.equal(assigned.method, "turn/start", "an idle thread gets a new turn");
  assert.ok(assigned.text!.startsWith(`${EVENTS_LEAD}\n[`), assigned.text ?? "");
  assert.match(assigned.text!, /"task":"TEAM-1"/);

  assert.equal(await main(["reply", "TEAM-1", "While you work: one more thing"], io), 0);
  await until("the message in the running turn", () => logged(home, "turns.jsonl").some((t) => t.text?.includes("one more thing")));
  const steered = logged(home, "turns.jsonl").find((t) => t.text?.includes("one more thing"))!;
  assert.equal(steered.method, "turn/steer");
  assert.equal(steered.turnId, assigned.turnId);
  assert.ok(out.some((l) => l.startsWith("board → codex (into the running turn): ")), out.join("\n"));

  stop.abort();
  assert.equal(await run, 0, err.join("\n"));
  assert.ok(logged(home, "calls.jsonl").some((c) => c.stopped === "app-server"), "the app server is stopped");
  assert.ok((await agentOf(thread))?.goneAt, "the session agent is gone");
  assert.equal(sessionState(thread), undefined);
  // Its args: a loopback listener behind a token, and the token itself never on a command line.
  const appServer = logged(home, "calls.jsonl").find((c) => c.appServer)!.appServer!;
  assert.match(appServer[2]!, /^ws:\/\/127\.0\.0\.1:\d+$/);
  assert.deepEqual([appServer[3], appServer[4], appServer[5]], ["--ws-auth", "capability-token", "--ws-token-sha256"]);
}

test("with a TUI: board finds the thread the TUI starts, registers it (a named agent here, BOARD_AGENT), wakes it with its owner's message, and ends with the TUI's exit code", async () => {
  const home = codexHome();
  const cwd = mkdtempSync(join(tmpdir(), "board-codex-wake-tui-"));
  const err: string[] = [];
  // A failed check still ends the TUI and the app server (the stop), so the run never outlives the test.
  const stop = new AbortController();
  const run = runCodexWake({ codexHome: home, cwd, extra: ["--model", "gpt-x"], env: { ...process.env, BOARD_CODEX: bin, BOARD_AGENT: "codexbot", FAKE_TUI_TURNS: "2", FAKE_TUI_EXIT: "7", FAKE_TURN_MS: "200" }, out: () => {}, err: (l) => err.push(l), signal: stop.signal });
  try {
    await tuiChecks(home, run, err);
  } finally {
    stop.abort();
    await run.catch(() => {});
  }
});

async function tuiChecks(home: string, run: Promise<number>, err: string[]) {
  await until("the guide's turn", () => logged(home, "turns.jsonl").length === 1);
  const thread = logged(home, "turns.jsonl")[0]!.threadId!;
  assert.equal(sessionState(thread)?.agent, "codexbot");
  assert.equal(sessionState(thread)?.kind, "named");
  assert.equal(err.length, 0, "nothing printed while the TUI has the terminal");

  // The guide's turn ends (200 ms) before the message comes, so the message is a turn of its own.
  await new Promise((r) => setTimeout(r, 500));
  // (The board gives a named agent a new task as it is filed, so "task.assigned" isn't what wakes it here: a message is.)
  assert.equal(await main(["add", "TUI wake check", "--board", "TEAM"], io), 0);
  assert.equal(await main(["start", "TEAM-2", "--agent", "codexbot"], io), 0);
  assert.equal(await main(["reply", "TEAM-2", "Over to you, codexbot"], io), 0);
  assert.equal(await run, 7, err.join("\n"));
  const turns = logged(home, "turns.jsonl");
  assert.equal(turns[1]?.method, "turn/start");
  assert.equal(turns[1]?.threadId, thread);
  assert.match(turns[1]!.text!, /"task":"TEAM-2"/);
  assert.match(turns[1]!.text!, /Over to you, codexbot/);
  const calls = logged(home, "calls.jsonl");
  const tui = calls.find((c) => c.tui)!.tui!;
  assert.deepEqual([tui[0], tui[2], tui[3], tui[4], tui[5]], ["--remote", "--remote-auth-token-env", "BOARD_CODEX_REMOTE_TOKEN", "--model", "gpt-x"]);
  assert.ok(calls.some((c) => c.stopped === "app-server"));
  assert.match(err.join("\n"), /codexbot \(codexbot\) hears TEAM: events go into Codex thread/, "said once the TUI is gone");
  // A named agent outlives its sessions: it isn't marked gone.
  assert.equal((await agentOf("codexbot"))?.goneAt, undefined);
}
