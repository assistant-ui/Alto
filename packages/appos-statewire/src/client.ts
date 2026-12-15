// appos-statewire/client: a Statewire transport to an appOS LiveWorker.
//
//   const board = await appos.liveWorkers.open(id);
//   const { state, commands } = useStatewire({ transport: cloudTransport(board) });
//
// The transport is StatewireHttp (SSE + POST frames) on the LiveWorker's /sw
// path, sent through the LiveWorker (LiveWorker.fetch, on backend.fetch): the backend has no
// URL, so nothing here goes through the page's fetch. The shell adds the app
// token and this build's version to every request, /frames included, and
// refreshes the token itself. Version negotiation between client and host
// is Statewire's own (Statewire-Version and Statewire-Protocol headers), on
// top of the cloud's upgrade rules.
//
// Until Statewire does it itself, it also keeps a page's commands through a stream refused for a moment. Statewire
// reads one 403 or 410 to its stream or a frame as final: the command in flight fails "lost (stream-gone)" and every
// later one "aborted (stream-gone)", unsent, until the page reloads. Here a 403 or 410 reads as "try again" (503) for up
// to REFUSAL_GRACE_MS: Statewire attaches again and sends the commands it still holds under their own numbers, which
// the file's host remembers (fileClients), so none is lost and none runs twice. A 410 is the file's host closing for a
// restart; a 403 is often a token that was being refreshed. Refused past that, the stream stops, and the page reports
// why to appOS (stream-stopped: the reason and status only).
import { type Statewire } from "statewire";
import { StatewireHttp } from "statewire/http";
import { appos, type LiveWorker } from "@assistant-ui/appos";

type HttpOptions = Parameters<typeof StatewireHttp>[0];

type Commands = Statewire.Commands;

/** How long a run of 403s and 410s is taken for a passing refusal. */
const REFUSAL_GRACE_MS = 15_000;

/** When each LiveWorker's run of refusals began: per LiveWorker, since a page may make its transport at every render. */
const refusedSince = new WeakMap<LiveWorker, number>();

export function cloudTransport<TState = unknown, TCommands extends Commands = Commands>(
  liveWorker: LiveWorker,
  options: Omit<HttpOptions, "url" | "fetch"> = {},
) {
  return StatewireHttp<TState, TCommands>({
    ...options,
    // A backend path, not a URL: only backend.fetch understands it.
    url: `${liveWorker.path}/sw`,
    fetch: async (input: RequestInfo | URL, init: RequestInit = {}) => {
      // Statewire passes `${url}/stream` and `${url}/frames`: backend paths under the LiveWorker's. LiveWorker.fetch
      // gives sign-in, update and approval problems the SDK's own sheets, for this LiveWorker.
      if (typeof input !== "string" || !input.startsWith(`${liveWorker.path}/`)) throw new TypeError("cloudTransport sends the LiveWorker's backend paths only.");
      const res = await liveWorker.fetch(input.slice(liveWorker.path.length), init);
      if (res.status !== 403 && res.status !== 410) {
        if (res.ok && input.endsWith("/stream")) refusedSince.delete(liveWorker);
        return res;
      }
      const since = refusedSince.get(liveWorker) ?? Date.now();
      if (Date.now() - since >= REFUSAL_GRACE_MS) {
        // Refused for good: Statewire stops the stream; a reconnect starts a new grace.
        refusedSince.delete(liveWorker);
        return res;
      }
      refusedSince.set(liveWorker, since);
      await res.body?.cancel().catch(() => {});
      return new Response(null, { status: 503, statusText: `was ${res.status}` });
    },
    onChange: (connection: Parameters<NonNullable<HttpOptions["onChange"]>>[0]) => {
      options.onChange?.(connection);
      // Why it stopped, in fixed words only: the reason, and the HTTP status when that is what Statewire says.
      if (connection.status === "stopped")
        appos.reportError("stream-stopped", `${connection.reason}${/^HTTP \d{3}$/.test(connection.message ?? "") ? ` (${connection.message})` : ""}`);
    },
  } as HttpOptions);
}
