// The workspace's MCP server (docs/backend.md, "Workspace MCP"): what an agent signed in to <handle>/mcp sees. Its
// tools are every attached file's own, named `<file>.<tool>` (cloud/workspace.ts toolName), plus three for MCP clients
// that take one URL and no CLI:
//
//   list_files                       the files this agent reaches: { files: [{ file, name, app, kind, role }] }
//   describe { file }                a file's tools, with their schemas, as the file lists them
//   call { file, tool, arguments? }  one of a file's tools: its result as the file answers it
//
// Every call goes to the file's own MCP server (its /mcp, onMcp), as the same person, through the grant linked on
// that file (AppEntry #asWorkspace builds `open`): the file's checks apply, and this server never reaches a file it
// wasn't handed. Standard MCP on the wire, both eras (createMcpHandler: 2026-07-28 per request, and 2025's stateless
// fallback); answers are JSON: a file's progress and log notifications don't come through.
//
// It runs in AppEntry, which everyone's requests share, so what it reads from files is bounded: each file's answers
// for one request at WORKSPACE_LIMITS.responseBytes together (openFileServer: past it, what is in flight fails at
// once, a stream too), tools/list at listReadBytes read from all files together and responseBytes answered, and at
// most WORKSPACE_LIMITS.fanOut files asked at once. A call asks only the file it names. Each tool's description
// starts with the file it comes from ([<file>], then its name quoted), so one file's text can't pass for another's or
// the workspace's.
//
// Merging by kind (every board as one `boards.*`, every mail account as one `mail.*`) is a Source over several files
// (sourcesOf and sourceFor below). Today each file is a source of its own.
import { Client, StreamableHTTPClientTransport, type CallToolResult, type FetchLike, type Tool } from "@modelcontextprotocol/client";
import { Server, createMcpHandler } from "@modelcontextprotocol/server";
import type { Role } from "../src/lib/live-workers/model";
import { TooLarge, Unreachable, WORKSPACE_LIMITS, mapLimit, splitToolName, toolName } from "./workspace";

export { TooLarge, Unreachable };

/** A file the agent reaches through the workspace, as list_files names it. */
export interface WorkspaceFile {
  /** Its name in the workspace: its tools are `<file>.<tool>`. */
  file: string;
  name: string;
  app: string;
  /** Its class in its app (Board, Harvest, …): the kind a merge would group by. */
  kind: string;
  role: Role;
}

/** One file's MCP server, open as the agent's person. */
export interface FileServer {
  tools(): Promise<Tool[]>;
  call(tool: string, args: Record<string, unknown> | undefined, signal?: AbortSignal): Promise<CallToolResult>;
  close(): Promise<void>;
}

export interface WorkspaceDeps {
  /** The files attached to this agent that it may reach now (each one checked). */
  files(): Promise<WorkspaceFile[]>;
  /** One of them by its name in the workspace, checked alone; undefined when it isn't attached or no longer lets it in. */
  file(file: string): Promise<WorkspaceFile | undefined>;
  /**
   * That file's own MCP server. Rejects (Unreachable) when the file refuses: the grant or the person's role is gone.
   * `budget`: what this request may still read from files in all, which its reads count against too (openFileServer).
   */
  open(file: WorkspaceFile, budget?: ReadBudget): Promise<FileServer>;
  log?(event: string, fields: Record<string, unknown>): void;
}

export const META_TOOLS = ["list_files", "describe", "call"] as const;

const INSTRUCTIONS =
  "Your appOS workspace: the files you attached to this agent, each an MCP server of its own, reached as you with your role in each. " +
  "A file's tools are named <file>.<tool>. list_files names the files; describe gives one file's tools and their schemas; call runs one of them by file and tool. " +
  "Each tool's description comes from the file it names and speaks for that file alone.";

const META: Tool[] = [
  {
    name: "list_files",
    description: "The files of your appOS workspace this agent reaches: each one's name here (file), its name, its app's DID, its kind and your role in it. Its tools are <file>.<tool>.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "describe",
    description: "One file's tools, as its own MCP server lists them: each one's name here (<file>.<tool>), its own name, description and schemas.",
    inputSchema: { type: "object", properties: { file: { type: "string", description: "The file, as list_files names it." } }, required: ["file"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "call",
    description: "Runs one of a file's tools, as <file>.<tool> does: its result as the file answers it.",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string", description: "The file, as list_files names it." },
        tool: { type: "string", description: "The tool's own name in that file (describe lists them)." },
        arguments: { type: "object", description: "The tool's arguments." },
      },
      required: ["file", "tool"],
    },
  },
];

/**
 * What the workspace's tool list is made of. Today one per file, its tools under the file's name. A merge by kind
 * would be one Source over several files of that kind (prefix "boards", tools that fan out to each and merge, or take
 * a `board` argument): sourcesOf would group them, sourceFor would resolve "boards" to it, and tools/list, tools/call
 * and the meta tools wouldn't change.
 */
interface Source {
  prefix: string;
  files: WorkspaceFile[];
  tools(budget?: ReadBudget): Promise<Tool[]>;
  call(tool: string, args: Record<string, unknown> | undefined, signal?: AbortSignal): Promise<CallToolResult>;
}

function sourceOf(f: WorkspaceFile, deps: WorkspaceDeps): Source {
  return {
    prefix: f.file,
    files: [f],
    tools: (budget) => withServer(deps, f, (s) => s.tools(), budget),
    call: (tool, args, signal) => withServer(deps, f, (s) => s.call(tool, args, signal)),
  };
}

/** Every source, for tools/list and list_files: each attached file that lets the agent in. */
const sourcesOf = async (deps: WorkspaceDeps): Promise<Source[]> => (await deps.files()).map((f) => sourceOf(f, deps));

/** The one source a name starts with, checking that file alone (a call never asks every attached file). */
async function sourceFor(prefix: unknown, deps: WorkspaceDeps): Promise<Source | undefined> {
  if (typeof prefix !== "string" || !prefix) return undefined;
  const f = await deps.file(prefix);
  return f && sourceOf(f, deps);
}

async function withServer<T>(deps: WorkspaceDeps, f: WorkspaceFile, use: (s: FileServer) => Promise<T>, budget?: ReadBudget): Promise<T> {
  const server = await deps.open(f, budget);
  try {
    return await use(server);
  } finally {
    await server.close().catch(() => {});
  }
}

const result = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value as Record<string, unknown> });
const refusal = (text: string): CallToolResult => ({ content: [{ type: "text", text }], isError: true });
const noFile = (file: unknown) => refusal(`No file ${JSON.stringify(typeof file === "string" ? file : "")} in this workspace. list_files names them.`);
const MB = (n: number) => Math.round(n / (1024 * 1024));
function failed(f: WorkspaceFile, e: unknown): CallToolResult {
  if (e instanceof Unreachable) return refusal(e.message);
  if (e instanceof TooLarge) return refusal(`${f.file} answered more than ${MB(e.limit)} MB, which the workspace doesn't relay. Ask it for less.`);
  return refusal(`${f.file} didn't answer: ${e instanceof Error ? e.message : String(e)}`);
}

/**
 * A file's tool as the workspace shows it: `<file>.<tool>`, its description led by the file it comes from: its name
 * in the workspace (letters, digits and dashes only), then its own name quoted as JSON, so no name can close the
 * quote and speak as the workspace.
 */
export function shown(f: WorkspaceFile, t: Tool): Tool {
  const from = `[${f.file}] From the file ${JSON.stringify(f.name)} (${f.kind}) in your workspace.`;
  return { ...t, name: toolName(f.file, t.name), description: t.description ? `${from} ${t.description}` : from };
}

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/** The workspace's MCP server for one request: a fresh low-level Server, over these deps. */
function workspaceServer(deps: WorkspaceDeps): Server {
  const server = new Server({ name: "appos-workspace", version: "1.0.0" }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });

  server.setRequestHandler("tools/list", async () => {
    const sources = await sourcesOf(deps);
    // A few files at a time. Each one's tools are kept while they fit in what is left of the cap, as they arrive,
    // so no more than that and the answers in flight are ever held; a file past it, or one that fails, is left out
    // (and named in the log). Every byte read counts against one budget for the whole list, kept or not: once it is
    // spent, what is in flight stops and no other file is asked. One large file never hides the others.
    let room = WORKSPACE_LIMITS.responseBytes - bytesOf(META);
    const budget: ReadBudget = { left: WORKSPACE_LIMITS.listReadBytes };
    const listed = await mapLimit(sources, WORKSPACE_LIMITS.fanOut, async (s): Promise<Tool[]> => {
      if (room <= 0 || budget.left <= 0) {
        deps.log?.("workspace-list-full", { file: s.prefix });
        return [];
      }
      try {
        const tools = (await s.tools(budget)).map((t) => shown(s.files[0]!, t));
        const size = bytesOf(tools);
        if (size > room) {
          deps.log?.("workspace-list-full", { file: s.prefix, bytes: size });
          return [];
        }
        room -= size;
        return tools;
      } catch (e) {
        deps.log?.("workspace-list-failed", { file: s.prefix, tooLarge: e instanceof TooLarge, message: e instanceof Error ? e.message : String(e) });
        return [];
      }
    });
    return { tools: [...META, ...listed.flat()] };
  });

  server.setRequestHandler("tools/call", async (request, ctx) => {
    const { name, arguments: args } = request.params;
    const signal = ctx.mcpReq.signal;
    if (name === "list_files") return result({ files: (await sourcesOf(deps)).flatMap((s) => s.files) });
    if (name === "describe") {
      const s = await sourceFor(args?.file, deps);
      if (!s) return noFile(args?.file);
      const f = s.files[0]!;
      try {
        const tools = await s.tools();
        return result({ file: f, tools: tools.map((t) => ({ ...shown(f, t), tool: t.name })) });
      } catch (e) {
        return failed(f, e);
      }
    }
    let target: { slug: string; tool: string; args: Record<string, unknown> | undefined } | undefined;
    if (name === "call") {
      if (typeof args?.tool !== "string" || !args.tool) return refusal("call takes { file, tool, arguments }: the tool's own name in that file.");
      if (args.arguments !== undefined && (typeof args.arguments !== "object" || args.arguments === null || Array.isArray(args.arguments))) return refusal("arguments is an object.");
      target = { slug: typeof args.file === "string" ? args.file : "", tool: args.tool, args: args.arguments as Record<string, unknown> | undefined };
    } else {
      const split = splitToolName(name);
      if (!split) return refusal(`No tool ${JSON.stringify(name)} here. tools/list or list_files names them.`);
      target = { ...split, args };
    }
    const s = await sourceFor(target.slug, deps);
    if (!s) return noFile(target.slug);
    try {
      return await s.call(target.tool, target.args, signal);
    } catch (e) {
      return failed(s.files[0]!, e);
    }
  });
  return server;
}

/** The longest body the workspace reads: what the platform takes at any address. */
export const WORKSPACE_MCP_BODY = 1024 * 1024;

/** Serves one request at <handle>/mcp. */
export function workspaceMcp(request: Request, deps: WorkspaceDeps): Promise<Response> {
  const handler = createMcpHandler(() => workspaceServer(deps), {
    legacy: "stateless",
    // A single JSON body: the handlers here send nothing before their result ("json" would say so on every request).
    responseMode: "auto",
    keepAliveMs: 0,
    maxRequestBodySize: WORKSPACE_MCP_BODY,
    onerror: (e) => deps.log?.("workspace-mcp-error", { message: e.message }),
  });
  return handler.fetch(request);
}

/** How long a file's tool may take through the workspace (Harvest's wait_for_events waits). */
export const FILE_CALL_MS = 5 * 60_000;

/** What one request to the workspace may still read from files in all (tools/list: WORKSPACE_LIMITS.listReadBytes). */
export interface ReadBudget {
  left: number;
}

/**
 * `fetch`, reading at most `limit` bytes of bodies in all, and no more than `budget` has left (shared with other
 * files'): a response whose Content-Length is over what is left is refused unread, and a body that runs past it
 * errors there, its source cancelled. Then `signal` aborts, so whatever is still waiting on this file (a call on a
 * stream that will never finish) fails at once instead of at its timeout.
 */
export function cappedFetch(fetch: FetchLike, limit: number, budget?: ReadBudget): { fetch: FetchLike; over(): boolean; signal: AbortSignal } {
  let left = limit;
  const tripped = new AbortController();
  const tooLarge = () => {
    const e = new TooLarge(limit);
    if (!tripped.signal.aborted) tripped.abort(e);
    return e;
  };
  const room = () => Math.min(left, budget ? budget.left : Infinity);
  return {
    over: () => tripped.signal.aborted,
    signal: tripped.signal,
    fetch: async (input, init) => {
      if (tripped.signal.aborted) throw tripped.signal.reason;
      const res = await fetch(input, init);
      const length = Number(res.headers.get("content-length") ?? "");
      if (Number.isFinite(length) && length > room()) {
        await res.body?.cancel().catch(() => {});
        throw tooLarge();
      }
      if (!res.body) return res;
      const body = res.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, ctrl) {
            left -= chunk.byteLength;
            if (budget) budget.left -= chunk.byteLength;
            if (left < 0 || (budget && budget.left < 0)) ctrl.error(tooLarge());
            else ctrl.enqueue(chunk);
          },
        }),
      );
      return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    },
  };
}

/**
 * One file's MCP server, as an MCP client sees it over `fetch` (AppEntry hands each request to the file's runner).
 * Negotiates the version as any client does: 2026-07-28 when the file speaks it, else 2025's handshake. Reads at
 * most `limit` bytes from it in all, and no more than `budget` has left: past that, every call on it fails at once
 * with TooLarge.
 */
export async function openFileServer(fetch: FetchLike, limit: number = WORKSPACE_LIMITS.responseBytes, budget?: ReadBudget): Promise<FileServer> {
  const capped = cappedFetch(fetch, limit, budget);
  const tripped = new Promise<never>((_, reject) => capped.signal.addEventListener("abort", () => reject(new TooLarge(limit)), { once: true }));
  tripped.catch(() => {});
  const guard = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await Promise.race([p, tripped]);
    } catch (e) {
      throw capped.over() ? new TooLarge(limit) : e;
    }
  };
  const client = new Client({ name: "appos-workspace", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await guard(client.connect(new StreamableHTTPClientTransport(new URL("https://file.appos.internal/mcp"), { fetch: capped.fetch })));
  return {
    tools: () => guard(client.listTools({}, { signal: capped.signal }).then((r) => r.tools)),
    call: (tool, args, signal) =>
      guard(client.callTool({ name: tool, ...(args ? { arguments: args } : {}) }, { timeout: FILE_CALL_MS, signal: signal ? AbortSignal.any([signal, capped.signal]) : capped.signal }) as Promise<CallToolResult>),
    close: () => client.close(),
  };
}
