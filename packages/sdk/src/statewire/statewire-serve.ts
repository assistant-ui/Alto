// What statewireFile (statewire.ts) serves a file's Statewire host with, apart from who may attach: the pages' command
// numbers in the file's SQLite, and a WebSocket's answer. No export of the package: the Board, which signs its people
// and agents in by its own rules, takes this module at a commit of Alto (its scripts/sync-alto-sdk.mjs).
import { upgradeOf, type StatewireHost } from "statewire/host";

/** The part of a LiveWorker's SQLite (ctx.storage.sql) that statewireFile and fileEvents use. */
export interface Sql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

/** Cloudflare Workers server WebSocket (WebSocketPair[1]), typed without pulling in @cloudflare/workers-types. */
interface CfServerSocket {
  accept(): void;
  send(data: string): void;
  /** Bytes given to send() that haven't gone out yet. */
  readonly bufferedAmount: number;
  close(code?: number, reason?: string): void;
  addEventListener(type: "message", fn: (ev: { data: unknown }) => void): void;
  addEventListener(type: "close", fn: (ev?: unknown) => void): void;
}

/** env.alto.acceptWebSocket, where the host has it: the runtime then counts each message's computing for itself. */
export type AcceptSocket = (ws: CfServerSocket, handlers: { message(data: unknown): void; close(code: number, reason: string): void }) => void;

/**
 * Before the attach's first frame where the page sent it with the dial (statewire-socket.ts firstWithDial): Statewire gets
 * it as the socket is accepted, by the same way as one that comes on the socket, so who may attach is checked before
 * anything is answered, as ever.
 */
const FIRST = "statewire.first.";
/** The longest such subprotocol: 2,000 bytes as base64url, with FIRST before them. */
const FIRST_MOST = 2684;

/**
 * A Statewire handler's answer as a LiveWorker gives it: an attach over a WebSocket completed, any other as it came.
 */
export function withSocket(res: Response, request?: Request, accept?: AcceptSocket): Response {
  const up = upgradeOf(res);
  if (!up) return res;
  const Pair = (globalThis as unknown as { WebSocketPair?: new () => Record<0 | 1, CfServerSocket> }).WebSocketPair;
  // On Node there is none: app:stub completes this answer itself (statewire/node), and a host that takes no sockets
  // refuses the handshake, so the page goes over HTTP (statewire-socket.ts).
  if (!Pair) return res;
  const pair = new Pair();
  const client = pair[0];
  const server = pair[1];
  let onMessage: ((ev: { data: unknown }) => void) | null = null;
  let onClose: ((ev?: unknown) => void) | null = null;
  // The attach's first frame, where the page sent it with the dial: it is taken now, and not again when it comes on the socket.
  const given = (request?.headers.get("sec-websocket-protocol") ?? "").split(",").map((p) => p.trim()).find((p) => p.startsWith(FIRST));
  let early: string | undefined;
  try {
    const frame = given && given.length <= FIRST_MOST ? new TextDecoder().decode(Uint8Array.from(atob(given.slice(FIRST.length).replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0))) : undefined;
    // One that sends a command is the socket's to carry, as the page's half has it.
    if (frame && (JSON.parse(frame) as { cmd?: unknown }).cmd === undefined) early = frame;
  } catch {
    // Not read: it comes on the socket. So too a page's try of the length alone, which is no frame (statewire-socket.ts untilSocket).
  }
  const message = (data: unknown) => {
    const again = early !== undefined && data === early;
    early = undefined;
    if (!again) onMessage?.({ data });
  };
  if (accept) accept(server, { message, close: (code, reason) => onClose?.({ code, reason }) });
  else {
    server.accept();
    server.addEventListener("message", (ev) => message(ev.data));
    server.addEventListener("close", (ev) => onClose?.(ev));
  }
  up.attach({
    send: (data) => server.send(data),
    // By this Statewire lets a page go that is far behind.
    get bufferedAmount() {
      return server.bufferedAmount;
    },
    close: (code, reason) => {
      try {
        if (code === undefined) server.close();
        else server.close(code, reason);
      } catch {
        // Closed already.
      }
    },
    get onmessage() {
      return onMessage;
    },
    set onmessage(fn) {
      onMessage = fn;
    },
    get onclose() {
      return onClose;
    },
    set onclose(fn) {
      onClose = fn;
    },
  });
  // Set by up.attach, through the setter above.
  if (early !== undefined) (onMessage as ((ev: { data: unknown }) => void) | null)?.({ data: early });
  return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": up.protocol } } as ResponseInit);
}

/** What one person may have waiting in parts at a file, in bytes: Statewire's own limit for a frame (MAX_FRAME_BODY_BYTES). */
const PARTS_MOST = 8 * 1024 * 1024;
/** The parts before the last one that a frame can have, each a request's 1 MB. */
const PARTS_COUNT = 8;
/** Frames in parts at once: of one person (a page has one at a time), and of everybody, who together have 4 * PARTS_MOST at most. */
const FRAMES_EACH = 4;
const FRAMES_ALL = 32;
/** A frame's last part comes within this of its first, or not at all: Statewire's page gives a frame 30 s. */
const PARTS_MS = 35_000;

/**
 * A page's frame that one request can't carry, put together from its parts (statewire-socket.ts inParts): `keep` takes
 * one, `whole` gives the request with the last one the body of them all, and `sweep`, called at every request, drops
 * those whose last one is late. They are found by the person who sent them and their page's id, so nobody adds to
 * another's, and a page's next try takes the place of the one before. In memory alone: where a part is gone (the
 * LiveWorker restarted) the page is told to attach again, and sends the whole frame anew.
 */
export function frameParts() {
  interface Frame {
    user: string;
    attempt: number;
    at: number;
    parts: Map<number, Uint8Array>;
  }
  const frames = new Map<string, Frame>();
  const bytesOf = (of: Frame[]) => of.reduce((sum, frame) => [...frame.parts.values()].reduce((bytes, part) => bytes + part.byteLength, sum), 0);
  const refuse = (error: string, message: string, status: number) => Response.json({ error, message }, { status });
  /** What the request says of its part: `n` is its place, or how many came before the last. */
  const read = (user: string, url: URL, name: "n" | "parts") => {
    const [page = "", attempt = "", n = ""] = ["page", "try", name].map((key) => url.searchParams.get(key) ?? "");
    return /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(page) && /^\d{1,9}$/.test(attempt) && /^\d$/.test(n) && Number(n) <= PARTS_COUNT ? { key: JSON.stringify([user, page]), attempt: Number(attempt), n: Number(n) } : undefined;
  };
  return {
    sweep() {
      for (const [key, frame] of frames) if (Date.now() - frame.at > PARTS_MS) frames.delete(key);
    },
    async keep(user: string, url: URL, request: Request): Promise<Response> {
      const said = read(user, url, "n");
      const part = new Uint8Array(await request.arrayBuffer());
      if (!said || said.n >= PARTS_COUNT || !part.byteLength) return refuse("bad-part", "This is no part of a change.", 400);
      const { key, attempt, n } = said;
      const before = frames.get(key);
      if (before && before.attempt > attempt) return refuse("parts-gone", "The page has sent this change again since.", 503);
      // What this one would join, without the try it takes the place of.
      const rest = [...frames.values()].filter((frame) => frame !== before);
      const theirs = rest.filter((frame) => frame.user === user);
      const frame = before?.attempt === attempt ? before : { user, attempt, at: Date.now(), parts: new Map<number, Uint8Array>() };
      const size = bytesOf([frame]) + part.byteLength;
      if (size > PARTS_MOST) return refuse("too-big", "A change is at most 8 MB.", 413);
      if (theirs.length >= FRAMES_EACH || rest.length >= FRAMES_ALL || bytesOf(theirs) + size > PARTS_MOST || bytesOf(rest) + size > 4 * PARTS_MOST) return refuse("busy", "Other large changes are on their way. Try again.", 503);
      frame.parts.set(n, part);
      frames.set(key, frame);
      return Response.json({});
    },
    async whole(user: string, url: URL, request: Request): Promise<Request | Response> {
      const said = read(user, url, "parts");
      const end = new Uint8Array(await request.arrayBuffer());
      if (!said) return refuse("bad-part", "This is no part of a change.", 400);
      const frame = frames.get(said.key);
      const parts = frame?.attempt === said.attempt ? Array.from({ length: said.n }, (_, n) => frame.parts.get(n)) : [undefined];
      if (frame?.attempt === said.attempt) frames.delete(said.key);
      if (parts.includes(undefined)) return refuse("parts-gone", "Part of this change didn't arrive. Try again.", 503);
      const headers = new Headers(request.headers);
      headers.delete("content-length");
      return new Request(request.url, { method: "POST", headers, body: new Blob([...(parts as Uint8Array<ArrayBuffer>[]), end]) });
    },
  };
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Statewire's client store, in the file's SQLite: each page's (client id's) last admitted command number per lane, so a
 * command the page sends again after the LiveWorker restarted (its result was lost) answers `expired` instead of running
 * twice. The save is synchronous and statewire runs the command right after it, in the same turn, so the LiveWorker's
 * implicit transaction keeps the number and the command's own writes together: neither is kept without the other. So
 * every command writes a row, whatever it does: what comes many times a second (a cursor) goes on an ephemeral
 * subprotocol instead, which keeps nothing (Canvas's presence, apps/canvas/backend/src/host.ts). A page attaching
 * again with nothing new writes none, at most once a day. Rows idle past CLIENT_IDLE_MS are pruned.
 */
export function fileClients(sql: Sql): NonNullable<StatewireHost.Options["clients"]> {
  const all = (query: string, ...bindings: unknown[]) => sql.exec(query, ...bindings).toArray();
  all("CREATE TABLE IF NOT EXISTS statewire_clients (id TEXT PRIMARY KEY, touched INTEGER NOT NULL, lanes TEXT NOT NULL, principal TEXT)");
  return {
    load: (id) => {
      const [r] = all("SELECT touched, lanes, principal FROM statewire_clients WHERE id = ?", id);
      if (!r) return null;
      return { id, touched: Number(r.touched), lanes: JSON.parse(String(r.lanes)) as Record<string, number>, principal: r.principal === null ? undefined : String(r.principal) };
    },
    save: (records) => {
      for (const r of records) {
        all(
          `INSERT INTO statewire_clients (id, touched, lanes, principal) VALUES (?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET touched = excluded.touched, lanes = excluded.lanes, principal = excluded.principal
           WHERE lanes <> excluded.lanes OR principal IS NOT excluded.principal OR touched < excluded.touched - ${DAY_MS}`,
          r.id, r.touched, JSON.stringify(r.lanes), r.principal ?? null,
        );
      }
    },
    prune: (before) => void all("DELETE FROM statewire_clients WHERE touched < ?", before),
  };
}
