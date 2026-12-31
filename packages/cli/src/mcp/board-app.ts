/**
 * `alto board …`: the Board's tools, over MCP (runSpan), through the person's Board workspace attached here
 * (inbox.json): its own server at `<workspace>/mcp`, and the boards it links (its `boards` tool), each at `<board>/mcp`.
 * A task key names its board (`alto board show AUI-12`), `--board <PREFIX>` names one, a tool that lists across boards
 * (`tasks`) runs on each. No workspace here: the boards attached here (boards.json).
 *
 * What isn't a tool yet runs in the Board module as before: the commands it has itself (its LOCAL: stream,
 * hook, session, thread, triage, agent, …) and `add --message`, told from their words alone, so they
 * never touch the network to be routed. While the workspace can't be reached (kept a minute, spanToolNames) the inboxes
 * attached here are asked directly. `alto inbox` alone lists the tools.
 *
 * Until those are tools, three things the module did around a board's command are done here too: a named date given to
 * `--until` (the workspace's), an agent's ending that names another board's task, and a
 * task the board filed into its person's session (the tool's `_meta["board/session"]`, as the module's session line).
 */
import { readFileSync } from "node:fs";
import { BOOLEANS, Usage, flag, parseArgs } from "../args.ts";
import { NONE, sameBoardUrl, type Attached } from "../boards.ts";
import { boards, sessionState } from "../config.ts";
import { BoardClient } from "../client.ts";
import { main as boardModule, LOCAL } from "../cli.ts";
import { withNamedDates } from "../dates.ts";
import { envSession, identityOf } from "../identity.ts";
import { personalTriage } from "../triage.ts";
import { fileThatHas, linkedFiles, runSpan, spanToolNames, toolNamed, type McpFile, type Span, type SpanOptions } from "./app.ts";
import { cmd } from "../edition.ts";
import { movedEndingRefusal } from "../moved-ending.ts";
import { sessionName } from "../session.ts";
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

/** A file as the module's client takes it: a board's on this machine signs in as the workspace's member does. */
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
function clientFor(file: McpFile): BoardClient {
  const workspace = personalTriage();
  const client = clients.get(file.url) ?? (workspace && file.url === workspace.url ? new WorkspaceClient(workspace, identityOf()) : new BoardClient(entryOf(file), identityOf()));
  clients.set(file.url, client);
  return client;
}

/** The workspace's inboxes for a module command, with the same sign-in as their tools. */
export async function linkedInboxes(wanted?: string): Promise<Attached[]> {
  const { root } = boardSpan();
  if (!root) return [];
  const inboxes: Attached[] = [];
  for (const file of await linkedFiles(root, { ...OPTIONS, part: undefined })) {
    const prefix = file.name.toUpperCase();
    if (wanted && prefix !== wanted) continue;
    const url = new URL(file.url);
    const secure = url.protocol === "https:" || (url.protocol === "http:" && isLoopback(file.url));
    if (!secure || url.username || url.password || url.search || url.hash || sameBoardUrl(root.url, file.url)) throw new Error(`Your workspace gave an unsafe inbox URL for ${prefix}. Check its links.`);
    if (inboxes.some((b) => sameBoardUrl(b.entry.url, file.url))) continue;
    if (inboxes.some((b) => b.prefix === prefix)) throw new Usage(`Your workspace links two inboxes named ${prefix}. Check its links before trying again.`);
    const client = clientFor(file);
    inboxes.push({ prefix, entry: client.entry, client });
  }
  return inboxes;
}

function sendTo(file: McpFile): typeof fetch {
  const client = clientFor(file);
  return async (_url, init) => {
    // Only calls: the server streams nothing to this command outside their answers.
    if (init?.method !== "POST" || typeof init.body !== "string") return new Response(null, { status: 405 });
    return client.mcp(JSON.parse(init.body), Object.fromEntries(new Headers(init.headers)), init.signal ?? undefined);
  };
}

const upload: NonNullable<SpanOptions["upload"]> = async (file, files) => clientFor(file).withUploads(files, async (ids) => ids);

/** The key in a call's arguments given as JSON (`--input <object|@file>`); what isn't an object is the call's to refuse. */
function keyIn(input: string | undefined): string | undefined {
  try {
    const { key } = JSON.parse(input?.startsWith("@") ? readFileSync(input.slice(1), "utf8") : input!) as { key?: unknown };
    return typeof key === "string" ? key : undefined;
  } catch {
    return undefined;
  }
}

/** Only a message id leaves the task for the inbox to tell us. */
function noteReply(prefix: string, id: string, args: Record<string, unknown>, found?: string): void {
  const key = String(args.key);
  const target = key.startsWith("m_") ? key : undefined;
  const task = target ? found : isTriage(key) ? INBOX : /^\d+$/.test(key) ? `${prefix}-${Number(key)}` : key.toUpperCase();
  if (!task) throw new Usage(`The inbox gave no task for ${key}. Nothing was sent.`);
  const files = Array.isArray(args.uploaded) ? args.uploaded : [];
  notePosted(prefix, id, { task, text: typeof args.text === "string" ? args.text : "", replyTo: typeof args.replyTo === "string" ? args.replyTo : target, files });
}

/** A task the board filed goes into its person's session only if it belongs to that board. */
const after: NonNullable<SpanOptions["after"]> = async (file, result, io) => {
  const asked = result._meta?.["board/session"];
  const workspace = personalTriage();
  if (!Array.isArray(asked) || !workspace) return;
  for (const s of asked as { attach?: unknown; id?: unknown }[]) {
    const key = typeof s?.attach === "string" && s.attach.length <= 40 ? s.attach : undefined;
    if (!key || (file.name && !key.startsWith(`${file.name}-`))) continue;
    const named = typeof s.id === "string" && s.id.length <= 200 ? s.id : undefined;
    try {
      const client = new WorkspaceClient(workspace, identityOf());
      if (!named) {
        const r = await client.sessionCommand("session.join", { keys: [key] });
        if (r.session) io.err(`${key} is in your owner's current session ${sessionName(r.session)} (alto board session detach ${shellWord(key)} ${shellFlag("session", r.session.id)} takes it out).`);
        continue;
      }
      const session = (await client.session(named)).session;
      if (!session || session.state === "ended") {
        io.err(`${key} is in no session: ${named} has ended.`);
        continue;
      }
      await client.sessionCommand("session.attach", { keys: [key], session: named });
      io.err(`${key} is attached to the session ${sessionName(session)} (alto board session detach ${shellWord(key)} ${shellFlag("session", named)} takes it out).`);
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

/** An inbox's files are saved by `attachment get` alone (cli.ts), which checks a signed one's bytes. */
const OPTIONS: SpanOptions = { caller: { name: "alto-cli", version: CLI_VERSION }, send: sendTo, upload, after, noFiles: true, part: attachedFirst, alone: (tool, args) => (tool === "views.check" || (tool === "reply" && /^m_/i.test(String(args.key))) ? onlyInbox() : undefined), hint: (code) => (Object.hasOwn(NEXT, code) && !NEXT[code]!.includes("KEY") ? NEXT[code] : undefined) };

/** The session's commands that are its workspace's tools; `session`, `session show`, `list` and `move` are the module's. */
const SESSION_TOOLS = new Set(["start", "say", "rename", "doc", "attach", "detach", "reopen", "end"]);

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
 * Whether a command line is the module's whatever the Board's files serve: one of its own commands (LOCAL: hook,
 * stream, session, thread, attachment get, …), `add --message` (addFromSession), help.
 * Told from the words alone, so those commands never touch the network to be routed.
 */
function moduleOnly(argv: readonly string[]): boolean {
  const [first, second] = argv;
  if (first === "help") return true;
  if (!first || first.startsWith("-")) return false;
  if (first === "session" && second && SESSION_TOOLS.has(second)) return false;
  if (first === "agent" && second && AGENT_TOOLS.has(second)) return false;
  if (first === "move") return argv.some((a) => a === "--to" || a.startsWith("--to="));
  return LOCAL.has(first) || (first === "add" && argv.some((a) => a === "--message" || a.startsWith("--message=")));
}

const FOOTER = "\nOn this machine too: alto board help lists every command, the ones that aren't tools yet (stream, hook, session, thread, triage, agent, …) with them.";

const UNREACHABLE = "None of your inboxes can be reached now, so nothing was sent. Try again in a minute.";

async function reachable(span: Span) {
  let workspaceError: unknown;
  let tools = await spanToolNames(span, OPTIONS).catch((error) => {
    if (!span.root) throw error;
    workspaceError = error;
  });
  if (!tools && span.root && Object.keys(boards()).length) tools = await spanToolNames((span = boardSpan(true)), OPTIONS);
  if (!tools && workspaceError) throw workspaceError;
  return tools && { span, tools };
}

export async function messageAt(message: string, board?: string, going?: string): Promise<{ prefix: string; task: string }> {
  const span = (await reachable(boardSpan()))?.span;
  if (!span) throw new Error(UNREACHABLE);
  const found = await fileThatHas(span, "find", { message }, OPTIONS, board, going);
  if (!found) throw new Usage(NONE);
  const task = (found.structuredContent as { task?: unknown } | undefined)?.task;
  if (typeof task !== "string") throw new Usage(`The inbox gave no task for ${message}. Nothing was sent.`);
  return { prefix: found.name, task: isTriage(task) ? INBOX : task };
}

/** The inboxes' own commands, listed after the module's help. */
export async function inboxCommands(io: Out): Promise<void> {
  const inboxes = await reachable(boardSpan());
  if (inboxes) await runSpan(COMMAND, inboxes.span, [], io, OPTIONS);
  else io.err(UNREACHABLE);
}

/**
 * One of the inboxes' tools for a command of the module's. `on`: at that attached board's own address alone, `filed`
 * hearing the task it asks to be put in a session, in place of `after`.
 */
export async function inboxTool(argv: string[], io: Out, on?: { board: Attached; filed: (key: string) => void }): Promise<number> {
  const span: Span = on ? { parts: [partOf(on.board.prefix, on.board.entry)] } : boardSpan();
  if (!span.root && !span.parts.length) throw new Usage(NONE);
  const inboxes = await reachable(span);
  if (!inboxes) {
    io.err(UNREACHABLE);
    return 1;
  }
  return runSpan(COMMAND, inboxes.span, argv, io, {
    ...OPTIONS,
    ...(on && {
      after: async (_file, result) => {
        for (const s of (result._meta?.["board/session"] ?? []) as { attach?: unknown }[]) if (typeof s?.attach === "string") on.filed(s.attach);
      },
    }),
  });
}

/** `alto board …`: a tool over MCP, or the Board module's command. */
export async function boardCommand(line: string[], io: Out): Promise<number> {
  // A dotted name is the inbox's own tool, but this one: the CLI's command checks a signed file's bytes.
  // A settings command alone shows them.
  const shows = (line[0] === "lanes" || line[0] === "internal-names") && (line[1] === undefined || line[1].startsWith("-"));
  const argv = line[0] === "attachment.get" ? ["attachment", "get", ...line.slice(1)] : shows ? [line[0]!, "show", ...line.slice(1)] : line;
  const listing = !argv.length || (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h"));
  if (moduleOnly(argv)) return boardModule(argv, io);
  let span = boardSpan();
  if (argv[0] === "session") {
    if (!span.root) {
      io.err(NO_WORKSPACE);
      return 2;
    }
    return runSpan(COMMAND, span, textFromStdin(argv), io, OPTIONS);
  }
  if (!span.root && !span.parts.length) return boardModule(argv, io);
  const inboxes = await reachable(span);
  if (!inboxes) {
    io.err(UNREACHABLE);
    return 1;
  }
  span = inboxes.span;
  const { tools } = inboxes;
  if (listing) return runSpan(COMMAND, span, [], io, { ...OPTIONS, footer: FOOTER });
  const name = toolNamed(argv, [...tools].map((name) => ({ name })));
  // What agents guess for reading a task: `task <KEY>` and `task show <KEY>` are `show <KEY>` (AUI-492).
  if (!name && argv[0] === "task" && argv[1]) return boardCommand(["show", ...argv.slice(["show", "view", "get"].includes(argv[1]) ? 2 : 1)], io);
  if (!name) return boardModule(argv, io);
  let given = argv;
  let task: string | undefined;
  if (!argv.includes("--help") && !argv.includes("-h")) {
    const workspace = personalTriage();
    // A lone `-` is the text on stdin, as in the module's commands.
    if (name.name === "views.check") {
      const words = ["check", ...argv.slice(argv[0] === "views.check" ? 1 : 2)];
      given = ["views", ...viewArgs(parseArgs(words, BOOLEANS), words)];
    }
    given = await withNamedDates(textFromStdin(given), async () => (workspace ? new WorkspaceClient(workspace, identityOf()).dates() : []));
    const [command, ...rest] = given;
    const parsed = parseArgs(rest, BOOLEANS);
    // The tool takes the rule alone: an inbox's prefix before it would become its first word.
    if (name.name === "routing.set" && Object.hasOwn(boards(), parsed._[1]?.toUpperCase() ?? "")) throw new Usage(`Name the inbox with --board: ${cmd("routing")} set '<text>' ${shellFlag("board", parsed._[1]!.toUpperCase())}. Nothing was sent.`);
    // A message's id names no inbox (onlyInbox); the one it goes to says first which task has it.
    const message = command === "reply" ? (flag(parsed, "key") ?? parsed._[0] ?? keyIn(flag(parsed, "input"))) : undefined;
    if (message?.startsWith("m_")) task = (await messageAt(message, flag(parsed, "board") ?? onlyInbox())).task;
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
  const code = await runSpan(COMMAND, span, given, io, {
    ...OPTIONS,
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
