/**
 * Boards on any host: the board's URL names its host, and the CLI signs in there, keeps that login apart from other
 * hosts', and runs the same commands on every attached board. The hosts here are loopback servers that keep the
 * appOS host contract's CLI door (device grant, userinfo, the token route, the actor's CLI URL) in front of a
 * `board dev-server`, the way a personal host or the cloud keeps it in front of a Board actor.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, before, test } from "node:test";
import { defaultCredentialsFile } from "aui-auth/cli";
import { BOARD_APP } from "./auth.js";
import { attached } from "./boards.js";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { stream } from "./stream.js";

const home = mkdtempSync(join(tmpdir(), "board-hosts-"));
const ACTOR = `/api/cloud/cli/app/${encodeURIComponent(BOARD_APP)}/actor/Board-one`;

type Host = { origin: string; url: string; seen: string[]; close: () => Promise<void> };

const listen = (server: Server) =>
  new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`)));

/**
 * A host for one board: its own sign-in for one person (`person`), unless `issuer` names another provider in its
 * protected-resource document; then that provider answers userinfo and the host only runs the device grant.
 */
async function startHost(board: DevServer, person: string, issuer?: { origin: string; seen: string[] }): Promise<Host> {
  const seen: string[] = [];
  let origin = "";
  const server = createServer(async (request, response) => {
    const path = request.url ?? "/";
    seen.push(`${request.method} ${path.split("?")[0]}`);
    const json = (status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const bearer = request.headers.authorization ?? "";
    if (path === "/.well-known/oauth-protected-resource") return issuer ? json(200, { resource: origin, authorization_servers: [issuer.origin] }) : response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>");
    if (path === "/api/auth/device/code") return json(200, { device_code: "dc", user_code: "ABCD-EFGH", verification_uri: `${origin}/device`, verification_uri_complete: `${origin}/device?user_code=ABCD-EFGH`, expires_in: 600, interval: 0 });
    if (path === "/api/auth/device/token") return json(200, { access_token: `access-${person}`, refresh_token: "refresh", token_type: "Bearer", expires_in: 600 });
    if (path === "/api/auth/device/revoke") return json(200, {});
    if (path === "/api/auth/oauth2/userinfo" && !issuer) return bearer === `Bearer access-${person}` ? json(200, { sub: person, name: person }) : json(401, { error: "invalid_token" });
    if (path === "/api/cloud/cli/token") return bearer === `Bearer access-${person}` ? json(200, { token: `app-${person}`, expiresAt: Date.now() + 3_600_000 }) : json(401, { error: "signed-out", message: "Sign in." });
    if (path.startsWith(`${ACTOR}/`)) {
      if (bearer !== `Bearer app-${person}`) return json(401, { error: "bad-token", message: "Sign in again." });
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) if (typeof value === "string" && name !== "authorization" && name !== "host") headers.set(name, value);
      headers.set("authorization", `Bearer dev:${person}`);
      const body = request.method === "GET" ? undefined : await new Response(Readable.toWeb(request) as ReadableStream).arrayBuffer(); // Bytes as sent: a file's upload too.
      // The client hanging up ends the request to the board (the events lane stays open until then).
      const gone = new AbortController();
      response.on("close", () => gone.abort());
      try {
        const answer = await fetch(`${board.url}${path.slice(ACTOR.length)}`, { method: request.method, headers, body, signal: gone.signal });
        response.writeHead(answer.status, Object.fromEntries(answer.headers));
        if (!answer.body) return response.end();
        return Readable.fromWeb(answer.body as never).on("error", () => response.destroy()).pipe(response);
      } catch {
        return response.destroy();
      }
    }
    return json(404, { error: "not-found" });
  });
  origin = await listen(server);
  return { origin, url: `${origin}${ACTOR}`, seen, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/** A provider apart from the host: it only says who an access token is. */
async function startIssuer(person: string) {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    const ok = request.url === "/api/auth/oauth2/userinfo" && request.headers.authorization === `Bearer access-${person}`;
    response.writeHead(ok ? 200 : 401, { "content-type": "application/json" }).end(JSON.stringify(ok ? { sub: person, name: person } : { error: "invalid_token" }));
  });
  const origin = await listen(server);
  return { origin, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

async function board(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

let local: DevServer;
let behind: DevServer;
let behindCloud: DevServer;
let host: Host;
let cloud: Host;
let provider: Awaited<ReturnType<typeof startIssuer>>;

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "BOARD_SESSION", "CLAUDECODE"]) delete process.env[name];
  process.env.XDG_CONFIG_HOME = home;
  process.env.APPOS_CONFIG_DIR = join(home, "board");
  process.env.BOARD_DEV_USER = "ada";
  [local, behind, behindCloud, provider] = await Promise.all([startDevServer(), startDevServer(), startDevServer(), startIssuer("ada@cloud")]);
  [host, cloud] = await Promise.all([startHost(behind, "ada"), startHost(behindCloud, "ada@cloud", provider)]);
});
after(async () => {
  await Promise.all([local.close(), behind.close(), behindCloud.close(), host.close(), cloud.close(), provider.close()]);
});

test("attach signs in with the board's own host: the device grant, userinfo and the token route are all at its origin", async () => {
  assert.equal((await board("attach", local.url, "--name", "Here", "--prefix", "HERE")).code, 0);
  const attachedThere = await board("attach", host.url, "--name", "There", "--prefix", "THERE");
  assert.equal(attachedThere.code, 0, attachedThere.err);
  assert.match(attachedThere.out, new RegExp(`Open ${host.origin}/device\\?user_code=ABCD-EFGH and confirm the code ABCD-EFGH`));
  assert.match(attachedThere.out, new RegExp(`Signed in to ${host.origin} as ada\\.`));
  assert.match(attachedThere.out, /Attached There \(THERE\) as ada, owner\./);
  for (const route of ["POST /api/auth/device/code", "POST /api/auth/device/token", "GET /api/auth/oauth2/userinfo", "POST /api/cloud/cli/token"]) assert.ok(host.seen.includes(route), `${route}: ${host.seen.join(", ")}`);
  // The login is the host's own, for the Board: kept under its origin as issuer and client, and the app.
  assert.ok(existsSync(defaultCredentialsFile(host.origin, `${host.origin} ${BOARD_APP}`)));
  assert.deepEqual(JSON.parse(readFileSync(join(home, "board", "hosts.json"), "utf8")), { [host.origin]: { issuer: host.origin } });
});

test("a host that names its provider: userinfo there, the device grant and the token still on the host", async () => {
  const attachedCloud = await board("attach", cloud.url, "--name", "Cloud", "--prefix", "CLOUD");
  assert.equal(attachedCloud.code, 0, attachedCloud.err);
  assert.deepEqual(provider.seen, ["GET /api/auth/oauth2/userinfo"]);
  assert.ok(cloud.seen.includes("POST /api/auth/device/code") && cloud.seen.includes("POST /api/cloud/cli/token"));
  assert.ok(!cloud.seen.includes("GET /api/auth/oauth2/userinfo"));
  assert.ok(existsSync(defaultCredentialsFile(provider.origin, cloud.origin)));
  const who = await board("whoami");
  assert.equal(who.code, 0);
  assert.equal(who.out, [`${host.origin}: signed in as ada.`, `${cloud.origin}: signed in as ada@cloud.`, "HERE: a board on this machine, as ada."].join("\n"));
  // Already signed in everywhere: a bare login asks nobody.
  const before = host.seen.length;
  assert.match((await board("login")).out, /Already signed in to .* as ada\./);
  assert.equal(host.seen.length, before);
});

test("the same commands on every board: add, list, reply, and one stream for all of them", async () => {
  for (const prefix of ["HERE", "THERE", "CLOUD"]) assert.equal((await board("add", `Plan on ${prefix}`, "--board", prefix)).code, 0);
  const tasks = await board("tasks");
  for (const prefix of ["HERE", "THERE", "CLOUD"]) assert.match(tasks.out, new RegExp(`${prefix}-1 .*Plan on ${prefix}`));
  process.env.BOARD_SESSION = "s-hosts";
  try {
    const boards = attached({ agent: "s-hosts", session: "s-hosts" });
    for (const b of boards) await b.client.command("agent.register", { id: "s-hosts", name: "hosts", harness: "other", kind: "session", cwd: home, session: "s-hosts" });
    const seen: string[] = [];
    const controller = new AbortController();
    const following = stream(boards, { from: "now", signal: controller.signal, write: (line) => seen.push(line), retryMs: 20, beatMs: 60_000, starts: true });
    for (let i = 0; i < 100 && seen.filter((l) => l.includes('"kind":"start"')).length < 3; i++) await new Promise((r) => setTimeout(r, 20));
    process.env.BOARD_SESSION = "";
    for (const prefix of ["HERE", "THERE", "CLOUD"]) {
      assert.equal((await board("assign", `${prefix}-1`, "--to", prefix === "CLOUD" ? "ada@cloud" : "ada")).code, 0);
      assert.equal((await board("start", `${prefix}-1`, "--agent", "s-hosts")).code, 0);
    }
    for (let i = 0; i < 200 && ["HERE", "THERE", "CLOUD"].some((p) => !seen.some((l) => l.includes(`"task":"${p}-1"`))); i++) await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    await following;
    for (const prefix of ["HERE", "THERE", "CLOUD"]) assert.ok(seen.some((l) => l.includes(`"board":"${prefix}"`) && l.includes(`"task":"${prefix}-1"`)), `${prefix}: ${seen.join("\n")}`);
    process.env.BOARD_SESSION = "s-hosts";
    for (const prefix of ["HERE", "THERE", "CLOUD"]) {
      const replied = await board("reply", `${prefix}-1`, `Done on ${prefix}`, "--json");
      assert.equal(replied.code, 0, replied.err);
      assert.deepEqual(JSON.parse(replied.out).by.agent, "s-hosts");
    }
  } finally {
    delete process.env.BOARD_SESSION;
  }
});

test("signing out of one host leaves the others signed in", async () => {
  assert.equal((await board("logout", host.origin)).out, `Signed out of ${host.origin}.`);
  assert.ok(!existsSync(defaultCredentialsFile(host.origin, `${host.origin} ${BOARD_APP}`)));
  const who = await board("whoami");
  assert.match(who.out, new RegExp(`${host.origin}: not signed in\\. Run: board login ${host.origin}`));
  assert.match(who.out, new RegExp(`${cloud.origin}: signed in as ada@cloud\\.`));
  const refused = await board("tasks", "--board", "THERE");
  assert.equal(refused.code, 2);
  assert.equal(refused.err, `Not signed in to ${host.origin}. Run: board login ${host.origin}`);
  assert.equal((await board("tasks", "--board", "CLOUD")).code, 0);
  // Every board's open tasks in one list; the one that can't be read says why, the others still list.
  const all = await board("tasks");
  assert.equal(all.code, 0, all.err);
  assert.match(all.out, /HERE-1 .*Plan on HERE/);
  assert.match(all.out, /CLOUD-1 .*Plan on CLOUD/);
  assert.match(all.out, new RegExp(`There \\(THERE\\): not read\\. Not signed in to ${host.origin}`));
  const json = JSON.parse((await board("tasks", "--json")).out);
  assert.deepEqual([json.boards.map((d: any) => d.board.prefix).sort(), json.unread.map((u: any) => u.board)], [["CLOUD", "HERE"], ["THERE"]]);
});

test("board inbox: every attached board's Inbox in one list, oldest first; a placed message isn't in it; a board that can't be read says why", async () => {
  // THERE is signed out (the test above): HERE and CLOUD still list.
  const post = async (prefix: string, text: string) => {
    const sent = await board("reply", "INBOX", text, "--board", prefix, "--json");
    assert.equal(sent.code, 0, sent.err);
    await new Promise((r) => setTimeout(r, 5));
    return JSON.parse(sent.out).id as string;
  };
  const first = await post("HERE", "Book the venue");
  const second = await post("CLOUD", "Ask the team about the offsite");
  const third = await post("HERE", "Renew the domain");
  const placed = await board("place", third, "--new", "Renew the domain", "--board", "HERE");
  assert.equal(placed.code, 0, placed.err);

  const all = await board("inbox");
  assert.equal(all.code, 0, all.err);
  const lines = all.out.split("\n");
  assert.match(lines[0]!, new RegExp(`^HERE {3}${first} {2}\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d {2}ada: Book the venue$`));
  assert.match(lines[1]!, new RegExp(`^CLOUD {2}${second} {2}.* {2}ada@cloud: Ask the team about the offsite$`));
  assert.equal(lines[2], `There (THERE): not read. Not signed in to ${host.origin}. Run: board login ${host.origin}`);
  assert.equal(lines.length, 3);
  assert.ok(!all.out.includes(third));

  const json = JSON.parse((await board("inbox", "--json")).out);
  assert.deepEqual(json.messages.map((m: any) => [m.board, m.id, m.task, m.text]), [["HERE", first, "INBOX", "Book the venue"], ["CLOUD", second, "INBOX", "Ask the team about the offsite"]]);
  assert.deepEqual(json.unread.map((u: any) => u.board), ["THERE"]);

  // One board: its own; the one that can't be read is an error, as board tasks --board.
  assert.deepEqual(JSON.parse((await board("inbox", "--board", "CLOUD", "--json")).out).messages.map((m: any) => m.id), [second]);
  const refused = await board("inbox", "--board", "THERE");
  assert.equal(refused.code, 2);
  assert.equal(refused.err, `Not signed in to ${host.origin}. Run: board login ${host.origin}`);
});

test("board place onto another board's task: the message goes with a copy of its file, which opens there and takes replies; here only Moved to … is left; again changes nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "board-place-"));
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 1500 }, (_, i) => i % 251)]);
  writeFileSync(join(dir, "shot.png"), png);
  // The owner's word in HERE's Inbox, with a screenshot uploaded to HERE (where the message is).
  const sent = await board("reply", "INBOX", "The upload fails like this", "--attach", join(dir, "shot.png"), "--board", "HERE", "--json");
  assert.equal(sent.code, 0, sent.err);
  const { id, attachments } = JSON.parse(sent.out) as { id: string; at: string; attachments: { id: string }[] };
  const original = attachments[0]!.id;
  const key = JSON.parse((await board("add", "Fix the upload", "--board", "CLOUD", "--json")).out).task.key as string;
  assert.match(key, /^CLOUD-\d+$/);

  const placed = await board("place", id, key);
  assert.equal(placed.code, 0, placed.err);
  assert.equal(placed.out, `Placed ${id} in ${key} (Fix the upload) on CLOUD, with its file. Reply there: board reply ${key} '…'`);

  // There: the same message (its id, words, time), in person, with its own copy of the file, which opens.
  const there = JSON.parse((await board("thread", key, "--json")).out) as { messages: { id: string; text: string; at: string; by: unknown; placed?: unknown; attachments?: { id: string; name: string }[] }[] };
  const copy = there.messages.find((m) => m.id === id)!;
  assert.equal(copy.text, "The upload fails like this");
  assert.deepEqual(copy.by, { member: "ada@cloud" });
  assert.ok(copy.placed);
  assert.equal(copy.attachments?.length, 1);
  assert.notEqual(copy.attachments![0]!.id, original);
  const got = await board("attachment", "get", copy.attachments![0]!.id, "--out", join(dir, "there.png"), "--board", "CLOUD");
  assert.equal(got.code, 0, got.err);
  assert.deepEqual(new Uint8Array(readFileSync(join(dir, "there.png"))), png);
  // A reply there with a file is taken.
  const replied = await board("reply", key, "Same here", "--attach", join(dir, "shot.png"), "--json");
  assert.equal(replied.code, 0, replied.err);

  // Here: Moved to … in its place; no copy of the message or its file is left.
  const inbox = JSON.parse((await board("thread", "INBOX", "--board", "HERE", "--json")).out) as { messages: { id: string; text: string }[] };
  assert.ok(!inbox.messages.some((m) => m.id === id));
  assert.equal(inbox.messages.at(-1)!.text, "Moved to “Fix the upload”");
  let gone = false;
  for (let i = 0; i < 50 && !gone; i++) {
    gone = (await board("attachment", "get", original, "--out", join(dir, "here.png"), "--board", "HERE")).code !== 0;
    if (!gone) await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(gone, "the file here is deleted once the message left");

  // The same place again: it's there already; nothing is copied or moved twice.
  const again = await board("place", id, key, "--board", "HERE");
  assert.equal(again.code, 0, again.err);
  assert.equal(again.out, `${id} is in ${key} already. Reply there: board reply ${key} '…'`);
  const after = JSON.parse((await board("thread", key, "--json")).out) as { messages: { id: string }[] };
  assert.equal(after.messages.filter((m) => m.id === id).length, 1);

  // No such message: refused, nothing placed.
  const missing = await board("place", "m_000000000000", key, "--board", "HERE");
  assert.equal(missing.code, 2);
  assert.match(missing.err, /No message m_000000000000/);
});
