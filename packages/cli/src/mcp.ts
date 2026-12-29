// A copy of assistant-ui/board packages/cli/src/mcp.ts at 5e205fcfc914e44528c2152ccb21d0399c287ca5: change it there, then pnpm -C packages/cli sync:board.
/**
 * `board mcp`: a stdio MCP server with the board's events for harnesses that can't follow a stream. Two read tools,
 * `events` and `tasks`; no write tools (writes go through the CLI).
 */
import { cmd } from "./edition.ts";
import { createInterface } from "node:readline";
import { attached, type Attached } from "./boards.ts";
import type { Identity } from "./client.ts";
import { cwdSession, sessionState } from "./config.ts";
import { namedFor } from "./join.ts";
import { envSession, identityOf } from "./identity.ts";
import { inboxClient, type InboxClient } from "./inbox.ts";
import { newEvents } from "./stream.ts";
import { taskList } from "./text.ts";

type Request = { jsonrpc: "2.0"; id?: number | string; method: string; params?: Record<string, any> };

const TOOLS = [
  {
    name: "events",
    description: "What the board has told this agent since it last asked: tasks handed to it, outcomes on its tasks, asks of its owner, what its owner wrote in their Inbox or session. The plugin's hooks or stream bring these by themselves; call it to look sooner. `wait_s` waits for the first event (up to 100 seconds).",
    inputSchema: {
      type: "object",
      properties: {
        since: { type: "integer", minimum: 0, description: "Read from this seq instead of where this agent last read (one board only)." },
        wait_s: { type: "integer", minimum: 0, maximum: 100, description: "How long to wait for an event when there is none. Default 0." },
        board: { type: "string", description: "A board's prefix. Default: every attached board." },
      },
    },
  },
  {
    name: "tasks",
    description: "The open tasks of the attached boards: In progress and Final review (the owner's), and the Backlog.",
    inputSchema: { type: "object", properties: { board: { type: "string", description: "A board's prefix. Default: every attached board." }, everyone: { type: "boolean", description: "On a shared board, everyone's tasks In progress." } } },
  },
];

/**
 * Whose events the server reads (#181): the session in its environment; else (a harness that starts MCP servers with a
 * bare environment, as Codex does) the newest session started in its working directory, or the named agent registered
 * there. None: no agent, and `events` refuses rather than read the member's whole lane.
 */
export function mcpIdentity(cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): Identity {
  const own = envSession(env);
  if (own) return identityOf(own, env);
  if (env.BOARD_AGENT) return { agent: env.BOARD_AGENT };
  const session = cwdSession(cwd);
  if (session && sessionState(session)) return identityOf(session, env);
  const named = namedFor(cwd);
  return named ? { agent: named.id } : {};
}

/** What `events` says when it can't tell which agent it reads for. */
export const NO_AGENT = `This MCP server can't tell which agent it reads for: no harness session in its environment and none started in its folder. It reads nothing rather than every agent's events. Start the session first (its SessionStart hook records it), or set BOARD_SESSION or BOARD_AGENT in the server's environment; meanwhile run ${cmd("events")} in the session's shell.`;

const pick = (all: Attached[], prefix: unknown): Attached[] => (typeof prefix === "string" && prefix ? all.filter((b) => b.prefix === prefix.toUpperCase()) : all);

/**
 * One tool call. `boards` and `inbox`: as this server reads them (mcpIdentity), unless given. `events` reads the
 * workspace's lane too (its Inbox's entries, its session's messages), as `board stream` does: not for one board, nor
 * from a seq.
 */
export async function callTool(name: string, args: Record<string, any>, boards?: Attached[], inbox?: InboxClient): Promise<string> {
  if (!boards) {
    const identity = mcpIdentity();
    boards = attached(identity);
    inbox = identity.agent ? inboxClient(identity) : undefined;
  }
  const chosen = pick(boards, args.board);
  if (!chosen.length) return boards.length ? `No attached board has the prefix ${String(args.board)}.` : `No board is attached. In a shell: ${cmd("attach <url>")}`;
  if (name === "events") {
    if (chosen.every((b) => !b.client.identity.agent)) throw new Error(NO_AGENT);
    const since = typeof args.since === "number" ? args.since : undefined;
    const lane = args.board || since !== undefined ? undefined : inbox;
    const { events, failed } = await newEvents(chosen, { since, waitMs: Math.min(100, Math.max(0, Number(args.wait_s ?? 0))) * 1000, ...(lane && { inbox: lane }) });
    return JSON.stringify({ events, ...(failed.length && { failed }) });
  }
  if (name === "tasks") {
    const parts = await Promise.all(chosen.map(async (b) => taskList(await b.client.document(), { everyone: args.everyone === true })));
    return parts.join("\n\n");
  }
  throw new Error(`Unknown tool ${name}`);
}

export async function handle(request: Request, version: string): Promise<object | undefined> {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: request.id, result });
  switch (request.method) {
    case "initialize":
      return reply({ protocolVersion: request.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "board", version } });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call":
      try {
        return reply({ content: [{ type: "text", text: await callTool(String(request.params?.name), request.params?.arguments ?? {}) }] });
      } catch (error) {
        return reply({ content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true });
      }
    default:
      if (request.id === undefined) return undefined;
      return { jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Method not found: ${request.method}` } };
  }
}

export async function serveMcp(version: string): Promise<void> {
  const input = createInterface({ input: process.stdin });
  for await (const line of input) {
    if (!line.trim()) continue;
    let request: Request;
    try {
      request = JSON.parse(line) as Request;
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
      continue;
    }
    const response = await handle(request, version);
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  }
}
