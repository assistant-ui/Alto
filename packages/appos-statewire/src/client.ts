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
import { type Statewire } from "statewire";
import { StatewireHttp } from "statewire/http";
import { type LiveWorker } from "@assistant-ui/appos";

type HttpOptions = Parameters<typeof StatewireHttp>[0];

type Commands = Statewire.Commands;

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
      return liveWorker.fetch(input.slice(liveWorker.path.length), init);
    },
  } as HttpOptions);
}
