// cloudTransport, the page's half of @alto-os/sdk/statewire (statewire.ts says what it does and exports it). A file of its
// own, so a page can load it without the server's half.
import { type Statewire } from "statewire";
import { StatewireHttp } from "statewire/http";
import { alto, type LiveWorker } from "./index.ts";
import { statewireFetch } from "./statewire-socket.ts";

type HttpOptions = Parameters<typeof StatewireHttp>[0];

type Commands = Statewire.Commands;

/** How long a run of 403s and 410s is taken for a passing refusal. */
const REFUSAL_GRACE_MS = 15_000;

export function cloudTransport<TState = unknown, TCommands extends Commands = Commands>(
  liveWorker: LiveWorker,
  options: Omit<HttpOptions, "url" | "fetch"> = {},
) {
  const send = statewireFetch(liveWorker);
  return StatewireHttp<TState, TCommands>({
    refusalGraceMs: REFUSAL_GRACE_MS,
    ...options,
    // A backend path, not a URL: only the LiveWorker understands it.
    url: `${liveWorker.path}/sw`,
    fetch: async (input: RequestInfo | URL, init: RequestInit = {}) => {
      // Statewire passes `${url}/stream` and `${url}/frames`: backend paths under the LiveWorker's. LiveWorker.fetch
      // gives sign-in, update and approval problems the SDK's own sheets, for this LiveWorker.
      if (typeof input !== "string" || !input.startsWith(`${liveWorker.path}/`)) throw new TypeError("cloudTransport sends the LiveWorker's backend paths only.");
      return send(input.slice(liveWorker.path.length), init);
    },
    onChange: (connection: Parameters<NonNullable<HttpOptions["onChange"]>>[0]) => {
      options.onChange?.(connection);
      // Why it stopped, in fixed words only: the reason, and the HTTP status when that is what Statewire says.
      if (connection.status === "stopped")
        alto.reportError("stream-stopped", `${connection.reason}${/^HTTP \d{3}$/.test(connection.message ?? "") ? ` (${connection.message})` : ""}`);
    },
  } as HttpOptions);
}
