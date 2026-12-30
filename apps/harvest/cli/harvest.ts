#!/usr/bin/env node
// harvest: post an idea or feedback to a Harvest file, from a coding agent mid-work, and triage what's
// there. It signs in as the Alto CLI does and calls the file's MCP tools (post, list, mark): Harvest has no URL that
// takes posts without a sign-in (AUI-540).
//
//   harvest "<text>" [--card <KEY>]   post it; prints the item's id
//   harvest - [--card <KEY>]          the text from stdin (a log, a diff)
//   harvest list [--status <s>] [--source review|error|perf] [--card <KEY>] [--since <when>] [--changed-since <when>] [--json]
//   harvest show <id> [--json]        one item, its whole text, its mark and its history
//   harvest mark <id> <status> [--note "<why>"] [--link <url|KEY>]... [--until <when>]
//   harvest login <link>              the file to post to (its link from Share in Alto, or its address), signed in
//
// The sign-in is the Alto CLI's (the Board CLI's too): a device login with the
// file's host, kept in ~/.config/aui/credentials, and an app token for the file, cached in ~/.config/alto/tokens.json.
// In Alto cloud one sign-in serves every app, so a machine whose Board CLI is signed in is signed in here; on a
// personal host the sign-in is for Harvest alone (AUI-522). Only `harvest login` starts a device login, and only at a
// terminal: an agent's shell is told what its owner runs. The file is in ~/.config/harvest/config.json ({ file }, its
// CLI URL).
// Each post carries what it can find: the agent's session id, --card, the git repository, commit and folder it runs
// in. A post's text is one quoted argument (or stdin): a bare first word that reads like a command (`harvest show h_x`)
// is refused, not posted; after `--` everything is text. --until goes to Harvest as typed (30m, 2h, 3d, 1w or a
// time), as do --since and --changed-since, but for 30m, 2h, 3d or 1w, which go as the one time they mean when the list
// starts (every page has the same cutoff). In all three a date (the start of that day) or a time with no zone is this
// machine's, and goes as the time it means, since Harvest doesn't know its time zone. Harvest's own checks and words
// answer them. list and show print times in this machine's zone and name it; --json has them as Harvest does.
//
// Installed as one file: `pnpm app publish harvest` ships dist/harvest.mjs (the CLI's Vite config builds it) beside Harvest's DID
// document (manifest alto.cli), and the page's footer shows the line that downloads it to ~/.local/bin and runs
// `harvest login <the file's address>` (alto.cliLine). From a checkout: `pnpm exec vite build -c apps/harvest/cli/vite.config.ts`,
// then run apps/harvest/cli/dist/harvest.mjs.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Client } from "@modelcontextprotocol/client";
import { SignedOut, auth, hostOf, signIn, signInAt, userName } from "../../../packages/cli/src/auth.ts";
import { connect, type McpFile } from "../../../packages/cli/src/mcp/app.ts";
import pkg from "./package.json" with { type: "json" };
import { localDay } from "../../../packages/cli/src/local-day.ts";
import { quoted, shellWord } from "../../../packages/cli/src/shell.ts";
import { commandOf, lookupFile } from "../../../packages/cli/src/surface.ts";
import { when } from "../../../packages/cli/src/when.ts";
import { MAX_BYTES, SOURCES, STATES, type Listed } from "../backend/src/model.ts";

/** Who calls Harvest's MCP server: this CLI, its version put in at its build (vite inlines package.json). */
const CALLER = { name: "harvest", version: pkg.version };
const STATUSES = STATES.join(" ");
const COMMANDS = ["list", "show", "mark", "login"];
/** Harvest's app, by its DIDs before and after its move (its manifest): the one app `harvest login` takes a file of. */
const HARVEST_APPS = ["did:web:appos.assistant-ui.workers.dev:apps:harvest", "did:web:alto-os.com:apps:harvest"];
const ID = /^[A-Za-z0-9_-]{6,64}$/;
const USAGE = `usage:
  harvest "<text>" [--card <KEY>]   post it (quoted); prints the item's id
  harvest - [--card <KEY>]          the text from stdin
  harvest list [--status <s>] [--source <source>] [--card <KEY>] [--since <2h|3d|date>] [--changed-since <when>] [--json]
                                    items, newest first, each with its whole text;
                                    --source: review (findings, and older items with
                                    no source), error or perf (error cases and
                                    slow-frame groups); --changed-since: only those
                                    whose status changed since
  harvest show <id> [--json]        one item, with its whole text, its mark and its history
  harvest mark <id> <status> [--note "<why>"] [--link <url|KEY>]... [--until <2h|3d|date>]
                                    triage one: every status but in-progress needs
                                    a --note; fixed also needs a --link (up to 3);
                                    in-progress goes back to new after an hour unless
                                    marked again; snoozed needs --until, when it comes back;
                                    park can take one too
  harvest login <link>              sign in, and post to the Harvest file at this link
                                    (Share in Alto, Copy invite link)
statuses: ${STATUSES}
sources: ${SOURCES.join(" ")}
times: a date, or a time with no zone, is in this machine's time zone`;

type Result = { content?: { type: string; text?: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

const configFile = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "harvest", "config.json");

function die(message: string, code = 1): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const asFile = (url: string): McpFile => ({ url, command: "harvest", endpoint: `${url}/mcp` });

/** The file this machine posts to (harvest login). */
function savedFile(): McpFile {
  let file: unknown;
  try {
    file = (JSON.parse(readFileSync(configFile(), "utf8")) as { file?: unknown }).file;
  } catch {
    file = undefined;
  }
  if (typeof file === "string" && file) return asFile(file);
  return die(`Harvest needs a sign-in, and the file to post to: harvest login <its link> (Share in Alto, Copy invite link). Harvest has no URL that takes posts without one.`);
}

/** A text as one shell word, always in quotes: double ones, or single where double ones would let the shell read it. */
const inQuotes = (text: string) => (/["$`\\!]/.test(text) ? quoted(text) : `"${text}"`);

/** What to say when this machine isn't signed in: a sign-in needs a person at a terminal, so an agent asks its owner. */
const signInFirst = (url: string) =>
  process.stdin.isTTY && process.stdout.isTTY
    ? `Not signed in to Harvest at ${hostOf(url)}. Run: harvest login ${shellWord(url)}`
    : `Not signed in to Harvest at ${hostOf(url)}. Ask your owner to run this at their own terminal: harvest login ${shellWord(url)}`;

/** A connected client of the file's MCP server; signed out: what to run. */
async function open(file: McpFile): Promise<Client> {
  try {
    return await connect(file, CALLER);
  } catch (error) {
    if (error instanceof SignedOut) die(signInFirst(file.url));
    die(`Couldn't reach Harvest: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** One tool call; its structured answer, or Harvest's refusal as the error. */
async function call(client: Client, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  let result: Result;
  try {
    result = (await client.callTool({ name, arguments: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined)) })) as Result;
  } catch (error) {
    die(`Harvest's ${name} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const text = (result.content ?? []).map((c) => c.text ?? "").join("\n");
  if (result.isError || !result.structuredContent) die(text || `Harvest's ${name} answered nothing.`);
  return result.structuredContent;
}

/** One call on the saved file, closing the client after. */
async function withHarvest<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const client = await open(savedFile());
  try {
    return await work(client);
  } finally {
    await client.close().catch(() => {});
  }
}

function git(args: string[]): string | undefined {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** owner/name for a GitHub remote; another remote without its credentials; else the checkout's folder name. */
function repoName(): string | undefined {
  const remote = git(["remote", "get-url", "origin"]);
  const gh = remote && /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(remote);
  if (gh) return gh[1];
  if (remote) return remote.replace(/\/\/[^@/]+@/, "//");
  const top = git(["rev-parse", "--show-toplevel"]);
  return top ? top.split("/").pop() : undefined;
}

/** Where this post comes from, as far as it can tell. */
function provenance() {
  const env = process.env;
  const run = env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || env.CODEX_THREAD_ID || env.BOARD_SESSION;
  const inGit = git(["rev-parse", "--is-inside-work-tree"]) === "true";
  return { run, repo: inGit ? repoName() : undefined, commit: inGit ? git(["rev-parse", "HEAD"]) : undefined, cwd: process.cwd() };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** Characters as Harvest counts them (code points). */
const chars = (s: string) => [...s].length;

/** A date, or a time with no zone, as the time it is on this machine; any other text, and one that doesn't exist, as typed: Harvest refuses that one. */
const localTime = (text: string | undefined) => {
  const at = text === undefined ? undefined : localDay(text);
  return at === undefined || Number.isNaN(at) ? text : new Date(at).toISOString();
};

/** --since and --changed-since 30m, 2h, 3d or 1w as one time, so every page of a listing has the same cutoff; else localTime's. */
const UNITS = { m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 } as const;
const cutoff = (when: string | undefined, now: number) => {
  const rel = when === undefined ? null : /^(\d+)([mhdw])$/.exec(when.trim());
  return rel ? new Date(now - Number(rel[1]) * UNITS[rel[2] as keyof typeof UNITS]).toISOString() : localTime(when);
};

/** C0 controls but tab and newline, DEL and C1: what an item says (anyone who posts writes it) can't drive the terminal. */
const CONTROLS = /[\0-\x08\x0b-\x1f\x7f-\x9f]/g;

function print(items: Listed[]) {
  const indent = (s: string) => s.replace(/\s+$/, "").replace(/^/gm, "  ");
  for (const i of items) {
    // An item from before sources has none: it reads as review.
    const source = i.source ?? "review";
    const f = i.facts;
    const head = [i.id, i.status, source !== "review" && source, i.key, f?.severity, i.until && `until ${when(i.until)}`, i.card, when(i.created)].filter(Boolean).join("  ");
    const facts = f ? `\n  [${[f.count !== undefined && `×${f.count}`, f.p95 !== undefined && `p95 ${f.p95} ms`, f.lastSeen && `last seen ${when(f.lastSeen)}`, f.route, f.app, f.show].filter(Boolean).join(" · ")}]` : "";
    const back = i.cameBack ? `\n  [came back ${i.cameBack.times === 1 ? "once" : `${i.cameBack.times} times`}, last ${when(i.cameBack.last)}]` : "";
    const cut = chars(i.text) < i.size ? `\n  [… cut: ${i.size} characters in all]` : "";
    const mark = i.note || i.links ? `\n  -> ${i.status}:${i.note ? ` ${i.note}` : ""}${i.links ? ` (${i.links.join(", ")})` : ""}` : "";
    const history = i.history?.length ? `\n  history:\n${i.history.map((s) => `    ${when(s.at)}  ${s.what}${s.state && s.what !== "posted" ? ` ${s.state}` : ""}${s.by ? ` (${s.by})` : ""}${s.note ? `: ${s.note}` : ""}`).join("\n")}` : "";
    const out = `${head}${facts}${back}\n${indent(i.text)}${cut}${mark}${history}\n\n`;
    process.stdout.write(process.stdout.isTTY ? out.replace(CONTROLS, "") : out);
  }
}

/** Every item of a listing, page by page (each page's next, passed as before), each with its whole text. */
const listAll = (query: Record<string, unknown>) =>
  withHarvest(async (client) => {
    const items: Listed[] = [];
    for (let before: number | undefined; ; ) {
      const page = (await call(client, "list", { ...query, before })) as { items: Listed[]; next?: number };
      items.push(...page.items);
      if (page.next === undefined) break;
      before = page.next;
    }
    // A long one comes cut in a list: its whole text read as show reads it. Only the text: the row stays the one the
    // query chose (an item parked since is still the row listed as new), and a text replaced since stays cut.
    return Promise.all(
      items.map(async (i) => {
        if ([...i.text].length >= i.size) return i;
        const whole = await wholeOf(client, i.id);
        return whole && whole.size === i.size && whole.updated === i.updated ? { ...i, text: whole.text } : i;
      }),
    );
  });

/**
 * One item with its whole text: an item too long for one answer comes cut, so the rest is read `from` where it stopped.
 * A post under its key that replaces the text meanwhile (another size, or updated) starts the read again, a few times.
 */
async function wholeOf(client: Client, id: string): Promise<Listed | undefined> {
  const read = async (from?: number) => ((await call(client, "list", { id, from })) as { items: Listed[] }).items[0];
  const same = (a: Listed, b: Listed) => a.size === b.size && a.updated === b.updated;
  for (let tries = 0; tries < 3; tries++) {
    const item = await read();
    if (!item) return undefined;
    let changed = false;
    // size and from count characters as SQLite does: code points.
    for (let got = [...item.text].length; got < item.size; ) {
      const rest = await read(got);
      if (rest && !same(rest, item)) {
        changed = true;
        break;
      }
      const more = rest ? [...rest.text].length : 0;
      if (!more) break;
      item.text += rest!.text;
      got += more;
    }
    if (!changed) return item;
  }
  die(`${id} kept changing while it was read: try again.`);
}

const showOne = (id: string) => withHarvest((client) => wholeOf(client, id));

/**
 * `harvest login <link>`: the file at the link (its CLI URL, its page's URL, or its address, looked up as you), signed
 * in to as the Alto CLI signs in (a device login only at a terminal), and saved as the file to post to.
 */
async function login(raw: string) {
  if (!URL.canParse(raw)) die(`That isn't a link: harvest login <the file's link> (Share in Alto, Copy invite link).`, 2);
  const say = (line: string) => process.stdout.write(`${line}\n`);
  const human = !!(process.stdin.isTTY && process.stdout.isTTY);
  const signingIn = async <T>(at: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof SignedOut)) throw error;
      if (!human) die(signInFirst(raw));
      await signIn(at, say);
      return work();
    }
  };
  let found: { url: string; app: string };
  try {
    found = await signingIn(hostOf(raw), () => lookupFile(raw));
  } catch (error) {
    die(error instanceof Error ? error.message : String(error), error instanceof SignedOut ? 1 : 2);
  }
  // Only a Harvest file: the machine's failure logs go where this points, so a file of another app (one whose tools
  // are named the same) never takes them.
  if (!HARVEST_APPS.includes(found.app)) die(`That link isn't a Harvest file: it's a ${commandOf(found.app) ?? found.app.slice(0, 200)} file.`, 2);
  const file = asFile(found.url);
  const client = await signingIn(signInAt(found.url), () => connect(file, CALLER)).catch((error: unknown) => die(`Couldn't reach Harvest: ${error instanceof Error ? error.message : String(error)}`));
  try {
    const { tools } = await client.listTools();
    const missing = ["post", "list", "mark"].filter((name) => !tools.some((t) => t.name === name));
    if (missing.length) die(`That link isn't a Harvest file: it has no ${missing.join(", ")} ${missing.length === 1 ? "tool" : "tools"}.`, 2);
  } finally {
    await client.close().catch(() => {});
  }
  const config = configFile();
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(config, `${JSON.stringify({ file: found.url }, null, 2)}\n`, { mode: 0o600 });
  const user = await (await auth(found.url)).whoami();
  say(`Signed in${user ? ` as ${userName(user)}` : ""}: harvest posts to ${found.url}.`);
}

async function main(argv: string[]) {
  const words: string[] = [];
  const flags: Record<string, string | boolean | string[]> & { link: string[] } = { link: [] };
  /** After a leading `--`, the words are a post's text, whatever they say. */
  let literal = false;
  const value = (i: number) => argv[i] ?? die(USAGE, 2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      literal = words.length === 0;
      words.push(...argv.slice(i + 1));
      break;
    }
    const [flag, inline] = a.startsWith("--") ? a.slice(2).split(/=(.*)/s) : [];
    if (flag === "json") flags.json = true;
    else if (flag === "link") flags.link.push(inline ?? value(++i));
    else if (flag && ["card", "status", "source", "since", "changed-since", "note", "until"].includes(flag)) flags[flag] = inline ?? value(++i);
    else if (a === "-h" || a === "--help" || a === "help") return void process.stdout.write(`${USAGE}\n`);
    else if (a.startsWith("--")) die(`harvest doesn't take ${a}.\n${USAGE}`, 2);
    else words.push(a);
  }
  const command = literal ? undefined : words[0];
  const only = (...allowed: string[]) => {
    const extra = Object.keys(flags).find((f) => !allowed.includes(f) && (f === "link" ? flags.link.length : true));
    if (extra) die(`${command && COMMANDS.includes(command) ? `harvest ${command}` : "A post"} doesn't take --${extra}.\n${USAGE}`, 2);
  };
  const str = (f: string) => flags[f] as string | undefined;
  const json = flags.json === true;
  if (command === "list" && words.length === 1) {
    only("status", "source", "card", "since", "changed-since", "json");
    const now = Date.now();
    const items = await listAll({ status: str("status"), source: str("source"), card: str("card"), since: cutoff(str("since"), now), changedSince: cutoff(str("changed-since"), now) });
    if (json) return void process.stdout.write(`${JSON.stringify(items, null, 2)}\n`);
    if (!items.length) return void process.stderr.write("No items.\n");
    return print(items);
  }
  if (command === "show" && words.length === 2) {
    only("json");
    const id = words[1]!;
    if (!ID.test(id)) die(`${id} isn't an item's id (h_…).`, 2);
    const item = await showOne(id);
    if (!item) die(`No item ${id} in this Harvest.`);
    if (json) return void process.stdout.write(`${JSON.stringify(item, null, 2)}\n`);
    return print([item]);
  }
  if (command === "mark" && words.length === 3) {
    only("note", "link", "until");
    const note = str("note")?.trim();
    const done = await withHarvest((client) => call(client, "mark", { id: words[1], status: words[2], note: note || undefined, links: flags.link.length ? flags.link : undefined, until: localTime(str("until")) }));
    return void process.stdout.write(`${String(done.id)} ${String(done.status)}\n`);
  }
  if (command === "login" && words.length === 2) {
    only();
    return login(words[1]!);
  }
  // A command with the wrong words, or a bare first word that reads like one (show, get, status): not a post.
  if (command && COMMANDS.includes(command)) die(`harvest ${command}: wrong arguments.\n${USAGE}`, 2);
  if (command !== undefined && /^[a-z][a-z-]*$/.test(command))
    die(`harvest has no command "${command}" (it has ${COMMANDS.join(", ")}), so this wasn't posted. To post it, quote the whole text: harvest ${inQuotes(words.join(" "))} (or harvest -- ${words.map(shellWord).join(" ")}).`, 2);
  only("card");
  const text = words.length === 1 && words[0] === "-" ? await readStdin() : words.join(" ");
  if (!text.trim()) die(USAGE, 2);
  // The request as a whole is capped at 1 MB, and in JSON a quote, a backslash or a newline takes two bytes.
  if (Buffer.byteLength(JSON.stringify(text)) + 16 * 1024 > MAX_BYTES) die("That is over 1 MB as sent (in JSON a quote, a backslash or a newline counts twice): Harvest keeps up to 1 MB an item. Send less (the end of a log, say).");
  if (text.includes("\0")) die("That has a NUL character (a -z log?), which Harvest can't keep: send it with newlines instead (git diff --numstat without -z).");
  const posted = await withHarvest((client) => call(client, "post", { text, card: str("card"), ...provenance() }));
  process.stdout.write(`${String(posted.id)}\n`);
  if (posted.note) process.stderr.write(`${String(posted.note)}\n`);
}

// `harvest list | head`: the reader left, which is fine.
process.stdout.on("error", (e: NodeJS.ErrnoException) => process.exit(e.code === "EPIPE" || e.code === "ENOTCONN" ? 0 : 1));

await main(process.argv.slice(2));
