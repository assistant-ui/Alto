// A copy of assistant-ui/board packages/cli/src/codex-app-server.ts at 67a5e37a013e565fe6685d819126d3165e07e692: change it there, then pnpm -C packages/cli sync:board.
import { cmd } from "./edition.ts";
/**
 * A client of `codex app-server` over its WebSocket (JSON-RPC 2.0 without the "jsonrpc" field, one message per frame),
 * the protocol Codex's own TUI speaks to it with `--remote`. Board uses it for one thing: to put the board's events into
 * a Codex thread as a new turn when the thread is idle, or into its running turn when it is working (`deliver`). The
 * same as agentdoc's Codex attachment (assistant-ui/agentdoc packages/agentdoc/src/codex-app-server.ts), cut to what
 * the board needs.
 *
 * Checked against codex-cli 0.142.5 (Codex.app's): `initialize` then `initialized`; `thread/start` (headless);
 * `thread/started` notifications reach every connection, so a second client learns the TUI's thread; `thread/read`
 * gives a thread's status (idle, active, notLoaded, systemError) and, with `includeTurns`, the turn in progress;
 * `turn/start` and `turn/steer` (with `expectedTurnId`) from a second connection run on the TUI's thread, and the TUI,
 * subscribed to it, gets the turn's items and its approval requests; `thread/status/changed` reaches every connection.
 * The listener is loopback with a capability token (`--ws-auth capability-token`): a connection without the token is
 * refused at the handshake (401).
 */

type AppServerOptions = {
  /** The capability token, sent as `Authorization: Bearer`. */
  token?: string;
  timeoutMs?: number;
  onNotification?: (method: string, params: unknown) => void;
  /** A request from the server (an approval) on this connection: answered by the caller's result, else refused. */
  onRequest?: (method: string, params: unknown) => unknown;
  onClose?: () => void;
};

export type AppServer = {
  request: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  close: () => void;
};

export class AppServerError extends Error {
  readonly code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}

type Rpc = { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code?: number; message?: string } };

/** Opens the connection and runs `initialize` / `initialized`. Refused (bad token, nothing listening): rejects. */
export function connectAppServer(url: string, options: AppServerOptions = {}): Promise<AppServer> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  return new Promise((resolve, reject) => {
    // Node's WebSocket (undici) takes headers in its init, beyond the browser's API, which the DOM types don't list.
    const init = options.token ? ({ headers: { Authorization: `Bearer ${options.token}` } } as unknown as string[]) : undefined;
    const socket = new WebSocket(url, init);
    const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
    let nextId = 1;
    let open = false;
    const send = (message: Rpc) => socket.send(JSON.stringify(message));
    const request = <T>(method: string, params?: unknown): Promise<T> =>
      new Promise<T>((done, fail) => {
        if (socket.readyState !== WebSocket.OPEN) return fail(new AppServerError(`Codex's app server connection is closed (${method}).`));
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          fail(new AppServerError(`Codex's app server didn't answer ${method} within ${timeoutMs / 1000} s.`));
        }, timeoutMs);
        pending.set(id, { resolve: (value) => done(value as T), reject: fail, timer });
        send({ id, method, ...(params !== undefined && { params }) });
      });
    const connectTimer = setTimeout(() => {
      socket.close();
      reject(new AppServerError(`Codex's app server at ${url} didn't open a connection within ${timeoutMs / 1000} s.`));
    }, timeoutMs);
    socket.addEventListener("message", (event) => {
      let message: Rpc;
      try {
        message = JSON.parse(String(event.data)) as Rpc;
      } catch {
        return;
      }
      if (message.method === undefined && typeof message.id === "number") {
        const waiting = pending.get(message.id);
        if (!waiting) return;
        pending.delete(message.id);
        clearTimeout(waiting.timer);
        if (message.error) waiting.reject(new AppServerError(message.error.message ?? `Codex's app server refused (${message.error.code ?? "no code"}).`, message.error.code));
        else waiting.resolve(message.result);
        return;
      }
      if (message.method && message.id === undefined) {
        options.onNotification?.(message.method, message.params);
        return;
      }
      if (message.method && message.id !== undefined) {
        // Approvals go to the thread's subscribers (the connection that started or resumed it: the TUI, or board's own
        // headless thread), not to whoever started the turn. Unanswered, the turn would wait.
        let result: unknown;
        try {
          result = options.onRequest?.(message.method, message.params);
        } catch {}
        try {
          send(result === undefined ? { id: message.id, error: { code: -32601, message: `${cmd("codex")} doesn't answer ${message.method}` } } : { id: message.id, result });
        } catch {
          // Closed meanwhile: the close listener settles the rest.
        }
      }
    });
    socket.addEventListener("close", () => {
      clearTimeout(connectTimer);
      for (const waiting of pending.values()) {
        clearTimeout(waiting.timer);
        waiting.reject(new AppServerError("Codex's app server connection closed."));
      }
      pending.clear();
      if (!open) reject(new AppServerError(`Codex's app server at ${url} refused the connection.`));
      else options.onClose?.();
    });
    socket.addEventListener("error", () => {});
    socket.addEventListener("open", () => {
      open = true;
      request<unknown>("initialize", { clientInfo: { name: "board", title: `${cmd("codex")}`, version: "0.1.0" }, capabilities: { experimentalApi: true } })
        .then(() => {
          clearTimeout(connectTimer);
          send({ method: "initialized" });
          resolve({ request, close: () => socket.close() });
        })
        .catch((error: Error) => {
          clearTimeout(connectTimer);
          socket.close();
          reject(error);
        });
    });
  });
}

export type ThreadInfo = { id?: string; cwd?: string; ephemeral?: boolean; parentThreadId?: string | null; source?: unknown };

/** The thread a person works in, not a sub-agent's or a throwaway one (agentdoc's same test). */
export const isTopLevel = (thread: ThreadInfo | undefined): thread is ThreadInfo & { id: string } =>
  !!thread?.id && !thread.ephemeral && !thread.parentThreadId && !(typeof thread.source === "object" && thread.source !== null && "subAgent" in thread.source);

type Turn = { id: string; status?: string };
type ThreadRead = { thread: { id?: string; status?: { type?: string }; turns?: Turn[] } };

const input = (text: string) => [{ type: "text", text, text_elements: [] }];

/** The thread's status, as `thread/read` gives it: idle, active, notLoaded or systemError. */
async function threadStatus(server: AppServer, threadId: string): Promise<string | undefined> {
  return (await server.request<ThreadRead>("thread/read", { threadId, includeTurns: false })).thread.status?.type;
}

/** The turn in progress on a working thread, if it has one. */
async function activeTurn(server: AppServer, threadId: string): Promise<string | undefined> {
  if ((await threadStatus(server, threadId)) !== "active") return undefined;
  const { thread } = await server.request<ThreadRead>("thread/read", { threadId, includeTurns: true });
  return thread.turns?.findLast((t) => t.status === "inProgress")?.id;
}

/**
 * Puts `text` into the thread: into its running turn (`turn/steer`, so a working agent reads it at its next step), else
 * as a new turn (`turn/start`, which wakes an idle one). A turn that starts or ends between the look and the send is
 * caught: a refused start steers the turn that now runs, a refused steer starts one.
 */
export async function deliver(server: AppServer, threadId: string, text: string): Promise<"started" | "steered"> {
  const steer = async (turnId: string) => {
    await server.request("turn/steer", { threadId, expectedTurnId: turnId, input: input(text) });
    return "steered" as const;
  };
  const running = await activeTurn(server, threadId);
  if (running) {
    try {
      return await steer(running);
    } catch {
      const now = await activeTurn(server, threadId);
      if (now && now !== running) return steer(now);
    }
  }
  try {
    await server.request("turn/start", { threadId, input: input(text) });
    return "started";
  } catch (error) {
    const now = await activeTurn(server, threadId);
    if (!now) throw error;
    return steer(now);
  }
}
