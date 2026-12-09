// A connection's tools, as Switchboard reaches them: one interface for every kind of connection, so the catalog, the
// names, the log and the endpoint never know which kind answers.
//
//   tools()                      the connection's tool list (MCP tools/list, every page)
//   call(name, args, signal)     one tool call; the result exactly as the connection answered it
//
// v1 has one kind, a remote MCP server reached over Streamable HTTP through its appOS connection (mcpUpstream): appOS
// holds the connection's key or sign-in and attaches it on the way out, so nothing here ever holds one. A runner (a
// machine that offers tools the cloud can't reach: stdio servers, a private network) is the next kind, behind the same
// two calls.
import { Client, StreamableHTTPClientTransport, type CallToolResult, type FetchLike, type Tool } from "@modelcontextprotocol/client";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/client/validators/cf-worker";

export type { CallToolResult, Tool };

export interface Upstream {
  tools(signal?: AbortSignal): Promise<Tool[]>;
  call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallToolResult>;
  close(): Promise<void>;
}

/** How long one call to a connection may take. */
export const CALL_MS = 120_000;
/** How long listing a connection's tools may take. */
export const LIST_MS = 30_000;
/** The most tools Switchboard keeps from one connection. */
export const MAX_TOOLS = 500;

/** A connection's failure, in words the page and the agent show. */
export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly code: "unauthorized" | "redirect" | "unreachable" | "protocol",
  ) {
    super(message);
  }
}

/** The part of the LiveWorker's env.appos.connections Switchboard uses. */
export interface Connections {
  /** One request through connection `id` to a URL on its own server; throws an Error with a `code` when appOS won't make it. */
  fetch(id: string, url: string, init?: { method?: string; headers?: Record<string, string> | Headers; body?: string | null }): Promise<Response>;
  /** A key the file holds becomes its owner's connection for this file. */
  adopt(input: { url: string; key: string; label?: string }): Promise<{ id: string }>;
}

export const NOT_CONNECTED = "This connection isn't connected yet. Connect it on Switchboard's page in appOS.";

/**
 * fetch for a connection, through appOS: each request goes out as `connections.fetch(id, url, ...)`, where appOS adds
 * the connection's key or sign-in and sends it only to the connection's own server. A redirect comes back as it is
 * and is refused here. A 401 or 403 says the server no longer takes the key or sign-in.
 */
export function connectionFetch(connections: Connections | undefined, id: string | undefined): FetchLike {
  return async (input, init) => {
    if (!connections || !id) throw new UpstreamError(NOT_CONNECTED, "unauthorized");
    const method = (init?.method ?? "GET").toUpperCase();
    // The listening stream an MCP client may open. A connection answers whole responses, never an open stream, and
    // MCP lets a server answer 405 to say it offers none: so this answers 405 without calling out.
    if (method === "GET") return new Response(null, { status: 405 });
    let res: Response;
    try {
      res = await connections.fetch(id, String(input), { method, headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : null });
    } catch (e) {
      const code = (e as { code?: unknown } | undefined)?.code;
      if (code === "not-found") throw new UpstreamError("This connection was removed in appOS. Connect it again on Switchboard's page.", "unauthorized");
      if (code === "reconnect") throw new UpstreamError("The server no longer accepts this connection's sign-in. Connect it again on Switchboard's page.", "unauthorized");
      throw new UpstreamError(e instanceof Error ? e.message : String(e), "unreachable");
    }
    if (res.status >= 300 && res.status < 400) throw new UpstreamError(`The server redirected (${res.status}); Switchboard doesn't follow redirects. Use the address it redirects to.`, "redirect");
    if (res.status === 401 || res.status === 403) throw new UpstreamError(`The server refused this connection's key or sign-in (${res.status}). Connect it again on Switchboard's page.`, "unauthorized");
    return res;
  };
}

/** A remote MCP server at `url`, reached with `fetch` (a connection's, from connectionFetch), connected once and reused until closed. */
export function mcpUpstream({ url, fetch: fetcher }: { url: string; fetch: FetchLike }): Upstream {
  let client: Promise<Client> | undefined;
  const connect = () => {
    client ??= (async () => {
      // The Workers-safe validator (no code generation), whichever condition the bundle was built for.
      const c = new Client({ name: "switchboard", version: "1.0.0" }, { versionNegotiation: { mode: "auto" }, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() });
      await c.connect(new StreamableHTTPClientTransport(new URL(url), { fetch: fetcher }));
      return c;
    })().catch((e) => {
      client = undefined;
      throw wrap(e);
    });
    return client;
  };
  // One retry on a fresh connection: a server that dropped its session answers the next request with an error.
  const withClient = async <T>(work: (c: Client) => Promise<T>): Promise<T> => {
    try {
      return await work(await connect());
    } catch (e) {
      if (e instanceof UpstreamError && e.code !== "protocol") throw e;
      const stale = client;
      client = undefined;
      await (await stale?.catch(() => undefined))?.close().catch(() => {});
      try {
        return await work(await connect());
      } catch (again) {
        throw wrap(again);
      }
    }
  };
  return {
    tools: (signal) =>
      withClient(async (c) => {
        const tools: Tool[] = [];
        let cursor: string | undefined;
        do {
          const page = await c.listTools(cursor ? { cursor } : {}, { timeout: LIST_MS, ...(signal && { signal }) });
          tools.push(...page.tools);
          cursor = page.nextCursor;
        } while (cursor && tools.length < MAX_TOOLS);
        return tools.slice(0, MAX_TOOLS);
      }),
    call: (name, args, signal) => withClient(async (c) => (await c.callTool({ name, arguments: args }, { timeout: CALL_MS, ...(signal && { signal }) })) as CallToolResult),
    close: async () => {
      const c = client;
      client = undefined;
      await (await c?.catch(() => undefined))?.close().catch(() => {});
    },
  };
}

function wrap(e: unknown): Error {
  if (e instanceof UpstreamError) return e;
  const message = e instanceof Error ? e.message : String(e);
  return new UpstreamError(`The server didn't answer as an MCP server: ${message}`, /fetch failed|network|ENOTFOUND|ECONNREFUSED/i.test(message) ? "unreachable" : "protocol");
}
