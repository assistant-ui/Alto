// A connection's tools, as Switchboard reaches them: one interface for every kind of connection, so the catalog, the
// names, the log and the endpoint never know which kind answers.
//
//   tools()                      the connection's tool list (MCP tools/list, every page)
//   call(name, args)             one tool call; the result exactly as the connection answered it
//
// v1 has one kind, a remote MCP server reached over Streamable HTTP through its appOS connection (mcpUpstream): appOS
// holds the connection's key or sign-in and attaches it on the way out, so nothing here ever holds one. A runner (a
// machine that offers tools the cloud can't reach: stdio servers, a private network) is the next kind, behind the same
// two calls.
import { Client, ProtocolError, SdkError, SdkErrorCode, SdkHttpError, StreamableHTTPClientTransport, type CallToolResult, type FetchLike, type Tool } from "@modelcontextprotocol/client";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/client/validators/cf-worker";

export type { CallToolResult, Tool };

export interface Upstream {
  tools(): Promise<Tool[]>;
  call(name: string, args: Record<string, unknown>): Promise<CallToolResult>;
  close(): Promise<void>;
}

/** How long one call to a connection may take. */
const CALL_MS = 120_000;
/** How long listing a connection's tools may take. */
const LIST_MS = 30_000;
/** The most tools Switchboard keeps from one connection. */
const MAX_TOOLS = 500;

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
  /** One session with the server, and how many requests are using it now. */
  type Session = { client: Promise<Client>; transport: StreamableHTTPClientTransport; users: number; retired: boolean };
  let current: Session | undefined;
  const connect = (): Session => {
    if (current) return current;
    const transport = new StreamableHTTPClientTransport(new URL(url), { fetch: fetcher });
    const session: Session = {
      transport,
      client: (async () => {
        // The Workers-safe validator (no code generation), whichever condition the bundle was built for.
        const c = new Client({ name: "switchboard", version: "1.0.0" }, { versionNegotiation: { mode: "auto" }, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() });
        try {
          await c.connect(transport);
        } catch (e) {
          void c.close().catch(() => {});
          throw e;
        }
        return c;
      })().catch((e) => {
        if (current === session) current = undefined;
        throw wrap(e);
      }),
      users: 0,
      retired: false,
    };
    return (current = session);
  };
  // Client.close() only aborts the transport; terminateSession() is what sends the session's DELETE to the server.
  const close = (session: Session) =>
    void session.client
      .then(async (c) => {
        await session.transport.terminateSession().catch(() => {});
        await c.close();
      })
      .catch(() => {});
  /** No new request takes this session; it closes once the requests still on it are done. */
  const retire = (session: Session) => {
    if (current === session) current = undefined;
    session.retired = true;
    if (!session.users) close(session);
  };
  const on = async <T>(session: Session, work: (c: Client) => Promise<T>): Promise<T> => {
    session.users++;
    try {
      return await work(await session.client);
    } finally {
      if (!--session.users && session.retired) close(session);
    }
  };
  // One retry on a fresh session, only when the server says the session is gone (MCP's 404 for an unknown session
  // id): it answered without running the request, so sending it again can't run a tool twice. A timeout, a dropped
  // answer or the server's own error may come after the call reached it, so they are never sent again. Any transport
  // failure (some servers answer a lost session with 400) retires the session the request used: later requests start a
  // new one, and requests still running on it finish there before it closes.
  const withClient = async <T>(work: (c: Client) => Promise<T>): Promise<T> => {
    const first = connect();
    try {
      return await on(first, work);
    } catch (e) {
      if (!SdkError.isInstance(e)) throw wrap(e);
      retire(first);
      if (!(SdkHttpError.isInstance(e) && e.status === 404)) throw wrap(e);
      const second = connect();
      try {
        return await on(second, work);
      } catch (again) {
        if (SdkError.isInstance(again)) retire(second);
        throw wrap(again);
      }
    }
  };
  return {
    tools: () =>
      withClient(async (c) => {
        const tools: Tool[] = [];
        let cursor: string | undefined;
        do {
          const page = await c.listTools(cursor ? { cursor } : {}, { timeout: LIST_MS });
          tools.push(...page.tools);
          cursor = page.nextCursor;
        } while (cursor && tools.length < MAX_TOOLS);
        return tools.slice(0, MAX_TOOLS);
      }),
    call: (name, args) => withClient(async (c) => (await c.callTool({ name, arguments: args }, { timeout: CALL_MS })) as CallToolResult),
    close: async () => {
      if (current) retire(current);
    },
  };
}

function wrap(e: unknown): Error {
  if (e instanceof UpstreamError) return e;
  const message = e instanceof Error ? e.message : String(e);
  if (ProtocolError.isInstance(e)) return new UpstreamError(`The server answered with an error: ${message}`, "protocol");
  if (SdkError.isInstance(e) && e.code === SdkErrorCode.RequestTimeout) return new UpstreamError("The server didn't answer in time.", "unreachable");
  return new UpstreamError(`The server didn't answer as an MCP server: ${message}`, /fetch failed|network|ENOTFOUND|ECONNREFUSED/i.test(message) ? "unreachable" : "protocol");
}
