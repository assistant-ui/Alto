/**
 * The inbox over HTTP: every call is one request to the actor's `/api/board/…` (docs/contract.md).
 * `x-board-agent` and `x-board-session` name the agent; the member is the sign-in's.
 */
import { hostname } from "node:os";
import { cmd } from "./edition.ts";
import { join } from "node:path";
import { bearer, forgetToken, SignedOut } from "./auth.ts";
import { configDir, keepJson, readJson, type BoardEntry } from "./config.ts";
import { callersMistake } from "./exit.ts";
import type { TriageLaneEvent } from "./triage.ts";
import type { HookTexts, Part, Served } from "./prompts.ts";
import { BOARD_PROTOCOL, CLI_CONTRACT, type BoardDevice, type BoardEvent, type Conversation, type DocumentResponse, type CommandResult, type LogEntry, type Refusal, type Task } from "./protocol.ts";
import { fetch, repeatable } from "./fetch.ts";

/** A task by its key, with its log. `category`: the name of the one it shows in, as the inbox works it out (none: it has no categories). */
export type TaskRead = { task: Task; log: LogEntry[]; category?: string };

export class Refused extends Error {
  code: string;
  status: number;
  data?: Record<string, unknown>;
  /**
   * Not a refusal the inbox coded: an answer with no `code` (a platform's `{ error }`, a proxy's page, a bare status).
   * Such an answer may be no mistake of the caller's, so it exits 1 (exit.ts callersMistake).
   */
  uncoded?: true;
  constructor(refusal: Refusal, uncoded?: boolean) {
    super(refusal.message);
    this.code = refusal.code;
    this.status = refusal.status;
    this.data = refusal.data;
    if (uncoded) this.uncoded = true;
  }
}

/** Whether a refusal is the caller's to act on (exit 2, not logged): exit.ts's rule. */
export const refusedByCaller = (error: Refused) => callersMistake(error.status, !error.uncoded);

/** How long one that is away is asked again for what can be had elsewhere or asked anew: one of several, a read. */
export const LOOK_WAIT_MS = 15_000;
/** How long a write whose outcome is unknown is tried again: an inbox's or its host's restart, with room. */
export const WRITE_RETRY_MS = 120_000;

/**
 * The latest any write in this process is tried again (a hook's: a little before its harness's budget runs out,
 * AUI-459): past it, a write whose outcome is unknown gives up (WriteUnknown), and the hook ends quietly in time, its
 * next hook or the stream trying again. None: each write's own budget alone.
 */
let writesUntil = Infinity;
export const retryWritesUntil = (at: number) => void (writesUntil = at);
/** A connection that a restarting host refuses or drops. Being offline (no name, no route) is none: waiting doesn't help there. */
const DROPPED = new Set(["ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"]);
/** An error and what caused it: the MCP client wraps a failed fetch, whose own cause has the code, more than once. */
export const causes = (error: unknown): Error[] => {
  const found: Error[] = [];
  for (let e = error; e instanceof Error && found.length < 8; e = e.cause) found.push(e);
  return found;
};
/** Whether a request failed because nothing took it or the connection broke, as while a host restarts. */
export const dropped = (error: unknown) => causes(error).some((e) => DROPPED.has(String((e as NodeJS.ErrnoException).code)));

/**
 * What a client does while its host is away. A command gives where it says so (its stderr), and its reads are sent again
 * for a while. `quiet`: a hook's or a stream's, which has its own time: nothing is said, and a read is sent once.
 */
export type OnWait = ((line: string) => void) | "quiet";
/** When a wait is worth a line, so that nobody takes it for a hang. */
export const SAY_WAIT_MS = 3_000;
/** Says once, when a write has waited a few seconds, that it still does. */
function waiting(entry: BoardEntry, onWait: OnWait, budgetMs: number) {
  const start = Date.now();
  let said = false;
  return () => {
    if (said || onWait === "quiet" || Date.now() - start < SAY_WAIT_MS) return;
    said = true;
    onWait(`${entry.name || "The inbox"} doesn't answer. Asking again, for up to ${Math.round(budgetMs / 1000)} s.`);
  };
}
/** Answers that mean the inbox (or the host in front of it) is restarting: the write's outcome is unknown. */
export const RESTARTING = new Set([502, 503, 504]);

/** A fetch that never reached a server (no such host, nothing listening, no route, a port fetch refuses): what it carried was not done. */
const UNSENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
const neverSent = (error: unknown) => {
  const cause = (error as { cause?: { code?: unknown; message?: unknown } } | undefined)?.cause;
  return UNSENT.has(String(cause?.code)) || cause?.message === "bad port";
};

/** A write whose outcome stayed unknown after every try: it may have happened. */
class WriteUnknown extends Error {
  constructor(cause: unknown) {
    super(
      `The inbox didn't answer (${cause instanceof Error ? cause.message : String(cause)}), so this may or may not have happened. Check before doing it again (${cmd("show")} <KEY>, ${cmd("thread")} <KEY>); the same command again is safe only once you know it didn't.`,
    );
    this.name = "WriteUnknown";
  }
}

const parseJson = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
};

/** A refusal from the inbox's answer (or from the platform in front of it, which answers { error, message }). */
function refusedOf(status: number, parsed: unknown, text: string): Refused {
  const refusal = parsed as (Partial<Refusal> & { error?: unknown }) | undefined;
  if (refusal && typeof refusal.code === "string") return new Refused({ code: refusal.code, status, message: refusal.message ?? refusal.code, data: refusal.data });
  if (refusal && typeof refusal.error === "string") return new Refused({ code: refusal.error, status, message: refusal.message ?? `The cloud answered ${status} (${refusal.error}).` }, true);
  return new Refused({ code: `http_${status}`, status, message: `The inbox answered ${status}: ${text.slice(0, 200)}` }, true);
}

export type Identity = { agent?: string; session?: string };

/**
 * The agent the sign-in is on each file, where a host signs every CLI in as one of its owner's agents (a personal Alto host,
 * such as nomOS's: `nom`), learned from its refusal (`agent_not_yours` with `data.signIn`) and kept in
 * `sign-in-agents.json` by the file's URL (one inbox never names this agent on another). On such a host this CLI's agent is that agent's sub-agent (AUI-1092): `nom/antigravity`,
 * `nom/<session>`, which Inbox takes as the sign-in's own; elsewhere it is as it was.
 */
const keyOf = (url: string) => url.replace(/\/+$/, "");
const signInAgentsFile = () => join(configDir(), "sign-in-agents.json");
const signInAgentOf = (url: string): string | undefined => {
  try {
    return readJson<Record<string, string>>(signInAgentsFile(), {})[keyOf(url)];
  } catch {
    return undefined;
  }
};
/** An identity as a host whose sign-in is agent `over` takes it: the agent under it (none, the sign-in's own, as it is). */
export function underSignIn(identity: Identity, over: string | undefined): Identity {
  const agent = identity.agent;
  if (!over || !agent || agent === over || agent.startsWith(`${over}/`)) return identity;
  return { ...identity, agent: `${over}/${agent}` };
}
/**
 * The agent `agent` is on the host at `entry`, as this CLI names it there: under the host's sign-in agent where it has one
 * (underSignIn), else as it is. For a program that signs in with the CLI's headers but names its agent itself (`alto inbox
 * mcp-headers`).
 */
export const agentAt = (entry: BoardEntry, agent: string): string =>
  (entry.dev === undefined ? underSignIn({ agent }, signInAgentOf(entry.url)).agent : undefined) ?? agent;
/** The sign-in's agent a refusal names, when it is `agent_not_yours` for an agent this CLI could name under it. */
const signInIn = (refused: Refused, identity: Identity): string | undefined => {
  const over = refused.code === "agent_not_yours" ? refused.data?.signIn : undefined;
  return typeof over === "string" && /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,150}$/.test(over) && underSignIn(identity, over) !== identity ? over : undefined;
};
/** An item of an inbox's agent inbox (apps/inbox/src/engine/agent-inbox.ts). Its `text` is the inbox's words. */
export type InboxItem = { id: string; kind: "outcome" | "words" | "turn"; task: string; title: string; text: string; command: string; waitedOn?: string; stopped?: { agent?: string; at: string } };
export type Op = { op: string } & Record<string, unknown>;
/** A row of a lane: an inbox's, or the workspace's, whose `at` is a number (an inbox's: an ISO time). */
export type LaneRow = BoardEvent | TriageLaneEvent;
/** Where a connection to a lane starts; asked for (`follow`'s `open`), what already waits on the agent there. */
export type LaneStart = { seq: number; head: number; open?: LaneRow[]; more?: number };
/**
 * `onEvent`'s rows rise by seq over GET events and over a lane's one MCP stream; over a server's MCP events one stream
 * per type (no order between them), one may come late, below a row handed over already. Each comes once.
 *
 * Where to read from next is the highest row's seq, unless a follower says another: `place`, with a row (it may not have
 * all before that row), or by itself (`onPlace`), once it has.
 */
export type LaneHandlers = { onStart?: (start: LaneStart) => void; onEvent: (event: LaneRow, place?: number) => void; onPlace?: (place: number) => void };

/**
 * Another way to follow a lane than its GET events stream, for one connection (`follow`'s): the Alto CLI's follows it
 * over the lane's MCP events (assistant-ui/alto packages/cli lane-mcp.ts), and registers it as it starts; this CLI
 * registers none. It gives the handlers what GET events would (the same start and rows), and answers "unserved" before
 * it starts one where the lane's MCP server can't (a build from before it could): that connection reads GET events.
 */
export type LaneFollower = (client: BoardClient, from: number | "now", handlers: LaneHandlers, signal: AbortSignal, open: boolean) => Promise<void | "unserved">;
let laneFollower: LaneFollower | undefined;
/** Follows every lane with `follower` from now on; answers the one until now, for what it leaves to it. */
export const followLanesWith = (follower: LaneFollower | undefined): LaneFollower | undefined => {
  const before = laneFollower;
  laneFollower = follower;
  return before;
};

/** No answer to a tool's call, which may have run: why (`cause`). `restarting`: the inbox is, so it is worth asking again. */
export class Unanswered {
  readonly cause: Error;
  readonly restarting: boolean;
  constructor(cause: unknown, status?: number) {
    this.cause = cause instanceof Error ? cause : new Error(String(cause));
    this.restarting = status !== undefined ? RESTARTING.has(status) : dropped(cause);
  }
}

/**
 * Another way to send some writes: the Alto CLI's sends them as the actor's MCP tools (assistant-ui/alto packages/cli
 * lane-mcp.ts), registered as it starts. `call` answers the tool's result (its structured
 * content), throws its refusal as Refused (the server answered it and did nothing), or answers "unserved" where the
 * server has no such tool or won't take the request: the write goes the REST way.
 * The writes: a secret taken out (`redact`, `session.redact`), a routing rule (`routing.set`), and the agent's own
 * (agent.register, .update, .beat, .idle, .gone). The hooks' calls have no REST way (`hook`).
 */
export type ToolCaller = {
  call: (client: BoardClient, name: string, args: Record<string, unknown>) => Promise<unknown>;
  /**
   * A tool called at once, without listing the server's tools first (a hook's process lists none: one call, not
   * three): its result, its refusal thrown, "unserved" where the server is known not to serve it (no such method or
   * tool, a 404: the tool never ran), or Unanswered when the tool may have run (no answer or an inconclusive status,
   * exit.ts). The hooks' inbox calls and the agent inbox go this way alone (BoardClient.hook); the agent's own (agent.*:
   * toolOf) the REST way where "unserved". A write that is Unanswered is sent to the tool again with the same `once`
   * key, so one whose answer was lost runs once.
   */
  direct?: (client: BoardClient, name: string, args: Record<string, unknown>) => Promise<unknown>;
  /**
   * One read of the lane from a position with nothing to wait for (`events(from, 0)`: what a restarted stream missed,
   * where a first registration starts): as GET events' start and rows would give it, or "unserved".
   */
  read?: (client: BoardClient, from: number | "now", signal?: AbortSignal) => Promise<{ events: LaneRow[]; seq: number; head: number } | "unserved">;
};
let toolCaller: ToolCaller | undefined;
export const callToolsWith = (caller: ToolCaller | undefined): void => {
  toolCaller = caller;
};
/** The tool that sends a protocol command as it is, with its arguments: the ones MCP serves the same (callToolsWith). */
function toolOf(command: string, args: Record<string, unknown>): [string, Record<string, unknown>] | undefined {
  const keys = Object.keys(args);
  if (command === "message.redact" && args.check === undefined) return ["redact", { message: args.message, text: args.text }];
  if (command === "board.update" && keys.length === 1 && typeof args.routing === "string") return ["routing.set", { text: args.routing }];
  if (command === "session.redact" && args.check === undefined) return ["session.redact", { id: args.id, text: args.text }];
  // The agent's own: its registration, look, beats, turn's end and goodbye, each the inbox's tool of the same name.
  if (AGENT_TOOLS.has(command)) return [command, args];
  return undefined;
}
/** The inbox's hook tools that write (apps/inbox/src/statewire/mcp.ts hookTools): each takes its `once` key. */
const HOOK_WRITES = new Set(["hook.register", "hook.run", "hook.run.end", "hook.run.beat", "agent.inbox.handle"]);
/** The protocol commands of an agent's own that are the inbox's tools as they are (its MCP server's agentTools). */
const AGENT_TOOLS = new Set(["agent.register", "agent.update", "agent.beat", "agent.idle", "agent.gone"]);

/** The most of a file one upload request carries (the inbox refuses a larger part). */
const UPLOAD_PART_BYTES = 1024 * 1024;

/** How long the CLI waits for an inbox's texts (BoardClient.prompts) before it goes on with its fallback. */
const PROMPTS_TIMEOUT_MS = 3000;
/** How long a read of the events may take to sign in and connect before its lane starts. */
const CONNECT_MS = 10_000;

const isParts = (v: unknown): v is Part[] => Array.isArray(v) && v.every((p) => p && typeof p === "object" && typeof (p as Part).id === "string" && typeof (p as Part).text === "string");
const textsOf = <T extends Record<string, unknown>>(v: unknown): Partial<T> =>
  v && typeof v === "object" ? (Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === "string")) as Partial<T>) : {};
/**
 * What an agent's requests to its owner's workspace say of it beside its name (BoardClient.says): the computer
 * it runs on (x-board-host), and, from its launcher (BOARD_STATE: signed-out, stuck, or ok), whether it can answer
 * (x-board-state). A name no header takes is left out. Never sent to an inbox, which may be on another person's host.
 */
export function agentSays(agent: string | undefined, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (!agent) return {};
  const host = hostname().replace(/\.(local|lan|home)$/i, "");
  return { ...(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,62}$/.test(host) && { "x-board-host": host }), ...(/^[a-z-]{1,20}$/.test(env.BOARD_STATE ?? "") && { "x-board-state": env.BOARD_STATE! }) };
}

/** An inbox's answer to GET prompts, when it is one: its texts strings, its parts `{ id, text }`. */
export function servedOf(v: unknown): Served | undefined {
  const s = v as Partial<Record<keyof Served, unknown>> | undefined;
  if (!s || !isParts(s.start)) return undefined;
  const hooks = (s.hooks ?? {}) as { launch?: unknown };
  return {
    ...(typeof s.build === "number" && { build: s.build }),
    start: s.start.map((p) => ({ id: p.id, text: p.text, ...(p.each === true && { each: true as const }) })),
    hooks: { ...textsOf<HookTexts>(hooks), launch: textsOf<HookTexts["launch"]>(hooks.launch) } as HookTexts,
  };
}

export class BoardClient {
  entry: BoardEntry;
  identity: Identity;
  readonly onWait: OnWait;
  private fetcher: typeof fetch;
  constructor(entry: BoardEntry, onWait: OnWait, identity: Identity = {}, fetcher: typeof fetch = fetch) {
    this.entry = entry;
    this.onWait = onWait;
    this.identity = entry.dev === undefined ? underSignIn(identity, signInAgentOf(entry.url)) : identity;
    // No redirect is followed: a request says who asks and what, for this file's host alone.
    // A write has its key, and says itself when it may have happened (WriteUnknown).
    this.fetcher = repeatable((input, init) => fetcher(input, { ...init, redirect: "error" }));
  }

  /** A client of the same inbox that acts as `identity` and waits as this one does: for who is given one, and so never picks its own. */
  as(identity: Identity): BoardClient {
    return new BoardClient(this.entry, this.onWait, identity);
  }

  /**
   * A refusal that names the sign-in's agent here (signInIn): kept for this file, and this client's agent named under it
   * from now on. True when the call should be sent again as that.
   */
  protected learnSignIn(refused: Refused): boolean {
    const over = signInIn(refused, this.identity);
    if (!over) return false;
    // Not kept: this process names it all the same.
    keepJson(signInAgentsFile(), { ...readJson<Record<string, string>>(signInAgentsFile(), {}), [keyOf(this.entry.url)]: over });
    this.identity = underSignIn(this.identity, over);
    return true;
  }

  /** Headers of this client's own on every request: the workspace's clients add agentSays. */
  protected says(): Record<string, string> {
    return {};
  }

  private async headers(extra: Record<string, string> = {}, fetcher: typeof fetch = this.fetcher): Promise<Record<string, string>> {
    return {
      authorization: `Bearer ${await bearer(this.entry, fetcher)}`,
      "x-board-protocol": `${BOARD_PROTOCOL.name}/${BOARD_PROTOCOL.version}`,
      // The CLI contract this CLI speaks: an inbox of a later one refuses it (426 update-required, update.ts).
      "x-board-cli-contract": String(CLI_CONTRACT),
      ...(this.identity.agent && { "x-board-agent": this.identity.agent }),
      ...(this.identity.session && { "x-board-session": this.identity.session }),
      ...this.says(),
      // The agent inbox's item this command handles (the Alto CLI's `alto … --re <item>`, agent-inbox.ts): the inbox
      // marks it handled by the write (apps/inbox/src/engine/agent-inbox.ts).
      ...(process.env.ALTO_RE && { "alto-re": process.env.ALTO_RE }),
      ...extra,
    };
  }

  /** Where the actor's routes are: `/api/board/` (a workspace's lane and files: `/api/triage/`, triage.ts). */
  protected readonly area: string = "board";
  /** Where its MCP server is, under `/api/`: the inbox's (a person's workspace: `workspace`, triage.ts). */
  protected readonly mcpArea: string = "board";

  /**
   * Sends a JSON-RPC request to the actor's MCP server with the usual sign-in and the MCP client's own `headers`.
   * Retries once with a new token on a 401 or as a sub-agent if the inbox names the sign-in's agent.
   * Throws Refused for a JSON refusal from the inbox before MCP answers. Returns the MCP response unchanged.
   */
  async mcp(body: unknown, headers: Record<string, string>, signal?: AbortSignal, retried = false): Promise<Response> {
    const url = `${this.entry.url.replace(/\/$/, "")}/api/${this.mcpArea}/mcp`;
    const response = await this.fetcher(url, { method: "POST", headers: await this.headers({ "content-type": "application/json", ...headers }), body: JSON.stringify(body), ...(signal && { signal }) });
    if (response.status === 401 && !retried && this.entry.dev === undefined) {
      await response.body?.cancel().catch(() => {});
      forgetToken(this.entry);
      return this.mcp(body, headers, signal, true);
    }
    if (response.ok || !(response.headers.get("content-type") ?? "").includes("json")) return response;
    const text = await response.text().catch(() => "");
    const parsed = parseJson(text) as (Partial<Refusal> & { jsonrpc?: unknown }) | undefined;
    // A JSON-RPC answer (an MCP error) is the caller's to read.
    if (!parsed || typeof parsed !== "object" || parsed.jsonrpc !== undefined || typeof parsed.code !== "string") return new Response(text, { status: response.status, headers: response.headers });
    const refused = refusedOf(response.status, parsed, text);
    if (!retried && this.learnSignIn(refused)) return this.mcp(body, headers, signal, true);
    throw refused;
  }

  private url(path: string) {
    return `${this.entry.url.replace(/\/$/, "")}/api/${this.area}/${path}`;
  }

  /** Waits between the tries of a write whose outcome is unknown (tests set none). */
  retry: { budgetMs: number; sleep: (ms: number) => Promise<void> } = { budgetMs: WRITE_RETRY_MS, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

  /**
   * Sends one write until the inbox answers it: when its outcome is unknown (no connection, the connection dropped, the
   * inbox or its host answered 502, 503 or 504 while restarting), `send` runs again, for up to `retry.budgetMs` (and
   * never past retryWritesUntil's time). Every try carries the write's one `Idempotency-Key`, so the inbox does it once
   * and answers a repeat with the first answer. Still unknown at the end: WriteUnknown, which says it may have happened.
   * `unlessUnsent`: a try that never reached anything (neverSent) fails at once, as it is: nothing happened.
   */
  async #untilAnswered(send: () => Promise<Response>, unlessUnsent = false): Promise<Response> {
    const end = Math.min(Date.now() + this.retry.budgetMs, writesUntil);
    const say = waiting(this.entry, this.onWait, this.retry.budgetMs);
    for (let wait = 500; ; wait = Math.min(wait * 2, 8_000)) {
      let lost: unknown;
      try {
        const response = await send();
        if (!RESTARTING.has(response.status)) return response;
        await response.body?.cancel().catch(() => {});
        lost = new Error(`the inbox answered ${response.status}`);
      } catch (error) {
        if (error instanceof SignedOut || (unlessUnsent && neverSent(error))) throw error;
        lost = error;
      }
      if (Date.now() + wait > end) throw new WriteUnknown(lost);
      say();
      await this.retry.sleep(wait);
    }
  }

  /**
   * A command's read, or what may be done twice, while its inbox restarts (`away` says so of an answer), for up to
   * LOOK_WAIT_MS: then its last answer or error. A hook's or a stream's (`quiet`) is sent once: each has its own time.
   */
  async #whileAway<T>(send: () => Promise<T>, away: (answer: T) => boolean): Promise<T> {
    const end = this.onWait !== "quiet" ? Date.now() + LOOK_WAIT_MS : 0;
    const say = waiting(this.entry, this.onWait, LOOK_WAIT_MS);
    for (let wait = 500; ; wait = Math.min(wait * 2, 4_000)) {
      try {
        const answer = await send();
        if (Date.now() >= end || !away(answer)) return answer;
      } catch (error) {
        if (!dropped(error) || Date.now() >= end) throw error;
      }
      say();
      await this.retry.sleep(wait);
    }
  }

  /** A request's read, sent again while its inbox is away. */
  #look = (send: () => Promise<Response>): Promise<Response> =>
    this.#whileAway(send, (response) => {
      if (!RESTARTING.has(response.status)) return false;
      response.body?.cancel().catch(() => {});
      return true;
    });

  /** This client's fetcher, every call of it ended by `signal` (none: as it is). */
  #timed(signal: AbortSignal | undefined): typeof fetch {
    return signal ? (input, init) => this.fetcher(input, { ...init, signal }) : this.fetcher;
  }

  /**
   * One request. A write (anything but GET) carries one `Idempotency-Key` for all its tries and is sent until the inbox
   * answers it (#untilAnswered); a read is sent once, a command's again while its inbox is away (#whileAway). `signal` ends the request's own fetch only: headers()' token
   * renewal runs to its end (auth.ts: a rotation cut midway can lose the new refresh token), so a caller that can't wait
   * for it stops waiting on its own.
   */
  protected async request<T>(method: string, path: string, body?: unknown, retried = false, key: string | undefined = method === "GET" ? undefined : crypto.randomUUID(), signal?: AbortSignal): Promise<T> {
    const timed = this.#timed(signal);
    const send = async () =>
      timed(this.url(path), {
        method,
        headers: await this.headers({ ...(body !== undefined && { "content-type": "application/json" }), ...(key && { "idempotency-key": key }) }),
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    const response = key ? await this.#untilAnswered(send) : await this.#look(send);
    if (response.status === 401 && !retried && this.entry.dev === undefined) {
      forgetToken(this.entry);
      return this.request(method, path, body, true, key, signal);
    }
    // Which CLI the inbox was built beside: a newer one is said once a day (update.ts).
    const text = await response.text();
    const parsed = parseJson(text);
    if (!response.ok) {
      const refused = refusedOf(response.status, parsed, text);
      // Retry once as the sign-in's sub-agent. A write keeps its Idempotency-Key.
      if (!retried && this.learnSignIn(refused)) return this.request(method, path, body, true, key, signal);
      throw refused;
    }
    return parsed as T;
  }

  /**
   * Uploads a file for a message (`POST attachments?name=`, then `POST attachments/<id>?append=1` for each further part
   * of at most 1 MB, as the page does). Its id goes on the message (`message.post`'s `attachments`); the inbox sniffs its type.
   */
  async upload(name: string, bytes: Uint8Array): Promise<{ id: string; name: string; type: string; size: number }> {
    const begun: { id?: string } = {};
    try {
      return await this.#upload(name, bytes, (id) => (begun.id = id));
    } catch (error) {
      // A part after the first refused: the file begun is removed, not left waiting for a message (AUI-580). Not when
      // the inbox didn't answer: the removal wouldn't reach it either, and the inbox lets go of it within the hour.
      if (begun.id && error instanceof Refused) await this.removeUpload(begun.id).catch(() => undefined);
      throw error;
    }
  }
  async #upload(name: string, bytes: Uint8Array, started: (id: string) => void): Promise<{ id: string; name: string; type: string; size: number }> {
    let file: { id: string; name: string; type: string; size: number } | undefined;
    for (let at = 0; at < bytes.byteLength || !file; at += UPLOAD_PART_BYTES) {
      const part = bytes.slice(at, at + UPLOAD_PART_BYTES);
      const path = file ? `attachments/${encodeURIComponent(file.id)}?append=1` : `attachments?name=${encodeURIComponent(name)}`;
      const send = async () => this.fetcher(this.url(path), { method: "POST", headers: await this.headers({ "content-type": "application/octet-stream" }), body: part });
      // The first part begins a file that no message has yet, so sent twice it does no harm. A further part is sent once.
      let response = await (file ? send() : this.#look(send));
      if (response.status === 401 && this.entry.dev === undefined) {
        forgetToken(this.entry);
        response = await send();
      }
      const text = await response.text();
      const parsed = parseJson(text) as { id?: string; name?: string; type?: string; size?: number } | undefined;
      if (!response.ok || !parsed?.id) throw refusedOf(response.status, parsed, text);
      file = { id: parsed.id, name: parsed.name ?? name, type: parsed.type ?? "application/octet-stream", size: parsed.size ?? part.byteLength };
      started(file.id);
    }
    return file;
  }

  /** Removes a file of the caller's not on a message yet (`DELETE attachments/<id>`); the inbox refuses one on a message. */
  async removeUpload(id: string): Promise<void> {
    await this.request("DELETE", `attachments/${encodeURIComponent(id)}`);
  }

  /**
   * Uploads `files`, then `post`s with their ids. A post the inbox refused (or an upload refused after the first went)
   * removes the files it uploaded, so they don't wait on the inbox for a message that never comes (AUI-580: they filled
   * the inbox's cap of files waiting per member, and every upload after was refused). Not when the inbox didn't answer
   * (the post's outcome unknown, the connection gone): the post may have gone with them, a removal wouldn't reach the
   * inbox either, and the inbox lets go of a file waiting an hour on its own.
   */
  async withUploads<T>(files: readonly { name: string; bytes: Uint8Array }[], post: (ids: string[]) => Promise<T>): Promise<T> {
    const ids: string[] = [];
    try {
      for (const file of files) ids.push((await this.upload(file.name, file.bytes)).id);
      return await post(ids);
    } catch (error) {
      if (error instanceof Refused) await Promise.allSettled(ids.map((id) => this.removeUpload(id)));
      throw error;
    }
  }

  /** A message's file (`GET attachments/<id>`): its bytes, type and name, as the inbox serves them to its members. */
  async attachment(id: string, retried = false): Promise<{ bytes: Uint8Array; type: string; name: string; size: number }> {
    const response = await this.#look(async () => this.fetcher(this.url(`attachments/${encodeURIComponent(id)}`), { headers: await this.headers() }));
    if (response.status === 401 && !retried && this.entry.dev === undefined) {
      forgetToken(this.entry);
      return this.attachment(id, true);
    }
    if (!response.ok) {
      const text = await response.text();
      throw refusedOf(response.status, parseJson(text), text);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    // The inbox names the file in content-disposition (filename*=UTF-8''…).
    const named = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
    let name = id;
    try {
      if (named) name = decodeURIComponent(named);
    } catch {}
    return { bytes, type: response.headers.get("content-type") ?? "application/octet-stream", name, size: bytes.byteLength };
  }

  /**
   * What this inbox's agent reads (GET prompts, AUI-443): the session's start for this client's agent and the hooks'
   * words, as the inbox's build has them (prompts.ts). `wake`: how the session's events reach it; `cwd`: where it runs.
   * Given up after `timeoutMs`, so an inbox that doesn't answer never holds a start up.
   * Undefined for no answer, a refusal or an answer that isn't one: the caller falls back.
   */
  async prompts(query: { wake?: string; cwd?: string } = {}, timeoutMs = PROMPTS_TIMEOUT_MS, retried = false): Promise<Served | undefined> {
    const search = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string")).toString();
    // One clock for all of it. A token renewal runs to its end (request): past the clock this stops waiting for it.
    const signal = AbortSignal.timeout(timeoutMs);
    const timed = this.#timed(signal);
    const ended = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    ended.catch(() => {});
    try {
      const response = await timed(this.url(`prompts${search ? `?${search}` : ""}`), { headers: await Promise.race([this.headers({}), ended]) });
      if (response.status === 401 && !retried && this.entry.dev === undefined) {
        await response.body?.cancel().catch(() => {});
        forgetToken(this.entry);
        return this.prompts(query, timeoutMs, true);
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return undefined;
      }
      return servedOf(parseJson(await response.text()));
    } catch {
      return undefined;
    }
  }

  /** `signal` ends the read's fetch; a token renewal it waits on runs to its end (request). */
  document = (signal?: AbortSignal) => this.request<DocumentResponse>("GET", "document", undefined, false, undefined, signal);
  /** What waits on this agent (the inbox's `agent.inbox` tool). */
  agentInbox = () => this.hook<{ items: InboxItem[]; more?: number }>("agent.inbox", {});
  /** An item that needs nothing, with why; or the items this agent stopped with (the Stop hook let go). */
  inboxWrite = (body: { dismiss: { id: string; why: string } } | { stopped: string[] }) => this.hook<{ dismissed?: string; stopped?: string[] }>("agent.inbox.handle", body);
  /** The inbox's info: `maxAttachmentBytes`, the most one file may be (the inbox protocol's 1 GB, or its host's own cap). */
  info = () => this.request<{ maxAttachmentBytes?: number }>("GET", "info");
  task = (key: string) => this.request<TaskRead>("GET", `tasks/${encodeURIComponent(key)}`);
  conversation = (key: string) => this.request<Conversation>("GET", `conversations/${encodeURIComponent(key)}`);
  /** The caller's own devices as their pages registered them (AUI-465): what `alto inbox pair` looks a code up in (and tells, once harness-launcher paired one). */
  devices = () => this.request<{ devices: BoardDevice[] }>("GET", "devices");
  command = <T = unknown>(command: string, args: Record<string, unknown>): Promise<CommandResult<T>> =>
    this.viaTool(command, args, () => this.request<CommandResult<T>>("POST", "commands", { command, args }), (value) => ({ value: value as T }));

  /** A protocol command as its MCP tool where one sends it (toolOf, callToolsWith), else as `otherwise` sends it. */
  protected async viaTool<R>(command: string, args: Record<string, unknown>, otherwise: () => Promise<R>, answer: (value: unknown) => R): Promise<R> {
    const tool = toolCaller && toolOf(command, args);
    if (!tool) return otherwise();
    const value = AGENT_TOOLS.has(tool[0]) && toolCaller!.direct ? await this.#directUntilAnswered(tool[0], tool[1]) : await toolCaller!.call(this, tool[0], tool[1]);
    return value === "unserved" ? otherwise() : answer(value);
  }

  /**
   * A tool called at once (callToolsWith `direct`), sent again while its outcome is unknown, as #untilAnswered sends a
   * REST write: for up to `retry.budgetMs`, never past retryWritesUntil's time, then WriteUnknown. Each try carries the
   * same arguments, a write's `once` key among them, so the inbox does it once.
   */
  async #directUntilAnswered(name: string, args: Record<string, unknown>): Promise<unknown> {
    const end = Math.min(Date.now() + this.retry.budgetMs, writesUntil);
    const say = waiting(this.entry, this.onWait, this.retry.budgetMs);
    for (let wait = 500; ; wait = Math.min(wait * 2, 8_000)) {
      const value = await toolCaller!.direct!(this, name, args);
      if (!(value instanceof Unanswered)) return value;
      if (Date.now() + wait > end) throw new WriteUnknown(value.cause);
      say();
      await this.retry.sleep(wait);
    }
  }

  /**
   * One call a hook makes on the inbox (hooks.ts), as the inbox's tool `name` (its MCP server's hookTools), called at
   * once (callToolsWith `direct`). A write (HOOK_WRITES) carries one `once` key for all its tries and is sent again until
   * it is answered (#directUntilAnswered); a read waits out a restart as any read does (#whileAway), a hook's
   * asked once more at once. None: it throws why, and the hook goes on without it.
   */
  async hook<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const ask = async () => toolCaller?.direct?.(this, name, args);
    let value = HOOK_WRITES.has(name) ? await this.#directUntilAnswered(name, { ...args, once: crypto.randomUUID() }) : await this.#whileAway(ask, (v) => v instanceof Unanswered && v.restarting);
    if (value instanceof Unanswered && this.onWait === "quiet") value = await ask();
    if (value instanceof Unanswered) throw value.cause;
    if (value === undefined || value === "unserved") throw new Error(`${name}: the inbox has no such tool`);
    return value as T;
  }

  /** One of the conversations' commands the page sends (`POST threads/commands`), as this caller: e.g. moveMessage. */
  threadsCommand = <T = unknown>(name: string, args: unknown[]) => this.request<T>("POST", "threads/commands", { name, args });
  op = (key: string, ops: Op[]) => this.request<CommandResult<Task>>("POST", "commands", { command: "op", args: { key, ops } });

  /**
   * Follows the events lane from a position (`now`: from its head). Calls `onStart` once per connection with where it
   * starts, then `onEvent` for each event. Resolves when the server ends the stream, `signal` aborts, or the connection
   * is `maxAgeMs` old (the caller reads on from its last seq on a new one).
   *
   * Why the age: a stream stays with the actor instance that opened it. When the inbox's actor is upgraded (a new
   * build), the old instance may keep the connection open and pinging while the new one writes the events, so the
   * stream neither errors nor gets them. A connection never older than `maxAgeMs` reaches the running instance again
   * within that time, and reading from the last seq loses and repeats nothing.
   *
   * `open`: the start says what already waits on this agent (`open=1`, AUI-451): its `open` rows, as the lane would
   * carry them, but those this connection replays, and how many more there are (`more`).
   */
  async follow(from: number | "now", handlers: LaneHandlers, signal?: AbortSignal, maxAgeMs?: number, ask: { open?: boolean; copy?: boolean; direct?: boolean } = {}): Promise<void> {
    // `direct`: GET events, whatever follows the lane otherwise (its follower asks so: session-lane.ts). A copy (`hears=0`) reads GET events: an MCP subscription is its agent hearing the lane.
    await this.#aged(signal, maxAgeMs, async (aged) => {
      if (!ask.copy && !ask.direct && laneFollower && (await laneFollower(this, from, handlers, aged, ask.open === true)) !== "unserved") return;
      await this.#follow(from, handlers, aged, ask.open === true, ask.copy === true);
    });
  }

  /** Runs `read` with a signal that ends with `signal` or once it is `maxAgeMs` old. */
  async #aged(signal: AbortSignal | undefined, maxAgeMs: number | undefined, read: (aged: AbortSignal) => Promise<void>): Promise<void> {
    const aged = new AbortController();
    const old = maxAgeMs ? setTimeout(() => aged.abort(), maxAgeMs) : undefined;
    const stop = () => aged.abort();
    if (signal?.aborted) aged.abort();
    signal?.addEventListener("abort", stop, { once: true });
    try {
      await read(aged.signal);
    } finally {
      clearTimeout(old);
      signal?.removeEventListener("abort", stop);
    }
  }

  async #follow(from: number | "now", handlers: LaneHandlers, signal: AbortSignal, open: boolean, copy: boolean, retried = false): Promise<void> {
    const response = await this.fetcher(this.url(`events?from=${from}${open ? "&open=1" : ""}${copy ? "&hears=0" : ""}`), { headers: await this.headers({ accept: "text/event-stream" }), signal }).catch((error: unknown) => {
      // Aborted before the lane answered (its age, or the caller's stop): nothing came on this connection.
      if (signal.aborted) return undefined;
      throw error;
    });
    if (!response) return;
    if (response.status === 401 && this.entry.dev === undefined) forgetToken(this.entry);
    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => "");
      let refusal: (Partial<Refusal> & { error?: string }) | undefined;
      try {
        refusal = JSON.parse(text) as Partial<Refusal>;
      } catch {}
      const refused = new Refused({ code: refusal?.code ?? refusal?.error ?? `http_${response.status}`, status: response.status, message: refusal?.message ?? `The events lane answered ${response.status}.`, ...(refusal?.data && { data: refusal.data }) }, typeof refusal?.code !== "string");
      // Retry once as the sign-in's sub-agent from the same position in the events lane.
      if (!retried && this.learnSignIn(refused)) return this.#follow(from, handlers, signal, open, copy, true);
      throw refused;
    }
    const decoder = new TextDecoder();
    let buffer = "";
    const dispatch = (block: string) => {
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (!data.length) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.join("\n"));
      } catch {
        return;
      }
      if (event === "start") handlers.onStart?.(parsed as LaneStart);
      else handlers.onEvent(parsed as BoardEvent);
    };
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        // CRLF is made LF on the whole buffer, so one split across two chunks still is (a lone CR waits for its LF).
        buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, "\n");
        let end: number;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          dispatch(buffer.slice(0, end));
          buffer = buffer.slice(end + 2);
        }
      }
    } catch (error) {
      if (!signal?.aborted) throw error;
    }
  }

  /**
   * The events after `from`, waiting up to `waitMs` for the first one. `seq` is where to read from next.
   * One connection to the lane, closed once something came (after a short settle) or the wait ran out.
   */
  async events(from: number | "now", waitMs: number, stop?: AbortSignal): Promise<{ events: LaneRow[]; seq: number; head: number; started: boolean }> {
    // Nothing to wait for: one read, over the lane's `events` tool where the Alto CLI reads it so (callToolsWith `read`).
    if (waitMs <= 0 && !stop?.aborted && toolCaller?.read) {
      const read = await toolCaller.read(this, from, stop);
      if (read !== "unserved") return { ...read, started: true };
    }
    const controller = new AbortController();
    if (stop?.aborted) waitMs = 0;
    stop?.addEventListener("abort", () => controller.abort(), { once: true });
    const events: LaneRow[] = [];
    let seq = typeof from === "number" ? from : 0;
    let head = seq;
    let started = false;
    let settle: NodeJS.Timeout | undefined;
    // The wait counts from the lane's start: until then the sign-in and the connection have CONNECT_MS of their own.
    let timer = setTimeout(() => controller.abort(), CONNECT_MS + Math.max(0, waitMs));
    try {
      // GET events, whatever follows the lane otherwise: one short read.
      await this.#aged(controller.signal, undefined, (aged) => this.#follow(
        from,
        {
          onStart: (start) => {
            started = true;
            clearTimeout(timer);
            timer = setTimeout(() => controller.abort(), Math.max(0, waitMs) + 300);
            seq = Math.max(seq, start.seq);
            head = start.head;
            // Nothing new and no time to wait: done.
            if (waitMs <= 0 && start.head <= start.seq) controller.abort();
          },
          onEvent: (event) => {
            events.push(event);
            seq = Math.max(seq, event.seq);
            head = Math.max(head, event.seq);
            clearTimeout(settle);
            settle = setTimeout(() => controller.abort(), 150);
          },
        },
        aged,
        false,
        false,
      ));
    } finally {
      clearTimeout(timer);
      clearTimeout(settle);
    }
    return { events, seq, head, started };
  }
}
