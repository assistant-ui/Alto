// A copy of assistant-ui/board packages/cli/src/session-lane.ts at f361c8d0b25938bc2726bf98ccf9bdd89d774b7c: change it there, then pnpm -C packages/cli sync:board.
/**
 * A lane's rows through its agent's Alto session (AUI-1204), for the channel (channel.ts): instead of asking the board
 * for them with this machine's sign-in, it hears them from a session that has the board open, as the agent its owner
 * named the session. Only where the rows come from changes: what they say, the check of the owner's signature against
 * the keys paired here (trust.ts), the marks, the order and the place kept in positions/ are the stream's, as before.
 *
 * `BOARD_SESSION_LANES` in the channel's environment turns it on, for that run alone: a JSON list of sessions, each
 * `{ url, headersCommand, compare? }`: its MCP URL and the command that prints its headers (`alto session headers …`).
 * What is attached here on a session's host goes through it, anything else is read as before. A row is a board's when
 * the session says it comes from that board's file (`alto/source`).
 *
 * A session can lose a row without a word, and bring the ones after it: a row too large for it, one event type's stream
 * down, its name taken back, more than it keeps while nobody listened. So what it brings never moves the lane's place.
 * Only the board does: as each connection of the lane starts (about once a minute), it is asked what came since the
 * place, as a copy that doesn't count as hearing, and the place moves to the last row it showed. A row the session
 * should have brought and didn't within GRACE_MS is handed over from there, said once (`say`), and the lane is read from
 * the board until the session brings rows again. Each row is handed over once, whichever way it came first; after a
 * restart those since the place come again.
 *
 * `compare`: the lane is read from the board as ever, and the session's rows are only compared with it, each difference
 * counted (session-compare.ts).
 */
import { execFile } from "node:child_process";
import { boards } from "./config.ts";
import type { BoardClient, LaneFollower, LaneHandlers, LaneRow, LaneStart } from "./client.ts";
import { INBOX_LANE, InboxClient } from "./inbox.ts";
import { Comparison, expected } from "./session-compare.ts";

export type SessionLane = { url: string; headersCommand: string; compare?: boolean };

/** The sessions this run hears its lanes through, by their host's origin; none when it isn't set, or isn't that. */
export function sessionLanes(env: NodeJS.ProcessEnv = process.env): Record<string, SessionLane> {
  try {
    const all = JSON.parse(env.BOARD_SESSION_LANES || "[]") as Partial<SessionLane>[];
    const whole = all.filter((l): l is SessionLane => typeof l?.url === "string" && URL.canParse(l.url) && typeof l.headersCommand === "string" && !!l.headersCommand);
    return Object.fromEntries(whole.map((l) => [new URL(l.url).origin, l]));
  } catch {
    return {};
  }
}

/** A file by its address on its host: its MCP server's path, the host's name before its id (as some links have it) left out. */
export const fileAt = (url: string): string => {
  const { pathname, hostname } = new URL(url);
  return pathname.replace(`/actor/${hostname}-`, "/actor/");
};

/** What every file open in a session says, as the session names it. */
const FILE_EVENT = "file.event";
/** Beside a lane's rows: the signed words of one, which the row has itself, and every row again (statewire/lane-events.ts). */
const NOT_ROWS = new Set(["owner.words", "lane"]);
/** Rows of different types come on streams of their own: held this long, they go on in the lane's order. */
const SETTLE_MS = 250;
/** How long the session has to bring a row the board already has. */
const GRACE_MS = 5_000;
/** How long a session has to answer as the lane first asks. */
const READY_MS = 15_000;
/** A session's headers are used this long before its command runs again. */
const HEADERS_MS = 60_000;
const RETRY_MAX_MS = 30_000;

/** One lane as a session brings it. */
class Feed {
  /** Brought, and not handed over yet. */
  #rows: LaneRow[] = [];
  /** Handed over, past `#checked`. */
  readonly #handed = new Set<number>();
  /** The last row the board itself showed: it and all before it are handed over. */
  #checked = -1;
  /** The session didn't bring a row it should have: the lane is read from the board, until a row comes again. */
  out = false;
  onRow: (() => void) | undefined;
  /** Compared only: each row goes here, and none is kept. */
  tap: ((row: LaneRow) => void) | undefined;
  /** Since when it is listened to: the session's earlier rows of it aren't expected. */
  readonly since = Date.now();
  push(row: LaneRow) {
    if (this.tap) return this.tap(row);
    this.out = false;
    if (!this.has(row.seq)) this.#rows.push(row);
    this.onRow?.();
  }
  /** Whether a row was brought or handed over. */
  has(seq: number): boolean {
    return seq <= this.#checked || this.#handed.has(seq) || this.#rows.some((r) => r.seq === seq);
  }
  /** Hands over what the session brought, and `shown` of the board's own, in the lane's order. */
  drain(handlers: LaneHandlers, shown: LaneRow[] = []) {
    const rows = [...this.#rows.splice(0), ...shown].sort((a, b) => a.seq - b.seq);
    for (const row of rows) {
      if (row.seq <= this.#checked || this.#handed.has(row.seq)) continue;
      this.#handed.add(row.seq);
      handlers.onEvent(row, this.#checked);
    }
    const last = shown.at(-1);
    if (!last || last.seq <= this.#checked) return;
    this.start(last.seq);
    handlers.onPlace?.(last.seq);
  }
  /** The lane's place, all up to which is handed over. */
  start(place: number) {
    this.#checked = place;
    for (const seq of this.#handed) if (seq <= place) this.#handed.delete(seq);
  }
}

const commandHeaders = (command: string) =>
  new Promise<Record<string, string>>((resolve, reject) =>
    execFile("/bin/sh", ["-c", command], { timeout: 20_000 }, (error, stdout) => {
      try {
        if (error) throw error;
        resolve(JSON.parse(stdout) as Record<string, string>);
      } catch {
        // Neither its output nor its words: they may hold the token.
        reject(new Error("the session's headers command failed"));
      }
    }),
  );

/** One session's `file.event` stream, for the lanes of the files open in it. */
class SessionStream {
  readonly #url: string;
  readonly #headers: () => Promise<Record<string, string>>;
  readonly #fetch: typeof fetch;
  readonly #feeds = new Map<string, Feed>();
  #cursor: string | undefined;
  #held: { at: number; headers: Promise<Record<string, string>> } | undefined;
  #waiting: (() => void)[] = [];
  /** Since when nothing it had to bring was lost: every row written after it is expected. None: it isn't connected yet. */
  since: number | undefined;
  constructor(url: string, headers: () => Promise<Record<string, string>>, fetcher: typeof fetch, signal: AbortSignal) {
    this.#url = url;
    this.#headers = headers;
    this.#fetch = fetcher;
    void this.#run(signal);
  }
  /** The rows of a file (fileAt). */
  feed(file: string): Feed {
    let feed = this.#feeds.get(file);
    if (!feed) this.#feeds.set(file, (feed = new Feed()));
    return feed;
  }
  /** Resolves true once it is connected, false after `ms` without. */
  ready(ms: number): Promise<boolean> {
    if (this.since !== undefined) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      this.#waiting.push(() => (clearTimeout(timer), resolve(true)));
    });
  }
  async #run(signal: AbortSignal) {
    for (let wait = 1_000; !signal.aborted; wait = Math.min(wait * 2, RETRY_MAX_MS)) {
      const began = Date.now();
      await this.#read(signal).catch(() => {});
      if (Date.now() - began > 60_000) wait = 1_000;
      await new Promise((r) => setTimeout(r, wait).unref());
    }
  }
  async #read(signal: AbortSignal) {
    if (!this.#held || Date.now() - this.#held.at > HEADERS_MS) {
      this.#held = { at: Date.now(), headers: this.#headers() };
      this.#held.headers.catch(() => (this.#held = undefined));
    }
    const res = await this.#fetch(this.#url, {
      method: "POST",
      signal,
      headers: { ...(await this.#held.headers), "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "events/stream", params: { name: FILE_EVENT, ...(this.#cursor && { cursor: this.#cursor }) } }),
    });
    if (!res.ok || !res.body || !(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
      if (res.status === 401) this.#held = undefined;
      await res.body?.cancel().catch(() => {});
      return;
    }
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, "\n");
      for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
        const data = buffer.slice(0, end).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        buffer = buffer.slice(end + 2);
        if (data) this.#message(data);
      }
    }
  }
  #message(text: string) {
    let m: { method?: string; params?: { cursor?: unknown; truncated?: unknown; data?: { event?: unknown; data?: unknown }; _meta?: { "alto/source"?: { aud?: unknown } } } };
    try {
      m = JSON.parse(text) as typeof m;
    } catch {
      return;
    }
    if (m.method === "notifications/events/active") {
      if (this.since === undefined || m.params?.truncated) this.since = Date.now();
      for (const done of this.#waiting.splice(0)) done();
    }
    if (typeof m.params?.cursor === "string") this.#cursor = m.params.cursor;
    if (m.method !== "notifications/events/event") return;
    const { event, data } = m.params?.data ?? {};
    // Its file by its address, never its alias alone: another file may be opened under that one later.
    const aud = m.params?._meta?.["alto/source"]?.aud;
    if (typeof aud !== "string" || !URL.canParse(aud) || new URL(aud).origin !== new URL(this.#url).origin) return;
    if (NOT_ROWS.has(event as string) || !Number.isSafeInteger((data as LaneRow | null)?.seq)) return;
    this.#feeds.get(fileAt(aud))?.push(data as LaneRow);
  }
}

export type SessionLaneOptions = {
  /** Tells the agent that a lane goes another way than set, and back. */
  say: (board: string, text: string) => void;
  signal: AbortSignal;
  fetch?: typeof fetch;
  headers?: (lane: SessionLane) => Promise<Record<string, string>>;
  /** Tests: the waits above. */
  graceMs?: number;
  readyMs?: number;
};

const prefixOf = (client: BoardClient) => (client instanceof InboxClient ? INBOX_LANE : Object.entries(boards()).find(([, e]) => e.url === client.entry.url)?.[0]);

/**
 * What the board has for the agent after `from`, read as a copy, and how its lane starts there. A pause ends it, so it
 * may be only the first of them: the next connection reads on from its last.
 */
async function fromBoard(client: BoardClient, from: number | "now", open: boolean, signal: AbortSignal): Promise<{ start: LaneStart; rows: LaneRow[] }> {
  const read = new AbortController();
  const stop = () => read.abort();
  signal.addEventListener("abort", stop, { once: true });
  let start: LaneStart | undefined;
  const rows: LaneRow[] = [];
  let timer = setTimeout(stop, READY_MS);
  const settle = (ms: number) => (clearTimeout(timer), (timer = setTimeout(stop, ms)));
  try {
    await client.follow(from, { onStart: (s) => ((start = s), settle(s.head <= s.seq ? 0 : 300)), onEvent: (e) => (rows.push(e), settle(150)) }, read.signal, undefined, { open, copy: true });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
  if (!start) throw new Error("the board didn't answer");
  return { start, rows };
}

/** What is on a host of `lanes` through its session; anything else as `before`, what followed the lanes until now. */
export function sessionLaneFollower(lanes: Record<string, SessionLane>, o: SessionLaneOptions, before?: LaneFollower): LaneFollower {
  const streams = new Map<string, SessionStream>();
  const comparisons = new Map<string, Comparison>();
  const { graceMs = GRACE_MS, readyMs = READY_MS } = o;
  const off = new Set<string>();
  return async (client, from, handlers, signal, open) => {
    const prefix = prefixOf(client);
    const lane = prefix !== undefined && URL.canParse(client.entry.url) ? lanes[new URL(client.entry.url).origin] : undefined;
    if (!lane) return before ? before(client, from, handlers, signal, open) : "unserved";
    let stream = streams.get(lane.url);
    if (!stream) streams.set(lane.url, (stream = new SessionStream(lane.url, () => (o.headers ?? ((l) => commandHeaders(l.headersCommand)))(lane), o.fetch ?? fetch, o.signal)));
    const feed = stream.feed(fileAt(`${client.entry.url.replace(/\/+$/, "")}/mcp`));
    const listening = stream;
    const since = () => (listening.since === undefined ? undefined : Math.max(listening.since, feed.since));
    if (lane.compare) {
      let compared = comparisons.get(prefix!);
      if (!compared) {
        const made = new Comparison(prefix!, since, o.signal);
        comparisons.set(prefix!, (compared = made));
        feed.tap = (row) => made.brought(row);
      }
      const { onStart, onEvent } = handlers;
      const both: LaneHandlers = {
        onStart: (s) => (compared.starts(typeof from === "number" ? from : s.seq), onStart?.(s)),
        onEvent: (row, place) => (compared.shown(row), onEvent(row, place)),
        ...(handlers.onPlace && { onPlace: handlers.onPlace }),
      };
      if (before && (await before(client, from, both, signal, open)) !== "unserved") return;
      return client.follow(from, both, signal, undefined, { open, direct: true });
    }
    if (typeof from === "number") feed.start(from);
    let started = false;
    const onStart = (start: LaneStart) => {
      if (from === "now" && !started) feed.start(start.seq);
      started = true;
      handlers.onStart?.(start);
    };
    /** From the board itself, counting as hearing; each row still once. */
    const direct = (at: number | "now", why: string) => {
      if (!off.has(prefix!)) {
        off.add(prefix!);
        o.say(prefix!, `${prefix}: your agent session ${why}, so this board's events come from the board itself for now. Nothing is lost. If it stays so, the session may have lost its name there (Connect an agent, Alto sessions).`);
      }
      return client.follow(at, { onStart, onEvent: (row) => feed.drain(handlers, [row]) }, signal, undefined, { open: open && !started, direct: true });
    };
    if (!(await stream.ready(readyMs))) return direct(from, "doesn't answer");
    if (feed.out) return direct(from, "missed an event");
    const { start, rows } = await fromBoard(client, from, open, signal);
    if (signal.aborted) return;
    onStart(start);
    // Those from before the session was listening come from the board; the session is to bring the others.
    const due = () => rows.some((row) => !feed.has(row.seq) && expected(row, since()));
    for (const until = Date.now() + graceMs; due() && Date.now() < until && !signal.aborted; ) await new Promise((r) => setTimeout(r, 50));
    const missed = due();
    feed.drain(handlers, rows);
    if (signal.aborted) return;
    if (missed) {
      feed.out = true;
      return direct(rows.at(-1)!.seq, "missed an event");
    }
    if (off.delete(prefix!)) o.say(prefix!, `${prefix}: this board's events come through your agent session again.`);
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const hand = () => ((timer = undefined), feed.drain(handlers));
      feed.onRow = () => void (timer ??= setTimeout(hand, SETTLE_MS));
      hand();
      const end = () => {
        clearTimeout(timer);
        feed.onRow = undefined;
        feed.drain(handlers);
        resolve();
      };
      if (signal.aborted) end();
      else signal.addEventListener("abort", end, { once: true });
    });
  };
}
