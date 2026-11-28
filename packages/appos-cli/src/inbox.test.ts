/**
 * A person's own Inbox through the CLI (inbox.ts), against a board on this machine and its owner's Inbox beside it
 * (`board dev-server` serves one at <url>/inbox): attach it, add to it, list it with the boards' Inboxes, place an entry
 * on a task (redacted or as written, as its owner's own words at the time written, once however often it is placed),
 * its new entries on `board stream`, and nobody but its owner reading it.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { main } from "./cli.js";
import { startDevServer, type DevServer } from "./dev/server.js";
import { entriesText, inboxBrief, inboxClient } from "./inbox.js";
import { attached } from "./boards.js";
import { stream } from "./stream.js";

let server: DevServer;
const dirs = { ada: mkdtempSync(join(tmpdir(), "board-inbox-ada-")), ben: mkdtempSync(join(tmpdir(), "board-inbox-ben-")) };

async function board(who: keyof typeof dirs, ...argv: string[]) {
  process.env.APPOS_CONFIG_DIR = dirs[who];
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

before(async () => {
  for (const name of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CODEX_THREAD_ID", "BOARD_AGENT", "CLAUDECODE", "BOARD_SESSION"]) delete process.env[name];
  server = await startDevServer();
  assert.equal((await board("ada", "attach", server.url, "--dev-user", "ada", "--name", "Team", "--prefix", "TEAM")).code, 0);
  assert.equal((await board("ada", "add", "Plan the offsite", "--start")).code, 0);
});
after(() => server.close());

test("an Inbox is attached by its URL, takes entries, and lists them before the boards' Inboxes", async () => {
  const none = await board("ada", "inbox", "add", "hello");
  assert.equal(none.code, 2);
  assert.match(none.err, /No Inbox of yours is attached here/);
  assert.match((await board("ada", "inbox", "attach", server.url, "--dev-user", "ada")).err, /isn't an Inbox/);
  const attachedIt = await board("ada", "inbox", "attach", `${server.url}/inbox`, "--dev-user", "ada");
  assert.equal(attachedIt.code, 0, attachedIt.err);
  assert.match(attachedIt.out, /Attached your Inbox: 0 entries wait/);
  const added = await board("ada", "inbox", "add", "Book the venue for the offsite\nand my dentist on Friday", "--source", "phone", "--json");
  assert.equal(added.code, 0, added.err);
  const entry = JSON.parse(added.out) as { id: string; source: string };
  assert.equal(entry.source, "phone");
  assert.match((await board("ada", "inbox", "add", "x", "--source", "fax")).err, /--source is one of/);
  const listed = await board("ada", "inbox");
  assert.match(listed.out, new RegExp(`Your Inbox \\(1 waiting to be placed\\):\\n  ${entry.id}  .{16}  phone: Book the venue for the offsite`));
  assert.match(listed.out, /No message waits in any attached board's Inbox/);
});

test("an entry is placed on a task as its owner's own words, redacted when asked, once; the Inbox keeps the original and where it went", async () => {
  const entry = JSON.parse((await board("ada", "inbox", "add", "Book the venue; also my dentist on Friday", "--json")).out) as { id: string; at: number };
  const placed = await board("ada", "place", entry.id, "TEAM-1", "--text", "Book the venue");
  assert.equal(placed.code, 0, placed.err);
  assert.match(placed.out, new RegExp(`Placed ${entry.id} on TEAM-1 \\(the board has the words you gave`));
  const again = await board("ada", "place", entry.id, "TEAM-1", "--text", "Book the venue");
  assert.equal(again.code, 0, again.err);
  const thread = JSON.parse((await board("ada", "thread", "TEAM-1", "--json")).out) as { messages: { id: string; text: string; by: { member: string; agent?: string }; at: string; placed?: unknown }[] };
  const copies = thread.messages.filter((m) => m.id === `m_${entry.id}`);
  assert.equal(copies.length, 1, "placed twice, posted once");
  assert.equal(copies[0]!.text, "Book the venue", "the board has only the redacted words");
  assert.deepEqual(copies[0]!.by, { member: "ada" }, "its owner in person");
  assert.equal(copies[0]!.at, new Date(entry.at).toISOString(), "at the time written");
  assert.ok(copies[0]!.placed, "marked as placed from an Inbox");
  assert.ok(!JSON.stringify(thread).includes("dentist"), "the private part is nowhere on the board");
  const all = JSON.parse((await board("ada", "inbox", "--all", "--json")).out) as { entries: { id: string; text: string; placement?: { task: string; text?: string } }[] };
  const kept = all.entries.find((e) => e.id === entry.id)!;
  assert.equal(kept.text, "Book the venue; also my dentist on Friday", "the original stays in the Inbox");
  assert.deepEqual([kept.placement?.task, kept.placement?.text], ["TEAM-1", "Book the venue"]);
  assert.match((await board("ada", "inbox", "--all")).out, new RegExp(`${entry.id} .*→ TEAM-1 \\(redacted\\)`));
  // Elsewhere once placed: refused, nothing posted.
  assert.equal((await board("ada", "add", "Another task")).code, 0);
  const elsewhere = await board("ada", "place", entry.id, "TEAM-2");
  assert.equal(elsewhere.code, 2);
  assert.match(elsewhere.err, /is placed on TEAM-1 already/);
  // As written, on a new task.
  const plain = JSON.parse((await board("ada", "inbox", "add", "Order team shirts", "--json")).out) as { id: string };
  const fresh = await board("ada", "place", plain.id, "--new", "--json");
  assert.equal(fresh.code, 0, fresh.err);
  const key = (JSON.parse(fresh.out) as { task: string }).task;
  assert.match((await board("ada", "show", key)).out, /Order team shirts/);
  // The task keeps the message it began from: the copy on its board (AUI-151: the Inbox's line offers his answers).
  assert.equal(JSON.parse((await board("ada", "show", key, "--json")).out).task.fromMessage, `m_${plain.id}`);
  assert.equal((JSON.parse((await board("ada", "thread", key, "--json")).out) as { messages: { text: string }[] }).messages.at(-1)?.text, "Order team shirts");
  // --text is only for an Inbox entry.
  assert.match((await board("ada", "place", "m_nope", "TEAM-1", "--text", "x")).err, /--text is for an entry of your own Inbox/);
});

test("Move back: the board's copy is deleted, as its owner in person, and the entry waits again; again, nothing more", async () => {
  const entry = JSON.parse((await board("ada", "inbox", "add", "Wrong board for this one", "--json")).out) as { id: string };
  assert.equal((await board("ada", "place", entry.id, "TEAM-1")).code, 0);
  // Run by her agent: the delete still goes as her (an agent deletes only its own replies).
  process.env.BOARD_AGENT = "bot";
  try {
    const back = await board("ada", "place", "--back", entry.id);
    assert.equal(back.code, 0, back.err);
    assert.match(back.out, new RegExp(`Moved ${entry.id} back from TEAM-1`));
    const again = await board("ada", "place", entry.id, "--back");
    assert.equal(again.code, 0, again.err);
    assert.match(again.out, /isn't placed: it waits in your Inbox/);
  } finally {
    delete process.env.BOARD_AGENT;
  }
  const thread = JSON.parse((await board("ada", "thread", "TEAM-1", "--json")).out) as { messages: { id: string; text: string; deleted?: unknown }[] };
  const copy = thread.messages.find((m) => m.id === `m_${entry.id}`);
  assert.ok(!copy || !copy.text.includes("Wrong board"), JSON.stringify(copy));
  const waiting = JSON.parse((await board("ada", "inbox", "--json")).out) as { entries: { id: string }[] };
  assert.ok(waiting.entries.some((e) => e.id === entry.id), "it waits again");
  assert.match((await board("ada", "place", "--back", "m_nope")).err, /isn't an entry of your Inbox/);
});

test("files on an entry: added with it, listed, and copied to the board when it is placed, once", async () => {
  const path = join(dirs.ada, "venues.txt");
  writeFileSync(path, "Hall A\nHall B\n");
  const added = await board("ada", "inbox", "add", "The venue shortlist", "--file", path, "--json");
  assert.equal(added.code, 0, added.err);
  const entry = JSON.parse(added.out) as { id: string; files: { id: string; name: string; size: number }[] };
  assert.deepEqual(entry.files.map((f) => [f.name, f.size]), [["venues.txt", 14]]);
  assert.match((await board("ada", "inbox")).out, new RegExp(`${entry.id} .*The venue shortlist  \\[venues.txt\\]`));
  const onlyFile = await board("ada", "inbox", "add", "--file", path, "--json");
  assert.equal(onlyFile.code, 0, onlyFile.err);
  assert.match((await board("ada", "inbox", "add", "x", "--file", join(dirs.ada, "nope.txt"))).err, /Can't read .*nope.txt: no such file/);
  assert.equal((await board("ada", "place", entry.id, "TEAM-1")).code, 0);
  assert.equal((await board("ada", "place", entry.id, "TEAM-1")).code, 0);
  const thread = JSON.parse((await board("ada", "thread", "TEAM-1", "--json")).out) as { messages: { id: string; attachments?: { id: string; name: string; size: number }[] }[] };
  const copies = thread.messages.filter((m) => m.id === `m_${entry.id}`);
  assert.equal(copies.length, 1);
  assert.deepEqual(copies[0]!.attachments?.map((a) => [a.name, a.size]), [["venues.txt", 14]]);
  assert.notEqual(copies[0]!.attachments![0]!.id, entry.files[0]!.id, "the board's own copy of the file");
  const out = join(dirs.ada, "got.txt");
  assert.equal((await board("ada", "attachment", "get", copies[0]!.attachments![0]!.id, "--out", out)).code, 0);
  assert.equal(readFileSync(out, "utf8"), "Hall A\nHall B\n");
});

test("only its owner reads an Inbox", async () => {
  assert.equal((await board("ben", "attach", server.url, "--dev-user", "ben")).code, 0);
  const ben = await board("ben", "inbox", "attach", `${server.url}/inbox`, "--dev-user", "ben");
  assert.notEqual(ben.code, 0);
  assert.match(ben.err, /A workspace and its Inbox answer only their owner/);
});

test("an entry's mode (Listen, Suggest, Build: picked beside Send) is kept: listed, told to the agent first, and on the placed copy", async () => {
  process.env.APPOS_CONFIG_DIR = dirs.ada;
  const inbox = inboxClient({})!;
  const { entry } = await inbox.inboxCommand("inbox.post", { text: "Just thinking out loud: the offsite could be in March", board: "TEAM", task: "TEAM-1", mode: "listen" });
  assert.equal(entry.mode, "listen");
  assert.match((await board("ada", "inbox")).out, new RegExp(`${entry.id} .* in TEAM-1 \\(listen mode\\): Just thinking out loud`));
  const brief = inboxBrief({ seq: 1, at: entry.at, type: "inbox.posted", entry })!;
  assert.equal(brief.mode, "listen");
  assert.equal(brief.text, "Your owner wrote in their Inbox (written in TEAM-1), from typed: (Listen mode: just listen; no suggestions, build nothing) Just thinking out loud: the offsite could be in March");
  const auto = inboxBrief({ seq: 2, at: entry.at, type: "inbox.posted", entry: { ...entry, mode: undefined } })!;
  assert.equal(auto.mode, undefined);
  assert.equal(auto.text, "Your owner wrote in their Inbox (written in TEAM-1), from typed: Just thinking out loud: the offsite could be in March");
  const placed = await board("ada", "place", entry.id, "TEAM-1");
  assert.equal(placed.code, 0, placed.err);
  const copy = (JSON.parse((await board("ada", "thread", "TEAM-1", "--json")).out) as { messages: { id: string; mode?: string }[] }).messages.find((m) => m.id === `m_${entry.id}`)!;
  assert.equal(copy.mode, "listen");
  await assert.rejects(inbox.inboxCommand("inbox.post", { text: "Hm", mode: "shout" }), /mode is one of listen, suggest, build/);
});

test("an entry that follows up another (written in that message's view on the page) says so, listed and on the stream", () => {
  const entry = { id: "e_more", text: "In March, I think", at: Date.UTC(2026, 10, 24, 22, 40), source: "typed", replyTo: "e_first" };
  assert.match(entriesText([entry], false), /e_more .* typed \(follows up e_first\): In March, I think/);
  const brief = inboxBrief({ seq: 3, at: entry.at, type: "inbox.posted", entry })!;
  assert.equal(brief.text, "Your owner wrote in their Inbox (a follow-up to e_first), from typed: In March, I think");
  assert.match(brief.next!, /^place it with e_first \(where that one goes\): board place e_more <KEY>/);
  assert.deepEqual(brief.followsUp, { message: "e_first" });
  // That one placed: the task it went to, which is where this one goes.
  const placed = inboxBrief({ seq: 3, at: entry.at, type: "inbox.posted", entry }, (id) => (id === "e_first" ? { board: "TEAM", task: "TEAM-4" } : undefined))!;
  assert.equal(placed.text, "Your owner wrote in their Inbox (a follow-up to e_first, placed on TEAM-4), from typed: In March, I think");
  assert.match(placed.next!, /^place it where e_first went: board place e_more TEAM-4;/);
  assert.deepEqual(placed.followsUp, { message: "e_first", board: "TEAM", task: "TEAM-4" });
});

test("board stream: a follow-up of an entry placed before the stream started names the task that one went to", async () => {
  process.env.APPOS_CONFIG_DIR = dirs.ada;
  const inbox = inboxClient({})!;
  const { entry: first } = await inbox.inboxCommand("inbox.post", { text: "Plan the offsite" });
  assert.equal((await board("ada", "place", first.id, "TEAM-1")).code, 0);
  const head = (await inbox.inboxInfo()).head;
  const { entry: more } = await inbox.inboxCommand("inbox.post", { text: "in March", replyTo: first.id });
  const lines: string[] = [];
  const stop = new AbortController();
  const done = stream([], { signal: stop.signal, write: (l) => lines.push(l), from: head, json: true, inbox, retryMs: 50 });
  const started = Date.now();
  while (!lines.some((l) => l.includes(more.id)) && Date.now() - started < 5_000) await new Promise((r) => setTimeout(r, 20));
  stop.abort();
  await done;
  const brief = lines.map((l) => JSON.parse(l) as { kind: string; brief?: { message: string; next?: string; followsUp?: unknown } }).find((l) => l.kind === "event" && l.brief?.message === more.id)!.brief!;
  assert.deepEqual(brief.followsUp, { message: first.id, board: "TEAM", task: "TEAM-1" });
  assert.match(brief.next!, new RegExp(`^place it where ${first.id} went: board place ${more.id} TEAM-1;`));
});

test("board stream carries the Inbox's new entries, whole, with what to do; placing one is no news", async () => {
  process.env.APPOS_CONFIG_DIR = dirs.ada;
  const lines: string[] = [];
  const stop = new AbortController();
  const inbox = inboxClient({})!;
  const done = stream(attached({}), { signal: stop.signal, write: (l) => lines.push(l), from: "now", inbox, beatMs: 60_000, retryMs: 50 });
  const started = Date.now();
  while (!lines.some((l) => l.includes('"board":"INBOX"')) && Date.now() - started < 5_000) await new Promise((r) => setTimeout(r, 20));
  const long = `Call the caterer. ${"Details. ".repeat(80)}`;
  const entry = JSON.parse((await board("ada", "inbox", "add", long, "--json")).out) as { id: string };
  await board("ada", "place", entry.id, "TEAM-1");
  while (!lines.some((l) => l.includes(entry.id)) && Date.now() - started < 5_000) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 400));
  stop.abort();
  await done;
  const briefs = lines.filter((l) => l.startsWith("[")).flatMap((l) => JSON.parse(l) as { board: string; type: string; text: string; message?: string; next?: string }[]);
  const mine = briefs.filter((b) => b.board === "INBOX");
  assert.equal(mine.length, 1, JSON.stringify(lines));
  assert.equal(mine[0]!.type, "inbox.entry");
  assert.equal(mine[0]!.message, entry.id);
  assert.ok(mine[0]!.text.endsWith(long), "its whole text");
  assert.match(mine[0]!.next!, new RegExp(`board place ${entry.id} <KEY>`));
});

test("board stream --board INBOX --json: the Inbox's lane alone, from a seq, each new entry whole once (a program keeping its own position)", async () => {
  process.env.APPOS_CONFIG_DIR = dirs.ada;
  const inbox = inboxClient({})!;
  const head = (await inbox.inboxInfo()).head;
  const entry = JSON.parse((await board("ada", "inbox", "add", "Ask about the offsite", "--json")).out) as { id: string };
  const lines: string[] = [];
  const stop = new AbortController();
  const done = stream([], { signal: stop.signal, write: (l) => lines.push(l), from: head, json: true, inbox, retryMs: 50 });
  const started = Date.now();
  while (!lines.some((l) => l.includes(entry.id)) && Date.now() - started < 5_000) await new Promise((r) => setTimeout(r, 20));
  stop.abort();
  await done;
  const events = lines.map((l) => JSON.parse(l) as { kind: string; board: string; seq: number; brief?: { type: string; message: string; text: string } }).filter((l) => l.kind === "event");
  assert.equal(events.length, 1, JSON.stringify(lines));
  assert.equal(events[0]!.board, "INBOX");
  assert.equal(events[0]!.seq, head + 1);
  assert.deepEqual([events[0]!.brief!.type, events[0]!.brief!.message], ["inbox.entry", entry.id]);
  assert.match(events[0]!.brief!.text, /Ask about the offsite$/);
});

test("board stream --board INBOX with no Inbox attached says how to attach one", async () => {
  process.env.APPOS_CONFIG_DIR = dirs.ben;
  const out = await board("ben", "stream", "--board", "INBOX", "--json");
  assert.equal(out.code, 2);
  assert.match(out.err, /No Inbox of yours is attached here/);
});

test("board inbox remove takes an entry out for good; again, nothing changes", async () => {
  process.env.APPOS_CONFIG_DIR = dirs.ada;
  const entry = JSON.parse((await board("ada", "inbox", "add", "(test) remove me", "--json")).out) as { id: string };
  const out = await board("ada", "inbox", "remove", entry.id);
  assert.equal(out.code, 0, out.err);
  assert.match(out.out, new RegExp(`Removed ${entry.id}`));
  assert.match((await board("ada", "inbox", "remove", entry.id)).out, /isn't in your Inbox/);
  assert.ok(!(await board("ada", "inbox", "--all")).out.includes(entry.id));
});
