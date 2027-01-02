// cloudTransport over a WebSocket alone: Statewire's own StatewireWebsocket, with Alto's way to open a socket. Our own apps all
// have it (SOCKETS_ONLY, apps/static-app.vite.ts). The SDK on npm still has the one that also goes over HTTP
// (cloud-transport.ts, statewire-socket.ts); alto-socket.ts takes the dial's first frame from the latter, too.
import { type Statewire, StatewireWebsocket } from "statewire";
import { type LiveWorker } from "../page/live-workers.ts";
import { fromShell } from "../page/shell-ask.ts";
import { firstState } from "./first-state.ts";
import { reportError } from "../page/report-error.ts";
import { parseLiveWorkerId } from "../../../protocol/src/live-workers.ts";
import { DRAFT_DISPLACED } from "../../../protocol/src/guest-calls.ts";
import { type Fin, altoSocket } from "./alto-socket.ts";

type Options = Parameters<typeof StatewireWebsocket>[0];

type Commands = Statewire.Commands;

/** How long a run of 403s and 410s is taken for a passing refusal. */
const REFUSAL_GRACE_MS = 15_000;
/** So many dials in a row that don't open, and the page asks whether the host answers at all. */
const CLOSED_AFTER = 3;
/**
 * What the connection's `code` says where a file's host answers and no socket to it opens: for one in the Alto cloud the
 * network takes none; a host of somebody's own may also be an altod from before 0.0.11, which its owner can update.
 */
const NO_SOCKETS = { cloud: "no-sockets", own: "host-no-sockets" } as const;

/** Connections that wait or ended because nobody was signed in, or for another passing reason, each by its transport. */
const waiting = new Map<object, () => void>();
let listens = false;
/** They connect again as soon as Alto says that the person is signed in (alto:signed-in): what they hold goes then, with no press on Try again. */
function connectAsSignedIn() {
  if (listens || typeof window === "undefined") return;
  listens = true;
  addEventListener("message", (e: MessageEvent<{ type?: unknown } | null>) => {
    if (fromShell(e) && e.data?.type === "alto:signed-in") for (const reconnect of [...waiting.values()]) reconnect();
  });
}

export function socketTransport<TState = unknown, TCommands extends Commands = Commands>(
  liveWorker: LiveWorker,
  options: Omit<Options, "url" | "webSocket" | "query" | "protocols"> = {},
) {
  connectAsSignedIn();
  const first = firstState(liveWorker);
  const self = {};
  /** Why the host ended the last connection, until one opens that it doesn't end. */
  let fin: Fin | undefined;
  /** Dials in a row that didn't open. */
  let closed = 0;
  /** The host answers over HTTP, and no socket to it opens. */
  let noSockets = false;
  const webSocket = altoSocket(liveWorker, {
    first,
    fin: (said) => void (fin = said),
    opened(yes) {
      fin = undefined;
      closed = yes ? 0 : closed + 1;
      if (yes) noSockets = false;
      // Offline looks the same from here: only an answer, whatever it is, says that the host is there.
      else if (closed >= CLOSED_AFTER && !noSockets)
        liveWorker.info().then(
          () => void (noSockets = closed > 0),
          (e: { status?: unknown }) => void (noSockets = closed > 0 && typeof e?.status === "number" && e.status > 0 && e.status < 500),
        );
    },
  });
  return StatewireWebsocket<TState, TCommands>({
    refusalGraceMs: REFUSAL_GRACE_MS,
    // "Disconnected" loses nothing: once connected again they go under their own numbers, each once.
    keepCommandsOnStop: true,
    ...options,
    // A backend path, not a URL: only the LiveWorker's socket understands it. The one it had here: a file that is still to
    // be made when its page starts (alto-ui/begun) has another by the time the page connects.
    url: `${liveWorker.path}/sw`,
    webSocket,
    onChange: (connection: Parameters<NonNullable<Options["onChange"]>>[0]) => {
      first.change(connection.status);
      if (connection.status === "connected") fin = undefined;
      // Why, on the connection the page reads (the same object Statewire hands its hooks), for the page's notices: taken
      // off the file ("not-member"), a draft that waits or whose place a newer page took (guest-calls.ts), no sockets here.
      const code = fin?.code ?? (noSockets && connection.status === "retrying" ? NO_SOCKETS[parseLiveWorkerId(liveWorker.id)?.host === "cloud" ? "cloud" : "own"] : undefined);
      if (code && (connection.status === "retrying" || connection.status === "stopped")) (connection as { code?: string }).code = code;
      if (connection.status === "retrying" || (connection.status === "stopped" && connection.reason === "unauthorized")) waiting.set(self, connection.reconnect);
      else waiting.delete(self);
      options.onChange?.(connection);
      // Why it stopped, in fixed words only: the reason, and the host's code. A file deleted while its page was open ends
      // so, and is no error; nor is one whose owner took this person off it, or a draft open in a newer page.
      if (connection.status === "stopped" && code !== "no-actor" && code !== "not-member" && code !== DRAFT_DISPLACED.code)
        reportError("stream-stopped", `${connection.reason}${code && /^[a-z][a-z-]{1,39}$/.test(code) ? ` (${code})` : ""}`);
    },
  } as Options);
}
