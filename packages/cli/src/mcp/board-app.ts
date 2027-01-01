/**
 * `alto inbox …`: Inbox's tools, over MCP (runSpan), through the person's Inbox workspace attached here
 * (inbox.json): its own server at `<workspace>/mcp`, and the inboxes it links (its `boards` tool), each at `<board>/mcp`.
 * A task key names its inbox (`alto inbox show AUI-12`), `--board <PREFIX>` names one, a tool that lists across inboxes
 * (`tasks`) runs on each. No workspace here: the inboxes attached here (boards.json).
 *
 * What isn't a tool runs in the Inbox module: the commands it has itself (its LOCAL: stream, hook, agent, move --to, …;
 * session, thread and triage, which check their owner's words here) and `add --message`, told from their words alone, so they
 * never touch the network to be routed. While the workspace can't be reached (asked for 15 s, then for a minute without a wait: spanToolNames) the inboxes
 * attached here are asked directly. `alto inbox --help` lists the tools.
 *
 * Until those are tools, three things the module did around an inbox's command are done here too: a named date given to
 * `--until` (the workspace's), an agent's ending that names another inbox's task, and a
 * task the inbox filed into its person's session (the tool's `_meta["board/session"]`, as the module's session line).
 */
import { BOOLEANS, Usage, flag, parseArgs } from "../args.ts";
import { NONE, sameBoardUrl, type Attached } from "../boards.ts";
import { boards, sessionState } from "../config.ts";
import { BoardClient, LOOK_WAIT_MS, WRITE_RETRY_MS } from "../client.ts";
import { main as boardModule, LOCAL } from "../cli.ts";
import { withNamedDates, type NamedDate } from "../dates.ts";
import { envSession, identityOf } from "../identity.ts";
import { personalTriage } from "../triage.ts";
import { ask, fileThatHas, linkedFiles, runSpan, spanToolNames, spelled, toolNamed, type McpFile, type Span, type SpanOptions } from "./app.ts";
import { cmd } from "../edition.ts";
import { movedEndingRefusal } from "../moved-ending.ts";
import { SESSION_ID, sessionName } from "../session.ts";
import { viewArgs } from "../view.ts";
import { textFromStdin } from "../stdin-text.ts";
import { NO_WORKSPACE } from "../places.ts";
import { INBOX, isTriage, NEXT } from "../text.ts";
import { shellFlag, shellWord } from "../shell.ts";
import { notePosted } from "../trust.ts";
import { CLI_VERSION } from "../update.ts";
import { WorkspaceClient } from "../workspace.ts";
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

/** An inbox attached here, at its own address. */
const partOf = (prefix: string, e: BoardEntry): Span["parts"][number] => ({ name: prefix, url: e.url, command: COMMAND, endpoint: endpointOf(e.url), ...(e.dev !== undefined && { dev: e.dev }) });

/** An attached inbox's prefix is that inbox, whatever other one the workspace links under it. */
const attachedFirst = (part: Span["parts"][number]): Span["parts"][number] => {
  const here = boards()[part.name.toUpperCase()];
  return here && !sameBoardUrl(here.url, part.url) ? partOf(part.name, here) : part;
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
  const inboxes: Attached[] = [];
  for (const file of await linkedFiles(root, { ...optionsFor(io, LOOK_WAIT_MS), part: undefined })) {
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

/** A task the inbox filed goes into its person's session only if it belongs to that inbox. */
const after: NonNullable<SpanOptions["after"]> = async (file, result, io) => {
  const asked = result._meta?.["board/session"];
  const workspace = personalTriage();
  if (!Array.isArray(asked) || !workspace) return;
  for (const s of asked as { attach?: unknown; id?: unknown }[]) {
    const key = typeof s?.attach === "string" && s.attach.length <= 40 ? s.attach : undefined;
    if (!key || (file.name && !key.startsWith(`${file.name}-`))) continue;
    const named = typeof s.id === "string" && s.id.length <= 200 ? s.id : undefined;
    try {
      const client = new WorkspaceClient(workspace, io.err, identityOf());
      if (!named) {
        const r = await client.sessionCommand("session.join", { keys: [key] });
        if (r.session) io.err(`${key} is in your owner's current session ${sessionName(r.session)} (alto inbox session detach ${shellWord(key)} ${shellFlag("session", r.session.id)} takes it out).`);
        continue;
      }
      const session = (await client.session(named)).session;
      if (!session || session.state === "ended") {
        io.err(`${key} is in no session: ${named} has ended.`);
        continue;
      }
      await client.sessionCommand("session.attach", { keys: [key], session: named });
      io.err(`${key} is attached to the session ${sessionName(session)} (alto inbox session detach ${shellWord(key)} ${shellFlag("session", named)} takes it out).`);
    } catch {
      // No workspace reachable: the task is filed all the same.
    }
  }
};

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
  wait: { ms: waitMs, say: io.err },
  send: (file) => sendTo(io, file),
  upload: (file, files) => clientFor(io, file).withUploads(files, async (ids) => ids),
  after,
  noFiles: true,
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
 * stream, session, thread, attachment get, …), `add --message` (addFromSession), help.
 * Told from the words alone, so those commands never touch the network to be routed.
 */
function moduleOnly(argv: readonly string[]): boolean {
  const [first, second] = argv;
  if (first === "help") return true;
  if (!first || first.startsWith("-")) return false;
  if (first === "session") return readsSession(second);
  if (first === "agent" && second && AGENT_TOOLS.has(second)) return false;
  if (first === "move") return argv.some((a) => a === "--to" || a.startsWith("--to="));
  return LOCAL.has(first) || (first === "add" && argv.some((a) => a === "--message" || a.startsWith("--message=")));
}

const FOOTER = "\nOn this machine too: alto inbox help lists every command, the ones that aren't tools yet (stream, hook, session, thread, triage, agent, …) with them.";

const UNREACHABLE = "None of your inboxes can be reached now, so nothing was sent. Try again in a minute.";

async function reachable(span: Span, io: Out) {
  const direct = span.root && Object.keys(boards()).length > 0;
  let workspaceError: unknown;
  let tools = await spanToolNames(span, direct ? { ...optionsFor(io, LOOK_WAIT_MS), fallback: true } : optionsFor(io)).catch((error) => {
    if (!span.root) throw error;
    workspaceError = error;
  });
  if (!tools && direct) tools = await spanToolNames((span = boardSpan(true)), optionsFor(io));
  if (!tools && workspaceError) throw workspaceError;
  return tools && { span, tools };
}

/** What a tool that reads answers, for a command of the module's that prints it: an attached inbox's, or (`board` none) the workspace's. */
export async function askTool<T>(io: Out, board: Attached | undefined, tool: string, args: Record<string, unknown>, waitMs = WRITE_RETRY_MS): Promise<T> {
  const file = board ? partOf(board.prefix, board.entry) : boardSpan().root;
  if (!file) throw new Usage(NO_WORKSPACE);
  return ask<T>(file, tool, args, optionsFor(io, waitMs));
}

export async function messageAt(io: Out, message: string, board?: string, going?: string): Promise<{ prefix: string; task: string }> {
  const span = (await reachable(boardSpan(), io))?.span;
  if (!span) throw new Error(UNREACHABLE);
  const found = await fileThatHas(span, "find", { message }, optionsFor(io, LOOK_WAIT_MS), board, going);
  if (!found) throw new Usage(NONE);
  const task = (found.structuredContent as { task?: unknown } | undefined)?.task;
  if (typeof task !== "string") throw new Usage(`The inbox gave no task for ${message}. Nothing was sent.`);
  return { prefix: found.name, task: isTriage(task) ? INBOX : task };
}

/** The inboxes' own commands, listed after the module's help. */
export async function inboxCommands(io: Out): Promise<void> {
  const inboxes = await reachable(boardSpan(), io);
  if (inboxes) await runSpan(COMMAND, inboxes.span, [], io, optionsFor(io));
  else io.err(UNREACHABLE);
}

/**
 * One of the inboxes' tools for a command of the module's. `on`: at that attached inbox's own address alone, `filed`
 * hearing the task it asks to be put in a session, in place of `after`.
 */
export async function inboxTool(argv: string[], io: Out, on?: { board: Attached; filed: (key: string) => void }): Promise<number> {
  const span: Span = on ? { parts: [partOf(on.board.prefix, on.board.entry)] } : boardSpan();
  if (!span.root && !span.parts.length) throw new Usage(NONE);
  const inboxes = await reachable(span, io);
  if (!inboxes) {
    io.err(UNREACHABLE);
    return 1;
  }
  return runSpan(COMMAND, inboxes.span, argv, io, {
    ...optionsFor(io),
    ...(on && {
      after: async (_file, result) => {
        for (const s of (result._meta?.["board/session"] ?? []) as { attach?: unknown }[]) if (typeof s?.attach === "string") on.filed(s.attach);
      },
    }),
  });
}

/** `alto inbox …`: a tool over MCP, or the Inbox module's command. */
export async function boardCommand(line: string[], io: Out): Promise<number> {
  // A dotted name is the inbox's own tool, but this one: the CLI's command checks a signed file's bytes.
  const argv = line[0] === "attachment.get" ? ["attachment", "get", ...line.slice(1)] : line;
  const listing = !argv.length || (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h"));
  if (moduleOnly(argv)) return boardModule(argv, io);
  let span = boardSpan();
  if (WORKSPACE_GROUPS.has(argv[0]?.split(".")[0] ?? "")) {
    if (!span.root) {
      io.err(NO_WORKSPACE);
      return 2;
    }
    return runSpan(COMMAND, span, textFromStdin(argv), io, optionsFor(io));
  }
  if (!span.root && !span.parts.length) return boardModule(argv, io);
  const inboxes = await reachable(span, io);
  if (!inboxes) {
    io.err(UNREACHABLE);
    return 1;
  }
  span = inboxes.span;
  const { tools } = inboxes;
  if (listing) return runSpan(COMMAND, span, [], io, { ...optionsFor(io), footer: FOOTER });
  const name = toolNamed(spelled(argv, tools), [...tools].map((name) => ({ name })));
  // What agents guess for reading a task: `task <KEY>` and `task show <KEY>` are `show <KEY>` (AUI-492).
  if (!name && argv[0] === "task" && argv[1]) return boardCommand(["show", ...argv.slice(["show", "view", "get"].includes(argv[1]) ? 2 : 1)], io);
  if (!name) return boardModule(argv, io);
  let given = argv;
  if (!argv.includes("--help") && !argv.includes("-h")) {
    const workspace = personalTriage();
    // A lone `-` is the text on stdin, as in the module's commands.
    if (name.name === "views.check") {
      const words = ["check", ...argv.slice(argv[0] === "views.check" ? 1 : 2)];
      given = ["views", ...viewArgs(parseArgs(words, BOOLEANS), words)];
    }
    given = await withNamedDates(textFromStdin(given), async () => (workspace ? (await askTool<{ dates: NamedDate[] }>(io, undefined, "dates.list", {})).dates : []));
    const [command, ...rest] = given;
    const parsed = parseArgs(rest, BOOLEANS);
    // The tool takes the rule alone: an inbox's prefix before it would become its first word.
    if (name.name === "routing.set" && Object.hasOwn(boards(), parsed._[1]?.toUpperCase() ?? "")) throw new Usage(`Name the inbox with --board: ${cmd("routing")} set '<text>' ${shellFlag("board", parsed._[1]!.toUpperCase())}. Nothing was sent.`);
    if (identityOf().agent) {
      const prefixes = span.root ? Object.keys(boards()) : span.parts.map((p) => p.name);
      const moved = movedEndingRefusal(command!, parsed, prefixes);
      if (moved) {
        io.err(moved);
        return 2;
      }
    }
  }
  let reply: string | undefined;
  let task: string | undefined;
  const code = await runSpan(COMMAND, span, given, io, {
    ...optionsFor(io),
    async alone(tool, args, named) {
      const message = tool === "reply" && /^m_/i.test(String(args.key));
      if (!message && tool !== "views.check") return undefined;
      const board = named ?? onlyInbox();
      if (message) ({ task } = await messageAt(io, String(args.key), board));
      return board;
    },
    before(file, { tool, args, once }) {
      if (tool !== "reply" || !file.name) return;
      reply = `m_${once}`;
      noteReply(file.name, reply, args, task);
    },
    async after(file, result, io) {
      const id = (result.structuredContent as { id?: unknown } | undefined)?.id;
      if (reply && typeof id === "string" && id !== reply) io.err("The inbox gave this reply another id than the one sent, so agents here will see it as unverified.");
      await after(file, result, io);
    },
  });
  const note = code === 0 ? unbeaten(given) : undefined;
  if (note) io.err(note);
  return code;
}
