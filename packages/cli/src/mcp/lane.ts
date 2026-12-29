/**
 * A board's or a workspace's events lane over its MCP server, for the Board module's stream (`alto stream`, the plugin's
 * monitor, `alto channel`, the Codex and Antigravity wakes: stream.ts follows each lane through client.ts `follow`,
 * which asks this first, registered in alto.ts). It hands the stream what GET events would, so every line an agent reads
 * is the same as before: the lane's own rows, in their order, from the position the stream keeps (positions/, a seq of
 * the lane), with what already waits on the agent first (`open`).
 *
 * One connection, as `follow` makes one:
 *   1. It subscribes to the lane's MCP event `lane` (events/stream: every row, of every type, in the lane's order), from
 *      now. A server from before it has one event per type instead: it subscribes to each (`owner.words` aside: the
 *      stream checks the signed words on the rows themselves, trust.ts). Each one open is the agent hearing the lane, as
 *      its GET events stream was (the Board's presence and the workspace's listeners count them).
 *   2. Once every one is active, it reads the lane from the position with the server's `events` tool (with `open` when
 *      the stream asks for what waits): the start, then those rows, as GET events' start and replay (at most REPLAY_MAX).
 *   3. Then each row the subscriptions bring that the read didn't, in the lane's order. `lane`'s rows come in it. Over
 *      one stream per type, rows of two types share no order: each is held HOLD_MS and they go out by seq, and one that
 *      comes later than that still goes out, after the later rows. None is dropped, and none goes out twice.
 * Any subscription ending ends the connection (the server restarted, a redaction): the stream reads on from its last seq
 * on a new one, as when GET events ends. A server without them answers "unserved" first, and the connection reads GET
 * events (client.ts); it is asked again after UNSERVED_MS. `lane` is asked for with `every: true` (the server sends a
 * subscription without it no rows, so a stream of every event gets each row once).
 *
 * Besides the stream, client.ts callToolsWith takes from here the writes the servers' tools send (callTool, after their
 * listing), the calls made at once with no listing first (callDirect: a hook's board calls, the agent's own, the agent
 * inbox), and the one read of the lane with nothing to wait for (readLane: what a restarted stream missed, where a first
 * registration starts), each going the REST way where the server doesn't serve it.
 */
import { SignedOut } from "../auth.ts";
import { Refused, type BoardClient, type LaneHandlers, type LaneStart } from "../client.ts";
import type { BoardEvent, Refusal } from "../protocol.ts";
import { CLI_VERSION } from "../update.ts";

const PROTOCOL_VERSION = "2026-07-28";
const EVENTS = "io.modelcontextprotocol/events";
const SUBSCRIPTION_ID = "io.modelcontextprotocol/subscriptionId";
/** The event beside the rows that carries the owner's signed words alone: the rows carry them too. */
const OWNER_WORDS = "owner.words";
/** The event of every row of the lane, in its order (a server from before it streams one event per type). */
const LANE = "lane";
/** As many rows as GET events' stream replays from a position. */
const REPLAY_MAX = 5000;
/** The `events` tool's page. */
const PAGE = 500;
/** How long a row from a type's subscription waits for rows of other types with a lower seq before it goes out. */
const HOLD_MS = 30;
/** How long a server found without the lane's MCP events is read with GET events before it is asked again. */
const UNSERVED_MS = 10 * 60_000;
/** How long the lane's event types are kept, per server, before they are listed again. */
const TYPES_KEPT_MS = 10 * 60_000;

type Message = { id?: unknown; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { code?: number; message?: string } };
type LaneRead = { seq: number; head: number; events: BoardEvent[]; open?: BoardEvent[]; more?: number };

/** Why a lane read over MCP failed: said as the stream says a lane's failure (stream.ts failureText). */
class LaneError extends Error {}
/** A subscription the server refused (an MCP error, or an HTTP one but 5xx and 429): not a failure of the network. */
class SubscriptionRefused extends LaneError {}

/** The most files and bytes a tool takes in its `attach`, as its listing says (`_meta["board/attach"]`). */
type Caps = { files: number; bytes: number };
/**
 * Per server (its MCP URL and who calls): its tools by name, each with its `attach` caps where it lists them, its lane's
 * event types where it streams the lane (none: it doesn't), and until when that holds. No tools: it serves no MCP.
 */
const known = new Map<string, { tools?: Map<string, Caps | undefined>; types?: string[]; until: number }>();
const keyOf = (client: BoardClient) => JSON.stringify([client.entry.url, client.constructor.name, client.identity.agent ?? null]);

let nextId = 1;
const request = (method: string, params: Record<string, unknown>) => ({
  jsonrpc: "2.0",
  id: nextId++,
  method,
  params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION, "io.modelcontextprotocol/clientInfo": { name: "alto-cli", version: CLI_VERSION }, "io.modelcontextprotocol/clientCapabilities": { extensions: { [EVENTS]: {} } } } },
});
const headersFor = (method: string, name?: string): Record<string, string> => ({
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": PROTOCOL_VERSION,
  "mcp-method": method,
  ...(name && { "mcp-name": name }),
});

/** Each JSON-RPC message of a response, JSON or an SSE stream, as it comes. */
async function* messages(response: Response): AsyncGenerator<Message> {
  if (!(response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const text = await response.text();
    if (!text) return;
    const parsed = JSON.parse(text) as Message | Message[];
    yield* Array.isArray(parsed) ? parsed : [parsed];
    return;
  }
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, "\n");
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const data = buffer
        .slice(0, end)
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).replace(/^ /, ""))
        .join("\n");
      buffer = buffer.slice(end + 2);
      if (data) yield JSON.parse(data) as Message;
    }
  }
}

/**
 * Whether a response says the server has no such method or tool (a build from before: read GET events instead), or (a
 * tool's call) won't take one this large: it did nothing, and the write goes the other way.
 */
const missing = (status: number, method: string) => status === 404 || status === 405 || status === 501 || (method === "tools/call" && status === 413);

/** One request answered with its result; an MCP error throws. `undefined`: the server doesn't serve it. */
async function call(client: BoardClient, method: string, params: Record<string, unknown>, signal: AbortSignal, name?: string): Promise<Record<string, unknown> | undefined> {
  const body = request(method, params);
  const response = await client.mcp(body, headersFor(method, name), signal);
  if (missing(response.status, method)) {
    await response.body?.cancel().catch(() => {});
    return undefined;
  }
  for await (const m of messages(response)) {
    if (m.id !== body.id) continue;
    if (m.error) {
      // No such method (-32601) or event extension: not served.
      if (m.error.code === -32601) return undefined;
      // A tool's call refused before it ran (its arguments: too many files): the server did nothing.
      if (method === "tools/call") throw new Refused({ code: "invalid_args", status: 400, message: m.error.message ?? `${name}: refused` });
      throw new LaneError(`${method}: ${m.error.message ?? "error"}`);
    }
    return m.result ?? {};
  }
  if (!response.ok) throw new LaneError(`${method}: the server answered ${response.status}`);
  throw new LaneError(`${method}: no answer`);
}

/** What a server serves: its tools and lane event types (served), kept a while; undefined when it serves no MCP. */
async function servedBy(client: BoardClient, signal: AbortSignal): Promise<{ tools: Map<string, Caps | undefined>; types?: string[] } | undefined> {
  const key = keyOf(client);
  const kept = known.get(key);
  if (kept && kept.until > Date.now()) return kept.tools && { tools: kept.tools, ...(kept.types && { types: kept.types }) };
  // Both lists at once: a stream's start waits for them.
  const [listedTools, events] = await Promise.all([listed(client, "tools/list", "tools", signal), listed(client, "events/list", "events", signal)]);
  if (!listedTools) {
    known.set(key, { until: Date.now() + UNSERVED_MS });
    return undefined;
  }
  const capsOf = (t: Record<string, unknown>): Caps | undefined => {
    const c = (t._meta as Record<string, unknown> | undefined)?.["board/attach"] as Partial<Caps> | undefined;
    return typeof c?.files === "number" && typeof c.bytes === "number" ? { files: c.files, bytes: c.bytes } : undefined;
  };
  const tools = new Map(listedTools.flatMap((t) => (typeof t.name === "string" ? [[t.name, capsOf(t)] as const] : [])));
  // The lane over MCP needs the `events` tool's `open` (what waits, as GET events gives it) beside the events.
  const open = !!(listedTools.find((t) => t.name === "events")?.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties?.open;
  const names = (events ?? []).filter((e) => typeof e.name === "string" && e.name !== OWNER_WORDS && Array.isArray(e.delivery) && e.delivery.includes("push")).map((e) => e.name as string);
  const types = open && names.length ? (names.includes(LANE) ? [LANE] : names) : undefined;
  known.set(key, { tools, ...(types && { types }), until: Date.now() + (types ? TYPES_KEPT_MS : UNSERVED_MS) });
  return { tools, ...(types && { types }) };
}

/** The lane's events this server streams (`lane` alone, else each type's), or undefined when it can't serve this stream (no events, no `events` tool with `open`). */
const typesOf = async (client: BoardClient, signal: AbortSignal) => (await servedBy(client, signal))?.types;

/** A tool's `attach` caps as its server lists them (client.ts callToolsWith), or none: then no file goes as its argument. */
export async function toolCaps(client: BoardClient, name: string): Promise<Caps | undefined> {
  return (await servedBy(client, new AbortController().signal))?.tools.get(name);
}

/**
 * One write as the server's MCP tool (client.ts callToolsWith): its result (its structured content, else its text read
 * as JSON), any answer refusing it thrown as the board's Refused (the server did nothing), or "unserved" where the
 * server has no such tool or won't take the call this large.
 */
export async function callTool(client: BoardClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const signal = new AbortController().signal;
  if (!(await servedBy(client, signal))?.tools.has(name)) return "unserved";
  const result = await call(client, "tools/call", { name, arguments: args }, signal, name);
  if (!result) return "unserved";
  const text = (result.content as { type?: string; text?: string }[] | undefined)?.find((c) => c.type === "text")?.text ?? "";
  const json = (() => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  })();
  if (result.isError) {
    const r = json as Partial<Refusal> | undefined;
    if (r && typeof r.code === "string" && typeof r.message === "string") throw new Refused({ code: r.code, status: typeof r.status === "number" ? r.status : 400, message: r.message, ...(r.data && { data: r.data }) });
    throw new Refused({ code: "refused", status: 400, message: text || `${name}: refused` });
  }
  return result.structuredContent ?? json ?? text;
}

/**
 * One call of a tool, without listing the server's tools first (client.ts callToolsWith `direct`: a hook's process makes
 * one or two calls and lists nothing). "unserved" where the server is known not to serve it (no such tool, a build from
 * before; no such method; 404, 405, 501): the tool never ran, and the call goes the REST way. "unanswered" where the
 * outcome is unknown (no answer, the board restarting: 5xx, 429): it may have run, so a write is sent to the tool again
 * with its same `once` key (client.ts BoardClient.hook), never the REST way. A refusal is thrown as the board's Refused.
 */
export async function callDirect(client: BoardClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const body = request("tools/call", { name, arguments: args });
  let result: Record<string, unknown> | undefined;
  try {
    const response = await client.mcp(body, headersFor("tools/call", name));
    if (missing(response.status, "tools/call") || response.status >= 500 || response.status === 429) {
      await response.body?.cancel().catch(() => {});
      return missing(response.status, "tools/call") ? "unserved" : "unanswered";
    }
    for await (const m of messages(response)) {
      if (m.id !== body.id) continue;
      // No such tool (statewire: invalid params, "Unknown tool"), or no such method: not served.
      if (m.error) {
        if (m.error.code === -32601 || (m.error.code === -32602 && /^Unknown tool/i.test(m.error.message ?? ""))) return "unserved";
        throw new Refused({ code: "invalid_args", status: 400, message: m.error.message ?? `${name}: refused` });
      }
      result = m.result ?? {};
      break;
    }
  } catch (error) {
    if (error instanceof Refused || error instanceof SignedOut) throw error;
    return "unanswered";
  }
  if (!result) return "unanswered";
  const text = (result.content as { type?: string; text?: string }[] | undefined)?.find((c) => c.type === "text")?.text ?? "";
  const json = (() => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  })();
  if (result.isError) {
    const r = json as Partial<Refusal> | undefined;
    if (r && typeof r.code === "string" && typeof r.message === "string") throw new Refused({ code: r.code, status: typeof r.status === "number" ? r.status : 400, message: r.message, ...(r.data && { data: r.data }) });
    throw new Refused({ code: "refused", status: 400, message: text || `${name}: refused` });
  }
  return result.structuredContent ?? json ?? text;
}

/**
 * One read of the lane from `from` with nothing to wait for (client.ts callToolsWith `read`: what a restarted stream
 * missed, where a first registration starts): the `events` tool, page after page, as many rows as GET events' start
 * replays (REPLAY_MAX). "unserved" where the server has no `events` tool or no MCP: the read goes to GET events.
 */
export async function readLane(client: BoardClient, from: number | "now", signal?: AbortSignal): Promise<{ events: BoardEvent[]; seq: number; head: number } | "unserved"> {
  const ended = signal ?? new AbortController().signal;
  let first: LaneRead;
  try {
    const answer = await callDirect(client, "events", { from });
    // A read whose answer was lost is read again, the GET way.
    if (answer === "unserved" || answer === "unanswered") return "unserved";
    first = answer as LaneRead;
  } catch (error) {
    if (error instanceof SignedOut) throw error;
    return "unserved";
  }
  if (typeof first?.seq !== "number" || !Array.isArray(first.events)) return "unserved";
  const events: BoardEvent[] = [];
  let page = first;
  for (;;) {
    events.push(...page.events.slice(0, REPLAY_MAX - events.length));
    if (page.events.length < PAGE || events.length >= REPLAY_MAX || ended.aborted) break;
    page = await read(client, page.events.at(-1)!.seq, false, ended);
  }
  const last = events.at(-1)?.seq ?? 0;
  return { events, seq: Math.max(typeof from === "number" ? from : 0, first.seq, last), head: Math.max(first.head, last) };
}

/** Every page of a list (`tools/list`, `events/list`): its items, or undefined when the server doesn't serve it. */
async function listed(client: BoardClient, method: string, key: string, signal: AbortSignal): Promise<Record<string, unknown>[] | undefined> {
  const items: Record<string, unknown>[] = [];
  let cursor: unknown;
  do {
    const page = await call(client, method, typeof cursor === "string" ? { cursor } : {}, signal);
    if (!page) return undefined;
    items.push(...((page[key] as Record<string, unknown>[] | undefined) ?? []));
    cursor = page.nextCursor;
  } while (typeof cursor === "string");
  return items;
}

/** The `events` tool's answer: the lane from `from`, and with `open` what waits. */
async function read(client: BoardClient, from: number | "now", open: boolean, signal: AbortSignal): Promise<LaneRead> {
  const result = await call(client, "tools/call", { name: "events", arguments: { from, ...(open && { open: true }) } }, signal, "events");
  if (!result) throw new LaneError("events: not served");
  const content = result.content as { type?: string; text?: string }[] | undefined;
  const text = content?.find((c) => c.type === "text")?.text;
  if (result.isError) throw new LaneError(`events: ${text ?? "refused"}`);
  const answer = (result.structuredContent ?? (text ? JSON.parse(text) : undefined)) as LaneRead | undefined;
  if (!answer || typeof answer.seq !== "number" || !Array.isArray(answer.events)) throw new LaneError("events: not a read of the lane");
  return answer;
}

/**
 * Follows the lane over MCP for one connection, until `signal` ends it or a subscription ends (client.ts LaneFollower).
 * "unserved": the server has no lane over MCP, and nothing was handed over.
 */
export async function followOverMcp(client: BoardClient, from: number | "now", handlers: LaneHandlers, signal: AbortSignal, open: boolean): Promise<void | "unserved"> {
  if (signal.aborted) return;
  const types = await typesOf(client, signal).catch((error: unknown) => {
    if (signal.aborted) return [];
    throw error;
  });
  if (!types) return "unserved";
  if (signal.aborted) return;
  const connection = new AbortController();
  const stop = () => connection.abort();
  signal.addEventListener("abort", stop, { once: true });
  // Rows the subscriptions brought: held until the read from the position is handed over, then by seq: `lane`'s at
  // once, in the order they come. The streams of two types share no order, so a row may come after a later one of
  // another type went out: it goes out then, late, never dropped. Each row goes out once (`sent`), and none at or
  // before the position (`floor`).
  const ordered = types.length === 1;
  let held: BoardEvent[] = [];
  let caughtUp = false;
  let floor = Infinity;
  const sent = new Set<number>();
  let timer: NodeJS.Timeout | undefined;
  const send = (row: BoardEvent) => {
    if (row.seq <= floor || sent.has(row.seq)) return;
    sent.add(row.seq);
    handlers.onEvent(row);
  };
  const release = () => {
    timer = undefined;
    const rows = held.sort((a, b) => a.seq - b.seq);
    held = [];
    for (const row of rows) send(row);
  };
  const arrived = (row: BoardEvent) => {
    if (typeof row?.seq !== "number") return;
    held.push(row);
    if (caughtUp) {
      if (ordered) release();
      else timer ??= setTimeout(release, HOLD_MS);
    }
  };
  let ended: Error | undefined;
  const end = (error?: Error) => {
    ended ??= error;
    connection.abort();
  };
  try {
    let pending = types.length;
    let allActive!: () => void;
    const active = new Promise<void>((resolve) => (allActive = resolve));
    const subscribe = async (name: string) => {
      // `lane` sends its rows to a subscription that asks for every one (a stream of every event gets each once).
      const body = request("events/stream", { name, arguments: name === LANE ? { every: true } : {}, cursor: null });
      let live = false;
      try {
        const response = await client.mcp(body, headersFor("events/stream", name), connection.signal);
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          const why = `${name}: the server answered ${response.status}`;
          throw response.status >= 500 || response.status === 429 ? new LaneError(why) : new SubscriptionRefused(why);
        }
        for await (const m of messages(response)) {
          if (m.id === body.id) {
            if (m.error) throw new SubscriptionRefused(`${name}: ${m.error.message ?? "error"}`);
            break;
          }
          const params = m.params ?? {};
          const sub = (params._meta as Record<string, unknown> | undefined)?.[SUBSCRIPTION_ID];
          if (sub !== undefined && sub !== body.id) continue;
          if (m.method === "notifications/events/active" && !live) {
            live = true;
            if (--pending === 0) allActive();
          } else if (m.method === "notifications/events/event") arrived(params.data as BoardEvent);
          else if (m.method === "notifications/events/terminated") throw new LaneError(`${name}: ${(params.error as { message?: string } | undefined)?.message ?? "ended"}`);
        }
        // The server ended it (restarted, a redaction): the connection ends, and the stream reads on from its last seq.
        end();
      } catch (error) {
        end(connection.signal.aborted ? undefined : error instanceof Error ? error : new Error(String(error)));
      }
    };
    const subscriptions = types.map(subscribe);
    const gone = new Promise<void>((resolve) => connection.signal.addEventListener("abort", () => resolve(), { once: true }));
    await Promise.race([active, gone]);
    if (connection.signal.aborted) {
      await Promise.allSettled(subscriptions);
      if (signal.aborted) return;
      // Refused before it listened, with nothing handed over: this server's lane over MCP isn't one to rely on. Read
      // GET events, as from a server without it, so a refusal here never leaves the agent deaf.
      if (ended instanceof SubscriptionRefused) {
        known.set(keyOf(client), { until: Date.now() + UNSERVED_MS });
        return "unserved";
      }
      if (ended) throw ended;
      return;
    }
    // Every subscription is listening: the lane from the position now misses nothing they don't bring.
    const first = await read(client, from, open, connection.signal);
    const start: LaneStart = { seq: first.seq, head: first.head, ...(first.open?.length && { open: first.open, ...(first.more !== undefined && { more: first.more }) }) };
    handlers.onStart?.(start);
    floor = first.seq;
    let page = first;
    let replayed = 0;
    for (;;) {
      for (const row of page.events) {
        if (replayed >= REPLAY_MAX) break;
        replayed++;
        send(row);
      }
      if (page.events.length < PAGE || replayed >= REPLAY_MAX || connection.signal.aborted) break;
      page = await read(client, page.events.at(-1)!.seq, false, connection.signal);
    }
    caughtUp = true;
    release();
    await gone;
    clearTimeout(timer);
    // Rows that came before it ended still go out.
    release();
    await Promise.allSettled(subscriptions);
    if (ended && !signal.aborted) throw ended;
  } catch (error) {
    if (signal.aborted) return;
    throw error;
  } finally {
    clearTimeout(timer);
    connection.abort();
    signal.removeEventListener("abort", stop);
  }
}
