// The connection to `alto dev` on this computer (packages/cli/dev/commands.mjs devServer), for the dev page
// (pages/dev-run.tsx, developer/dev-run.ts): http://127.0.0.1:<port>, with the link's key as a bearer token. GET /events
// names each new build, GET /bundle.wbn is the build. The page fetches them itself; Chrome asks once to let the site
// reach devices on this computer and network.

/** A dev link's port on this computer and alto dev's key for it (32 bytes, base64url). */
export interface DevLink {
  port: number;
  key: string;
}

/** What a connection to alto dev says. Every build is checked by the page alike, whichever way it came. */
export type DevEvent =
  /** alto dev answers. */
  | { type: "running" }
  /** A new build, unchecked. */
  | { type: "build"; bytes: ArrayBuffer }
  /** alto dev couldn't build the app: the last good build runs on. */
  | { type: "failed"; message: string }
  /** The build the page has is the newest one again: a failure said before is over. */
  | { type: "recovered" }
  /** alto dev stopped answering. `message` says what the page should say instead of the default, and `again`: the
   * connection doesn't pick up again by itself. */
  | { type: "stopped"; message?: string; again?: true }
  /** Nothing answered at first: alto dev isn't running for this link (or the browser's prompt was declined). */
  | { type: "unreachable" }
  /** An alto dev answered, with another key. */
  | { type: "refused" }
  /** The browser blocked the request before it left (Safari: mixed content). */
  | { type: "blocked" };

export interface DevTransport {
  stop(): void;
}

/** After a dropped stream, how long before asking again. */
const RETRY_MS = 2000;

/**
 * Connects straight to alto dev: the main way, wherever the browser lets an https page fetch http://127.0.0.1.
 * Emits blocked, and stops, where it doesn't (Safari): dev-run.ts then offers its fallback.
 */
export function connectDevServer(link: DevLink, emit: (e: DevEvent) => void): DevTransport {
  const origin = `http://127.0.0.1:${link.port}`;
  const headers = { authorization: `Bearer ${link.key}` };
  const abort = new AbortController();
  let last: string | undefined;
  let answered = false;
  const run = async () => {
    for (;;) {
      let res: Response;
      try {
        res = await fetch(`${origin}/events`, { headers, cache: "no-store", signal: abort.signal });
      } catch {
        if (abort.signal.aborted) return;
        if (!answered) return emit(blocksLoopback() ? { type: "blocked" } : { type: "unreachable" });
        await wait(RETRY_MS, abort.signal);
        continue;
      }
      if (res.status === 401) return emit({ type: "refused" });
      if (res.ok && res.body) {
        answered = true;
        emit({ type: "running" });
        try {
          for await (const said of events(res.body)) {
            if (said.error) emit({ type: "failed", message: said.error });
            else if (said.hash === last) emit({ type: "recovered" });
            if (!said.hash || said.hash === last) continue;
            const got = await fetch(`${origin}/bundle.wbn`, { headers, cache: "no-store", signal: abort.signal });
            if (!got.ok) continue;
            const bytes = await got.arrayBuffer();
            last = said.hash;
            emit({ type: "build", bytes });
          }
        } catch {
          // The stream broke: alto dev stopped.
        }
      }
      if (abort.signal.aborted) return;
      if (answered) emit({ type: "stopped" });
      await wait(RETRY_MS, abort.signal);
    }
  };
  void run();
  return { stop: () => abort.abort() };
}

/** The `data:` of each event in an event stream, as JSON. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<{ hash?: string; error?: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    text += decoder.decode(value, { stream: true });
    for (let at = text.indexOf("\n\n"); at >= 0; at = text.indexOf("\n\n")) {
      const data = text.slice(0, at).split("\n").find((l) => l.startsWith("data: "));
      text = text.slice(at + 2);
      if (data) yield JSON.parse(data.slice(6)) as { hash?: string; error?: string };
    }
  }
}

/**
 * Whether a failed fetch to http://127.0.0.1 is the browser's refusal, not alto dev's absence. Both fail the same way
 * in the page (a TypeError, no request sent), so it is told by the browser: WebKit (Safari, and every browser on iOS)
 * treats this computer's http as mixed content on an https page, where Chrome and Firefox treat it as secure.
 */
function blocksLoopback(): boolean {
  return location.protocol === "https:" && navigator.vendor.startsWith("Apple") && !("userAgentData" in navigator);
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
