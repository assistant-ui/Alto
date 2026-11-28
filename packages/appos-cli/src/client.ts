/**
 * The board over HTTP: every call is one request to the actor's `/api/board/…` (docs/contract.md).
 * `x-board-agent` and `x-board-session` name the agent; the member is the sign-in's.
 */
import { bearer, forgetToken, SignedOut } from "./auth.ts";
import type { BoardEntry } from "./config.ts";
import { hearLatest } from "./update.ts";
import type { HookTexts, Part, Served } from "./prompts.ts";
import { BOARD_PROTOCOL, CLI_CONTRACT, type BoardDevice, type BoardEvent, type Conversation, type Topic, type DocumentResponse, type CommandResult, type LogEntry, type BosunState, type Presence, type Refusal, type Task } from "./protocol.ts";

export class Refused extends Error {
  code: string;
  status: number;
  data?: Record<string, unknown>;
  constructor(refusal: Refusal) {
    super(refusal.message);
    this.code = refusal.code;
    this.status = refusal.status;
    this.data = refusal.data;
  }
}

/** How long a write whose outcome is unknown is tried again: a board's or its host's restart, with room. */
export const WRITE_RETRY_MS = 120_000;

/**
 * The latest any write in this process is tried again (a hook's: a little before its harness's budget runs out,
 * AUI-459): past it, a write whose outcome is unknown gives up (WriteUnknown), and the hook ends quietly in time, its
 * next hook or the stream trying again. None: each write's own budget alone.
 */
let writesUntil = Infinity;
export const retryWritesUntil = (at: number) => void (writesUntil = at);
/** Answers that mean the board (or the host in front of it) is restarting: the write's outcome is unknown. */
const RESTARTING = new Set([502, 503, 504]);

/** A write whose outcome stayed unknown after every try: it may have happened. */
export class WriteUnknown extends Error {
  constructor(method: string, path: string, cause: unknown) {
    super(
      `The board didn't answer (${cause instanceof Error ? cause.message : String(cause)}), so this may or may not have happened. Check before doing it again (board show <KEY>, board thread <KEY>); the same command again is safe only once you know it didn't.`,
    );
    this.name = "WriteUnknown";
    void method;
    void path;
  }
}

const parseJson = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
};

/** A refusal from the board's answer (or from the platform in front of it, which answers { error, message }). */
function refusedOf(status: number, parsed: unknown, text: string): Refused {
  const refusal = parsed as (Partial<Refusal> & { error?: unknown }) | undefined;
  if (refusal && typeof refusal.code === "string") return new Refused({ code: refusal.code, status, message: refusal.message ?? refusal.code, data: refusal.data });
  if (refusal && typeof refusal.error === "string") return new Refused({ code: refusal.error, status, message: refusal.message ?? `The cloud answered ${status} (${refusal.error}).` });
  return new Refused({ code: `http_${status}`, status, message: `The board answered ${status}: ${text.slice(0, 200)}` });
}

export type Identity = { agent?: string; session?: string };
export type Op = { op: string } & Record<string, unknown>;
/** Where a connection to a lane starts; asked for (`follow`'s `open`), what already waits on the agent there. */
export type LaneStart = { seq: number; head: number; open?: BoardEvent[]; more?: number };
export type LaneHandlers = { onStart?: (start: LaneStart) => void; onEvent: (event: BoardEvent) => void };

/** The most of a file one upload request carries (the board refuses a larger part). */
const UPLOAD_PART_BYTES = 1024 * 1024;

/** How long the CLI waits for a board's texts (BoardClient.prompts) before it goes on with its fallback. */
export const PROMPTS_TIMEOUT_MS = 3000;

const isParts = (v: unknown): v is Part[] => Array.isArray(v) && v.every((p) => p && typeof p === "object" && typeof (p as Part).id === "string" && typeof (p as Part).text === "string");
const textsOf = <T extends Record<string, unknown>>(v: unknown): Partial<T> =>
  v && typeof v === "object" ? (Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === "string")) as Partial<T>) : {};
/** A board's answer to GET prompts, when it is one: its texts strings, its parts `{ id, text }`. */
function servedOf(v: unknown): Served | undefined {
  const s = v as Partial<Record<keyof Served, unknown>> | undefined;
  if (!s || !isParts(s.start)) return undefined;
  const hooks = (s.hooks ?? {}) as { launch?: unknown };
  return {
    ...(typeof s.build === "number" && { build: s.build }),
    start: s.start.map((p) => ({ id: p.id, text: p.text, ...(p.each === true && { each: true as const }) })),
    hooks: { ...textsOf<HookTexts>(hooks), launch: textsOf<HookTexts["launch"]>(hooks.launch) } as HookTexts,
  };
}

/** An item of a board's agent inbox (apps/board/src/engine/agent-inbox.ts). Its `text` is the board's words. */
export type InboxItem = { id: string; kind: "outcome" | "words" | "turn"; task: string; title: string; text: string; command: string; waitedOn?: string; stopped?: { agent?: string; at: string } };

export class BoardClient {
  readonly entry: BoardEntry;
  readonly identity: Identity;
  private fetcher: typeof fetch;
  constructor(entry: BoardEntry, identity: Identity = {}, fetcher: typeof fetch = fetch) {
    this.entry = entry;
    this.identity = identity;
    this.fetcher = fetcher;
  }

  private async headers(extra: Record<string, string> = {}, fetcher: typeof fetch = this.fetcher): Promise<Record<string, string>> {
    return {
      authorization: `Bearer ${await bearer(this.entry, fetcher)}`,
      "x-board-protocol": `${BOARD_PROTOCOL.name}/${BOARD_PROTOCOL.version}`,
      // The CLI contract this CLI speaks: a board of a later one refuses it (426 update-required, update.ts).
      "x-board-cli-contract": String(CLI_CONTRACT),
      ...(this.identity.agent && { "x-board-agent": this.identity.agent }),
      ...(this.identity.session && { "x-board-session": this.identity.session }),
      // The agent inbox's item this command handles (`appos … --re <item>`, appos.ts): the board marks it handled by
      // the write (apps/board/src/engine/agent-inbox.ts).
      ...(process.env.APPOS_RE && { "appos-re": process.env.APPOS_RE }),
      ...extra,
    };
  }

  /** Where the actor's routes are: `/api/board/` (a person's Inbox: `/api/inbox/`, inbox.ts). */
  protected readonly area: string = "board";

  private url(path: string) {
    return `${this.entry.url.replace(/\/$/, "")}/api/${this.area}/${path}`;
  }

  /** Waits between the tries of a write whose outcome is unknown (tests set none). */
  retry: { budgetMs: number; sleep: (ms: number) => Promise<void> } = { budgetMs: WRITE_RETRY_MS, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

  /**
   * One request. A write (anything but GET) carries one `Idempotency-Key` for all its tries: when its outcome is
   * unknown (no connection, the connection dropped, the board or its host answered 502, 503 or 504 while restarting),
   * it is sent again with the same key until the board answers, for up to `retry.budgetMs` (and never past
   * retryWritesUntil's time); the board does it once
   * and answers a repeat with the first answer. Still unknown at the end: WriteUnknown, which says it may have happened.
   */
  protected async request<T>(method: string, path: string, body?: unknown, retried = false, key = method === "GET" ? undefined : crypto.randomUUID()): Promise<T> {
    let response: Response;
    const end = Math.min(Date.now() + this.retry.budgetMs, writesUntil);
    for (let wait = 500; ; wait = Math.min(wait * 2, 8_000)) {
      let lost: unknown;
      try {
        response = await this.fetcher(this.url(path), {
          method,
          headers: await this.headers({ ...(body !== undefined && { "content-type": "application/json" }), ...(key && { "idempotency-key": key }) }),
          ...(body !== undefined && { body: JSON.stringify(body) }),
        });
        if (!key || !RESTARTING.has(response.status)) break;
        lost = new Error(`the board answered ${response.status}`);
      } catch (error) {
        if (!key || error instanceof SignedOut) throw error;
        lost = error;
      }
      if (Date.now() + wait > end) throw new WriteUnknown(method, path, lost);
      await this.retry.sleep(wait);
    }
    if (response.status === 401 && !retried && this.entry.dev === undefined) {
      forgetToken(this.entry);
      return this.request(method, path, body, true, key);
    }
    // Which CLI the board was built beside: a newer one is said once a day (update.ts).
    hearLatest(response.headers);
    const text = await response.text();
    const parsed = parseJson(text);
    if (!response.ok) throw refusedOf(response.status, parsed, text);
    return parsed as T;
  }

  /**
   * Uploads a file for a message (`POST attachments?name=`, then `POST attachments/<id>?append=1` for each further part
   * of at most 1 MB, as the page does). Its id goes on the message (`message.post`'s `attachments`); the board sniffs its type.
   */
  async upload(name: string, bytes: Uint8Array): Promise<{ id: string; name: string; type: string; size: number }> {
    let file: { id: string; name: string; type: string; size: number } | undefined;
    for (let at = 0; at < bytes.byteLength || !file; at += UPLOAD_PART_BYTES) {
      const part = bytes.slice(at, at + UPLOAD_PART_BYTES);
      const path = file ? `attachments/${encodeURIComponent(file.id)}?append=1` : `attachments?name=${encodeURIComponent(name)}`;
      const send = async () => this.fetcher(this.url(path), { method: "POST", headers: await this.headers({ "content-type": "application/octet-stream" }), body: part });
      let response = await send();
      if (response.status === 401 && this.entry.dev === undefined) {
        forgetToken(this.entry);
        response = await send();
      }
      const text = await response.text();
      const parsed = parseJson(text) as { id?: string; name?: string; type?: string; size?: number } | undefined;
      if (!response.ok || !parsed?.id) throw refusedOf(response.status, parsed, text);
      file = { id: parsed.id, name: parsed.name ?? name, type: parsed.type ?? "application/octet-stream", size: parsed.size ?? part.byteLength };
      if (!bytes.byteLength) break;
    }
    return file;
  }

  /** A message's file (`GET attachments/<id>`): its bytes, type and name, as the board serves them to its members. */
  async attachment(id: string, retried = false): Promise<{ bytes: Uint8Array; type: string; name: string; size: number }> {
    const response = await this.fetcher(this.url(`attachments/${encodeURIComponent(id)}`), { headers: await this.headers() });
    if (response.status === 401 && !retried && this.entry.dev === undefined) {
      forgetToken(this.entry);
      return this.attachment(id, true);
    }
    if (!response.ok) {
      const text = await response.text();
      throw refusedOf(response.status, parseJson(text), text);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    // The board names the file in content-disposition (filename*=UTF-8''…).
    const named = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
    let name = id;
    try {
      if (named) name = decodeURIComponent(named);
    } catch {}
    return { bytes, type: response.headers.get("content-type") ?? "application/octet-stream", name, size: bytes.byteLength };
  }

  /**
   * One of the board's own commands (docs/contract.md, "The board's own commands"): `POST <url>/cli { command, args,
   * cwd, across? }`, with the headers every request has: this sign-in's person, and this client's agent and session
   * (x-board-agent, x-board-session), as whom the board runs it. Its answer, application/x-ndjson as the command runs
   * (remote.ts prints it); undefined when the board has no such command (404 unknown-command). A board from before its
   * own commands, or before this body, is refused as board-behind: nothing ran. Sent once: no retry on a lost answer.
   * `across`: it goes to every attached board, none named (remote.ts). `tz`: this machine's time zone, in which the
   * board reads a time typed with no zone (--until 2026-11-27T09:00), as this CLI read it when it ran the command here.
   */
  async cli(command: string, args: string[], cwd: string, options: { across?: boolean } = {}, retried = false): Promise<Response | undefined> {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const response = await this.fetcher(`${this.entry.url.replace(/\/$/, "")}/cli`, {
      method: "POST",
      headers: await this.headers({ "content-type": "application/json", accept: "application/x-ndjson" }),
      body: JSON.stringify({ command, args, cwd, ...(options.across && { across: true }), ...(tz && { tz }) }),
    });
    if (response.status === 401 && !retried && this.entry.dev === undefined) {
      await response.body?.cancel().catch(() => {});
      forgetToken(this.entry);
      return this.cli(command, args, cwd, options, true);
    }
    hearLatest(response.headers);
    if (!response.ok || !response.body) {
      const text = await response.text();
      const parsed = parseJson(text) as { code?: unknown; error?: unknown } | undefined;
      const code = parsed?.code ?? parsed?.error;
      if (response.status === 404 && code === "unknown-command") return undefined;
      // A board from before its own commands (no /cli: 404 not-found), or before this body (400 bad-request): nothing ran.
      if ((response.status === 404 && code === "not-found") || (response.status === 400 && code === "bad-request"))
        throw new Refused({ code: "board-behind", status: response.status, message: "This board runs a build from before this CLI: it runs the board's own commands once it is updated. Nothing was done." });
      throw refusedOf(response.status, parsed, text);
    }
    return response;
  }

  /**
   * What this board's agent reads (GET prompts, AUI-443): the session's start for this client's agent and the hooks'
   * words, as the board's build has them (prompts.ts). `wake`: how the session's events reach it; `cwd`: where it runs.
   * Given up after `timeoutMs`, so a board that doesn't answer never holds a start up.
   * Undefined for no answer, a refusal (a board from before the route answers 404) or an answer that isn't one: the caller
   * falls back.
   */
  async prompts(query: { wake?: string; cwd?: string } = {}, timeoutMs = PROMPTS_TIMEOUT_MS, retried = false): Promise<Served | undefined> {
    const search = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string")).toString();
    // One clock for all of it, the sign-in's token trade too.
    const signal = AbortSignal.timeout(timeoutMs);
    const timed: typeof fetch = (input, init) => this.fetcher(input, { ...init, signal });
    try {
      const response = await timed(this.url(`prompts${search ? `?${search}` : ""}`), { headers: await this.headers({}, timed) });
      if (response.status === 401 && !retried && this.entry.dev === undefined) {
        await response.body?.cancel().catch(() => {});
        forgetToken(this.entry);
        return this.prompts(query, timeoutMs, true);
      }
      hearLatest(response.headers);
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return undefined;
      }
      return servedOf(parseJson(await response.text()));
    } catch {
      return undefined;
    }
  }

  document = () => this.request<DocumentResponse>("GET", "document");
  /** The board's info: `maxAttachmentBytes`, the most one file may be (the board protocol's 1 GB, or its host's own cap). */
  info = () => this.request<{ maxAttachmentBytes?: number }>("GET", "info");
  /** The board CLI this board serves (self-update.ts): a signed URL of its package, good for an hour, and which CLI it is. */
  cliInstall = () => this.request<{ url?: unknown; cli?: unknown }>("GET", "cli-install");
  task =(key: string) => this.request<{ task: Task; log: LogEntry[] }>("GET", `tasks/${encodeURIComponent(key)}`);
  presence = () => this.request<Presence>("GET", "presence");
  /** What waits on this agent (`GET agent-inbox`, the board's /agent/inbox); a board from before it: 404 (Refused). */
  agentInbox = () => this.request<{ items: InboxItem[]; more?: number }>("GET", "agent-inbox");
  /** An item that needs nothing, with why; or the items this agent stopped with (the Stop hook let go). */
  inboxWrite = (body: { dismiss: { id: string; why: string } } | { stopped: string[] }) => this.request<{ dismissed?: string; stopped?: string[] }>("POST", "agent-inbox", body);
  /** Bosun's state of each open task that has a condition (a board without Bosun: none). */
  bosun = () => this.request<{ tasks: BosunState[] }>("GET", "bosun/states");
  conversation = (key: string) => this.request<Conversation>("GET", `conversations/${encodeURIComponent(key)}`);
  topics = () => this.request<{ topics: Topic[] }>("GET", "topics");
  /** The caller's own devices as their pages registered them (AUI-465): what `board pair` looks a code up in. */
  devices = () => this.request<{ devices: BoardDevice[] }>("GET", "devices");
  command =<T = unknown>(command: string, args: Record<string, unknown>) => this.request<CommandResult<T>>("POST", "commands", { command, args });
  /** One of the conversations' commands the page sends (`POST threads/commands`), as this caller: e.g. moveMessage. */
  threadsCommand = <T = unknown>(name: string, args: unknown[]) => this.request<T>("POST", "threads/commands", { name, args });
  op = (key: string, ops: Op[]) => this.command<Task>("op", { key, ops });

  /**
   * Follows the events lane from a position (`now`: from its head). Calls `onStart` once per connection with where it
   * starts, then `onEvent` for each event. Resolves when the server ends the stream, `signal` aborts, or the connection
   * is `maxAgeMs` old (the caller reads on from its last seq on a new one).
   *
   * Why the age: a stream stays with the actor instance that opened it. When the board's actor is upgraded (a new
   * build), the old instance may keep the connection open and pinging while the new one writes the events, so the
   * stream neither errors nor gets them. A connection never older than `maxAgeMs` reaches the running instance again
   * within that time, and reading from the last seq loses and repeats nothing.
   *
   * `open`: the start says what already waits on this agent (`open=1`, AUI-451): its `open` rows, as the lane would
   * carry them, but those this connection replays, and how many more there are (`more`). A board from before it says none.
   */
  async follow(from: number | "now", handlers: LaneHandlers, signal?: AbortSignal, maxAgeMs?: number, ask: { open?: boolean } = {}): Promise<void> {
    const aged = new AbortController();
    const old = maxAgeMs ? setTimeout(() => aged.abort(), maxAgeMs) : undefined;
    const stop = () => aged.abort();
    if (signal?.aborted) aged.abort();
    signal?.addEventListener("abort", stop, { once: true });
    try {
      await this.#follow(from, handlers, aged.signal, ask.open === true);
    } finally {
      clearTimeout(old);
      signal?.removeEventListener("abort", stop);
    }
  }

  async #follow(from: number | "now", handlers: LaneHandlers, signal: AbortSignal, open: boolean): Promise<void> {
    const response = await this.fetcher(this.url(`events?from=${from}${open ? "&open=1" : ""}`), { headers: await this.headers({ accept: "text/event-stream" }), signal }).catch((error: unknown) => {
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
      throw new Refused({ code: refusal?.code ?? refusal?.error ?? `http_${response.status}`, status: response.status, message: refusal?.message ?? `The events lane answered ${response.status}.`, ...(refusal?.data && { data: refusal.data }) });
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
        buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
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
  async events(from: number | "now", waitMs: number, stop?: AbortSignal): Promise<{ events: BoardEvent[]; seq: number; head: number; started: boolean }> {
    const controller = new AbortController();
    if (stop?.aborted) waitMs = 0;
    stop?.addEventListener("abort", () => controller.abort(), { once: true });
    const events: BoardEvent[] = [];
    let seq = typeof from === "number" ? from : 0;
    let head = seq;
    let started = false;
    let settle: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => controller.abort(), Math.max(0, waitMs) + 300);
    try {
      await this.follow(
        from,
        {
          onStart: (start) => {
            started = true;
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
        controller.signal,
      );
    } finally {
      clearTimeout(timer);
      clearTimeout(settle);
    }
    return { events, seq, head, started };
  }
}
