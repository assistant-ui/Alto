// The socket socketTransport gives StatewireWebsocket (its `webSocket`): Alto's way to open one. backend.connect dials the
// file's host with the app's token and build, and the host says on the socket why it lets nobody in (socket-refusal.ts).
// What Statewire can't know of Alto is here, and nothing of Statewire's own:
//   - the attach's first frame goes with the dial where that is on (firstWithDial);
//   - a token or a build the host no longer takes is renewed, and the dial made once more, before Statewire hears of it;
//   - the SDK's sheets and the shell hear of a refusal, as of one over HTTP (ownAnswer);
//   - Alto's own close codes: 4403, the person's access changed, and 4409, a newer page took this draft's place;
//   - a ping every 10 s whatever comes in, which the cloud goes by (PING_MS).
import { backend, CloudError, type LiveWorker } from "../index.ts";
import { renewed } from "../page/backend-direct.ts";
import { tellSeen } from "../page/backend.ts";
import { getHello } from "../page/hello.ts";
import { explain } from "../page/sheets.ts";
import { DRAFT_DISPLACED } from "../../../protocol/src/guest-calls.ts";
import { announcedBytes } from "../../../protocol/src/packet-size.ts";
import type { FirstState } from "./first-state.ts";
import { bridgeSocket } from "../../../protocol/src/socket-bridge.ts";
import { SAYS_WHY_PARAM } from "../../../protocol/src/socket-refusal.ts";
import { FIRST, FIRST_MOST, firstOff, firstWithDial } from "./statewire-socket.ts";

/** How long a dial may take to open once it is made: Statewire's own time for one. */
const OPEN_MS = 6_000;
/**
 * The cloud relies on it: on a draft made without an account that has all its pages connected, a page that says nothing
 * any more is the first to give its place to a new one, and one that only pings is there, but not used (the runtime's
 * __altoDisplace). Statewire pings too, but only while the host is silent.
 */
const PING_MS = 10_000;
/** The platform's close when the person's access to the file changed (__altoCloseUser). */
const ACCESS_CHANGED = 4403;
const SUBPROTOCOL = "statewire.v1";

/** A dial of this page that carried its frame didn't open: how long that frame was in it. The next goes without. 0: none failed. */
let longFailed = 0;
/**
 * A plain dial, `plain`, opened where the one with its frame hadn't. Was it the frame's length, or only a host that was slow or
 * a line that was down? One more dial says: as long as that one, with nothing in it that reads as a frame. It opens: the next
 * attach carries its frame again. It doesn't, and the plain one is still open: no frame with a dial for a day.
 */
async function tryLength(path: string, plain: WebSocket) {
  const length = longFailed;
  longFailed = 0;
  const ws = await backend.connect(`${path}/sw/ws?client=${crypto.randomUUID()}`, [SUBPROTOCOL, FIRST + "A".repeat(length)]).catch(() => undefined);
  if (!ws) return;
  let opened = false;
  const timer = setTimeout(() => ws.close(), OPEN_MS);
  ws.onopen = () => {
    opened = true;
    ws.close();
  };
  ws.onclose = () => {
    clearTimeout(timer);
    if (!opened && plain.readyState === 1) firstOff(true);
  };
}

/** Why a host ended a connection, in Statewire's words and Alto's `code`. */
export interface Fin {
  reason: string;
  code?: string;
  message?: string;
  status?: number;
  payload?: unknown;
}

/** What the transport hears beside what Statewire does. */
export interface Hears {
  /** How its dials go. */
  first: FirstState;
  fin(fin: Fin): void;
  /** Whether the dial opened. One that didn't says nothing of why. */
  opened(yes: boolean): void;
}

/** The `webSocket` for `liveWorker`'s Statewire. Statewire names the client id in the address; the rest is the file's own, as it is when the page dials. */
export function altoSocket(liveWorker: LiveWorker, hears: Hears): typeof WebSocket {
  class AltoSocket {
    /** As the browser's: 0 until it opens, 1 open, 3 over. */
    readyState = 0;
    protocol = "";
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    /** The query as Statewire made it, which names the client. */
    readonly #query: string;
    /** What the page said before the host's first answer: a dial made again says it again. The host ran none of it. */
    #unanswered: string[] | undefined = [];
    #socket: Pick<WebSocket, "send" | "close" | "readyState"> | undefined;
    #dialed = false;
    #renewed = false;
    #pinged = Date.now();

    constructor(url: string | URL) {
      this.#query = new URL(url).search;
      // Open to Statewire at once: what it says first goes with the dial. Statewire's time for an answer runs from here.
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.protocol = SUBPROTOCOL;
        this.onopen?.();
      });
    }

    send(data: string) {
      if (this.readyState !== 1) throw new Error("network");
      if (data === "{}") this.#pinged = Date.now();
      // A ping before the host has answered would only be kept.
      if (this.#unanswered && data !== "{}") this.#unanswered.push(data);
      if (this.#socket?.readyState === 1) this.#socket.send(data);
      if (!this.#dialed && data !== "{}") {
        this.#dialed = true;
        hears.first.dial();
        void this.#dial();
      }
    }

    close() {
      this.readyState = 3;
      this.#socket?.close();
    }

    /** The line is over: Statewire dials again by its own rules. */
    #over() {
      if (this.readyState === 3) return;
      this.close();
      this.onclose?.();
    }

    async #dial() {
      const first = this.#unanswered![0]!;
      const early = longFailed ? undefined : withDial(first);
      let ws: WebSocket;
      try {
        ws = await backend.connect(`${liveWorker.path}/sw/ws${this.#query}&${SAYS_WHY_PARAM}=1`, [SUBPROTOCOL, ...(early ? [FIRST + early] : [])]);
      } catch (e) {
        if (!(e instanceof CloudError)) return this.#over();
        // The shell carries this app's calls itself (shellIsHome), and no socket: the same requests go through it.
        if (e.code === "unsupported") return this.#throughShell();
        // Refused by the SDK before anything went out (nobody signed in, the host wants the person first): it keeps trying.
        return this.#hear(JSON.stringify({ fin: { reason: "reconnect", message: e.message, code: e.code } }));
      }
      if (this.readyState === 3) return ws.close();
      this.#socket = ws;
      const timer = setTimeout(() => this.#failed(ws, early), OPEN_MS);
      ws.onopen = () => {
        clearTimeout(timer);
        if (longFailed && !early) void tryLength(liveWorker.path, ws);
        hears.opened(true);
        for (const data of this.#unanswered ?? []) ws.send(data);
      };
      ws.onmessage = (e) => this.#hear(e.data);
      ws.onclose = (e) => {
        clearTimeout(timer);
        if (this.#socket !== ws) return;
        // Its answer alone says the person's role now, which the shell reads there (alto.onAccess).
        if (e.code === ACCESS_CHANGED) liveWorker.info().catch(() => {});
        if (e.code === DRAFT_DISPLACED.close) this.#hear(JSON.stringify({ fin: { reason: "gone", code: DRAFT_DISPLACED.code } }));
        else if (this.readyState !== 3 && ws.protocol === "" && e.code === 1006 && this.#unanswered) this.#failed(ws, early);
        else this.#over();
      };
    }

    /** It didn't open. It may have been the long header, or no socket opens here at all. */
    #failed(ws: WebSocket, long: string | undefined) {
      if (this.readyState === 3) return ws.close();
      longFailed = long?.length ?? 0;
      hears.opened(false);
      this.#over();
    }

    #throughShell() {
      if (this.readyState === 3) return;
      hears.first.http();
      const dial = new Request(`https://alto.invalid${liveWorker.path}/sw/ws${this.#query}`);
      const line = bridgeSocket(
        { send: (data) => this.#hear(data), close: () => this.#over(), bufferedAmount: 0 },
        dial,
        undefined,
        { app: "", file: "" },
        async (request) => {
          const { pathname, search } = new URL(request.url);
          return liveWorker.fetch((pathname + search).slice(liveWorker.path.length), { method: request.method, headers: request.headers, signal: request.signal, ...(request.method === "GET" ? {} : { body: await request.arrayBuffer() }) });
        },
      );
      this.#socket = { readyState: 1, send: (data) => line.message(data), close: () => line.closed() };
      for (const data of this.#unanswered ?? []) line.message(data);
    }

    #hear(data: unknown) {
      if (this.readyState === 3) return;
      if (typeof data === "string" && data !== "{}") {
        const bytes = announcedBytes(data);
        if (bytes !== undefined) hears.first.announced(bytes);
        const fin = finOf(data);
        if (fin && this.#unanswered && !this.#renewed) {
          const old = fin.status === 401 && fin.code === "bad-token" ? "token" : fin.status === 409 && fin.code === "bundle-unknown" ? "build" : undefined;
          if (old) return void this.#again(old, fin);
        }
        this.#unanswered = undefined;
        if (fin) this.#refused(fin);
      }
      if (Date.now() - this.#pinged >= PING_MS) this.send("{}");
      this.onmessage?.({ data });
    }

    async #again(old: "token" | "build", fin: Fin) {
      this.#renewed = true;
      const before = this.#socket;
      this.#socket = undefined;
      before?.close();
      try {
        await renewed(liveWorker.path, old);
      } catch {
        // No other to be had: the host's own word stands.
        return this.#hear(JSON.stringify({ fin }));
      }
      if (this.readyState === 1) void this.#dial();
    }

    #refused(fin: Fin) {
      hears.first.refused();
      hears.fin(fin);
      if (fin.status === undefined || !fin.code) return;
      explain(new CloudError(fin.code, fin.message ?? fin.code, fin.status, (fin.payload ?? {}) as Record<string, unknown>), liveWorker.path);
      void getHello().then((h) => tellSeen(h, `${liveWorker.path}/sw/ws`, fin.status!, { error: fin.code! }), () => {});
    }
  }
  return AltoSocket as unknown as typeof WebSocket;
}

/** The frame as it goes with the dial (firstWithDial), where it may. */
function withDial(frame: string): string | undefined {
  if (!firstWithDial.on || frame.length > FIRST_MOST || firstOff()) return undefined;
  const bytes = new TextEncoder().encode(frame);
  if (bytes.byteLength > FIRST_MOST || (JSON.parse(frame) as { cmd?: unknown }).cmd !== undefined) return undefined;
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** The end a host's message says, if it is one: a refusal is a message of its own. */
function finOf(data: string): Fin | undefined {
  if (!data.startsWith('{"fin":')) return undefined;
  try {
    const { fin } = JSON.parse(data) as { fin?: Fin };
    return typeof fin === "object" && fin !== null ? fin : undefined;
  } catch {
    return undefined;
  }
}
