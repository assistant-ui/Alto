// cloudTransport, the page's half of @alto-os/sdk/statewire (statewire.ts says what it does and exports it). A file of its
// own, so a page can load it without the server's half.
import { type Statewire } from "statewire";
import { StatewireHttp } from "statewire/http";
import { type LiveWorker } from "../page/live-workers.ts";
import { fromShell } from "../page/shell-ask.ts";
import { firstState } from "./first-state.ts";
import { reportError } from "../page/report-error.ts";
import { CLOUD, parseLiveWorkerId } from "../../../protocol/src/live-workers.ts";
import { DRAFT_ANSWER, DRAFT_DISPLACED } from "../../../protocol/src/guest-calls.ts";
import { DISPLACED, statewireFetch } from "./statewire-socket.ts";
import { socketTransport } from "./socket-transport.ts";

/** Where this app's pages use sockets alone, "everywhere", "cloud" (for files in the Alto cloud) or "": set as the app is built (apps/static-app.vite.ts). */
declare const __ALTO_SOCKETS_ONLY__: "everywhere" | "cloud" | "" | undefined;

type HttpOptions = Parameters<typeof StatewireHttp>[0];

type Commands = Statewire.Commands;

/** How long a run of 403s and 410s is taken for a passing refusal. */
const REFUSAL_GRACE_MS = 15_000;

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

function httpTransport<TState = unknown, TCommands extends Commands = Commands>(
  liveWorker: LiveWorker,
  options: Omit<HttpOptions, "url" | "fetch"> = {},
) {
  connectAsSignedIn();
  const first = firstState(liveWorker);
  const send = statewireFetch(liveWorker, first);
  const url = `${liveWorker.path}/sw`;
  /** The file's host said that the file was deleted. */
  let deleted = false;
  /** The file's host said that this person isn't on the file (any more). */
  let removed = false;
  /** The file's host said that a draft made without an account has to wait: a moment ("guest-fast"), or for one of its pages to go ("guest-pages"). */
  let waits: string | undefined;
  return StatewireHttp<TState, TCommands>({
    refusalGraceMs: REFUSAL_GRACE_MS,
    // "Disconnected" loses nothing: once connected again they go under their own numbers, each once.
    keepCommandsOnStop: true,
    ...options,
    // A backend path, not a URL: only the LiveWorker understands it. The one it had here: a file that is still to be made
    // when its page starts (alto-ui/begun) has another by the time the page connects.
    url,
    fetch: async (input: RequestInfo | URL, init: RequestInit = {}) => {
      // Statewire passes `${url}/stream` and `${url}/frames`: backend paths under the LiveWorker's. LiveWorker.fetch
      // gives sign-in, update and approval problems the SDK's own sheets, for this LiveWorker.
      if (typeof input !== "string" || !input.startsWith(`${url}/`)) throw new TypeError("cloudTransport sends the LiveWorker's backend paths only.");
      // Of this try alone: one that fails with no answer says nothing of a draft that waits.
      waits = undefined;
      const res = await send(`/sw${input.slice(url.length)}`, init);
      if (res.status === 404) deleted = ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error === "no-actor";
      if (res.status === 403) removed = ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error === "not-member";
      else if (res.ok) removed = false;
      if (res.status === 429) {
        const said = ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error;
        if (said === DRAFT_ANSWER.wait || said === DRAFT_ANSWER.pages) waits = said;
      }
      return res;
    },
    onChange: (connection: Parameters<NonNullable<HttpOptions["onChange"]>>[0]) => {
      first.change(connection.status);
      // A 403 says nothing of why, and only one of its reasons is that this person was taken off the file: that one is
      // named on the connection the page reads (the same object Statewire hands its hooks), for the page's notices.
      if (connection.status === "stopped" && connection.reason === "forbidden" && removed) (connection as { code?: string }).code = "not-member";
      // The same for a draft that waits: its page says so instead of "Offline".
      if (connection.status === "retrying" && waits) (connection as { code?: string }).code = waits;
      // A newer page took this one's place on a draft: it says so, and goes on only when asked to.
      const displaced = connection.status === "stopped" && connection.reason === "gone" && connection.message === DISPLACED;
      if (displaced) (connection as { code?: string }).code = DRAFT_DISPLACED.code;
      if (connection.status === "retrying" || (connection.status === "stopped" && connection.reason === "unauthorized")) waiting.set(send, connection.reconnect);
      else waiting.delete(send);
      options.onChange?.(connection);
      // Why it stopped, in fixed words only: the reason, and the HTTP status when that is what Statewire says. A file
      // deleted while its page was open ends so, and is no error; nor is one whose owner took this person off it.
      if (connection.status === "stopped" && !displaced && !(deleted && connection.message === "HTTP 404") && !(removed && connection.reason === "forbidden"))
        reportError("stream-stopped", `${connection.reason}${/^HTTP \d{3}$/.test(connection.message ?? "") ? ` (${connection.message})` : ""}`);
    },
  } as HttpOptions);
}

const overSockets = socketTransport as unknown as typeof httpTransport;
const byHost: typeof httpTransport = (liveWorker, options) => (parseLiveWorkerId(liveWorker.id)?.host === CLOUD ? overSockets : httpTransport)(liveWorker, options);

export const cloudTransport =
  typeof __ALTO_SOCKETS_ONLY__ === "undefined" || __ALTO_SOCKETS_ONLY__ === "" ? httpTransport : __ALTO_SOCKETS_ONLY__ === "cloud" ? byHost : overSockets;
