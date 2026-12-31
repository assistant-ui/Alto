/**
 * `alto board …`: the Board's tools, over MCP (runSpan), through the person's Board workspace attached here
 * (inbox.json): its own server at `<workspace>/mcp`, and the boards it links (its `boards` tool), each at `<board>/mcp`.
 * A task key names its board (`alto board show AUI-12`), `--board <PREFIX>` names one, a tool that lists across boards
 * (`tasks`) runs on each. No workspace here: the boards attached here (boards.json).
 *
 * What isn't a tool yet runs in the Board module as before: the commands it has itself (its LOCAL: stream,
 * hook, session, thread, reply, triage, agent, routing, …) and `add --message`, told from their words alone, so they
 * never touch the network to be routed; and every command while the Board's files serve no MCP (a build from before
 * alto.mcp, or one that can't be reached: kept a minute, spanToolNames). `alto board` alone lists the tools.
 *
 * Until those are tools, three things the module did around a board's command are done here too: a named date given to
 * `--until` (the workspace's), an agent's ending that names another board's task, and a
 * task the board filed into its person's session (the tool's `_meta["board/session"]`, as the module's session line).
 */
import { BOOLEANS, flag, parseArgs } from "../args.ts";
import { boards, sessionState } from "../config.ts";
import { BoardClient } from "../client.ts";
import { main as boardModule, LOCAL } from "../cli.ts";
import { withNamedDates } from "../dates.ts";
import { envSession, identityOf } from "../identity.ts";
import { personalTriage } from "../triage.ts";
import { runSpan, spanToolNames, toolNamed, type McpFile, type Span, type SpanOptions } from "./app.ts";
import { movedEndingRefusal } from "../moved-ending.ts";
import { sessionName } from "../session.ts";
import { textFromStdin } from "../stdin-text.ts";
import { NO_WORKSPACE } from "../places.ts";
import { NEXT } from "../text.ts";
import { shellFlag, shellWord } from "../shell.ts";
import { signedFileHash } from "../trust.ts";
import { CLI_VERSION } from "../update.ts";
import { WorkspaceClient } from "../workspace.ts";
import { isLoopback } from "../auth.ts";
import type { BoardEntry } from "../config.ts";
import type { Out } from "../host.ts";

const COMMAND = "inbox";
const endpointOf = (url: string) => `${url.replace(/\/+$/, "")}/mcp`;

/** The Board's files here: the workspace (which lists its boards), else the boards attached here. */
function boardSpan(): Span {
  const workspace = personalTriage();
  if (workspace) return { root: { url: workspace.url, command: COMMAND, endpoint: endpointOf(workspace.url), ...(workspace.dev !== undefined && { dev: workspace.dev }) }, parts: [], flag: "board" };
  return { parts: Object.entries(boards()).map(([prefix, e]) => ({ name: prefix, url: e.url, command: COMMAND, endpoint: endpointOf(e.url), ...(e.dev !== undefined && { dev: e.dev }) })), flag: "board" };
}

/** A file as the module's client takes it: a board's on this machine signs in as the workspace's member does. */
function entryOf(file: McpFile): BoardEntry {
  const dev = file.dev ?? (isLoopback(file.url) ? personalTriage()?.dev : undefined);
  return { url: file.url, name: file.command, ...(dev !== undefined && { dev }) };
}

/** Each file's client, one for the whole command: what one request learned (the workspace moved, this agent's name there) holds for the next. */
const clients = new Map<string, BoardClient>();

/**
 * How a file's MCP requests go out: as every other request of this CLI to it (BoardClient.mcp): its sign-in, a refused
 * token renewed once, this session's agent under the name the host's sign-in gives it, a workspace that moved followed.
 */
function sendTo(file: McpFile): typeof fetch {
  const workspace = personalTriage();
  const client = clients.get(file.url) ?? (workspace && file.url === workspace.url ? new WorkspaceClient(workspace, identityOf()) : new BoardClient(entryOf(file), identityOf()));
  clients.set(file.url, client);
  return async (_url, init) => {
    // Only calls: the server streams nothing to this command outside their answers.
    if (init?.method !== "POST" || typeof init.body !== "string") return new Response(null, { status: 405 });
    return client.mcp(JSON.parse(init.body), Object.fromEntries(new Headers(init.headers)), init.signal ?? undefined);
  };
}

/** A task the board filed, into its person's session (the module's attachToSession): the board's own task only. */
async function intoSession(file: McpFile & { name?: string }, result: { _meta?: Record<string, unknown> }, io: Out): Promise<void> {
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
}

/** A file of a signed message is checked against the hash its device signed: other bytes are never written. */
async function checkFile(meta: Record<string, unknown> | undefined, sha256: string): Promise<string | undefined> {
  const id = typeof meta?.id === "string" ? meta.id : undefined;
  const hash = id && signedFileHash(id);
  if (!hash || sha256 === hash) return undefined;
  return `refused (file_changed): ${id}'s bytes are not the ones its message was signed with: the file changed on the board since. Nothing was written. Ask your owner for it again.`;
}

const OPTIONS: SpanOptions = { caller: { name: "alto-cli", version: CLI_VERSION }, send: sendTo, after: intoSession, checkFile, hint: (code) => (Object.hasOwn(NEXT, code) && !NEXT[code]!.includes("KEY") ? NEXT[code] : undefined) };

/** The session's commands that are its workspace's tools; `session`, `session show`, `list` and `move` are the module's. */
const SESSION_TOOLS = new Set(["start", "say", "rename", "doc", "attach", "detach", "wrap", "reopen", "end"]);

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
 * stream, session, thread, reply, …; but `attachment get`, a tool now, without --temp), `add --message` (addFromSession), help.
 * Told from the words alone, so those commands never touch the network to be routed.
 */
function moduleOnly(argv: readonly string[]): boolean {
  const [first, second] = argv;
  if (first === "help") return true;
  if (!first || first.startsWith("-")) return false;
  if (first === "session" && second && SESSION_TOOLS.has(second)) return false;
  if (first === "agent" && second && AGENT_TOOLS.has(second)) return false;
  if (LOCAL.has(first)) return !(first === "attachment" && second === "get") || argv.includes("--temp");
  return first === "add" && argv.some((a) => a === "--message" || a.startsWith("--message="));
}

const FOOTER = "\nOn this machine too: alto board help lists every command, the ones that aren't tools yet (stream, hook, session, thread, reply, triage, agent, routing, …) with them.";

/** `alto board …`: a tool over MCP, or the Board module's command. */
export async function boardCommand(argv: string[], io: Out): Promise<number> {
  const listing = !argv.length || (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h"));
  if (moduleOnly(argv)) return boardModule(argv, io);
  const span = boardSpan();
  if (argv[0] === "session") {
    if (!span.root) {
      io.err(NO_WORKSPACE);
      return 2;
    }
    return runSpan(COMMAND, span, textFromStdin(argv), io, OPTIONS);
  }
  if (!span.root && !span.parts.length) return boardModule(argv, io);
  const tools = await spanToolNames(span, OPTIONS);
  // No MCP here yet (a Board build from before alto.mcp), or not reachable: the module, as before.
  if (!tools) return boardModule(argv, io);
  if (listing) return runSpan(COMMAND, span, [], io, { ...OPTIONS, footer: FOOTER });
  const name = toolNamed(argv, [...tools].map((name) => ({ name })));
  if (!name) return boardModule(argv, io);
  let given = argv;
  if (!argv.includes("--help") && !argv.includes("-h")) {
    const workspace = personalTriage();
    // A lone `-` is the text on stdin, as in the module's commands.
    given = await withNamedDates(textFromStdin(argv), async () => (workspace ? new WorkspaceClient(workspace, identityOf()).dates() : []));
    const [command, ...rest] = given;
    if (identityOf().agent) {
      const prefixes = span.root ? Object.keys(boards()) : span.parts.map((p) => p.name);
      const moved = movedEndingRefusal(command!, parseArgs(rest, BOOLEANS), prefixes);
      if (moved) {
        io.err(moved);
        return 2;
      }
    }
  }
  const code = await runSpan(COMMAND, span, given, io, OPTIONS);
  const note = code === 0 ? unbeaten(given) : undefined;
  if (note) io.err(note);
  return code;
}
