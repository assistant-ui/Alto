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
// Merging by kind (every board as one `boards.*`, every mail account as one `mail.*`) is a Source over several files
// (sourcesOf below). Today each file is a source of its own.
import { Client, StreamableHTTPClientTransport, type CallToolResult, type FetchLike, type Tool } from "@modelcontextprotocol/client";
import { Server, createMcpHandler } from "@modelcontextprotocol/server";
import type { Role } from "../src/lib/live-workers/model";
import { splitToolName, toolName } from "./workspace";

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
  /** The files attached to this agent that it may reach now. */
  files(): Promise<WorkspaceFile[]>;
  /** That file's own MCP server. Rejects (Unreachable) when the file refuses: the grant or the person's role is gone. */
  open(file: WorkspaceFile): Promise<FileServer>;
  log?(event: string, fields: Record<string, unknown>): void;
}

/** The file refused the workspace's forward: its linked grant, or its person's role there, is gone. */
export class Unreachable extends Error {
  constructor(readonly file: string) {
    super(`${file} is no longer reachable from your workspace.`);
  }
}

export const META_TOOLS = ["list_files", "describe", "call"] as const;

const INSTRUCTIONS =
  "Your appOS workspace: the files you attached to this agent, each an MCP server of its own, reached as you with your role in each. " +
  "A file's tools are named <file>.<tool>. list_files names the files; describe gives one file's tools and their schemas; call runs one of them by file and tool.";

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
 * a `board` argument), and sourcesOf would group them; tools/list, tools/call and the meta tools wouldn't change.
 */
interface Source {
  prefix: string;
  files: WorkspaceFile[];
  tools(): Promise<Tool[]>;
  call(tool: string, args: Record<string, unknown> | undefined, signal?: AbortSignal): Promise<CallToolResult>;
}

function sourcesOf(files: WorkspaceFile[], deps: WorkspaceDeps): Source[] {
  return files.map((f) => ({
    prefix: f.file,
    files: [f],
    tools: () => withServer(deps, f, (s) => s.tools()),
    call: (tool, args, signal) => withServer(deps, f, (s) => s.call(tool, args, signal)),
  }));
}

async function withServer<T>(deps: WorkspaceDeps, f: WorkspaceFile, use: (s: FileServer) => Promise<T>): Promise<T> {
  const server = await deps.open(f);
  try {
    return await use(server);
  } finally {
    await server.close().catch(() => {});
  }
}

const result = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value as Record<string, unknown> });
const refusal = (text: string): CallToolResult => ({ content: [{ type: "text", text }], isError: true });
const noFile = (file: unknown) => refusal(`No file ${JSON.stringify(typeof file === "string" ? file : "")} in this workspace. list_files names them.`);
const failed = (f: WorkspaceFile, e: unknown) => refusal(e instanceof Unreachable ? e.message : `${f.file} didn't answer: ${e instanceof Error ? e.message : String(e)}`);

/** A file's tools as the workspace lists them: `<file>.<tool>`, the rest as the file says. */
function prefixed(prefix: string, tools: Tool[]): Tool[] {
  return tools.map((t) => ({ ...t, name: toolName(prefix, t.name) }));
}

/** The workspace's MCP server for one request: a fresh low-level Server, over these deps. */
function workspaceServer(deps: WorkspaceDeps): Server {
  const server = new Server({ name: "appos-workspace", version: "1.0.0" }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  let sources: Promise<Source[]> | undefined;
  const all = () => (sources ??= deps.files().then((files) => sourcesOf(files, deps)));
  const find = async (prefix: unknown) => (typeof prefix === "string" ? (await all()).find((s) => s.prefix === prefix) : undefined);

  server.setRequestHandler("tools/list", async () => {
    const listed = await Promise.all(
      (await all()).map(async (s) => {
        try {
          return prefixed(s.prefix, await s.tools());
        } catch (e) {
          deps.log?.("workspace-list-failed", { message: e instanceof Error ? e.message : String(e) });
          return [];
        }
      }),
    );
    return { tools: [...META, ...listed.flat()] };
  });

  server.setRequestHandler("tools/call", async (request, ctx) => {
    const { name, arguments: args } = request.params;
    const signal = ctx.mcpReq.signal;
    if (name === "list_files") return result({ files: (await all()).flatMap((s) => s.files) });
    if (name === "describe") {
      const s = await find(args?.file);
      if (!s) return noFile(args?.file);
      try {
        const tools = await s.tools();
        return result({ file: s.files[0], tools: tools.map((t) => ({ ...t, name: toolName(s.prefix, t.name), tool: t.name })) });
      } catch (e) {
        return failed(s.files[0]!, e);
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
    const s = await find(target.slug);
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

/**
 * One file's MCP server, as an MCP client sees it over `fetch` (AppEntry hands each request to the file's runner).
 * Negotiates the version as any client does: 2026-07-28 when the file speaks it, else 2025's handshake.
 */
export async function openFileServer(fetch: FetchLike): Promise<FileServer> {
  const client = new Client({ name: "appos-workspace", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("https://file.appos.internal/mcp"), { fetch }));
  return {
    tools: async () => (await client.listTools()).tools,
    call: (tool, args, signal) => client.callTool({ name: tool, ...(args ? { arguments: args } : {}) }, { timeout: FILE_CALL_MS, ...(signal ? { signal } : {}) }) as Promise<CallToolResult>,
    close: () => client.close(),
  };
}
