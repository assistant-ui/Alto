// cloudTransport's WebSocket, under Statewire's HTTP transport (statewire.ts): the fetch it hands StatewireHttp answers
// the stream and its frames from a socket to the file's /sw/ws where the file's host takes one, and over HTTP where it
// doesn't. What the page shows and keeps (refusals and their grace, commands sent again under their own numbers) is so
// one code, StatewireHttp's, on both.
//
// Which one: a socket first, unless this host carries none (backend.connect says "unsupported"). One that is refused or
// doesn't open in OPEN_MS says nothing of why (a browser tells a page no status), so the same attach goes over HTTP at
// once: it is let in there, or its answer says why not, with the SDK's sheets. One failure says little (a slow start, a
// host restarting), so a page on HTTP tries a socket beside its stream, first after RETRY_MS[0], then ever less often,
// and moves to it once one is answered: a host or a network that takes none, or lets nothing through, costs it a dial
// now and then. A person whose access changed (4403), or who was refused, is asked for over HTTP until it answers, since
// only its answer says their role now (alto.onAccess).
import { backend, CloudError, type LiveWorker } from "../index.ts";
import { MAX_BODY } from "../page/backend.ts";
import { onAbort } from "../page/on-abort.ts";
import { DRAFT_DISPLACED } from "../../../protocol/src/guest-calls.ts";

/** How long a socket may take to open before its attach goes over HTTP: half of what Statewire gives a dial. */
const OPEN_MS = 3_000;
/** How long a page stays on HTTP before it tries a socket again, by how many failed in a row. */
const RETRY_MS = [5_000, 40_000, 150_000, 600_000];
/**
 * The socket is pinged this often, whatever comes in on it, and at once when it has been quiet this long; a host that
 * hibernates or runs no timers answers it. The cloud relies on it: on a draft made without an account that has all its
 * pages connected, the page that has said nothing for the longest gives its place to a new one (the runtime's
 * __altoDisplace), and a page that only watches says nothing else.
 */
const PING_MS = 10_000;
/** A ping unanswered this long: the socket is dropped, and Statewire dials again. */
const PONG_MS = 20_000;
/** A visible page's timer this late means the device slept, and what the socket holds may be from before. */
const SLEPT_MS = 5_000;
/** The platform's close when the person's access to the file changed (__altoCloseUser). */
const ACCESS_CHANGED = 4403;
/** What the page's stream ends with when a newer page took its place on a draft (DRAFT_DISPLACED.close): Statewire stops, and dials again only when asked. */
export const DISPLACED = "displaced";

const SUBPROTOCOL = "statewire.v1";
/**
 * The attach's first frame also goes with the dial, as one more subprotocol (FIRST and the frame, base64url), so a file's
 * half that reads it there (statewire-serve.ts withSocket) answers with the file's state as the socket opens: one trip to
 * the file less on every opening. Off unless an app of Alto's own sets `on`, which imports this file to do so: no entry
 * of the package has it. Only a frame of FIRST_MOST bytes at most that sends no command goes so; it is sent on the socket
 * as ever, and a half that took it from the dial drops that one. An older half, or a host that passes no such
 * subprotocol on, answers the frame on the socket: as without this.
 * The frame holds Statewire's versions and the app's context (useStatewire's `context`, setContext). A header may be kept
 * in a request log, so a context holds ids and versions, never content or anything about a person.
 */
export const firstWithDial = { on: false };
const FIRST = "statewire.first.";
/** The dial's header grows by a third more than this, to about 2.7 KB, beside the app's token. */
const FIRST_MOST = 2000;
/** Where a page notes that a dial as long as one with the frame doesn't open here, while a plain one does: no frame goes with a dial of this app in this browser for FIRST_OFF_MS. */
const FIRST_OFF = "alto:first-with-dial-off";
const FIRST_OFF_MS = 24 * 3600_000;
function firstOff(now?: true): boolean {
  try {
    if (now) localStorage.setItem(FIRST_OFF, String(Date.now()));
    return Date.now() - Number(localStorage.getItem(FIRST_OFF) ?? 0) < FIRST_OFF_MS;
  } catch {
    return false;
  }
}
/** The most bytes Statewire's host reads as one frame (its MAX_FRAME_BODY_BYTES): it closes a socket that sends more. */
const FRAME_MOST = 8 * 1024 * 1024;
const LEASE = "Statewire-Lease";
const CLIENT_ID = "Statewire-Client-Id";
/** The attach's headers that are HTTP's own; the rest go in the socket's first frame. */
const HTTP_ONLY = new Set(["content-type", "accept", CLIENT_ID.toLowerCase()]);

/** What this page found of a file's host. */
interface Door {
  /** The host carries no sockets: HTTP for as long as the page lives. */
  http: boolean;
  /** An attach on a socket that had opened got no answer: none goes over one until a socket beside the stream was answered. */
  silent: boolean;
  /** The person's access is to be read, which only an answer over HTTP says: no socket until one came. */
  access: boolean;
  /** Sockets that failed in a row. */
  failed: number;
  /** No socket before this time (epoch ms). */
  retryAt: number;
  /** A dial that carried the first frame didn't open: how long that frame was in it. None carries one until a dial as long has opened (untilSocket). 0: none failed. */
  plain: number;
}
const doors = new Map<string, Door>();
/** The open sockets, by the lease their stream answered with. */
const open = new Map<string, WebSocket>();

type Send = (sub: string, init: RequestInit) => Promise<Response>;

/** A refusal the SDK made before anything went out (no host to ask, the host wants the person first), as a stream's answer: its own words, and the stream keeps trying. */
const refusedHere = (e: CloudError) => Response.json({ fin: { reason: "reconnect", message: e.message, code: e.code } }, { status: 503 });

/** A socket failed: HTTP for now. */
function later(door: Door) {
  door.retryAt = Date.now() + RETRY_MS[Math.min(door.failed, RETRY_MS.length - 1)]!;
  door.failed++;
}

/** StatewireHttp's fetch for `liveWorker`, `sub` under it: "/sw/stream" or "/sw/frames". */
export function statewireFetch(liveWorker: LiveWorker): Send {
  let door = doors.get(liveWorker.path);
  if (!door) doors.set(liveWorker.path, (door = { http: false, silent: false, access: false, failed: 0, retryAt: 0, plain: 0 }));
  const at = door;
  const own: Tries = { page: crypto.randomUUID(), last: 0 };
  return async (sub, init) => {
    if (!sub.startsWith("/sw/stream")) {
      const lease = new Headers(init.headers).get(LEASE) ?? "";
      return lease.startsWith("socket-") ? sendFrame(lease, init) : postFrame(liveWorker, sub, init, own);
    }
    try {
      if (!at.http && !at.silent && !at.access && Date.now() >= at.retryAt) {
        const answer = await attach(liveWorker, at, init);
        if (answer) return answer;
        // Aborted meanwhile: Statewire dials again.
        init.signal?.throwIfAborted();
      }
      const res = await inParts(liveWorker, sub, init, own);
      // Let in, the answer said their role. Refused, the next one over HTTP says when they are let in again.
      if (res.ok) at.access = false;
      else if (res.status === 401 || res.status === 403) at.access = true;
      return res.ok && res.body && !at.http ? untilSocket(liveWorker, at, res) : res;
    } catch (e) {
      // Statewire reads anything a fetch throws as "network". A stream the SDK refused is no network trouble.
      if (!(e instanceof CloudError)) throw e;
      return refusedHere(e);
    }
  };
}

/** One frame over its stream's socket; what the host says to it (a refusal, a result) comes on the stream. */
function sendFrame(lease: string, init: RequestInit): Response {
  const ws = open.get(lease);
  // As the host answers a frame of a stream that ended: Statewire attaches again and sends it there.
  if (ws?.readyState !== 1) return Response.json({ error: "stale-lease" }, { status: 423 });
  for (const body of inFrames(init.body as string, FRAME_MOST)) ws.send(body);
  return Response.json({});
}

/** What a file knows a transport's requests in parts by: its id, and which of them it is, as a try takes the place of the one before. */
interface Tries {
  page: string;
  last: number;
}

/**
 * A frame's body, cut between its commands where they are more than `most` bytes together: Statewire puts all that wait in
 * one. A command is made whole or not at all, so one that is longer by itself stays a body of its own.
 */
function inFrames(body: string, most: number): string[] {
  if (new TextEncoder().encode(body).byteLength <= most) return [body];
  const { cmd = [], ...rest } = JSON.parse(body) as { cmd?: unknown[] };
  if (cmd.length < 2) return [body];
  const half = cmd.length >> 1;
  return [{ ...rest, cmd: cmd.slice(0, half) }, { cmd: cmd.slice(half) }].flatMap((part) => inFrames(JSON.stringify(part), most));
}

/** One frame over HTTP: cut between its commands, sent in order, and a body still too long for a request in parts (inParts). */
async function postFrame(liveWorker: LiveWorker, sub: string, init: RequestInit, own: Tries): Promise<Response> {
  let res!: Response;
  for (const body of inFrames(init.body as string, MAX_BODY)) {
    res = await inParts(liveWorker, sub, { ...init, body }, own);
    if (!res.ok) break;
  }
  return res;
}

/**
 * A request of Statewire's, its body in several where one can't carry it (MAX_BODY): all but the last to /sw/part, which
 * the file's half keeps until the last comes to `sub` itself and is answered for the whole (statewire-serve.ts frameParts).
 */
async function inParts(liveWorker: LiveWorker, sub: string, init: RequestInit, own: Tries): Promise<Response> {
  const bytes = typeof init.body === "string" ? new TextEncoder().encode(init.body) : undefined;
  // Past Statewire's own limit no host takes it, in parts or whole.
  if (!bytes || bytes.byteLength <= MAX_BODY || bytes.byteLength > FRAME_MOST) return liveWorker.fetch(sub, init);
  const as = `page=${own.page}&try=${++own.last}`;
  const last = Math.ceil(bytes.byteLength / MAX_BODY) - 1;
  const part = (n: number) => bytes.slice(n * MAX_BODY, (n + 1) * MAX_BODY);
  const kept = await Promise.all(Array.from({ length: last }, (_, n) => liveWorker.fetch(`/sw/part?${as}&n=${n}`, { ...init, method: "POST", body: part(n) })));
  const refused = kept.find((res) => !res.ok);
  // A half from before it knew /sw/part, or a body it won't carry: refused here as too big, as one request is.
  if (refused) return refused.status === 404 || refused.status === 413 ? liveWorker.fetch(sub, init) : refused;
  return liveWorker.fetch(`${sub}?${as}&parts=${last}`, { ...init, body: part(last) });
}

/** A socket to the file's Statewire host, not open yet; undefined on a host that carries none. */
async function dial(liveWorker: LiveWorker, door: Door, client: string, first?: string): Promise<WebSocket | undefined> {
  try {
    return await backend.connect(`${liveWorker.path}/sw/ws?client=${encodeURIComponent(client)}`, [SUBPROTOCOL, ...(first ? [FIRST + first] : [])]);
  } catch (e) {
    if (!(e instanceof CloudError && e.code === "unsupported")) throw e;
    door.http = true;
    return undefined;
  }
}

/**
 * The attach over a socket, answered as the event stream StatewireHttp reads. Undefined when it is to go over HTTP: no
 * socket opened, or the host refused the person on it. No command of the attach ran then, so none runs twice: a frame
 * that went with the dial (firstWithDial) may have attached the page at the file before the page gave up on the socket,
 * but such a frame carries no command. Once the frame is out on the socket and it ends unanswered, it throws: Statewire
 * sends what it holds by its rules.
 */
async function attach(liveWorker: LiveWorker, door: Door, init: RequestInit): Promise<Response | undefined> {
  const headers = new Headers(init.headers);
  const { signal } = init;
  const own = Object.fromEntries([...headers].filter(([k]) => !HTTP_ONLY.has(k)));
  const body = init.body ? (JSON.parse(init.body as string) as { cmd?: unknown }) : {};
  const frame = JSON.stringify({ headers: own, ...body });
  // With the dial too (firstWithDial), where it is short and sends no command.
  const bytes = firstWithDial.on && !door.plain && body.cmd === undefined && !firstOff() ? new TextEncoder().encode(frame) : undefined;
  const early = bytes && bytes.byteLength <= FIRST_MOST ? btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "") : undefined;
  // Thrown on: the host wants the person first, or there is none to ask. HTTP would only ask them the same again.
  const ws = await dial(liveWorker, door, headers.get(CLIENT_ID) ?? "", early);
  if (!ws) return undefined;
  const drop = () => ws.close();
  if (signal?.aborted) return drop(), undefined;
  // Until the socket ends, by whichever side.
  ws.addEventListener("close", onAbort(signal, drop), { once: true });

  if (!(await opens(ws, signal))) {
    drop();
    // Cancelled by Statewire (the page left, or dials anew): no word on the host.
    if (!signal?.aborted) later(door);
    // It may have been the long header, or only a host that was slow to start: the next dial goes without, and a plain
    // socket that is answered then tries the length alone, to tell the two apart (untilSocket).
    if (!signal?.aborted && early) door.plain = early.length;
    return undefined;
  }
  ws.send(frame);

  const sentAt = Date.now();
  let over = () => {};
  const first = await new Promise<string | undefined>((answer) => {
    ws.onmessage = (e) => e.data !== "{}" && answer(typeof e.data === "string" ? e.data : undefined);
    ws.onclose = (e) => {
      if (e.code === ACCESS_CHANGED) door.access = true;
      answer(undefined);
    };
    // Not left to onclose: a socket whose other side is silent closes only when the browser gives up on it (Chromium: 60 s).
    over = onAbort(signal, () => answer(undefined));
  });
  over();
  if (first === undefined) {
    drop();
    // Ended by the other side (a host restarting, say), or given up by Statewire, unanswered: a line that dropped, or a
    // network that lets a socket open and nothing through it. One cancelled soon after its frame says nothing.
    const silent = !!signal?.aborted && Date.now() - sentAt > OPEN_MS;
    if (silent) {
      door.silent = true;
      // Statewire dialed again for it, and says so again if this stream ends within 30 s: the first try waits longer.
      door.failed = Math.max(1, door.failed);
    }
    if (silent || !signal?.aborted) later(door);
    throw new Error("network");
  }
  if (refusesPerson(first)) {
    drop();
    door.access = true;
    return undefined;
  }
  door.failed = 0;
  const lease = `socket-${crypto.randomUUID()}`;
  return new Response(streamOf(ws, first, lease, door), { headers: { "content-type": "text/event-stream", [LEASE]: lease } });
}

/**
 * The stream over HTTP, until a socket beside it opens and is answered: it ends then, and Statewire attaches again, over
 * a socket, with what it still holds.
 */
function untilSocket(liveWorker: LiveWorker, door: Door, res: Response): Response {
  const reader = res.body!.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  const stop = () => {
    ended = true;
    clearTimeout(timer);
  };
  const body = new ReadableStream<Uint8Array>({
    start(stream) {
      const look = async () => {
        const ws = await dial(liveWorker, door, crypto.randomUUID()).catch(() => undefined);
        const yes = !!ws && (await opens(ws)) && (await answers(ws));
        ws?.close();
        if (ended || door.http) return;
        if (!yes) return later(door), wait();
        // A socket without the frame is answered where one with it didn't open. Was it the frame's length, or only a host
        // slow to start? One more dial says: as long as that one, with nothing in it that reads as a frame. Answered: it
        // wasn't the length, and the next attach carries its frame again. Not answered: no frame with a dial for a day.
        if (door.plain) {
          const long = await dial(liveWorker, door, crypto.randomUUID(), "A".repeat(door.plain)).catch(() => undefined);
          const through = !!long && (await opens(long)) && (await answers(long));
          long?.close();
          if (ended || door.http) return;
          if (through) door.plain = 0;
          else firstOff(true);
        }
        door.retryAt = 0;
        door.silent = false;
        stop();
        stream.close();
        reader.cancel().catch(() => {});
      };
      const wait = () => {
        timer = setTimeout(() => void look(), Math.max(RETRY_MS[0]!, door.retryAt - Date.now()));
      };
      wait();
    },
    async pull(stream) {
      const { done, value } = await reader.read().catch((e: unknown) => {
        stop();
        throw e;
      });
      if (ended) return;
      if (!done) return stream.enqueue(value);
      stop();
      stream.close();
    },
    cancel(reason) {
      stop();
      return reader.cancel(reason);
    },
  });
  return new Response(body, { status: res.status, headers: res.headers });
}

/** Whether `ws` opens, in OPEN_MS and before `signal` aborts. */
function opens(ws: WebSocket, signal?: AbortSignal | null): Promise<boolean> {
  if (ws.readyState === 1) return Promise.resolve(true);
  return new Promise((answer) => {
    const timer = setTimeout(() => settle(false), OPEN_MS);
    const over = onAbort(signal, () => settle(false));
    const settle = (yes: boolean) => (clearTimeout(timer), over(), answer(yes));
    ws.onopen = () => settle(true);
    ws.onclose = () => settle(false);
  });
}

/** Whether anything comes back on `ws`, in OPEN_MS. An empty frame names nobody: Statewire's host refuses it, attaching no one. */
function answers(ws: WebSocket): Promise<boolean> {
  return new Promise((answer) => {
    const timer = setTimeout(() => answer(false), OPEN_MS);
    const settle = (yes: boolean) => (clearTimeout(timer), answer(yes));
    ws.onmessage = () => settle(true);
    ws.onclose = () => settle(false);
    ws.send("{}");
  });
}

/** Whether the host's first word is that this person isn't let in: said before any command of the attach runs. */
function refusesPerson(message: string): boolean {
  const { fin } = JSON.parse(message) as { fin?: { status?: number } };
  return fin?.status === 401 || fin?.status === 403;
}

/** The socket's messages as server-sent events, from its first; pinged while it is quiet, ended once it no longer answers. */
function streamOf(ws: WebSocket, first: string, lease: string, door: Door): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  open.set(lease, ws);
  const end = () => {
    ended = true;
    clearTimeout(timer);
    open.delete(lease);
    ws.close();
  };
  return new ReadableStream<Uint8Array>({
    start(stream) {
      const say = (text: string) => stream.enqueue(encoder.encode(text));
      const finish = () => {
        if (ended) return;
        end();
        stream.close();
      };
      // When this page last pinged: the next ping goes by this, not by when something last came in. A page that only
      // watches a board others keep changing would else say nothing at all.
      let pinged = Date.now();
      // One timer, set anew by every message: a hidden page's repeating one may run once a minute. It is what finds a
      // host that has gone silent, apart from the ping above.
      const heard = () => {
        clearTimeout(timer);
        if (Date.now() - pinged >= PING_MS && ws.readyState === 1) {
          pinged = Date.now();
          ws.send("{}");
        }
        const left = Math.max(0, pinged + PING_MS - Date.now());
        const due = Date.now() + left;
        timer = setTimeout(() => {
          if (Date.now() - due > SLEPT_MS && globalThis.document?.visibilityState === "visible") return finish();
          pinged = Date.now();
          ws.send("{}");
          // For StatewireHttp, which drops a stream that is silent for 30 s: whether this one is, is decided here.
          say(": ping\n\n");
          timer = setTimeout(finish, PONG_MS);
        }, left);
      };
      const message = (data: unknown) => {
        if (ended) return;
        if (typeof data !== "string") return finish();
        heard();
        say(data === "{}" ? ": ping\n\n" : `data: ${data}\n\n`);
      };
      ws.onmessage = (e) => message(e.data);
      ws.onclose = (e) => {
        if (e.code === ACCESS_CHANGED) door.access = true;
        if (e.code === DRAFT_DISPLACED.close && !ended) say(`data: ${JSON.stringify({ fin: { reason: "gone", message: DISPLACED } })}\n\n`);
        finish();
      };
      message(first);
      if (ws.readyState > 1) finish();
    },
    cancel: end,
  });
}
