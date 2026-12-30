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

/**
 * How much may wait for a page that takes its updates slower than they come, in bytes, besides as much as the state it
 * started with: until then, reading on is less than starting over, and a large file still opens on a slow line.
 */
const MAX_WAITING = 4 * 1024 * 1024;
/**
 * Before the attach's first frame where the page sent it with the dial (statewire-socket.ts firstWithDial): Statewire gets
 * it as the socket is accepted, by the same way as one that comes on the socket, so who may attach is checked before
 * anything is answered, as ever.
 */
const FIRST = "statewire.first.";
/** The longest such subprotocol: 2,000 bytes as base64url, with FIRST before them. */
const FIRST_MOST = 2684;
/** What a page too far behind is told last: to attach again. */
const FELL_BEHIND = JSON.stringify({ fin: { reason: "reconnect", code: "client-fell-behind" } });
/** How long such a page may take nothing in before its socket is closed from here: a large message counts once it is through. */
const STILL_MS = 120_000;

/**
 * A Statewire handler's answer as a LiveWorker gives it: an attach over a WebSocket completed, any other as it came.
 * A page that is too far behind (MAX_WAITING) hears nothing more but that it is to attach again, and gets the state as it
 * is by then. It reads that after all that waits for it, so until it closes the socket itself its commands are still
 * taken, and the new attach has the newest 256 answers. Statewire has the same limit, but takes no more commands once it is
 * reached: an edit would be lost with a tab closed meanwhile. So it hears only that something waits, for which it keeps
 * the answers longer than its 30 s, and not how much.
 */
export function withSocket(res: Response, request?: Request): Response {
  const up = upgradeOf(res);
  if (!up) return res;
  const Pair = (globalThis as unknown as { WebSocketPair?: new () => Record<0 | 1, CfServerSocket> }).WebSocketPair;
  // On Node there is none: app:stub completes this answer itself (statewire/node), and a host that takes no sockets
  // refuses the handshake, so the page goes over HTTP (statewire-socket.ts).
  if (!Pair) return res;
  const pair = new Pair();
  const client = pair[0];
  const server = pair[1];
  server.accept();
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
  server.addEventListener("message", (ev) => {
    const again = early !== undefined && ev.data === early;
    early = undefined;
    if (!again) onMessage?.({ data: ev.data });
  });
  let still: ReturnType<typeof setInterval> | undefined;
  server.addEventListener("close", (ev) => {
    clearInterval(still);
    onClose?.(ev);
  });
  // The size of the first message, the whole state, and of all so far.
  let first = 0;
  let sent = 0;
  up.attach({
    send: (data) => {
      if (still) return;
      const waiting = server.bufferedAmount;
      const updates = sent - waiting < first ? waiting - first : waiting;
      if (updates > MAX_WAITING + first) {
        server.send(FELL_BEHIND);
        let left = Infinity;
        still = setInterval(() => {
          if (server.bufferedAmount < left) return void (left = server.bufferedAmount);
          clearInterval(still);
          // Statewire closes the socket then.
          onClose?.();
        }, STILL_MS);
        return;
      }
      server.send(data);
      sent += server.bufferedAmount - waiting;
      first ||= sent;
    },
    get bufferedAmount() {
      return server.bufferedAmount > 0 ? 1 : 0;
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
