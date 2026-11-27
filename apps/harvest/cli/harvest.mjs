#!/usr/bin/env node
// harvest: post an idea or feedback to a Harvest file (apps/harvest), from a
// coding agent mid-work. Zero dependencies (Node 18+).
//
//   harvest "<text>" [--card <KEY>]   post it; prints the item's id
//   harvest - [--card <KEY>]          the text from stdin (a log, a diff)
//   harvest url [<url>]               the address it posts to: print it, or save it
//
// The address is the file's own (Harvest's page shows it): HARVEST_URL, else
// the one `harvest url <url>` saved in ~/.config/harvest/config.json.
// Each post carries what it can find: the agent's session id, --card, the git
// repository, commit and folder it runs in.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const MAX_BYTES = 1024 * 1024;
const USAGE = `usage:
  harvest "<text>" [--card <KEY>]   post it; prints the item's id
  harvest - [--card <KEY>]          the text from stdin
  harvest url [<url>]               print or save the address (HARVEST_URL overrides it)`;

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

async function post(text, card) {
  const url = address();
  if (!url) die(`No Harvest address yet. Copy it from Harvest's page, then: harvest url <url> (or set HARVEST_URL).`);
  // The id is ours, so a post that is delivered later (a relay answers 202) still has one, and a repeat is the same item.
  const id = `h_${randomBytes(9).toString("base64url")}`;
  const body = JSON.stringify({ id, text, ...provenance(card) });
  if (Buffer.byteLength(body) > MAX_BYTES) die("That is over 1 MB: Harvest keeps up to 1 MB an item. Send less (the end of a log, say).");
  let res;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body });
  } catch (e) {
    die(`Couldn't reach Harvest: ${e.cause?.message ?? e.message}`);
  }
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

async function main(argv) {
  const words = [];
  let card;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      words.push(...argv.slice(i + 1));
      break;
    }
    if (a === "--card") card = argv[++i] ?? die(USAGE, 2);
    else if (a.startsWith("--card=")) card = a.slice(7);
    else if (a === "-h" || a === "--help" || a === "help") return void process.stdout.write(`${USAGE}\n`);
    else if (a.startsWith("--")) die(`harvest doesn't take ${a}.\n${USAGE}`, 2);
    else words.push(a);
  }
  if (words[0] === "url" && words.length <= 2 && !card) {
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
  const text = words.length === 1 && words[0] === "-" ? await readStdin() : words.join(" ");
  if (!text.trim()) die(USAGE, 2);
  await post(text, card);
}

await main(process.argv.slice(2));
