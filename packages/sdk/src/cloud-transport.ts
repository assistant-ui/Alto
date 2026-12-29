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
  const url = `${liveWorker.path}/sw`;
  /** The file's host said that the file was deleted. */
  let deleted = false;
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
      const res = await send(`/sw${input.slice(url.length)}`, init);
      if (res.status === 404) deleted = ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error === "no-actor";
      return res;
    },
    onChange: (connection: Parameters<NonNullable<HttpOptions["onChange"]>>[0]) => {
      options.onChange?.(connection);
      // Why it stopped, in fixed words only: the reason, and the HTTP status when that is what Statewire says. A file
      // deleted while its page was open ends so, and is no error.
      if (connection.status === "stopped" && !(deleted && connection.message === "HTTP 404"))
        alto.reportError("stream-stopped", `${connection.reason}${/^HTTP \d{3}$/.test(connection.message ?? "") ? ` (${connection.message})` : ""}`);
    },
  } as HttpOptions);
}
