#!/usr/bin/env node
// harvest: post an idea or feedback to a Harvest file (apps/harvest), from a
// coding agent mid-work, and triage what's there. Zero dependencies (Node 18+).
//
//   harvest "<text>" [--card <KEY>]   post it; prints the item's id
//   harvest - [--card <KEY>]          the text from stdin (a log, a diff)
//   harvest list [--status <s>] [--card <KEY>] [--since <when>] [--json]
//   harvest mark <id> <status> --note "<why>" [--link <url|KEY>]...
//   harvest url [<url>]               the address it posts to: print it, or save it
//
// The address is the file's own (Harvest's page shows it): HARVEST_URL, else
// the one `harvest url <url>` saved in ~/.config/harvest/config.json.
// Each post carries what it can find: the agent's session id, --card, the git
// repository, commit and folder it runs in.
// list and mark go to the same address: a webhook answers at most 2,000
// characters, so list reads page by page (backend/src/index.ts).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const MAX_BYTES = 1024 * 1024;
/** How much of one item's text list reads (a long log comes 2,000 characters a call). */
const MAX_TEXT = 64 * 1024;
const STATUSES = "new keep park kill fixed invalid needs-owner";
const USAGE = `usage:
  harvest "<text>" [--card <KEY>]   post it; prints the item's id
  harvest - [--card <KEY>]          the text from stdin
  harvest list [--status <s>] [--card <KEY>] [--since <2h|3d|date>] [--json]
                                    items, newest first, with their whole text
  harvest mark <id> <status> --note "<why>" [--link <url|KEY>]...
                                    triage one (fixed needs a --link; up to 3)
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

/** A triage call. `text: ""` makes a Harvest from before triage refuse it (400) instead of keeping it as an item. */
async function triage(call) {
  for (let tries = 0; ; tries++) {
    const res = await send(JSON.stringify({ ...call, text: "" }));
    const answer = await res.text();
    if (res.status === 429 && tries < 3) {
      process.stderr.write("Harvest takes 120 calls a minute: waiting for the next minute.\n");
      await new Promise((r) => setTimeout(r, 61_000 - (Date.now() % 60_000)));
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

function since(when) {
  const rel = /^(\d+)([mhdw])$/.exec(when);
  if (rel) return Date.now() - Number(rel[1]) * { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 }[rel[2]];
  const at = Date.parse(when);
  return Number.isNaN(at) ? die(`--since is 30m, 2h, 3d, 1w or a date (2026-11-20), not ${when}.`, 2) : at;
}

async function list({ status, card, since: after, json }) {
  const items = [];
  let before;
  do {
    const page = await triage({ op: "list", status, card, since: after, before });
    items.push(...page.items);
    before = page.next;
  } while (before !== undefined);
  // A text too long for one answer comes cut: read the rest, up to MAX_TEXT.
  for (const item of items) {
    while (chars(item.text) < Math.min(item.size, MAX_TEXT)) {
      const part = await triage({ op: "get", id: item.id, from: chars(item.text) });
      if (!part.text) break;
      item.text += part.text;
    }
  }
  if (json) return void process.stdout.write(`${JSON.stringify(items, null, 2)}\n`);
  if (!items.length) return void process.stderr.write("No items.\n");
  const indent = (s) => s.replace(/\s+$/, "").replace(/^/gm, "  ");
  for (const i of items) {
    const head = [i.id, i.status, i.card, i.created.slice(0, 16).replace("T", " ")].filter(Boolean).join("  ");
    const cut = chars(i.text) < i.size ? `\n  [… cut: ${i.size} characters in all]` : "";
    const mark = i.note ? `\n  -> ${i.status}: ${i.note}${i.links ? ` (${i.links.join(", ")})` : ""}` : "";
    process.stdout.write(`${head}\n${indent(i.text)}${cut}${mark}\n\n`);
  }
}

async function main(argv) {
  const words = [];
  const flags = { link: [] };
  const value = (i) => argv[i] ?? die(USAGE, 2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      words.push(...argv.slice(i + 1));
      break;
    }
    const [flag, inline] = a.startsWith("--") ? a.slice(2).split(/=(.*)/s) : [];
    if (flag === "json") flags.json = true;
    else if (flag === "link") flags.link.push(inline ?? value(++i));
    else if (["card", "status", "since", "note"].includes(flag)) flags[flag] = inline ?? value(++i);
    else if (a === "-h" || a === "--help" || a === "help") return void process.stdout.write(`${USAGE}\n`);
    else if (a.startsWith("--")) die(`harvest doesn't take ${a}.\n${USAGE}`, 2);
    else words.push(a);
  }
  const only = (...allowed) => {
    const extra = Object.keys(flags).find((f) => !allowed.includes(f) && (f === "link" ? flags.link.length : true));
    if (extra) die(`${words[0] === "list" || words[0] === "mark" ? `harvest ${words[0]}` : "A post"} doesn't take --${extra}.\n${USAGE}`, 2);
  };
  if (words[0] === "list" && words.length === 1) {
    only("status", "card", "since", "json");
    return list({ ...flags, since: flags.since && since(flags.since) });
  }
  if (words[0] === "mark" && words.length === 3) {
    only("note", "link");
    if (!flags.note?.trim()) die(`harvest mark needs --note "<why>".`, 2);
    const done = await triage({ op: "mark", id: words[1], status: words[2], note: flags.note, ...(flags.link.length && { links: flags.link }) });
    return void process.stdout.write(`${done.id} ${done.status}\n`);
  }
  if (words[0] === "url" && words.length <= 2) {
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
  only("card");
  const text = words.length === 1 && words[0] === "-" ? await readStdin() : words.join(" ");
  if (!text.trim()) die(USAGE, 2);
  await post(text, flags.card);
}

// `harvest list | head`: the reader left, which is fine.
process.stdout.on("error", (e) => process.exit(e.code === "EPIPE" || e.code === "ENOTCONN" ? 0 : 1));

await main(process.argv.slice(2));
