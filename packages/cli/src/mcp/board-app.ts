/**
 * `alto inbox …`: Inbox's tools, over MCP (runSpan), through the person's Inbox workspace attached here
 * (inbox.json): its own server at `<workspace>/mcp`, and the inboxes it links (places.ts readLinks), each at `<board>/mcp`.
 * A task key names its inbox (`alto inbox show AUI-12`), `--board <PREFIX>` names one, a tool that lists across inboxes
 * (`tasks`) runs on each. No workspace here: the inboxes attached here (boards.json).
 *
 * What isn't a tool runs in the Inbox module: the commands it has itself (its LOCAL: stream, hook, agent, move --to, …;
 * session, thread and triage, which check their owner's words here), told from their words alone, so they never touch the
 * network to be routed. While the workspace can't be reached (asked for 15 s, then for a minute without a wait: readSpan) the inboxes
 * attached here are asked directly. `alto inbox --help` lists the tools.
 */
import { BOOLEANS, Usage, asksHelp, flag, parseArgs } from "../args.ts";
import { NONE, anyAttached, sameBoardUrl, type Attached } from "../boards.ts";
import { boards, sessionState } from "../config.ts";
import { BoardClient, LOOK_WAIT_MS, WRITE_RETRY_MS } from "../client.ts";
import { main as boardModule, LOCAL } from "../cli.ts";
import { envSession, identityOf } from "../identity.ts";
import { personalTriage } from "../triage.ts";
import { TRY_MS, answered, asOf, ask, fileThatHas, partsOf, readSpan, runSpan, spelled, toolNamed, waitFor, whyFailed, type McpFile, type Reading, type Span, type SpanOptions } from "./app.ts";
import { cmd } from "../edition.ts";
import { SESSION_ID } from "../session.ts";
import { viewArgs } from "../view.ts";
import { textFromStdin } from "../stdin-text.ts";
import { LINKS_MS, NO_WORKSPACE, clashOf, notKnown, readLinks, twoInboxes } from "../places.ts";
import { INBOX, isTriage, NEXT } from "../text.ts";
import { shellFlag } from "../shell.ts";
import { notePosted } from "../trust.ts";
import { CLI_VERSION } from "../update.ts";
import { WorkspaceClient, sameInbox } from "../workspace.ts";
import { isLoopback } from "../auth.ts";
import type { BoardEntry } from "../config.ts";
import type { Out } from "../host.ts";

const COMMAND = "inbox";
const endpointOf = (url: string) => `${url.replace(/\/+$/, "")}/mcp`;

/** The inboxes here: the workspace, which lists them, else (or `direct`, while it can't be reached) those attached here. */
function boardSpan(direct = false): Span {
  const workspace = personalTriage();
  if (workspace && !direct) return { root: { url: workspace.url, command: COMMAND, endpoint: endpointOf(workspace.url), ...(workspace.dev !== undefined && { dev: workspace.dev }) }, parts: [], flag: "board" };
  return { parts: Object.entries(boards()).map(([prefix, e]) => partOf(prefix, e)), flag: "board" };
}

const fileOf = (prefix: string, e: BoardEntry): Span["parts"][number] => ({ name: prefix, url: e.url, command: COMMAND, endpoint: endpointOf(e.url), ...(e.dev !== undefined && { dev: e.dev }) });
/** An inbox attached here, at its own address: nothing goes to it while its prefix may mean another (places.ts clashOf). */
function partOf(prefix: string, e: BoardEntry): Span["parts"][number] {
  const clash = clashOf(prefix, e.url);
  return { ...fileOf(prefix, e), ...(clash && { clash }) };
}

/** An inbox the workspace links: at the address it is attached here by. Another one attached under its prefix: neither is chosen. */
const attachedFirst = (part: Span["parts"][number]): Span["parts"][number] => {
  const here = boards()[part.name.toUpperCase()];
  if (!here || sameBoardUrl(here.url, part.url)) return part;
  return sameInbox(here.url, part.url) ? fileOf(part.name, here) : { ...part, clash: twoInboxes(part.name, here.url, part.url) };
};

/** A file as the module's client takes it: an inbox's on this machine signs in as the workspace's member does. */
function entryOf(file: McpFile): BoardEntry {
  const dev = file.dev ?? (isLoopback(file.url) ? personalTriage()?.dev : undefined);
  return { url: file.url, name: file.command, ...(dev !== undefined && { dev }) };
}

/** One client per file for the whole command, so later requests use the agent name learned from the host. */
const clients = new Map<string, BoardClient>();

/**
 * MCP requests use the file's usual sign-in. BoardClient.mcp retries once with a new token or with this
 * session's agent named under the host's sign-in.
 */
function clientFor(io: Out, file: McpFile): BoardClient {
  const workspace = personalTriage();
  const client = clients.get(file.url) ?? (workspace && file.url === workspace.url ? new WorkspaceClient(workspace, io.err, identityOf()) : new BoardClient(entryOf(file), io.err, identityOf()));
  clients.set(file.url, client);
  return client;
}

/** The workspace's inboxes for a module command, with the same sign-in as their tools. */
export async function linkedInboxes(io: Out, wanted?: string): Promise<Attached[]> {
  const { root } = boardSpan();
  if (!root) return [];
  const { list = [], why } = await readLinks({ within: 0, waitMs: LOOK_WAIT_MS, onWait: io.err });
  if (why !== undefined) throw why;
  const inboxes: Attached[] = [];
  for (const file of partsOf(root, list, { ...optionsFor(io), part: undefined })) {
    const prefix = file.name.toUpperCase();
    if (wanted && prefix !== wanted) continue;
    const url = new URL(file.url);
    const secure = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(file.url));
    if (!secure || url.username || url.password || url.search || url.hash || sameBoardUrl(root.url, file.url)) throw new Error(`Your workspace gave an unsafe inbox URL for ${prefix}. Check its links.`);
    if (inboxes.some((b) => sameBoardUrl(b.entry.url, file.url))) continue;
    if (inboxes.some((b) => b.prefix === prefix)) throw new Usage(`Your workspace links two inboxes named ${prefix}. Check its links before trying again.`);
    const client = clientFor(io, file);
    inboxes.push({ prefix, entry: client.entry, client });
  }
  return inboxes;
}

function sendTo(io: Out, file: McpFile): typeof fetch {
  const client = clientFor(io, file);
  return async (_url, init) => {
    // Only calls: the server streams nothing to this command outside their answers.
    if (init?.method !== "POST" || typeof init.body !== "string") return new Response(null, { status: 405 });
    return client.mcp(JSON.parse(init.body), Object.fromEntries(new Headers(init.headers)), init.signal ?? undefined);
  };
}

/** Only a message id leaves the task for the inbox to tell us. */
function noteReply(prefix: string, id: string, args: Record<string, unknown>, found?: string): void {
  const key = String(args.key);
  const target = /^m_/i.test(key) ? key : undefined;
  const task = target ? found! : isTriage(key) ? INBOX : /^\d+$/.test(key) ? `${prefix}-${Number(key)}` : key.toUpperCase();
  const files = Array.isArray(args.uploaded) ? args.uploaded : [];
  notePosted(prefix, id, { task, text: typeof args.text === "string" ? args.text : "", replyTo: typeof args.replyTo === "string" ? args.replyTo : target, files });
}

/**
 * What a person wrote (a reply, a draft, a quote) goes to one inbox, by its address, and none is searched for it: any
 * inbox could say that it has the message, and would get the words. For a command that names none: the only one
 * attached here, else it is asked for.
 */
function onlyInbox(): string {
  const here = Object.keys(boards());
  if (here.length === 1) return here[0]!;
  throw new Usage(`Name the inbox it goes to: --board ${here.join(" | ") || "<PREFIX>"}. Nothing was sent.`);
}

/**
 * How every call of a command goes out. One that is away is waited for as long as a write is, or `waitMs`, and the
 * command says so. An inbox's files are saved by `attachment get` alone (cli.ts), which checks a signed one's bytes.
 */
const optionsFor = (io: Out, waitMs = WRITE_RETRY_MS): SpanOptions => ({
  caller: { name: "alto-cli", version: CLI_VERSION },
  wait: waitFor(waitMs, io.err),
  send: (file) => sendTo(io, file),
  upload: (file, files) => clientFor(io, file).withUploads(files, async (ids) => ids),
  noFiles: true,
  // Every tool of an inbox that has a `key` means a task's.
  routeBy: "key",
  files: (within, { until }) => {
    const left = Math.min(until - Date.now(), LOOK_WAIT_MS);
    return readLinks({ within, ...(left > 0 && { waitMs: Math.max(left, LINKS_MS), onWait: io.err }) });
  },
  part: attachedFirst,
  hint: (code) => (Object.hasOwn(NEXT, code) && !NEXT[code]!.includes("KEY") ? NEXT[code] : undefined),
});

/** The groups of commands that are the workspace's alone: no inbox is asked for them. */
const WORKSPACE_GROUPS = new Set(["session", "dates"]);
/** A session read is the module's (`session`, `session show`, a session's id alone): it checks its owner's words. */
const readsSession = (next: string | undefined) => next === undefined || next === "show" || next.startsWith("-") || SESSION_ID.test(next);

/** The agent commands that are the inboxes' tools; the others are this machine's own agent, and `agent <words>` starts one. */
const AGENT_TOOLS = new Set(["list", "assign"]);

/**
 * A run started by hand (`run start … --run <id>`) under an id no sub-agent of this session has goes unbeaten, as only
 * their tool use beats one (the plugin's hooks): said, since only this machine knows them (AUI-125).
 */
function unbeaten(argv: readonly string[]): string | undefined {
  const id = argv[0] === "run" && argv[1] === "start" ? flag(parseArgs([...argv]), "run") : undefined;
  const session = envSession();
  const state = session ? sessionState(session) : undefined;
  if (!id || !state || id === session || state.seen?.includes(id) || state.runs?.[id]) return undefined;
  return `Note: ${id} is no sub-agent of this session, so its tool activity won't beat this run: beat it yourself, or bind the sub-agent by its own id (--run <agent id>).`;
}

/**
 * Whether a command line is the module's whatever Inbox's files serve: one of its own commands (LOCAL: hook,
 * stream, session, thread, attachment get, …), help.
 * Told from the words alone, so those commands never touch the network to be routed.
 */
function moduleOnly(argv: readonly string[]): boolean {
  const [first, second] = argv;
  if (first === "help") return true;
  if (!first || first.startsWith("-")) return false;
  if (first === "session") return readsSession(second);
  if (first === "agent" && second && AGENT_TOOLS.has(second)) return false;
  if (first === "move") return argv.some((a) => a === "--to" || a.startsWith("--to="));
  return LOCAL.has(first);
}

const FOOTER = "\nOn this machine too: alto inbox help lists every command, the ones that aren't tools (stream, hook, session, thread, triage, agent, …) with them.";

/**
 * The inboxes a command can go to, read once. A command of the workspace's own goes to it, and a listing says what it has,
 * whatever is known of its inboxes. Any other goes by the workspace's list, or, while that leads nowhere because it or
 * they are away, to those attached here; else it throws why, in the workspace's or the inbox's own words.
 */
async function reachable(io: Out, given?: readonly string[]): Promise<Reading> {
  const span = boardSpan();
  const direct = span.root && anyAttached();
  const look = !given?.some((a) => !a.startsWith("-"));
  // One wait for all of it: those attached here are asked for as long as the workspace and its inboxes left of it.
  const wait = waitFor(look ? LOOK_WAIT_MS : WRITE_RETRY_MS, io.err);
  const first = direct ? { ...wait, until: Math.min(wait.until - TRY_MS, Date.now() + LOOK_WAIT_MS) } : wait;
  let settled = !direct;
  let why: unknown;
  try {
    const read = await readSpan(span, { ...optionsFor(io), wait: first, ...(direct && { fallback: true }) }, given);
    if (read.own || read.listing || read.unread === undefined) return read;
    why = read.files?.list ? read.unread : notKnown(read.unread);
    settled ||= answered(why);
  } catch (error) {
    why = error;
  }
  if (!settled) {
    await readLinks();
    try {
      return await readSpan(boardSpan(true), { ...optionsFor(io), wait }, given);
    } catch (error) {
      if (answered(error) || !answered(why)) why = error;
    }
  }
  throw answered(why) ? why : new Error(`None of your inboxes can be reached now, so nothing was sent: ${whyFailed(why)} Try again in a minute.`);
}

/** What a tool that reads answers, for a command of the module's that prints it: an attached inbox's, or (`board` none) the workspace's. */
export async function askTool<T>(io: Out, board: Attached | undefined, tool: string, args: Record<string, unknown>, waitMs = WRITE_RETRY_MS): Promise<T> {
  const file = board ? partOf(board.prefix, board.entry) : boardSpan().root;
  if (!file) throw new Usage(NO_WORKSPACE);
  if ("clash" in file && file.clash) throw new Usage(String(file.clash));
  return ask<T>(file, tool, args, optionsFor(io, waitMs));
}

export async function messageAt(io: Out, message: string, board?: string, going?: string, read?: Reading): Promise<{ prefix: string; task: string }> {
  const found = await fileThatHas(read ?? (await reachable(io)), "find", { message }, optionsFor(io, LOOK_WAIT_MS), board, going);
  if (!found) throw new Usage(NONE);
  const task = (found.structuredContent as { task?: unknown } | undefined)?.task;
  if (typeof task !== "string") throw new Usage(`The inbox gave no task for ${message}. Nothing was sent.`);
  return { prefix: found.name, task: isTriage(task) ? INBOX : task };
}

/** The inboxes' own commands, listed after the module's help. */
export async function inboxCommands(io: Out): Promise<void> {
  try {
    const read = await reachable(io, []);
    await runSpan(COMMAND, read.span, [], io, { ...optionsFor(io), read });
  } catch (error) {
    io.err(whyFailed(error));
  }
}

/** `alto inbox …`: a tool over MCP, or the Inbox module's command. */
export async function boardCommand(line: string[], io: Out): Promise<number> {
  // A dotted name is the inbox's own tool, but this one: the CLI's command checks a signed file's bytes.
  let argv = line[0] === "attachment.get" ? ["attachment", "get", ...line.slice(1)] : line;
  const listing = !argv.length || (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h"));
  if (moduleOnly(argv)) return boardModule(argv, io);
  const span = boardSpan();
  const help = asksHelp(argv);
  const workspace = WORKSPACE_GROUPS.has(argv[0]?.split(".")[0] ?? "");
  if (workspace) {
    if (!span.root) {
      io.err(NO_WORKSPACE);
      return 2;
    }
    if (!help) return runSpan(COMMAND, span, textFromStdin(argv), io, optionsFor(io));
  }
  if (!span.root && !span.parts.length) return boardModule(argv, io);
  const read = workspace ? await readSpan(span, optionsFor(io), argv) : await reachable(io, argv);
  if (listing) return runSpan(COMMAND, read.span, [], io, { ...optionsFor(io), read, footer: FOOTER });
  const named = (words: string[]) => toolNamed(spelled(words, read.tools.map((t) => t.name)), read.tools);
  // What agents guess for reading a task: `task <KEY>` and `task show <KEY>` are `show <KEY>` (AUI-492).
  if (argv[0] === "task" && argv[1] && !named(argv)) argv = ["show", ...argv.slice(["show", "view", "get"].includes(argv[1]) ? 2 : 1)];
  const name = named(argv);
  if (!name) {
    if (asOf(read)) io.err(asOf(read).trim());
    const group = help ? read.tools.filter((t) => t.name.startsWith(`${argv[0]}.`)) : [];
    if (!group.length) return boardModule(argv, io);
    io.out(`${group.map((t) => cmd(t.name.replaceAll(".", " "))).join("\n")}\n--help after one of them says what it takes.`);
    return 0;
  }
  // Give toolport only the named tool and the help flag. No arguments, stdin or command callbacks.
  if (help) return runSpan(COMMAND, read.span, [...name.name.split("."), "--help"], io, { ...optionsFor(io), read: { ...read, tools: [name] } });
  let given = argv;
  // A lone `-` is the text on stdin, as in the module's commands.
  if (name.name === "views.check") {
    const words = ["check", ...argv.slice(argv[0] === "views.check" ? 1 : 2)];
    given = ["views", ...viewArgs(parseArgs(words, BOOLEANS), words)];
  }
  given = textFromStdin(given);
  const parsed = parseArgs(given.slice(1), BOOLEANS);
  // The tool takes the rule alone: an inbox's prefix before it would become its first word.
  if (name.name === "routing.set" && Object.hasOwn(boards(), parsed._[1]?.toUpperCase() ?? "")) throw new Usage(`Name the inbox with --board: ${cmd("routing")} set '<text>' ${shellFlag("board", parsed._[1]!.toUpperCase())}. Nothing was sent.`);
  let reply: string | undefined;
  let task: string | undefined;
  const code = await runSpan(COMMAND, read.span, given, io, {
    ...optionsFor(io),
    read,
    async alone(tool, args, named) {
      const message = tool === "reply" && /^m_/i.test(String(args.key));
      if (!message && tool !== "views.check") return undefined;
      const board = named ?? onlyInbox();
      if (message) ({ task } = await messageAt(io, String(args.key), board, undefined, read));
      return board;
    },
    before(file, { tool, args, once }) {
      if (tool !== "reply" || !file.name) return;
      reply = `m_${once}`;
      noteReply(file.name, reply, args, task);
    },
    async after(_file, result, io) {
      const id = (result.structuredContent as { id?: unknown } | undefined)?.id;
      if (reply && typeof id === "string" && id !== reply) io.err("The inbox gave this reply another id than the one sent, so agents here will see it as unverified.");
    },
  });
  const note = code === 0 ? unbeaten(given) : undefined;
  if (note) io.err(note);
  return code;
}
