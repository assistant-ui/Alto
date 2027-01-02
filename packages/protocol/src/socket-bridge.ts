// A page's Statewire WebSocket on a host whose files answer plain HTTP (altod, and hosts on the kit): the socket ends at
// the host, which sends what comes on it to the file's own /sw/stream and /sw/frames, as a page over HTTP would, and
// what the stream brings goes out on the socket. So a file of any build takes one, and each request is let in by the
// same checks as ever.
import { ROLE_CAP_HEADER, ROLE_CAP_PARAM, isPlatformHeader, isProxyHeader } from "./cloud-headers.ts";
import { inParts, tries } from "./frame-parts.ts";
import { PACKET_SIZE, announcement } from "./packet-size.ts";
import { SAYS_WHY_PARAM, refusalOf } from "./socket-refusal.ts";
import { textUpTo } from "./text-up-to.ts";

/** An open WebSocket, as `ws` and Pinboard hand one over. */
export interface PageSocket {
  send(data: string): void;
  /** Sends one piece of a text message, the last with `fin`, without a copy of it. Where there is none, a message goes whole. */
  sendPart?(bytes: Uint8Array, fin: boolean): void;
  close(code?: number, reason?: string): void;
  /** Bytes given to send() that haven't gone out yet: what a page that takes nothing makes the host hold. */
  readonly bufferedAmount: number;
  /** Ends it at once, without waiting for the other side. */
  terminate?(): void;
}

/** The page's first frame comes within this (Statewire's protocol: "send it within 5 seconds"). */
const FIRST_MS = 5_000;
/** A page pings every 10 s, a hidden one once a minute: silent for this long, it is gone. */
const SILENT_MS = 150_000;
/** So much may wait for the page to take it before more of the file's stream is read. */
const AHEAD = 1024 * 1024;
/** So much may wait for the file to take it: two of Statewire's largest frames. */
const WAITING = 16 * 1024 * 1024;

/** The longest event and answer held whole: the app writes both. A file's whole state is one event. */
const MOST_EVENT = 32 * 1024 * 1024;
const MOST_ANSWER = 64 * 1024;
/** What a page's frames may say in headers, all together. */
const MOST_HEADERS = 16 * 1024;

/**
 * What all the sockets of this host hold at once, in bytes: events, frames that wait, and what pages haven't taken. One app's
 * page and its file write all of it, and every other app's files are on the same host. A page that finds no room waits its
 * turn. One that is being served is ended as it sends a frame, where waiting frames fill the limit, or all that is held fills
 * it and an event more. At most one event (MOST_EVENT) goes over each limit, where waiting frames and what pages haven't taken
 * fill it alone, and beside it each socket has one piece of an event that is no larger.
 */
const MOST_HELD = 256 * 1024 * 1024;
const MOST_OF_APP = 64 * 1024 * 1024;
/** The sockets of one file. */
const MOST_SOCKETS = 100;
/**
 * Others may wait for what a socket holds, and its pings say only that the page is there. So a socket ends (1013, and its
 * page goes to the end of the line) where no piece came from the file, or none was taken by the page, for this long. At
 * 200 kbit/s, the slowest line that Statewire's page waits for, 1.5 MB go by meanwhile: more than lies between the two in
 * buffers, which give room in jumps. And one event has EVENT_MS in all, as the page waits no longer for one. A socket without
 * sendPart has that alone, as a message sent whole shows nothing of how far it has come.
 */
const STALLED_MS = 60_000;
const EVENT_MS = 8 * 60_000;
/** How long a socket that was closed may take to be gone. */
const GONE_MS = 5_000;
/**
 * An event is held in pieces of this size. A file's first event ends with what is its page's own and begins with the state,
 * which is the same for every page that opens the file meanwhile: those pages share its pieces.
 */
const PIECE = 128 * 1024;
interface Piece {
  bytes: Uint8Array;
  users: number;
}
/** By app and file: its sockets, the pieces they share, and whether an event of it was larger than one piece. */
const byFile = new Map<string, { sockets: number; large: boolean; pieces: Map<number, Set<Piece>> }>();
/** What is held against `limit`, and whether one more event has room. */
function budget(limit: number) {
  return {
    held: 0,
    frames: 0,
    unsent: 0,
    sockets: 0,
    // Where no event is held, and only waiting frames and what pages haven't taken fill the budget, one has room all the same.
    room() { return this.held + MOST_EVENT <= limit || (this.held === this.frames + this.unsent && this.held <= limit); },
    fits(more: number) { return this.frames + more <= limit && this.held + more <= limit + MOST_EVENT; },
  };
}
const host = budget(MOST_HELD);
const byApp = new Map<string, ReturnType<typeof budget>>();
/** The pages that wait for their turn, in the order they came; each tries again as soon as something is given back. */
const line = new Set<() => void>();

/** Whom a socket is counted for, by the host's own names, never the page's word: the app its token is for, and the file. */
export interface Counted {
  app: string;
  file: string;
}

/** One socket's part of that: what it holds of the event that it reads or sends, and its place in the line. */
function share({ app, file }: Counted) {
  const owner = byApp.get(app) ?? budget(MOST_OF_APP);
  byApp.set(app, owner);
  owner.sockets++;
  const key = JSON.stringify([app, file]);
  const pool = byFile.get(key) ?? { sockets: 0, large: false, pieces: new Map<number, Set<Piece>>() };
  byFile.set(key, pool);
  const parts: Piece[] = [];
  const kinds = { frames: 0, unsent: 0 };
  let over = false;
  let reserved = 0;
  let wake: (() => void) | undefined;
  const add = (more: number) => {
    host.held += more;
    owner.held += more;
    if (more < 0) for (const next of line) next();
  };
  const set = (kind: keyof typeof kinds, bytes: number) => {
    if (over) return true;
    const more = bytes - kinds[kind];
    if (more > 0 && kind === "frames" && (!host.fits(more) || !owner.fits(more))) return false;
    kinds[kind] = bytes;
    host[kind] += more;
    owner[kind] += more;
    add(more);
    return true;
  };
  const finish = () => {
    const left = reserved;
    reserved = 0;
    add(-left);
  };
  const release = () => {
    let freed = 0;
    parts.forEach((part, i) => {
      if (--part.users) return;
      const at = pool.pieces.get(i)!;
      at.delete(part);
      if (!at.size) pool.pieces.delete(i);
      freed += part.bytes.length;
    });
    parts.length = 0;
    add(-freed);
    finish();
  };
  return {
    room: ++pool.sockets <= MOST_SOCKETS,
    set,
    parts,
    release,
    finish,
    /** Whether the file is known to send large events, which wait for a turn before they are asked for. */
    large: () => pool.large,
    /** Waits until a whole event has room, so that no two that are half read can wait for each other. */
    turn: () => (pool.large = true, reserved) ? undefined : new Promise<void>((go) => {
      wake = () => {
        if (!host.room() || !owner.room()) return;
        reserved = MOST_EVENT;
        add(reserved);
        const queued = line.delete(wake!);
        wake = undefined;
        // Immediately readable streams can otherwise run every queued page in one turn.
        if (queued) setTimeout(go, 0);
        else go();
      };
      wake();
      if (wake) line.add(wake);
    }),
    /** Takes the event's next piece. False: another page holds the same one already, and `bytes` may be used again. */
    keep(bytes: Uint8Array) {
      const i = parts.length;
      let at = pool.pieces.get(i);
      if (!at) pool.pieces.set(i, at = new Set());
      outer: for (const part of at) {
        if (part.bytes.length !== bytes.length) continue;
        for (let j = 0; j < bytes.length; j++) if (part.bytes[j] !== bytes[j]) continue outer;
        part.users++;
        parts.push(part);
        return false;
      }
      // A small event comes without a turn: one piece at most, and it is counted here.
      if (reserved) reserved -= bytes.length;
      else add(bytes.length);
      const part = { bytes, users: 1 };
      at.add(part);
      parts.push(part);
      return true;
    },
    stop() {
      if (wake) line.delete(wake);
      release();
    },
    end() {
      if (over) return;
      set("frames", 0);
      set("unsent", 0);
      over = true;
      if (!--owner.sockets) byApp.delete(app);
      if (!--pool.sockets) byFile.delete(key);
    },
  };
}

/** What an address says of the page's build and role, as a browser's dial can send no headers, and the header each is on a request. */
const AS_HEADERS = { alto_v: "x-alto-client-version", alto_b: "x-alto-client-build", alto_h: "x-alto-client-hash", [ROLE_CAP_PARAM]: ROLE_CAP_HEADER };
/** What a frame may not say for itself: the handshake's word, and HTTP's own. */
const OWN = /^(?:authorization|cookie|dpop|host|origin|referer|user-agent|connection|upgrade|keep-alive|te|trailer|transfer-encoding|expect|accept.*|content-.*|sec-.*|proxy-.*|access-control-.*|statewire-(?:client-id|lease))$/i;

/** A page's socket to a file's Statewire, as its address ends. */
export const isStatewireDial = (request: Request): boolean =>
  request.method === "GET" &&
  request.headers.get("upgrade")?.toLowerCase() === "websocket" &&
  new URL(request.url).pathname.endsWith("/sw/ws") &&
  (request.headers.get("sec-websocket-protocol") ?? "").split(",").some((p) => p.trim() === "statewire.v1");

/** A page on HTTP probes a fresh socket with "{}". Statewire refuses it without attaching anyone. */
function refuseProbe(say: (packet: string) => void, close: (code: number, reason: string) => void) {
  say(JSON.stringify({ fin: { reason: "unauthorized", message: "unauthorized", status: 401 } }));
  close(1008, "unauthorized");
}

/** The handshake as the requests it stands for: their address, up to /sw, and their headers. `token`: the one it carried as a subprotocol. */
function requestsOf(dial: Request, token: string | undefined) {
  const url = new URL(dial.url);
  const headers = new Headers(dial.headers);
  for (const name of [...headers.keys()]) if (/^(?:upgrade|connection|sec-websocket-.*)$/i.test(name)) headers.delete(name);
  if (token !== undefined) headers.set("authorization", `Bearer ${token}`);
  headers.set("content-type", "application/json");
  headers.set("statewire-client-id", url.searchParams.get("client") ?? "");
  for (const [param, header] of Object.entries(AS_HEADERS)) {
    const said = url.searchParams.get(param);
    if (said !== null) headers.set(header, said);
    url.searchParams.delete(param);
  }
  url.searchParams.delete("client");
  url.searchParams.delete(SAYS_WHY_PARAM);
  const base = url.pathname.slice(0, -"/ws".length);
  return (sub: string, own: Record<string, string>, init: RequestInit) => {
    const [path, query] = sub.split("?");
    const to = new URL(url);
    to.pathname = base + path!.slice("/sw".length);
    for (const [name, value] of new URLSearchParams(query)) to.searchParams.set(name, value);
    const all = new Headers(headers);
    for (const [name, value] of Object.entries(own)) if (!OWN.test(name) && !isPlatformHeader(name) && !isProxyHeader(name)) all.set(name, value);
    return new Request(to, { ...init, headers: all });
  };
}

/**
 * Server-sent events: cuts their data into pieces, each at the same place for every page however the stream came, and hands
 * them to `keep`. Each call takes a chunk from `from` on up to an event's end and answers where the next one starts and how
 * long the data was (undefined: a comment, Statewire's ping); nothing where the event goes on.
 */
function events(keep: (bytes: Uint8Array) => boolean) {
  const prefix = [100, 97, 116, 97, 58]; // data:
  let field = 0, raw = 0, size = 0;
  let data = false;
  let piece = new Uint8Array(0);
  let used = 0;
  const append = (bytes: Uint8Array, last = false) => {
    size += bytes.length;
    for (let i = 0; i < bytes.length;) {
      if (!piece.length) piece = new Uint8Array(last ? Math.min(PIECE, bytes.length - i) : PIECE);
      const n = Math.min(bytes.length - i, PIECE - used);
      piece.set(bytes.subarray(i, i + n), used);
      used += n;
      i += n;
      if (used === piece.length) {
        // Reuse the scratch space when another page already holds these bytes.
        if (keep(piece)) piece = new Uint8Array(0);
        used = 0;
      }
    }
  };
  return (chunk: Uint8Array, from: number) => {
    while (from < chunk.length) {
      const lf = chunk.indexOf(10, from);
      const end = lf < 0 ? chunk.length : lf;
      if ((raw += end - from + Number(lf >= 0)) > MOST_EVENT) throw new Error("an event that doesn't end");
      if (!field && from === lf) {
        if (used) keep(piece.slice(0, used));
        piece = new Uint8Array(0);
        const packet = { next: lf + 1, size: data ? size : undefined };
        used = size = raw = 0;
        data = false;
        return packet;
      }
      while (from < end && field >= 0 && field < prefix.length) {
        if (chunk[from++] !== prefix[field++]) field = -1;
        else if (field === prefix.length) {
          if (data) append(Uint8Array.of(10));
          data = true;
        }
      }
      if (field >= prefix.length && from < end) {
        if (field === prefix.length && chunk[from] === 32) from++;
        field = prefix.length + 1;
        append(chunk.subarray(from, end), lf >= 0 && chunk[lf + 1] === 10);
      }
      if (lf < 0) return;
      field = 0;
      from = lf + 1;
    }
  };
}

/**
 * Serves `socket`, which the page opened with `dial`, from the file's HTTP answers: `send` makes a request as the host's
 * own door takes one, with all its checks. Gives back what the socket's messages and its end go to: the host calls
 * `closed` once the socket is gone, whoever closed it, as what it holds counts until then.
 */
export function bridgeSocket(socket: PageSocket, dial: Request, token: string | undefined, counted: Counted, send: (request: Request) => Promise<Response>): { message(data: unknown): void; closed(): void } {
  const requests = requestsOf(dial, token);
  const gone = new AbortController();
  const mine = share(counted);
  /** The attach's headers, and what later frames changed of them. */
  let own: Record<string, string> = {};
  let lease: string | undefined;
  let waiting = 0;
  /** Answers to the page's frames that wait for the end of the event that is going out, and their bytes. */
  const answers: string[] = [];
  let owed = 0;
  /** Counts both, as the host holds them: two bytes a letter at most. */
  const count = () => mine.set("frames", (waiting + owed) * 2);
  /** The page has sent its first frame. */
  let said = false;
  const parts = tries();
  let work = Promise.resolve();
  /** Bytes given to the socket in all. */
  let given = 0;
  /** When the event began that is asked for, read or sent now; its timer, set anew with each piece. */
  let began: number | undefined;
  let stalled: ReturnType<typeof setTimeout> | undefined;
  const moves = (most = STALLED_MS) => {
    clearTimeout(stalled);
    began ??= Date.now();
    stalled = setTimeout(() => close(1013, "try again"), Math.min(most, began + EVENT_MS - Date.now()));
  };
  const rests = () => {
    clearTimeout(stalled);
    began = undefined;
  };
  const stop = () => {
    clearTimeout(timer);
    rests();
    gone.abort();
    // Read on no more, so it holds none of the event that hadn't ended.
    mine.stop();
  };
  const close = (code: number, reason: string) => {
    if (gone.signal.aborted) return;
    stop();
    mine.set("unsent", socket.bufferedAmount);
    socket.close(code, reason);
    hard = setTimeout(() => socket.terminate?.(), GONE_MS);
  };
  let hard: ReturnType<typeof setTimeout> | undefined;
  let timer = setTimeout(() => close(1008, "no frame"), FIRST_MS);
  let sending: Promise<void> | undefined;
  let pong = false;
  let invalid = false;
  let watching = false;
  /** `bytes`: how long it is, where that is known. */
  const say = (packet: string, bytes = new TextEncoder().encode(packet).length) => {
    if (gone.signal.aborted) return;
    socket.send(packet);
    given += bytes;
    mine.set("unsent", socket.bufferedAmount);
  };
  const refuse = async (res: Response) => {
    const { packet, close: code } = await refusalOf(res);
    while (sending) await sending;
    say(packet);
    close(code, "refused");
  };
  const ask = (sub: "/sw/stream" | "/sw/frames", frame: object) => {
    const go = (to: string, init: RequestInit) => {
      const request = requests(to, own, { ...init, signal: gone.signal });
      if (lease !== undefined) request.headers.set("statewire-lease", lease);
      return send(request);
    };
    if (sub === "/sw/stream" && !Object.keys(frame).length) return go(sub, { method: "GET" });
    return inParts(sub, JSON.stringify(frame), parts, (to, body) => go(to, { method: "POST", body }));
  };
  /** Bytes that have gone out, whoever sent them: what waits says nothing while more is added. */
  const out = () => given - socket.bufferedAmount;
  const drain = async (ahead: number) => {
    let left = out();
    let taken = Date.now();
    while (socket.bufferedAmount > ahead && !gone.signal.aborted) {
      await new Promise((go) => setTimeout(go, 10));
      if (out() - left >= PIECE) {
        left = out();
        taken = Date.now();
        if (began !== undefined) moves();
      } else if (Date.now() - taken > (socket.sendPart ? STALLED_MS : EVENT_MS)) close(1013, "try again");
    }
    gone.signal.throwIfAborted();
    if (began !== undefined) moves();
  };
  /** Counts what the page hasn't taken until it has, without holding up what it sends. */
  const watch = () => {
    if (watching || !socket.bufferedAmount) return;
    watching = true;
    void drain(0).then(() => {
      watching = false;
      mine.set("unsent", socket.bufferedAmount);
      watch();
    }, () => {});
  };
  const answer = () => {
    for (const text of answers.splice(0)) say(text);
    owed = 0;
    count();
    watch();
  };
  const packet = async (size: number | undefined, sizes: boolean) => {
    if (size === undefined) return say("{}");
    const notice = sizes && announcement(size);
    if (notice) say(notice);
    if (socket.sendPart && size) {
      for (const [i, part] of mine.parts.entries()) {
        if (i) await drain(PIECE / 8);
        socket.sendPart(part.bytes, i === mine.parts.length - 1);
        given += part.bytes.length;
      }
    } else {
      // The shell's in-page socket takes strings only.
      moves(EVENT_MS);
      const decoder = new TextDecoder();
      say(mine.parts.map(({ bytes }) => decoder.decode(bytes, { stream: true })).join("") + decoder.decode(), size);
    }
  };
  const read = async (body: ReadableStream<Uint8Array>, sizes: boolean) => {
    const reader = body.getReader();
    const left = () => void reader.cancel().catch(() => {});
    gone.signal.addEventListener("abort", left, { once: true });
    const take = events((bytes) => {
      moves();
      return mine.keep(bytes);
    });
    /** Bytes of the event that hasn't ended. */
    let begun = 0;
    for (;;) {
      if (gone.signal.aborted) return left();
      let { done, value } = await reader.read();
      if (done || gone.signal.aborted) return;
      let from = 0;
      while (value && from < value.length) {
        // Only an event larger than a piece takes a turn: small changes never wait for other pages' large states.
        begun += value.length - from;
        const turn = begun > PIECE ? mine.turn() : undefined;
        if (turn) {
          rests();
          await turn;
          gone.signal.throwIfAborted();
          moves();
        }
        const event = take(value, from);
        if (!event) break;
        begun = 0;
        from = event.next;
        if (from === value.length) value = undefined;
        else if (from >= PIECE && from > value.length / 2) {
          // A trailing change must not pin the whole state while it goes out.
          value = new Uint8Array(value.subarray(from));
          from = 0;
        }
        mine.finish();
        sending = packet(event.size, sizes);
        await sending;
        sending = undefined;
        if (pong) say("{}");
        pong = false;
        if (answers.length) answer();
        await drain(socket.sendPart && mine.parts.length > 1 ? 0 : AHEAD);
        mine.set("unsent", socket.bufferedAmount);
        mine.release();
        rests();
      }
    }
  };
  const attach = async (frame: object) => {
    const sizes = own[PACKET_SIZE] === "1";
    if (mine.large()) await mine.turn();
    gone.signal.throwIfAborted();
    // Until its first event has gone out: the page's pings are answered meanwhile, so it doesn't give up by itself.
    moves();
    const res = await ask("/sw/stream", frame);
    if (!res.ok || !res.body) return refuse(res);
    lease = res.headers.get("statewire-lease") ?? "";
    // The answer's end is the socket's: the page dials again.
    read(res.body, sizes).then(() => close(1000, "ended"), () => close(1011, "cut"));
  };
  const change = async (frame: object) => {
    const res = await ask("/sw/frames", frame);
    // Accepted, or refused for now with what the page needs to send it again: either way in its `syn`.
    if (res.ok || res.status === 409 || res.status === 429) {
      const text = await textUpTo(res, MOST_ANSWER, gone.signal);
      if (text === undefined) throw new Error("no answer of Statewire's");
      let syn: unknown;
      try {
        syn = (JSON.parse(text) as { syn?: unknown } | null)?.syn;
      } catch {
        syn = undefined;
      }
      if (typeof syn === "object" && syn !== null) {
        // Nothing goes between an event's pieces. What the page sends goes on to the file meanwhile, and isn't lost if it leaves.
        answers.push(JSON.stringify({ syn }));
        if (!sending) {
          answer();
          // A page that takes little must not have answers pile up without end: its next frame waits. AHEAD of it is the stream's.
          return drain(2 * AHEAD);
        }
        if ((owed += answers.at(-1)!.length) > WAITING || !count()) close(1013, "try again");
        return;
      }
      if (res.ok) return;
      return refuse(new Response(text, res));
    }
    // The attach has ended: a new one takes it.
    if (res.status === 423) {
      await res.body?.cancel();
      return close(1000, "ended");
    }
    return refuse(res);
  };
  if (!mine.room) close(1013, "try again");
  return {
    message(data) {
      if (invalid || gone.signal.aborted) return;
      clearTimeout(timer);
      timer = setTimeout(() => close(1001, "silent"), SILENT_MS);
      if (data === "{}") {
        if (!said) return refuseProbe(say, close);
        if (sending) pong = true;
        else if (!watching) {
          say("{}");
          watch();
        }
        return;
      }
      said = true;
      let frame: { headers?: Record<string, string> } & Record<string, unknown>;
      try {
        frame = JSON.parse(data as string) as typeof frame;
        if (typeof frame !== "object" || frame === null || Array.isArray(frame)) throw new TypeError("no frame");
      } catch {
        invalid = true;
        const malformed = () => {
          say(JSON.stringify({ fin: { reason: "protocol-error", message: "malformed frame" } }));
          close(1008, "malformed frame");
        };
        if (sending) void sending.then(malformed, () => {});
        else malformed();
        return;
      }
      const size = (data as string).length;
      if ((waiting += size) > WAITING) return close(1009, "too much at once");
      if (!count()) return close(1013, "try again");
      // One after another, as the page sent them.
      work = work
        .then(async () => {
          if (gone.signal.aborted) return;
          const { headers, ...rest } = frame;
          if (typeof headers === "object" && headers !== null) own = { ...own, ...Object.fromEntries(Object.entries(headers).filter(([, v]) => typeof v === "string")) };
          if (JSON.stringify(own).length > MOST_HEADERS) return close(1008, "too many headers");
          await (lease === undefined ? attach(rest) : change(rest));
        })
        .catch(() => close(1011, "cut"))
        .finally(() => {
          waiting -= size;
          count();
        });
    },
    closed() {
      stop();
      clearTimeout(hard);
      mine.end();
    },
  };
}
