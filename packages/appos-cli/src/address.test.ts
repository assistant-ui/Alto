/**
 * `board attach` takes a board's file address (AUI-432): `<host>/<handle>/<folders>/<name>`, as appOS gives every file,
 * looked up as the board's CLI URL with the host's `GET /api/cloud/cli/path?p=<path>` once signed in. The long CLI URL
 * keeps working. The host here is a loopback server that keeps appOS's CLI door (device login, the token route, the
 * path lookup) in front of a `board dev-server`, as attach-workspace.test.ts does.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, before, test } from "node:test";
import { BOARD_APP, NO_BOARD_THERE, addressOf } from "./address.js";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";

const BOARD = `/api/cloud/cli/app/${encodeURIComponent(BOARD_APP)}/actor/cloud-Board-one`;
const PERSON = "ada";
/** The files the host's path lookup knows, by path, for the person: a board, a file of another app, their workspace. */
const FILES: Record<string, { app: string; id: string; role: string }> = {
  "/ada/Work/Team plan.board": { app: BOARD_APP, id: "cloud-Board-one", role: "owner" },
  "/ada/Notes": { app: "did:web:example.com:apps:notes", id: "cloud-Note-n1", role: "owner" },
  "/ada/Home": { app: BOARD_APP, id: "cloud-Workspace-w1", role: "owner" },
};

let dev: DevServer;
let origin = "";
let close: () => Promise<void>;
/** The paths the lookup was asked for, as the host decoded its query. */
const looked: string[] = [];

async function board(machine: string, ...argv: string[]) {
  process.env.XDG_CONFIG_HOME = machine;
  process.env.APPOS_CONFIG_DIR = join(machine, "board");
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
const machine = () => mkdtempSync(join(tmpdir(), "board-address-"));
const boardsFile = (m: string) => join(m, "board", "boards.json");
const attachedUrl = (m: string, prefix: string) => (JSON.parse(readFileSync(boardsFile(m), "utf8")) as { boards: Record<string, { url: string }> }).boards[prefix]?.url;
/** A rename or a move in appOS: the old address names nothing from then on, the new one the same file (no redirects). */
function rename(from: string, to: string): () => void {
  FILES[to] = FILES[from]!;
  delete FILES[from];
  return () => rename(to, from);
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "BOARD_SESSION", "CLAUDECODE"]) delete process.env[name];
  dev = await startDevServer();
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://host");
    const json = (status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const bearer = request.headers.authorization ?? "";
    if (url.pathname === "/.well-known/oauth-protected-resource") return response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>");
    if (url.pathname === "/api/auth/device/code") return json(200, { device_code: "dc", user_code: "ABCD-EFGH", verification_uri: `${origin}/device`, expires_in: 600, interval: 0 });
    if (url.pathname === "/api/auth/device/token") return json(200, { access_token: `access-${PERSON}`, refresh_token: "refresh", token_type: "Bearer", expires_in: 600 });
    if (url.pathname === "/api/auth/oauth2/userinfo") return bearer === `Bearer access-${PERSON}` ? json(200, { sub: PERSON, name: PERSON }) : json(401, { error: "invalid_token" });
    if (url.pathname === "/api/cloud/cli/path") {
      // appOS's lookup: the device login's token; the same 404 for a path that names nothing and one not shared.
      if (bearer !== `Bearer access-${PERSON}`) return json(401, { error: "signed-out", message: "Sign in with assistant-ui." });
      const p = url.searchParams.get("p") ?? "";
      looked.push(p);
      const file = FILES[p.split("/").map((s) => decodeURIComponent(s)).join("/")];
      return file ? json(200, file) : json(404, { error: "not-found", message: "Nothing at that address, or it isn't shared with you." });
    }
    if (url.pathname === "/api/cloud/cli/token") return json(200, { token: `app-${PERSON}`, expiresAt: Date.now() + 3_600_000 });
    if (bearer !== `Bearer app-${PERSON}`) return json(401, { error: "bad-token", message: "Sign in again." });
    if (url.pathname.endsWith("/actors")) return json(200, { actors: [] });
    if (!url.pathname.startsWith(`${BOARD}/`)) return json(404, { error: "no-actor", message: "No such live worker." });
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) if (typeof value === "string" && name !== "authorization" && name !== "host") headers.set(name, value);
    headers.set("authorization", `Bearer dev:${PERSON}`);
    const body = request.method === "GET" ? undefined : await new Response(Readable.toWeb(request) as ReadableStream).arrayBuffer();
    const answer = await fetch(`${dev.url}${url.pathname.slice(BOARD.length)}${url.search}`, { method: request.method, headers, body });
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

test("a board URL is a file's address when its path is a handle and a name or more, outside the host's /api/", () => {
  assert.equal(addressOf(new URL("https://appos.example/simon/Work/Q4%20plan.board")), "/simon/Work/Q4%20plan.board");
  assert.equal(addressOf(new URL("https://appos.example/simon/Team")), "/simon/Team");
  assert.equal(addressOf(new URL(`https://appos.example${BOARD}`)), undefined);
  assert.equal(addressOf(new URL("https://home.example/base/api/cloud/cli/app/did%3Aweb%3Ax/actor/Board-a")), undefined);
  assert.equal(addressOf(new URL("http://127.0.0.1:8787")), undefined);
  assert.equal(addressOf(new URL("https://appos.example/simon")), undefined);
});

test("attach by the board's address: it signs in, looks the address up and keeps the board's CLI URL", async () => {
  const laptop = machine();
  const attached = await board(laptop, "attach", `${origin}/ada/Work/Team%20plan.board`, "--name", "Team", "--prefix", "TEAM");
  assert.equal(attached.code, 0, attached.err);
  assert.match(attached.out, /^Open http:\/\/127\.0\.0\.1:\d+\/device\S* and confirm the code ABCD-EFGH\. Waiting…\nSigned in to http:\/\/127\.0\.0\.1:\d+ as ada\.\nAttached Team \(TEAM\) as ada, owner\./);
  assert.deepEqual(looked, ["/ada/Work/Team%20plan.board"]);
  assert.equal(attachedUrl(laptop, "TEAM"), `${origin}${BOARD}`);
  // Listed by its prefix and name (AUI-453); its URL is in --json.
  assert.equal((await board(laptop, "boards")).out, "TEAM  Team");
  assert.deepEqual(JSON.parse((await board(laptop, "boards", "--json")).out), { boards: { TEAM: { url: `${origin}${BOARD}`, name: "Team" } } });
});

test("the long CLI URL still attaches as it is, without a lookup", async () => {
  const desktop = machine();
  looked.length = 0;
  const attached = await board(desktop, "attach", `${origin}${BOARD}`);
  assert.equal(attached.code, 0, attached.err);
  assert.match(attached.out, /Attached Team \(TEAM\) as ada, owner\./);
  assert.deepEqual(looked, []);
  assert.equal(attachedUrl(desktop, "TEAM"), `${origin}${BOARD}`);
});

test("the board page's URL from the address bar (/a/<DID>/<id>) attaches as its CLI URL, without a lookup (AUI-459)", async () => {
  const m = machine();
  looked.length = 0;
  const page = `${origin}/a/${encodeURIComponent(BOARD_APP)}/cloud-Board-one`;
  assert.equal(addressOf(new URL(page)), undefined);
  // As the address bar has it, and as an invite link has it (its build and key aside).
  for (const url of [page, `${page}?h=${"a".repeat(32)}#k=${"K".repeat(32)}`]) {
    const attached = await board(m, "attach", url);
    assert.equal(attached.code, 0, attached.err);
    assert.match(attached.out, /Attached Team \(TEAM\) as ada, owner\./);
  }
  assert.deepEqual(looked, []);
  assert.equal(attachedUrl(m, "TEAM"), `${origin}${BOARD}`);
  // The person's workspace's page, or another app's file: no board there.
  for (const url of [`${origin}/a/${encodeURIComponent(BOARD_APP)}/cloud-Workspace-w1`, `${origin}/a/${encodeURIComponent("did:web:example.com:apps:notes")}/cloud-Note-n1`, `${origin}/a/not-a-did/cloud-Board-one`]) {
    const r = await board(machine(), "attach", url);
    assert.equal(r.code, 2, url);
    assert.equal(r.err, NO_BOARD_THERE, url);
  }
});

test("an address that names nothing, a file of another app or the person's workspace: one line, nothing attached", async () => {
  for (const path of ["/ada/Nothing", "/ben/Work/Team%20plan.board", "/ada/Notes", "/ada/Home"]) {
    const m = machine();
    const r = await board(m, "attach", `${origin}${path}`);
    assert.equal(r.code, 2, path);
    assert.equal(r.err, NO_BOARD_THERE, path);
    assert.match((await board(m, "boards")).out, /^No board is attached here/, path);
  }
});

test("a rename and a move of the board's file leave it attached: the CLI URL names it by its id, not by its address (AUI-453)", async () => {
  const m = machine();
  assert.equal((await board(m, "attach", `${origin}/ada/Work/Team%20plan.board`)).code, 0);
  const kept = readFileSync(boardsFile(m), "utf8");
  const back = rename("/ada/Work/Team plan.board", "/ada/Archive/Team.board");
  try {
    const added = await board(m, "add", "Plan after the move");
    assert.equal(added.code, 0, added.err);
    const tasks = await board(m, "tasks");
    assert.equal(tasks.code, 0, tasks.err);
    assert.match(tasks.out, /Plan after the move/);
    assert.equal((await board(m, "boards")).out, "TEAM  Team");
    assert.equal(readFileSync(boardsFile(m), "utf8"), kept);
    // The old address names nothing now; the new one is the board attached here already.
    const old = await board(machine(), "attach", `${origin}/ada/Work/Team%20plan.board`);
    assert.equal(old.err, NO_BOARD_THERE);
    const again = await board(m, "attach", `${origin}/ada/Archive/Team.board`);
    assert.equal(again.code, 0, again.err);
    assert.match(again.out, /Attached Team \(TEAM\) as ada, owner\./);
    assert.equal(readFileSync(boardsFile(m), "utf8"), kept);
  } finally {
    back();
  }
});

test("a boards.json as attach writes it today (each board's CLI URL and name) is read as it is: short lines, its URLs in --json, never rewritten", async () => {
  const m = machine();
  assert.equal((await board(m, "login", origin)).code, 0);
  // Two boards as a machine holds them now: one in the cloud ("cloud-Board-…"), one on a person's own host ("Board-…").
  const today = {
    boards: {
      TEAM: { url: `${origin}${BOARD}`, name: "Team" },
      LIFE: { url: `https://home.example.test/api/cloud/cli/app/${encodeURIComponent(BOARD_APP)}/actor/Board-dmh5eERdNEmtksOnyH9CBw`, name: "Life Board" },
    },
  };
  const written = `${JSON.stringify(today, null, 2)}\n`;
  mkdirSync(join(m, "board"), { recursive: true });
  writeFileSync(boardsFile(m), written);
  looked.length = 0;
  assert.equal((await board(m, "boards")).out, "TEAM  Team\nLIFE  Life Board");
  assert.deepEqual(JSON.parse((await board(m, "boards", "--json")).out), today);
  const tasks = await board(m, "tasks", "--board", "TEAM");
  assert.equal(tasks.code, 0, tasks.err);
  const back = rename("/ada/Work/Team plan.board", "/ada/Team.board");
  try {
    assert.equal((await board(m, "tasks", "--board", "TEAM")).code, 0);
  } finally {
    back();
  }
  assert.deepEqual(looked, []);
  assert.equal(readFileSync(boardsFile(m), "utf8"), written);
});

test("a board kept by its address (a boards.json written by hand) is kept by its CLI URL from the next command on, once and silently", async () => {
  const m = machine();
  const byAddress = (url: string) => `${JSON.stringify({ boards: { TEAM: { url, name: "Team" } } }, null, 2)}\n`;
  // Signed out: it stays as it is, and nothing asks for a sign-in on its behalf.
  mkdirSync(join(m, "board"), { recursive: true });
  writeFileSync(boardsFile(m), byAddress(`${origin}/ada/Work/Team%20plan.board`));
  const listed = await board(m, "boards");
  assert.equal(listed.out, "TEAM  Team");
  assert.equal(attachedUrl(m, "TEAM"), `${origin}/ada/Work/Team%20plan.board`);
  // Signed in: the next command looks it up once, keeps the CLI URL and goes on as asked.
  assert.equal((await board(m, "login", origin)).code, 0);
  looked.length = 0;
  const tasks = await board(m, "tasks");
  assert.equal(tasks.code, 0, tasks.err);
  assert.equal(tasks.err, "");
  assert.doesNotMatch(tasks.out, /address|api\/cloud/);
  assert.deepEqual(looked, ["/ada/Work/Team%20plan.board"]);
  assert.equal(readFileSync(boardsFile(m), "utf8"), byAddress(`${origin}${BOARD}`));
  // From then on it is the board's CLI URL: no lookup, and a rename doesn't reach it.
  const back = rename("/ada/Work/Team plan.board", "/ada/Old plan.board");
  try {
    assert.equal((await board(m, "tasks")).code, 0);
  } finally {
    back();
  }
  assert.deepEqual(looked, ["/ada/Work/Team%20plan.board"]);
});
