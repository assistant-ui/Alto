/**
 * What the address of an `EventSource` to the app's own origin ends with, before an id of its own. The service worker
 * sees it there, on every connection, and a server never does: it is a fragment.
 */
export const EVENT_SOURCE_MARK = "#alto:event-source=";

/**
 * Lets an `EventSource` to the app's own server reconnect after its stream breaks, as on the app's own site. In
 * sw/answers.ts, the service worker answers a bundled app through `relayToPage`. For an app opened from a URL,
 * `serveRemote` passes the stream to `passOn`.
 *
 *   - Chrome (159) and Firefox (162) close an `EventSource` for good if the worker reports a stream error. On both
 *     paths the worker ends a broken stream cleanly so the browser reconnects. An ordinary `fetch` still needs the
 *     error, so the page marks the `EventSource` address to tell the requests apart (`url` hides the mark).
 *   - For bundled apps in Chrome, `relayToPage` reads the IDs with `eventIds` because Chrome hides `Last-Event-ID`
 *     from the worker on reconnect. The page keeps each source's last ID and adds it to that source's next request
 *     because the worker may have restarted by then.
 *   - For an app opened from a URL, Alto omits `Last-Event-ID`. Chrome and Firefox would require the app's server
 *     to allow that header through CORS.
 *
 * Runs in every page of the app, its own frames too, and before the agent (inject.ts). That one stops a page in the
 * wrong frame, so this one never throws. Kept free of imports, as the agent is: it is stringified.
 */
function reconnectEventSources(mark: string) {
  if (!window.EventSource) return;
  window.EventSource = new Proxy(window.EventSource, {
    construct(target, args, self) {
      try {
        const url = new URL(`${args[0]}`, document.baseURI);
        if (args.length && url.origin === location.origin) args[0] = url.href + mark + crypto.randomUUID();
      } catch {
        // An address EventSource itself refuses.
      }
      return Reflect.construct(target, args, self);
    },
  });
  const { prototype } = EventSource;
  const url = Object.getOwnPropertyDescriptor(prototype, "url")!;
  Object.defineProperty(prototype, "url", {
    ...url,
    get: new Proxy(url.get!, { apply: (get, self, args) => Reflect.apply(get, self, args).split(mark)[0] }),
  });
  const ids = new Map<string, string>();
  try {
    // Before the SDK's listener (packages/sdk/src/next/page.ts), which so finds the header in the request.
    navigator.serviceWorker?.addEventListener("message", ({ data }) => {
      if (data?.type === "alto:last-event-id") ids.set(data.source, data.id);
      const id = data?.type === "alto:server-fetch" && ids.get(data.source);
      if (!id || data.headers.some(([name]: [string, string]) => name === "last-event-id")) return;
      // In UTF-8, as the browser sends it.
      data.headers.push(["last-event-id", String.fromCharCode(...new TextEncoder().encode(id))]);
    });
  } catch {
    // A page whose own policy says `sandbox`: no worker answers it.
  }
}

/** reconnectEventSources, as a script. */
export const eventSourceScript = () => `(${reconnectEventSources.toString()})(${JSON.stringify(EVENT_SOURCE_MARK)});`;

/**
 * Reads an event stream piece by piece. Says its last event ID so far, or undefined while it gave none: as in Chrome,
 * an `id` counts from the blank line that ends its event.
 */
export function eventIds(): (piece: Uint8Array) => string | undefined {
  const decoder = new TextDecoder();
  let rest = "";
  let next: string | undefined;
  let last: string | undefined;
  return (piece) => {
    const text = rest + decoder.decode(piece, { stream: true });
    const lines = text.split(/\r\n|\r|\n/);
    // A CR at the end of a piece ends its line there. The LF that may follow in the next one is no line of its own.
    if (rest === "\r") lines.shift();
    rest = lines.pop()!;
    if (text.endsWith("\r")) rest = "\r";
    // Of a line that is no `id`, only that there is one: it may be megabytes long.
    else if (!"id".startsWith(rest.slice(0, 2))) rest = "-";
    for (const line of lines) {
      const id = /^id(?:: ?([^\0]*))?$/.exec(line);
      if (!line) last = next;
      else if (id) next = id[1] ?? "";
    }
    return last;
  };
}
