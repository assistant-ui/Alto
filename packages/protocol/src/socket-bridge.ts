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
 * What all the sockets of this host hold at once, in bytes: events that haven't ended, frames that wait, and what pages
 * haven't taken. One app's page and its file write all of it, and every other app's files are on the same host.
 */
const MOST_HELD = 256 * 1024 * 1024;
const MOST_OF_APP = 64 * 1024 * 1024;
/** The sockets of one file. */
const MOST_SOCKETS = 100;
/** How long a socket that was closed may take to be gone. */
const GONE_MS = 5_000;
let held = 0;
/** Bytes by app (one could make files enough to fill the host), sockets by app and file (an app may name a file of another's). */
const byApp = new Map<string, number>();
const byFile = new Map<string, number>();
const add = (to: Map<string, number>, key: string, more: number): number => {
  const now = (to.get(key) ?? 0) + more;
  if (now) to.set(key, now);
  else to.delete(key);
  return now;
};

/** Whom a socket is counted for, by the host's own names, never the page's word: the app its token is for, and the file. */
export interface Counted {
  app: string;
  file: string;
}

/** One socket's part of that. `set` says how much of a kind it holds now, and answers whether there is room for it. */
function share({ app, file }: Counted) {
  const kinds = { event: 0, frames: 0, unsent: 0 };
  let over = false;
  const set = (kind: keyof typeof kinds, bytes: number): boolean => {
    if (over) return true;
    const more = bytes - kinds[kind];
    kinds[kind] = bytes;
    held += more;
    const fits = add(byApp, app, more) <= MOST_OF_APP && held <= MOST_HELD;
    return fits || more <= 0;
  };
  return {
    room: add(byFile, `${app} ${file}`, 1) <= MOST_SOCKETS,
    set,
    end() {
      if (over) return;
      set("event", 0);
      set("frames", 0);
      set("unsent", 0);
      over = true;
      add(byFile, `${app} ${file}`, -1);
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
 * Server-sent events as they come, each with its data; undefined for comments (Statewire's ping), once for a run of them.
 * `holds` hears how many bytes are kept of an event that hasn't ended.
 */
function events(each: (data: string | undefined) => void, holds: (bytes: number) => void) {
  const LF = 10;
  const decoder = new TextDecoder();
  // The event so far, in the pieces it came in: a file's whole state may have megabytes.
  let parts: Uint8Array[] = [];
  let size = 0;
  /** Whether what came last ended a line: one more line's end then ends the event. */
  let ended = false;
  const take = (): string | undefined => {
    const whole = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      whole.set(part, at);
      at += part.byteLength;
    }
    parts = [];
    size = 0;
    const data = decoder
      .decode(whole)
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(line[5] === " " ? 6 : 5));
    return data.length ? data.join("\n") : undefined;
  };
  return (chunk: Uint8Array) => {
    if (!chunk.byteLength) return;
    let from = 0;
    let quiet = false;
    for (let at = chunk.indexOf(LF); at >= 0; at = chunk.indexOf(LF, at + 1)) {
      if (!(at === 0 ? ended : chunk[at - 1] === LF)) continue;
      parts.push(chunk.subarray(from, at));
      size += at - from;
      from = at + 1;
      const data = take();
      if (data === undefined) quiet = true;
      else each(data);
    }
    if (quiet) each(undefined);
    ended = chunk[chunk.byteLength - 1] === LF;
    // A copy, so that what is kept doesn't hold the rest of its chunk.
    if (from < chunk.byteLength) parts.push(from ? chunk.slice(from) : chunk);
    size += chunk.byteLength - from;
    holds(size);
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
  /** The page has sent its first frame. */
  let said = false;
  const parts = tries();
  let work = Promise.resolve();
  const stop = () => {
    clearTimeout(timer);
    gone.abort();
    // Read on no more, so it holds none of the event that hadn't ended.
    mine.set("event", 0);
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
  /** No room for it on this host now: the page dials again in a while. */
  const full = () => close(1013, "try again");
  const unsent = () => {
    if (!mine.set("unsent", socket.bufferedAmount)) full();
  };
  const say = (packet: string) => {
    if (gone.signal.aborted) return;
    socket.send(packet);
    unsent();
  };
  const refuse = async (res: Response) => {
    const { packet, close: code } = await refusalOf(res);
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
  const read = async (body: ReadableStream<Uint8Array>, sizes: boolean) => {
    const reader = body.getReader();
    const left = () => void reader.cancel().catch(() => {});
    gone.signal.addEventListener("abort", left, { once: true });
    const take = events(
      (data) => {
        const size = sizes && data !== undefined ? announcement(data) : undefined;
        if (size) say(size);
        say(data ?? "{}");
      },
      (bytes) => {
        if (bytes > MOST_EVENT) throw new Error("an event that doesn't end");
        if (!mine.set("event", bytes)) full();
      },
    );
    for (;;) {
      // A page that takes nothing holds up the file's stream, where Statewire lets one go that is too far behind.
      while (socket.bufferedAmount > AHEAD && !gone.signal.aborted) {
        await new Promise((go) => setTimeout(go, 50));
        unsent();
      }
      if (gone.signal.aborted) return left();
      const { done, value } = await reader.read();
      if (done) return;
      take(value);
    }
  };
  const attach = async (frame: object) => {
    const sizes = own[PACKET_SIZE] === "1";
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
      if (typeof syn === "object" && syn !== null) return say(JSON.stringify({ syn }));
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
  if (!mine.room) full();
  return {
    message(data) {
      if (gone.signal.aborted) return;
      clearTimeout(timer);
      timer = setTimeout(() => close(1001, "silent"), SILENT_MS);
      if (data === "{}") {
        if (!said) return refuseProbe(say, close);
        if (lease !== undefined) say("{}");
        return;
      }
      said = true;
      let frame: { headers?: Record<string, string> } & Record<string, unknown>;
      try {
        frame = JSON.parse(data as string) as typeof frame;
        if (typeof frame !== "object" || frame === null || Array.isArray(frame)) throw new TypeError("no frame");
      } catch {
        say(JSON.stringify({ fin: { reason: "protocol-error", message: "malformed frame" } }));
        return close(1008, "malformed frame");
      }
      const size = (data as string).length;
      if ((waiting += size) > WAITING) return close(1009, "too much at once");
      // As the host holds it: two bytes a letter at most.
      if (!mine.set("frames", waiting * 2)) return full();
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
        .finally(() => void mine.set("frames", (waiting -= size) * 2));
    },
    closed() {
      stop();
      clearTimeout(hard);
      mine.end();
    },
  };
}
