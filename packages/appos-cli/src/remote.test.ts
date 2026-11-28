/**
 * A command this CLI doesn't have goes to the board it is for (remote.ts, AUI-437): `POST <url>/cli { command, args,
 * cwd }` with this CLI's sign-in, agent and session, the answer's NDJSON printed as text with its exit code. A board
 * without the command answers 404 and the command is unknown here, as before; this CLI's own commands, and their
 * --help, never leave it. Named no board with several attached, it goes to each (`across`). Against a `board
 * dev-server` (the board's own commands, apps/board/src/actor/cli.ts) and a loopback board that answers what a test
 * asks of it.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { attached } from "./boards.js";
import { HELP, LOCAL, main } from "./cli.js";
import { saveBoards } from "./config.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { CUT, MAX_LINE, printAnswer, printable, runOnBoard } from "./remote.js";

/** A machine of its own: nothing here reads or writes the person's ~/.config. */
function machine() {
  const home = mkdtempSync(join(tmpdir(), "board-remote-"));
  process.env.XDG_CONFIG_HOME = home;
  process.env.APPOS_CONFIG_DIR = join(home, "board");
  return home;
}

async function board(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** An answer's bytes, in the chunks given. */
async function* chunks(...parts: (string | Uint8Array)[]): AsyncIterable<Uint8Array> {
  for (const part of parts) yield typeof part === "string" ? new TextEncoder().encode(part) : part;
}
async function printed(body: AsyncIterable<Uint8Array>) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await printAnswer(body, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out, err };
}

/** What the loopback board was sent: each POST /cli's body, authorization and agent headers. */
type Sent = { command: string; args: string[]; cwd: string; across?: true; tz?: string; authorization?: string; agent?: string; session?: string };
/**
 * The board's own commands (apps/board/src/actor/cli.ts COMMANDS): none of them is this CLI's. `thread` is this CLI's
 * again (AUI-465: it checks the owner's words against the devices paired here); the board keeps its copy for older CLIs.
 */
const BOARDS_OWN = ["tasks", "show", "log", "add", "note", "start", "finish", "claim", "release", "takeover", "assign", "ack", "watch", "unwatch", "review", "edit", "ending", "snooze", "rank", "step", "presence", "bosun", "members", "forward", "setup", "capabilities", "internal-names", "lanes"];
/** This machine's time zone, which every command takes along (the board reads a time with no zone in it). */
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
let fake: { url: string; sent: Sent[]; close: () => Promise<void> };
/**
 * The loopback board's commands: command → its answer (status and body). Anything else: 404 unknown-command. `across`:
 * how one that lists across boards has its answers joined (x-board-across); `key`: the task key one for a single board
 * names, which its one-board refusal says.
 */
const ANSWERS: Record<string, { status: number; body: string; across?: "merge" | "lines"; key?: string }> = {
  hello: { status: 200, body: `${JSON.stringify({ out: "Hello from the board" })}\n${JSON.stringify({ err: "\x1b[31mwarned\x1b[0m" })}\n${JSON.stringify({ exit: 3 })}\n` },
  cut: { status: 200, body: `${JSON.stringify({ out: "half" })}\n` },
  secret: { status: 403, body: JSON.stringify({ code: "forbidden", status: 403, message: "Viewers read the board." }) },
  listing: { status: 200, across: "merge", body: `${JSON.stringify({ out: "Fake (FAKE)\n  FAKE-1  One" })}\n${JSON.stringify({ exit: 0 })}\n` },
  json: { status: 200, across: "merge", body: `${JSON.stringify({ out: JSON.stringify({ boards: [{ n: 1 }], at: "first" }) })}\n${JSON.stringify({ exit: 0 })}\n` },
  oops: { status: 200, across: "merge", body: `${JSON.stringify({ err: "Missing a task key. See: board help" })}\n${JSON.stringify({ exit: 2 })}\n` },
  roster: { status: 200, across: "lines", body: `${JSON.stringify({ out: "FAKE:" })}\n${JSON.stringify({ out: "  ada  owner  id ada" })}\n${JSON.stringify({ exit: 0 })}\n` },
  stepping: { status: 200, key: "FAKE-7", body: `${JSON.stringify({ out: "FAKE-7 step 1: doing" })}\n${JSON.stringify({ exit: 0 })}\n` },
  // What boards from before this CLI answer: no /cli at all, and the first one's (it took { argv }).
  "no-route": { status: 404, body: JSON.stringify({ error: "not-found", message: "The board's routes are under /api/board/." }) },
  "old-body": { status: 400, body: JSON.stringify({ code: "bad-request", status: 400, message: 'Send { "argv": [strings] }.' }) },
};

async function bodyOf(request: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text;
}

let dev: DevServer;
before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "BOARD_SESSION", "CLAUDECODE"]) delete process.env[name];
  dev = await startDevServer();
  const sent: Sent[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      if (request.method !== "POST" || request.url !== "/cli") return response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ code: "not-found" }));
      const body = JSON.parse(await bodyOf(request)) as Sent;
      const header = (name: string) => (typeof request.headers[name] === "string" ? (request.headers[name] as string) : undefined);
      sent.push({ ...body, ...(header("authorization") && { authorization: header("authorization") }), ...(header("x-board-agent") && { agent: header("x-board-agent") }), ...(header("x-board-session") && { session: header("x-board-session") }) });
      const answer = ANSWERS[body.command];
      if (!answer) return response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ code: "unknown-command", message: "No." }));
      // As a board does: one for a single board, sent to every board, is refused before it runs, with the key it names.
      if (body.across && !answer.across) return response.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ code: "one-board", status: 409, message: "For one board.", ...(answer.key && { data: { key: answer.key } }) }));
      response.writeHead(answer.status, { "content-type": answer.status === 200 ? "application/x-ndjson" : "application/json", ...(body.across && answer.across && { "x-board-across": answer.across }) }).end(answer.body);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  fake = { url: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`, sent, close: () => new Promise((resolve) => server.close(() => resolve())) };
});
after(async () => {
  await dev.close();
  await fake.close();
});

test("the board's text is printed as text: escape sequences and control characters go, tab and newline stay", () => {
  assert.equal(printable("\x1b[1;31mred\x1b[0m and \x1b]8;;https://evil.example\x07a link\x1b]8;;\x1b\\, a bell\x07, a reset\x1bc."), "red and a link, a bell, a reset.");
  assert.equal(printable("line\r\nnext\tcol \x00\x08\x7f\u009b2J\u0085end\x1b"), "line\nnext\tcol 2Jend");
  assert.equal(printable("\x1bP+q544e\x1b\\title: \x1b]0;pwned\x07ok"), "title: ok");
  assert.equal(printable("TEAM-1  Fix the login — done ✓"), "TEAM-1  Fix the login — done ✓");
});

test("an answer is printed line by line as it comes, whatever its chunks, then exits with its code", async () => {
  const line = (o: object) => `${JSON.stringify(o)}\n`;
  const whole = line({ out: "Filed:\nTEAM-1  Fix the login ✓" }) + line({ err: "note: careful" }) + line({ out: "\x1b[2Jcleared?" }) + line({ exit: 0 });
  const bytes = new TextEncoder().encode(whole);
  // Split everywhere, the check mark's three bytes too.
  const parts = [...bytes].map((b) => Uint8Array.of(b));
  const got = await printed(chunks(...parts));
  assert.deepEqual(got, { code: 0, out: ["Filed:\nTEAM-1  Fix the login ✓", "cleared?"], err: ["note: careful"] });
  // The exit code is the board's, kept to 0-255; lines that aren't objects of out, err or exit are skipped.
  assert.equal((await printed(chunks('{"exit": 300}\n'))).code, 255);
  assert.equal((await printed(chunks('{"exit": -4}'))).code, 0);
  assert.deepEqual(await printed(chunks("not json\n", "[1]\n", '{"other": 1}\n', '{"out": 5}\n', '{"exit": 2}\n')), { code: 2, out: [], err: [] });
});

test("an answer cut before its exit code exits 75 and says so; nothing is retried", async () => {
  const cut = await printed(chunks('{"out": "half"}\n'));
  assert.equal(cut.code, CUT);
  assert.deepEqual(cut.out, ["half"]);
  assert.match(cut.err[0]!, /ended before the command did/);
  async function* dropped(): AsyncIterable<Uint8Array> {
    yield new TextEncoder().encode('{"out": "one"}\n{"ou');
    throw new Error("socket hang up");
  }
  assert.deepEqual((await printed(dropped())).code, CUT);
  assert.equal((await printed(chunks(""))).code, CUT);
});

test("a line over MAX_LINE is left out with a note, and the lines after it still print", async () => {
  const mb = "x".repeat(1024 * 1024);
  const big = Array.from({ length: Math.ceil(MAX_LINE / mb.length) + 1 }, () => mb);
  const got = await printed(chunks('{"out": "before"}\n{"out": "', ...big, '"}\n{"out": "after"}\n{"exit": 0}\n'));
  assert.deepEqual(got.out, ["before", "after"]);
  assert.equal(got.err.length, 1);
  assert.match(got.err[0]!, /over \d+ characters; it is left out/);
  assert.equal(got.code, 0);
  // A long line within it prints.
  assert.equal((await printed(chunks(`${JSON.stringify({ out: mb })}\n{"exit": 0}`))).out[0]!.length, mb.length);
});

test("a session line asks this machine to put the task the board filed into its session, before the lines after it print", async () => {
  const order: string[] = [];
  const io = { out: (t: string) => void order.push(`out ${t}`), err: (t: string) => void order.push(`err ${t}`) };
  const attach = async (key: string, session?: string) => {
    await new Promise((r) => setTimeout(r, 5));
    order.push(`attach ${key}${session ? ` ${session}` : ""}`);
  };
  const line = (o: object) => `${JSON.stringify(o)}\n`;
  const body = line({ out: "Filed:\nTEAM-3  Fix it" }) + line({ session: { attach: "TEAM-3", id: "s_1" } }) + line({ session: { attach: "TEAM-4" } }) + line({ session: { attach: 4 } }) + line({ err: "note: a title" }) + line({ exit: 0 });
  assert.equal(await printAnswer(chunks(body), io, { attach }), 0);
  assert.deepEqual(order, ["out Filed:\nTEAM-3  Fix it", "attach TEAM-3 s_1", "attach TEAM-4", "err note: a title"]);
  // Without a way to do it (a caller that passes none), the line is skipped; a failing one never fails the command.
  assert.equal(await printAnswer(chunks(body), io), 0);
  assert.equal(await printAnswer(chunks(body), io, { attach: async () => Promise.reject(new Error("down")) }), 0);
});

test("against a board: its own commands run there as this sign-in; one it doesn't have is undefined", async () => {
  machine();
  assert.equal((await board("attach", dev.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
  assert.equal((await board("add", "Fix the login redirect")).code, 0);
  const [team] = attached();
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (t: string) => out.push(t), err: (t: string) => err.push(t) };
  assert.equal(await runOnBoard(team!.client, "tasks", [], io), 0);
  assert.match(out.join("\n"), /TEAM-1 .*Fix the login redirect/);
  assert.equal(await runOnBoard(team!.client, "note", ["1", "From", "the", "board"], io), 0);
  assert.match((await board("show", "TEAM-1")).out, /From the board/);
  assert.equal(await runOnBoard(team!.client, "note", ["1"], io), 2);
  assert.equal(err.at(-1), "Missing the note's text. See: board help");
  assert.equal(await runOnBoard(team!.client, "frobnicate", [], io), undefined);
});

test("main: a command it doesn't have goes to the board, which answers it or says it has none", async () => {
  machine();
  saveBoards({ FAKE: { url: fake.url, name: "Fake", dev: "ada" } });
  fake.sent.length = 0;
  const hello = await board("hello", "--loud", "world");
  assert.deepEqual(hello, { code: 3, out: "Hello from the board", err: "warned" });
  assert.deepEqual(fake.sent, [{ command: "hello", args: ["--loud", "world"], cwd: process.cwd(), tz: TZ, authorization: "Bearer dev:ada" }]);
  // In an agent's session, the agent and its session go along, as on every request to the board's API.
  process.env.BOARD_AGENT = "nom";
  process.env.BOARD_SESSION = "s-1";
  try {
    assert.equal((await board("hello")).code, 3);
  } finally {
    delete process.env.BOARD_AGENT;
    delete process.env.BOARD_SESSION;
  }
  assert.deepEqual(fake.sent.at(-1), { command: "hello", args: [], cwd: process.cwd(), tz: TZ, authorization: "Bearer dev:ada", agent: "nom", session: "s-1" });
  fake.sent.splice(1);
  // Its --help is the board's too.
  assert.equal((await board("hello", "--help")).out, "Hello from the board");
  // Neither has it: unknown, as before. --help of it: this CLI's help.
  assert.deepEqual(await board("frobnicate", "x"), { code: 2, out: "", err: 'Unknown command "frobnicate". See: board help' });
  assert.equal((await board("frobnicate", "--help")).out, HELP);
  // The board's own commands are the board's now, --help too: this CLI has none of them.
  for (const command of BOARDS_OWN) assert.ok(!LOCAL.has(command), command);
  assert.ok(LOCAL.has("help"));
  // Its half of a command this CLI has too goes as well: board move <KEY> <phase>, board run beat|end (and their --help).
  const halves = fake.sent.length;
  for (const argv of [["move", "FAKE-1", "backlog", "--why", "Later"], ["run", "beat", "FAKE-1"], ["run", "end", "FAKE-1", "--help"]]) assert.equal((await board(...argv)).code, argv.includes("--help") ? 0 : 2, argv.join(" "));
  assert.deepEqual(fake.sent.splice(halves).map((s) => [s.command, s.args]), [["move", ["FAKE-1", "backlog", "--why", "Later"]], ["run", ["beat", "FAKE-1"]], ["run", ["end", "FAKE-1", "--help"]]]);
  // What the board refuses is said as any refusal; an answer cut short exits 75.
  const secret = await board("secret");
  assert.equal(secret.code, 1);
  assert.match(secret.err, /^refused \(forbidden\): Viewers read the board\.\n/);
  const cut = await board("cut");
  assert.equal(cut.code, 75);
  assert.equal(cut.out, "half");
  // A board older than this CLI says so: nothing ran there, and it runs them once updated.
  for (const command of ["no-route", "old-body"]) {
    const behind = await board(command);
    assert.equal(behind.code, 1, command);
    assert.match(behind.err, /^refused \(board-behind\): This board runs a build from before this CLI: it runs the board's own commands once it is updated\. Nothing was done\./);
  }
  // This CLI's own commands and their --help never go: the board heard only the commands above.
  assert.equal((await board("boards")).code, 0);
  assert.equal((await board("reply", "FAKE-1", "x", "--help")).out, HELP);
  assert.equal((await board("move", "FAKE-1", "--to", "TEAM", "--help")).out, HELP);
  assert.equal((await board("run", "start", "FAKE-1", "--help")).out, HELP);
  assert.deepEqual(fake.sent.map((s) => s.command), ["hello", "hello", "frobnicate", "frobnicate", "secret", "cut", "no-route", "old-body"]);
});

test("main: with several boards, --board or the first argument's key names the one; none named, each board, and one for a single board runs on none", async () => {
  machine();
  saveBoards({ FAKE: { url: fake.url, name: "Fake", dev: "ada" }, TEAM: { url: dev.url, name: "Team", dev: "ada" } });
  fake.sent.length = 0;
  // A command for one board, sent to each: refused there before it runs, and said as any command for one board is.
  const unnamed = await board("hello");
  assert.equal(unnamed.code, 2);
  assert.equal(unnamed.err, 'Several boards are attached (FAKE, TEAM): name one with --board <PREFIX>. For new work, "board routing" says which board takes what.');
  assert.equal(unnamed.out, "");
  assert.deepEqual(fake.sent.map((s) => [s.command, s.across]), [["hello", true]]);
  // The board's own: add on TEAM too, filed nowhere.
  const added = await board("add", "Filed nowhere");
  assert.equal(added.code, 2);
  assert.match(added.err, /^Several boards are attached \(FAKE, TEAM\)/);
  assert.doesNotMatch((await board("tasks", "--board", "TEAM")).out, /Filed nowhere/);
  fake.sent.length = 0;
  assert.equal((await board("hello", "--board", "fake")).code, 3);
  assert.equal((await board("hello", "FAKE-12")).code, 3);
  assert.deepEqual(fake.sent.map((s) => [s.command, s.args, s.across]), [["hello", ["--board", "fake"], undefined], ["hello", ["FAKE-12"], undefined]]);
  assert.match((await board("hello", "--board", "NOPE")).err, /No attached board has the prefix NOPE/);
  // Its --help is one board's: the first attached.
  fake.sent.length = 0;
  assert.equal((await board("hello", "--help")).code, 3);
  assert.deepEqual(fake.sent.map((s) => [s.command, s.args, s.across]), [["hello", ["--help"], undefined]]);
  // One that names its task after a subcommand (board step add <KEY>): the boards say the key, nothing ran, and it
  // runs on that key's board alone.
  fake.sent.length = 0;
  assert.deepEqual(await board("stepping", "add", "FAKE-7"), { code: 0, out: "FAKE-7 step 1: doing", err: "" });
  assert.deepEqual(fake.sent.map((s) => [s.command, s.across]), [["stepping", true], ["stepping", undefined]]);
  // On a real board: TEAM names its key (FAKE has no step command), and the step is TEAM-1's.
  const stepped = await board("step", "add", "TEAM-1", "Reproduce", "it");
  assert.equal(stepped.code, 0, stepped.err);
  assert.match(stepped.out, /^Step \d+ added to TEAM-1: agent\.run: Reproduce it$/);
  assert.match((await board("step", "done", "TEAM-1", "1", "--result", "Reproduced")).out, /^TEAM-1 step 1: closed: Reproduce it$/);
  // What agents guess for reading a task (AUI-492): board task <KEY> and board task show <KEY> are board show <KEY>,
  // where no board has a task command; board list says the command meant.
  const shown = await board("show", "TEAM-1");
  assert.equal(shown.code, 0, shown.err);
  for (const argv of [["task", "TEAM-1"], ["task", "show", "team-1"]]) assert.deepEqual(await board(...argv), shown, argv.join(" "));
  assert.deepEqual(await board("task", "show"), { code: 2, out: "", err: 'Unknown command "task". Did you mean: board show <KEY>? See: board help' });
  assert.deepEqual(await board("list"), { code: 2, out: "", err: 'Unknown command "list". Did you mean: board tasks? See: board help' });
  // A key of a board not attached here is said as for any key; a bare number names no board.
  assert.match((await board("step", "add", "NOPE-1", "x")).err, /^No attached board has the prefix NOPE\. Attached: FAKE, TEAM\.$/);
  assert.match((await board("step", "add", "1", "x")).err, /^Several boards are attached \(FAKE, TEAM\)/);
  // None has it: unknown.
  assert.deepEqual(await board("frobnicate"), { code: 2, out: "", err: 'Unknown command "frobnicate". See: board help' });
  // No board at all: unknown, with nothing to ask.
  machine();
  assert.deepEqual(await board("hello"), { code: 2, out: "", err: 'Unknown command "hello". See: board help. No board is attached here to run it: board attach <url>' });
});

test("main: one that lists across boards lists each, a blank line apart; one that can't be read says why; --json is one object", async () => {
  machine();
  saveBoards({ FAKE: { url: fake.url, name: "Fake", dev: "ada" }, AGAIN: { url: fake.url, name: "Again", dev: "ada" }, GONE: { url: "http://127.0.0.1:9", name: "Gone", dev: "ada" } });
  const listed = await board("listing");
  assert.equal(listed.code, 0);
  assert.match(listed.out, /^Fake \(FAKE\)\n {2}FAKE-1 {2}One\n\nFake \(FAKE\)\n {2}FAKE-1 {2}One\n\nGone \(GONE\): not read\. /);
  const json = await board("json", "--json");
  assert.equal(json.code, 0);
  const one = JSON.parse(json.out);
  assert.deepEqual([one.boards, one.at, one.unread.map((u: { board: string }) => u.board)], [[{ n: 1 }, { n: 1 }], "first", ["GONE"]]);
  // One whose boards answer `x-board-across: lines` (board members, presence): each board's lines one after another, as
  // the command printed them board by board; --json: each board's line as it is.
  const roster = await board("roster");
  assert.equal(roster.code, 0);
  assert.match(roster.out, /^FAKE:\n {2}ada {2}owner {2}id ada\nFAKE:\n {2}ada {2}owner {2}id ada\nGone \(GONE\): not read\. /);
  const lines = (await board("roster", "--json")).out.split("\n");
  assert.deepEqual([lines.length, lines[0], JSON.parse(lines.at(-1)!).board], [5, "FAKE:", "GONE"]);
  // A usage mistake is the same on every board: said once.
  saveBoards({ FAKE: { url: fake.url, name: "Fake", dev: "ada" }, AGAIN: { url: fake.url, name: "Again", dev: "ada" } });
  assert.deepEqual(await board("oops"), { code: 2, out: "", err: "Missing a task key. See: board help" });
});

test("board help: this CLI's help, then the board's own commands from the board", async () => {
  machine();
  const alone = await board("help");
  assert.equal(alone.code, 0);
  assert.ok(alone.out.startsWith(HELP));
  assert.match(alone.out, /A board's own commands are listed here once a board is attached: board attach <url>$/);
  assert.equal((await board("attach", dev.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
  const help = await board("help");
  assert.equal(help.code, 0, help.err);
  assert.ok(help.out.startsWith(`${HELP}\n\nThe board's own commands`), help.out.slice(HELP.length, HELP.length + 200));
  assert.match(help.out, /board finish <KEY> \[--reason <text>\]/);
  assert.match(help.out, /board step add <KEY> <text>/);
  // The help names no command of the board's itself (no list here): the board's lines are the board's.
  for (const name of BOARDS_OWN) assert.doesNotMatch(HELP, new RegExp(`^ {2}board ${name} `, "m"), name);
});

test("LOCAL holds every command this CLI runs, so none of them goes to a board for its --help", () => {
  const source = readFileSync(new URL("../src/cli.ts", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("async function run(command"), source.indexOf("\n}\n", source.indexOf("async function run(command")));
  const cases = [...body.matchAll(/^ {4}case "([^"]+)":/gm)].map((m) => m[1]!);
  assert.ok(cases.length > 30, `${cases.length} cases`);
  assert.deepEqual(cases.filter((c) => !LOCAL.has(c)), []);
});
