#!/usr/bin/env node
// harvest: post an idea or feedback to a Harvest file (apps/harvest), from a
// coding agent mid-work, and triage what's there. Zero dependencies (Node 18+).
//
//   harvest "<text>" [--card <KEY>]   post it; prints the item's id
//   harvest - [--card <KEY>]          the text from stdin (a log, a diff)
//   harvest list [--status <s>] [--card <KEY>] [--since <when>] [--changed-since <when>] [--json]
//   harvest show <id> [--json]        one item, its whole text and its mark
//   harvest mark <id> <status> [--note "<why>"] [--link <url|KEY>]... [--until <when>]
//   harvest url [<url>]               the address it posts to: print it, or save it
//
// The address is the file's own (Harvest's page shows it): HARVEST_URL, else
// the one `harvest url <url>` saved in ~/.config/harvest/config.json.
// Each post carries what it can find: the agent's session id, --card, the git
// repository, commit and folder it runs in.
// A post's text is one quoted argument (or stdin): a bare first word that
// reads like a command (`harvest show h_x`) is refused, not posted; after
// `--` everything is text.
// list, show and mark go to the same address. A webhook answers at most 2,000
// characters and takes 120 calls a minute, so list and show ask it for a URL
// Harvest signs for that one read, good for a minute, and GET the whole of it
// there: two calls whatever the size (backend/index.ts, `whole`). A Harvest
// from before that answers the first page instead, and they read page by page.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const MAX_BYTES = 1024 * 1024;
/** How much of one item's text list reads (a long log comes 2,000 characters a call). */
const MAX_TEXT = 64 * 1024;
const STATUSES = "new in-progress snoozed keep park kill fixed invalid needs-owner";
/** The statuses a mark needs no --note for. */
const NO_NOTE = ["keep", "in-progress"];
const COMMANDS = ["list", "show", "mark", "url"];
const ID = /^[A-Za-z0-9_-]{6,64}$/;
const USAGE = `usage:
  harvest "<text>" [--card <KEY>]   post it (quoted); prints the item's id
  harvest - [--card <KEY>]          the text from stdin
  harvest list [--status <s>] [--card <KEY>] [--since <2h|3d|date>] [--changed-since <when>] [--json]
                                    items, newest first, with their whole text;
                                    --changed-since: only those whose status changed since
  harvest show <id> [--json]        one item, with its whole text and its mark
  harvest mark <id> <status> [--note "<why>"] [--link <url|KEY>]... [--until <2h|3d|date>]
                                    triage one: every status but keep and in-progress
                                    needs a --note; fixed also needs a --link (up to 3);
                                    in-progress goes back to new after an hour unless
                                    marked again; snoozed needs --until, when it comes back
  harvest url [<url>]               print or save the address (HARVEST_URL overrides it)
statuses: ${STATUSES}`;

const configFile = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "harvest", "config.json");

function die(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function savedUrl() {
  const file = configFile();
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8")).url || undefined;
  } catch {
    return undefined;
  }
}

const address = () => process.env.HARVEST_URL || savedUrl();

function git(args) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** owner/name for a GitHub remote; another remote without its credentials; else the checkout's folder name. */
function repoName() {
  const remote = git(["remote", "get-url", "origin"]);
  const gh = remote && /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(remote);
  if (gh) return gh[1];
  if (remote) return remote.replace(/\/\/[^@/]+@/, "//");
  const top = git(["rev-parse", "--show-toplevel"]);
  return top ? top.split("/").pop() : undefined;
}

/** Where this post comes from, as far as it can tell. */
function provenance(card, env = process.env) {
  const run = env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || env.CODEX_THREAD_ID || env.BOARD_SESSION;
  const inGit = git(["rev-parse", "--is-inside-work-tree"]) === "true";
  const from = { run, card, repo: inGit ? repoName() : undefined, commit: inGit ? git(["rev-parse", "HEAD"]) : undefined, cwd: process.cwd() };
  return Object.fromEntries(Object.entries(from).filter(([, v]) => v));
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

function where() {
  return address() ?? die(`No Harvest address yet. Copy it from Harvest's page, then: harvest url <url> (or set HARVEST_URL).`);
}

async function send(body) {
  try {
    return await fetch(where(), { method: "POST", headers: { "content-type": "application/json" }, body });
  } catch (e) {
    die(`Couldn't reach Harvest: ${e.cause?.message ?? e.message}`);
  }
}

async function post(text, card) {
  // The id is ours, so a post that is delivered later (a relay answers 202) still has one, and a repeat is the same item.
  const id = `h_${randomBytes(9).toString("base64url")}`;
  const body = JSON.stringify({ id, text, ...provenance(card) });
  if (Buffer.byteLength(body) > MAX_BYTES) die("That is over 1 MB: Harvest keeps up to 1 MB an item. Send less (the end of a log, say).");
  const res = await send(body);
  const answer = await res.text();
  if (!res.ok) die(`Harvest answered ${res.status}: ${answer.slice(0, 300)}`);
  let got;
  try {
    got = JSON.parse(answer).id;
  } catch {
    /* a relay's own answer */
  }
  process.stdout.write(`${got || id}\n`);
}

const nextMinute = (what) => {
  process.stderr.write(`Harvest takes ${what} a minute: waiting for the next minute.\n`);
  return new Promise((r) => setTimeout(r, 61_000 - (Date.now() % 60_000)));
};

/** A triage call. `text: ""` makes a Harvest from before triage refuse it (400) instead of keeping it as an item. */
async function triage(call) {
  for (let tries = 0; ; tries++) {
    const res = await send(JSON.stringify({ ...call, text: "" }));
    const answer = await res.text();
    if (res.status === 429 && tries < 3) {
      await nextMinute("120 calls");
      continue;
    }
    let body;
    try {
      body = JSON.parse(answer);
    } catch {
      /* below */
    }
    if (res.status === 202) die("This Harvest is reached through a relay, which answers for it: it can't list or mark from here.");
    if (res.status === 400 && body?.error === "empty") die("This Harvest doesn't triage yet: it updates itself within a few minutes of a new build. Try again then.");
    if (!res.ok) die(`Harvest answered ${res.status}: ${body?.message ?? answer.slice(0, 300)}`);
    if (!body) die(`Harvest answered something that isn't JSON: ${answer.slice(0, 300)}`);
    return body;
  }
}

/** Characters as Harvest counts them (code points). */
const chars = (s) => [...s].length;

/** --since's words back from now, --until's (ahead: 1) forward; or a date or time. */
function since(when, flag = "since", ahead = -1) {
  const rel = /^(\d+)([mhdw])$/.exec(when);
  if (rel) return Date.now() + ahead * Number(rel[1]) * { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 }[rel[2]];
  const at = Date.parse(when);
  return Number.isNaN(at) ? die(`--${flag} is 30m, 2h, 3d, 1w or a date (2026-11-20), not ${when}.`, 2) : at;
}

/** A GET of a URL Harvest signed for a read: no sign-in, and not a webhook call. */
async function signed(url) {
  for (let tries = 0; ; tries++) {
    let res;
    try {
      res = await fetch(url, { headers: { accept: "application/json" } });
    } catch (e) {
      die(`Couldn't reach Harvest: ${e.cause?.message ?? e.message}`);
    }
    const answer = await res.text();
    if (res.status === 429 && tries < 3) {
      await nextMinute("600 reads");
      continue;
    }
    if (!res.ok) die(`Harvest answered ${res.status}: ${answer.slice(0, 300)}`);
    try {
      return JSON.parse(answer);
    } catch {
      die(`Harvest answered something that isn't JSON: ${answer.slice(0, 300)}`);
    }
  }
}

/** Every item of a signed read, page by page: each page's answer has the next one's URL. Texts come whole, up to MAX_TEXT. */
async function readSigned(url) {
  const items = [];
  for (let next = url; next; ) {
    const page = await signed(next);
    items.push(...page.items);
    next = page.next;
  }
  return items;
}

/** A text too long for one answer comes cut: read the rest, up to MAX_TEXT. */
async function readRest(item) {
  while (chars(item.text) < Math.min(item.size, MAX_TEXT)) {
    const part = await triage({ op: "get", id: item.id, from: chars(item.text) });
    if (!part.text) break;
    item.text += part.text;
  }
}

function print(items) {
  const indent = (s) => s.replace(/\s+$/, "").replace(/^/gm, "  ");
  for (const i of items) {
    const head = [i.id, i.status, i.until && `until ${i.until.slice(0, 16).replace("T", " ")}`, i.card, i.created.slice(0, 16).replace("T", " ")].filter(Boolean).join("  ");
    const cut = chars(i.text) < i.size ? `\n  [… cut: ${i.size} characters in all]` : "";
    const mark = i.note || i.links ? `\n  -> ${i.status}:${i.note ? ` ${i.note}` : ""}${i.links ? ` (${i.links.join(", ")})` : ""}` : "";
    process.stdout.write(`${head}\n${indent(i.text)}${cut}${mark}\n\n`);
  }
}

async function list({ status, card, since: after, changedSince, json }) {
  const query = { op: "list", status, card, since: after, changedSince };
  let page = await triage({ ...query, whole: true });
  let items;
  if (page.url) items = await readSigned(page.url);
  else {
    // A Harvest from before signed reads: its first page, then the rest 2,000 characters at a time.
    items = [...page.items];
    while (page.next !== undefined) {
      page = await triage({ ...query, before: page.next });
      items.push(...page.items);
    }
    for (const item of items) await readRest(item);
  }
  if (json) return void process.stdout.write(`${JSON.stringify(items, null, 2)}\n`);
  if (!items.length) return void process.stderr.write("No items.\n");
  print(items);
}

/** One item by id: a signed read of just it. */
async function show(id, { json }) {
  let page = await triage({ op: "list", id, whole: true });
  let item;
  if (page.url) item = (await readSigned(page.url)).find((i) => i.id === id);
  else {
    // A Harvest from before signed reads. One from before list took `id` lists everything: then this reads pages until it finds it.
    while (!(item = page.items.find((i) => i.id === id)) && page.next !== undefined) page = await triage({ op: "list", id, before: page.next });
    if (item) await readRest(item);
  }
  if (!item) die(`No item ${id} in this Harvest.`);
  if (json) return void process.stdout.write(`${JSON.stringify(item, null, 2)}\n`);
  print([item]);
}

async function main(argv) {
  const words = [];
  const flags = { link: [] };
  /** After a leading `--`, the words are a post's text, whatever they say. */
  let literal = false;
  const value = (i) => argv[i] ?? die(USAGE, 2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      literal = words.length === 0;
      words.push(...argv.slice(i + 1));
      break;
    }
    const [flag, inline] = a.startsWith("--") ? a.slice(2).split(/=(.*)/s) : [];
    if (flag === "json") flags.json = true;
    else if (flag === "link") flags.link.push(inline ?? value(++i));
    else if (["card", "status", "since", "changed-since", "note", "until"].includes(flag)) flags[flag] = inline ?? value(++i);
    else if (a === "-h" || a === "--help" || a === "help") return void process.stdout.write(`${USAGE}\n`);
    else if (a.startsWith("--")) die(`harvest doesn't take ${a}.\n${USAGE}`, 2);
    else words.push(a);
  }
  const command = literal ? undefined : words[0];
  const only = (...allowed) => {
    const extra = Object.keys(flags).find((f) => !allowed.includes(f) && (f === "link" ? flags.link.length : true));
    if (extra) die(`${COMMANDS.includes(command) ? `harvest ${command}` : "A post"} doesn't take --${extra}.\n${USAGE}`, 2);
  };
  if (command === "list" && words.length === 1) {
    only("status", "card", "since", "changed-since", "json");
    const changed = flags["changed-since"];
    return list({ ...flags, since: flags.since && since(flags.since), changedSince: changed && since(changed, "changed-since") });
  }
  if (command === "show" && words.length === 2) {
    only("json");
    if (!ID.test(words[1])) die(`${words[1]} isn't an item's id (h_…).`, 2);
    return show(words[1], flags);
  }
  if (command === "mark" && words.length === 3) {
    only("note", "link", "until");
    const note = flags.note?.trim();
    if (!note && !NO_NOTE.includes(words[2])) die(`harvest mark ${words[2]} needs --note "<why>": every status but keep and in-progress says why.`, 2);
    if ((words[2] === "snoozed") !== (flags.until !== undefined)) die(words[2] === "snoozed" ? `harvest mark ${words[2]} needs --until <when>: when it comes back to new.` : "--until is for snoozed only.", 2);
    const until = flags.until && since(flags.until, "until", 1);
    const done = await triage({ op: "mark", id: words[1], status: words[2], ...(note && { note }), ...(flags.link.length && { links: flags.link }), ...(until && { until }) });
    return void process.stdout.write(`${done.id} ${done.status}\n`);
  }
  if (command === "url" && words.length <= 2) {
    only();
    if (words.length === 1) {
      const url = address();
      return url ? void process.stdout.write(`${url}\n`) : die("No address saved. harvest url <url> saves one.");
    }
    if (!/^https?:\/\//.test(words[1])) die("That isn't an http(s) address.", 2);
    const file = configFile();
    mkdirSync(dirname(file), { recursive: true });
    // Anyone with the address can post: it stays readable by you only.
    writeFileSync(file, `${JSON.stringify({ url: words[1] }, null, 2)}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
    return void process.stdout.write(`Saved to ${file}\n`);
  }
  // A command with the wrong words, or a bare first word that reads like one (show, get, status): not a post.
  if (COMMANDS.includes(command)) die(`harvest ${command}: wrong arguments.\n${USAGE}`, 2);
  if (command !== undefined && /^[a-z][a-z-]*$/.test(command))
    die(`harvest has no command "${command}" (it has ${COMMANDS.join(", ")}), so this wasn't posted. To post it, quote the whole text: harvest "${words.join(" ")}" (or harvest -- ${words.join(" ")}).`, 2);
  only("card");
  const text = words.length === 1 && words[0] === "-" ? await readStdin() : words.join(" ");
  if (!text.trim()) die(USAGE, 2);
  await post(text, flags.card);
}

// `harvest list | head`: the reader left, which is fine.
process.stdout.on("error", (e) => process.exit(e.code === "EPIPE" || e.code === "ENOTCONN" ? 0 : 1));

await main(process.argv.slice(2));
