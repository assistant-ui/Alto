// appos-statewire/client: a Statewire transport to an appOS LiveWorker.
//
//   const board = await appos.liveWorkers.open(id);
//   const { state, commands } = useStatewire({ transport: cloudTransport(board) });
//
// The transport is StatewireHttp (SSE + POST frames) on the LiveWorker's /sw
// path, sent through the backend handle (backend.fetch): the backend has no
// URL, so nothing here goes through the page's fetch. The shell adds the app
// token and this build's version to every request, /frames included, and
// refreshes the token itself. Version negotiation between client and host
// is Statewire's own (Statewire-Version and Statewire-Protocol headers), on
// top of the cloud's upgrade rules.
import { type Statewire } from "statewire";
import { StatewireHttp } from "statewire/http";
import { backend, explain, CloudError, type LiveWorker } from "@assistant-ui/appos";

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
      // Statewire passes `${url}/stream` and `${url}/frames`: backend paths.
      if (typeof input !== "string") throw new TypeError("cloudTransport sends backend paths only.");
      const res = await backend.fetch(input, init);
      // Sign-in, update and approval problems get the SDK's own sheets.
      if (!res.ok) {
        try {
          const b = (await res.clone().json()) as { error?: string; message?: string } & Record<string, unknown>;
          if (typeof b.error === "string") explain(new CloudError(b.error, b.message ?? b.error, res.status, b));
        } catch {
          /* not one of ours */
        }
      }
      return res;
    },
  } as HttpOptions);
}
