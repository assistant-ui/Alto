/**
 * `board attach` brings the person's own workspace too (AUI-243): its Inbox and its sessions reach the agent only once
 * the workspace is attached here, and a person who attaches just the board otherwise never hears them. The host here is a
 * loopback server that keeps the appOS host contract's CLI door in front of a `board dev-server` (the board, and its
 * owner's workspace at /inbox), and lists the person's live workers of the app as the cloud does (`…/cli/app/<DID>/actors`).
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";

const APP = "/api/cloud/cli/app/did%3Adev%3Aboard";
const BOARD = `${APP}/actor/cloud-Board-one`;
const WORKSPACE = `${APP}/actor/cloud-Workspace-w1`;
const PERSON = "ada";

let dev: DevServer;
let origin = "";
let close: () => Promise<void>;
const seen: string[] = [];
/** What the host lists as the person's live workers of the app. */
let listed: { id: string; name: string; role: string }[] = [];

async function board(machine: string, ...argv: string[]) {
  process.env.XDG_CONFIG_HOME = machine;
  process.env.APPOS_CONFIG_DIR = join(machine, "board");
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
const machine = () => mkdtempSync(join(tmpdir(), "board-attach-ws-"));
const inboxFile = (m: string) => join(m, "board", "inbox.json");

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "BOARD_SESSION", "CLAUDECODE"]) delete process.env[name];
  dev = await startDevServer();
  const server = createServer(async (request, response) => {
    const path = request.url ?? "/";
    seen.push(`${request.method} ${path.split("?")[0]}`);
    const json = (status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const bearer = request.headers.authorization ?? "";
    if (path === "/.well-known/oauth-protected-resource") return response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>");
    if (path === "/api/auth/device/code") return json(200, { device_code: "dc", user_code: "ABCD-EFGH", verification_uri: `${origin}/device`, expires_in: 600, interval: 0 });
    if (path === "/api/auth/device/token") return json(200, { access_token: `access-${PERSON}`, refresh_token: "refresh", token_type: "Bearer", expires_in: 600 });
    if (path === "/api/auth/oauth2/userinfo") return bearer === `Bearer access-${PERSON}` ? json(200, { sub: PERSON, name: PERSON }) : json(401, { error: "invalid_token" });
    if (path === "/api/cloud/cli/token") return json(200, { token: `app-${PERSON}`, expiresAt: Date.now() + 3_600_000 });
    if (bearer !== `Bearer app-${PERSON}`) return json(401, { error: "bad-token", message: "Sign in again." });
    if (path === `${APP}/actors`) return json(200, { actors: listed });
    const actor = path.startsWith(`${BOARD}/`) ? BOARD : path.startsWith(`${WORKSPACE}/`) ? WORKSPACE : undefined;
    if (!actor) return json(404, { error: "no-actor", message: "No such live worker." });
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) if (typeof value === "string" && name !== "authorization" && name !== "host") headers.set(name, value);
    headers.set("authorization", `Bearer dev:${PERSON}`);
    const body = request.method === "GET" ? undefined : await new Response(Readable.toWeb(request) as ReadableStream).arrayBuffer();
    const answer = await fetch(`${dev.url}${actor === WORKSPACE ? "/inbox" : ""}${path.slice(actor.length)}`, { method: request.method, headers, body });
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  close = () => new Promise((resolve) => server.close(() => resolve()));
});
after(async () => {
  await close();
  await dev.close();
});

test("a board alone when the host lists no workspace of the person's: nothing else is attached", async () => {
  const laptop = machine();
  const attached = await board(laptop, "attach", `${origin}${BOARD}`, "--name", "Team", "--prefix", "TEAM");
  assert.equal(attached.code, 0, attached.err);
  assert.match(attached.out, /Attached Team \(TEAM\) as ada, owner\./);
  assert.doesNotMatch(attached.out, /workspace/i);
  assert.ok(seen.includes(`GET ${APP}/actors`));
  assert.equal(existsSync(inboxFile(laptop)), false);
});

test("the person's own workspace comes with the board, once: its Inbox and sessions are then this agent's to hear", async () => {
  // Someone else's workspace shared with them, and an older one of theirs (class Inbox): their own Workspace is taken.
  listed = [
    { id: "cloud-Board-one", name: "Board", role: "owner" },
    { id: "cloud-Workspace-other", name: "Workspace", role: "editor" },
    { id: "cloud-Inbox-old", name: "Inbox", role: "owner" },
    { id: "cloud-Workspace-w1", name: "Workspace", role: "owner" },
  ];
  const desktop = machine();
  const attached = await board(desktop, "attach", `${origin}${BOARD}`);
  assert.equal(attached.code, 0, attached.err);
  assert.match(attached.out, /Attached Team \(TEAM\) as ada, owner\.\nAttached your workspace too: its Inbox and its sessions reach your agent\./);
  const saved = readFileSync(inboxFile(desktop), "utf8");
  assert.equal(JSON.parse(saved).inbox.url, `${origin}${WORKSPACE}`);
  // It is the workspace: its boards, its Inbox and its sessions answer here.
  assert.match((await board(desktop, "workspace")).out, /links no board yet/);
  assert.match((await board(desktop, "session")).out, /No session is open/);
  // The guide says what a session is, that its messages stay in it, and that its notes are the agent's to keep; its
  // events say how to answer there.
  const skill = await board(desktop, "skill");
  assert.match(skill.out, /A session is your owner thinking something through with you\. A message they send in a session stays in the session: answer there, and never move it\./);
  assert.match(skill.out, /Keep the session's notes \(`board session doc`\) one short page, rewritten as the thinking moves, never a log\./);
  // Again: attached already, nothing changed.
  const again = await board(desktop, "attach", `${origin}${BOARD}`);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /Your workspace: attached here already/);
  assert.equal(readFileSync(inboxFile(desktop), "utf8"), saved);
});

test("the workspace's other boards are named, for board workspace attach to bring", async () => {
  listed = [{ id: "cloud-Workspace-w1", name: "Workspace", role: "owner" }];
  // The workspace links a second board, which a new machine doesn't hold.
  const linked = await fetch(`${dev.url}/inbox/api/workspace/commands`, {
    method: "POST",
    headers: { authorization: `Bearer dev:${PERSON}`, "content-type": "application/json" },
    body: JSON.stringify({ command: "workspace.link", args: { prefix: "LIFE", name: "Life", url: "https://life.example.test" } }),
  });
  assert.equal(linked.status, 200, await linked.text());
  const attached = await board(machine(), "attach", `${origin}${BOARD}`);
  assert.equal(attached.code, 0, attached.err);
  // Its URL is long, and kept here now: the command takes none (AUI-453).
  assert.match(attached.out, /Attached your workspace too: its Inbox and its sessions reach your agent\. It also links LIFE: board workspace attach attaches it\./);
});
